import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { db, itemsTable, tenantsTable } from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import { ensureRowLevelSecurity } from "../lib/rls";
import {
  currentHostOnboarding,
  openHostOnboarding,
  saveHostOnboarding,
  submitHostOnboarding,
} from "../lib/hostOnboarding";
import { transferHostOnboarding } from "../lib/hostOnboardingTransfer";
import { _setHostOnboardingDeliveryOverride } from "../lib/hostOnboardingEmail";
import {
  cleanupCanonicalOnboardingFixture,
  createCanonicalOnboardingFixture,
} from "./helpers/canonicalOnboardingFixture";

// Owner workflow (dec 2026): fill the form, transfer it, then collect the
// missing data in a second round and transfer again. The second transfer
// only adds and changes; nothing from the first transfer is removed.
test("second round transfer adds to the guide and keeps first-round data", async (context) => {
  assert.notEqual(process.env.NODE_ENV, "production");
  if (!process.env.DATABASE_URL) {
    context.skip("development database is unavailable");
    return;
  }
  await ensureRowLevelSecurity();
  _setHostOnboardingDeliveryOverride(async () => ({ ok: true, providerMessageId: "test" }) as never);
  const fixture = await createCanonicalOnboardingFixture();
  const extraContacts: string[] = [];
  context.after(async () => {
    _setHostOnboardingDeliveryOverride(null);
    if (extraContacts.length) await db.delete(itemsTable).where(inArray(itemsTable.id, extraContacts));
    await cleanupCanonicalOnboardingFixture(fixture);
  });

  const submitAndTransfer = async (patch: Parameters<typeof saveHostOnboarding>[3]) => {
    const open = await currentHostOnboarding(fixture.tenantId, fixture.hostUserId);
    assert.ok(open);
    const saved = await saveHostOnboarding(
      fixture.tenantId, fixture.hostUserId, open.round.revision, patch, open.canonicalRevision,
    );
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const current = (await currentHostOnboarding(fixture.tenantId, fixture.hostUserId))!;
    const submitted = await submitHostOnboarding(
      fixture.tenantId, fixture.hostUserId, current.round.round, current.round.revision,
      current.round.draftData, current.canonicalRevision,
    );
    assert.equal(submitted.ok, true, JSON.stringify(submitted));
    const transfer = await transferHostOnboarding(fixture.tenantId, current.round.id);
    assert.equal(transfer.ok, true, JSON.stringify(transfer));
    return current;
  };

  // Round 1: the first batch of data.
  const first = (await currentHostOnboarding(fixture.tenantId, fixture.hostUserId))!;
  const cene = randomUUID();
  await submitAndTransfer({
    wifiName: "Prvi krog Wi-Fi",
    contacts: [...first.round.draftData.contacts, { id: cene, name: "Cene", phone: "+386 40 500 501" }],
  });

  // Round 2 opens from the guide, so it already shows the first-round data.
  const reopened = await openHostOnboarding(fixture.tenantId, true);
  assert.notEqual(reopened.id, first.round.id, "a new round is opened");
  const second = (await currentHostOnboarding(fixture.tenantId, fixture.hostUserId))!;
  assert.equal(second.round.id, reopened.id);
  assert.equal(second.round.draftData.wifiName, "Prvi krog Wi-Fi");
  // New guide rows get their own ids on transfer; match them by name.
  const ceneRow = second.round.draftData.contacts.find((row) => row.name === "Cene");
  assert.ok(ceneRow, "first-round contact is in the second round");
  extraContacts.push(ceneRow.id);

  // Round 2 adds only the missing data.
  const dora = randomUUID();
  await submitAndTransfer({
    wifiPassword: "drugi-krog",
    contacts: [...second.round.draftData.contacts, { id: dora, name: "Dora", phone: "+386 40 500 502" }],
  });

  const [tenant] = await db.select().from(tenantsTable).where(eq(tenantsTable.id, fixture.tenantId));
  assert.equal(tenant!.wifiSsid, "Prvi krog Wi-Fi", "first-round field stays");
  assert.equal(tenant!.wifiPass, "drugi-krog", "second-round field is added");
  // A fresh round shows exactly what the guide now holds.
  await openHostOnboarding(fixture.tenantId, true);
  const final = (await currentHostOnboarding(fixture.tenantId, fixture.hostUserId))!;
  const contactIds = final.round.draftData.contacts.map((row) => row.id);
  for (const id of contactIds) if (!extraContacts.includes(id)) extraContacts.push(id);
  const contacts = await db.select({ id: itemsTable.id, title: itemsTable.title, deletedAt: itemsTable.deletedAt })
    .from(itemsTable).where(inArray(itemsTable.id, contactIds));
  assert.ok(contacts.every((row) => row.deletedAt === null), "no contact is removed");
  assert.deepEqual(contacts.map((row) => row.title).sort(), ["Ana", "Bine", "Cene", "Dora"]);
  assert.ok(contacts.every((row) => row.deletedAt === null), "no contact is removed");
  const guideItems = await db.select({ id: itemsTable.id, deletedAt: itemsTable.deletedAt }).from(itemsTable)
    .where(inArray(itemsTable.id, [
      fixture.itemIds.welcome, fixture.itemIds.check, fixture.itemIds.house, fixture.itemIds.park,
      fixture.itemIds.offer, fixture.itemIds.customOffer, fixture.itemIds.event,
    ]));
  assert.ok(guideItems.every((row) => row.deletedAt === null), "first-round entries stay in the guide");
});
