import assert from "node:assert/strict";
import test from "node:test";
import { db, itemsTable, mediaTable, tenantsTable } from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import { ensureRowLevelSecurity } from "../lib/rls";
import { currentHostOnboarding, resetHostPackage, submitHostOnboarding } from "../lib/hostOnboarding";
import { transferHostOnboarding } from "../lib/hostOnboardingTransfer";
import { _setHostOnboardingDeliveryOverride } from "../lib/hostOnboardingEmail";
import {
  cleanupCanonicalOnboardingFixture,
  createCanonicalOnboardingFixture,
} from "./helpers/canonicalOnboardingFixture";

test("operator reset: cleared guide rows go to the trash on transfer, kept events stay", async (context) => {
  assert.notEqual(process.env.NODE_ENV, "production");
  if (!process.env.DATABASE_URL) {
    context.skip("development database is unavailable");
    return;
  }
  await ensureRowLevelSecurity();
  _setHostOnboardingDeliveryOverride(async () => ({ ok: true, providerMessageId: "test" }) as never);
  const fixture = await createCanonicalOnboardingFixture();
  context.after(async () => {
    _setHostOnboardingDeliveryOverride(null);
    await cleanupCanonicalOnboardingFixture(fixture);
  });
  const ids = fixture.itemIds;
  const opened = await currentHostOnboarding(fixture.tenantId, fixture.hostUserId);
  assert.ok(opened);

  const preview = await resetHostPackage(fixture.tenantId, fixture.hostUserId, new Set(["accommodationName", "events"]), true);
  assert.equal(preview.ok, true);
  const unchanged = await currentHostOnboarding(fixture.tenantId, fixture.hostUserId);
  assert.equal(unchanged!.round.revision, opened.round.revision, "dry run writes nothing");

  const reset = await resetHostPackage(fixture.tenantId, fixture.hostUserId, new Set(["accommodationName", "events"]), false);
  assert.equal(reset.ok, true, JSON.stringify(reset));
  assert.ok(reset.ok && reset.removed.contacts >= 2 && reset.removed.offers >= 1 && reset.removed.entries >= 3);
  const after = await currentHostOnboarding(fixture.tenantId, fixture.hostUserId);
  assert.deepEqual(after!.round.draftData.contacts, []);
  assert.deepEqual(after!.round.draftData.offers, []);
  assert.deepEqual(after!.round.draftData.events.map((row) => row.id), [ids.event]);
  assert.equal(after!.round.draftData.accommodationName, opened.round.draftData.accommodationName);
  // The guide is untouched until the transfer.
  const live = await db.select({ id: itemsTable.id, deletedAt: itemsTable.deletedAt }).from(itemsTable)
    .where(inArray(itemsTable.id, [ids.welcome, ids.offer, ...ids.contacts]));
  assert.ok(live.every((row) => row.deletedAt === null));

  const submitted = await submitHostOnboarding(
    fixture.tenantId, fixture.hostUserId, after!.round.round, after!.round.revision,
    after!.round.draftData, after!.canonicalRevision,
  );
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  const transfer = await transferHostOnboarding(fixture.tenantId, after!.round.id);
  assert.equal(transfer.ok, true, JSON.stringify(transfer));

  const rows = await db.select({ id: itemsTable.id, deletedAt: itemsTable.deletedAt }).from(itemsTable)
    .where(inArray(itemsTable.id, [ids.welcome, ids.check, ids.house, ids.park, ids.offer, ids.customOffer, ids.event, ...ids.contacts]));
  const trashed = new Map(rows.map((row) => [row.id, row.deletedAt !== null]));
  for (const id of [ids.welcome, ids.check, ids.house, ids.park, ids.offer, ids.customOffer, ...ids.contacts]) {
    assert.equal(trashed.get(id), true, `${id} moved to the trash`);
  }
  assert.equal(trashed.get(ids.event), false, "kept event stays in the guide");
  // Photos of trashed entries stay attached, so restoring from the trash restores them.
  const media = await db.select({ id: mediaTable.id }).from(mediaTable)
    .where(inArray(mediaTable.id, [fixture.mediaIds.photo, fixture.mediaIds.video]));
  assert.equal(media.length, 2);
  const [tenant] = await db.select().from(tenantsTable).where(eq(tenantsTable.id, fixture.tenantId));
  assert.equal(tenant!.name, opened.round.draftData.accommodationName);
  assert.equal(tenant!.wifiSsid ?? "", "");
  assert.equal(tenant!.hasUnpublishedChanges, true, "guests see nothing until Publish");
});
