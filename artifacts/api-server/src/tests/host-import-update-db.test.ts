import assert from "node:assert/strict";
import crypto from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { eq } from "drizzle-orm";
import { adminSessionsTable, db, hostMembershipsTable, hostOnboardingRoundsTable, tenantsTable } from "@workspace/db";
import app from "../app";
import { ensureRowLevelSecurity } from "../lib/rls";
import { currentHostOnboarding } from "../lib/hostOnboarding";
import { _setHostImportModelOverride } from "../lib/hostOnboardingImport";
import type { HostUpdateModelOutput } from "../lib/hostImportUpdate";
import { _setNewGuideModelOverride, matchSourceGuides, slugFromName } from "../lib/newGuideAgent";
import { cleanupCanonicalOnboardingFixture, createCanonicalOnboardingFixture } from "./helpers/canonicalOnboardingFixture";

const sha256 = (value: string) => crypto.createHash("sha256").update(value).digest("hex");

test("slug and source matching for the new-guide agent", () => {
  assert.equal(slugFromName("Hotel Keltika Izola"), "hotel-keltika-izola");
  assert.equal(slugFromName("Čebelji Panj Žiri!"), "cebelji-panj-ziri");
  const tenants = [{ name: "Apartmaji Meli Pu", slug: "meli-pu" }, { name: "Nindri Indri", slug: "nindri-indri" }];
  assert.deepEqual(matchSourceGuides("Meli-Pu", tenants).map((t) => t.slug), ["meli-pu"]);
  assert.deepEqual(matchSourceGuides("meli pu", tenants).map((t) => t.slug), ["meli-pu"]);
  assert.deepEqual(matchSourceGuides("Apartmajev Meli Pu", tenants), [tenants[0]]);
  assert.deepEqual(matchSourceGuides("Apartmajev Meli X", tenants), []);
  const similar = [...tenants, { name: "Apartma Meli Pu", slug: "other" }];
  assert.equal(matchSourceGuides("Apartmajev Meli Pu", similar).length, 2);
  assert.deepEqual(matchSourceGuides("Apartmaji Meli Pu", similar), [tenants[0]]);
  assert.deepEqual(matchSourceGuides("Hotela Keltika", [{name:"Hotel Keltika", slug:"keltika"}]).map(t=>t.slug), ["keltika"]);
  assert.deepEqual(matchSourceGuides("Kamp X", tenants), []);
});

test("update mode previews old → new, writes only after confirmation, replaces offer lists", async (context) => {
  assert.notEqual(process.env.NODE_ENV, "production");
  if (!process.env.DATABASE_URL) {
    context.skip("development database is unavailable");
    return;
  }
  await ensureRowLevelSecurity();
  const fixture = await createCanonicalOnboardingFixture();
  await db.delete(hostOnboardingRoundsTable).where(eq(hostOnboardingRoundsTable.tenantId, fixture.tenantId));
  await db.delete(hostMembershipsTable).where(eq(hostMembershipsTable.tenantId, fixture.tenantId));
  const ownerToken = crypto.randomBytes(32).toString("base64url");
  const [session] = await db.insert(adminSessionsTable).values({
    tokenHash: sha256(ownerToken), expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  }).returning({ id: adminSessionsTable.id });
  const owner = `__Host-s360_admin=${ownerToken}`;
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  let nextOutput: (state: {
    stayEntries: Array<{ itemId: string; categoryKey: string | null }>;
    offerCategories: Array<{ categoryId: string; currentItems: string[] }>;
  }) => HostUpdateModelOutput = () => { throw new Error("unset"); };
  _setHostImportModelOverride(async ({ user, schema }) => {
    assert.ok(JSON.stringify(schema).includes("offerLists"));
    const state = JSON.parse(/<current_guide>\n([\s\S]*?)\n<\/current_guide>/.exec(user)![1]!);
    return { content: nextOutput(state) as never, inputTokens: 10, outputTokens: 5, costUsd: 0.001 };
  });
  _setNewGuideModelOverride(async () => ({ newName: "Hotel Test Izola", sourceName: fixture.tenantId }));
  context.after(async () => {
    _setHostImportModelOverride(null);
    _setNewGuideModelOverride(null);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.delete(adminSessionsTable).where(eq(adminSessionsTable.id, session!.id));
    await cleanupCanonicalOnboardingFixture(fixture);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const api = `http://127.0.0.1:${address.port}/api/admin`;
  const form = `${api}/tenants/${fixture.tenantId}/host/onboarding/form`;
  const json = { cookie: owner, "content-type": "application/json" };
  const opened = await fetch(`${api}/tenants/${fixture.tenantId}/host/onboarding/open`, { method: "POST", headers: json, body: "{}" });
  assert.equal(opened.status, 201, await opened.clone().text());

  // Operator only.
  assert.equal((await fetch(`${form}/import/update`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status, 401);
  assert.equal((await fetch(`${api}/agent/new-guide`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status, 401);
  const agent = await fetch(`${api}/agent/new-guide`, { method: "POST", headers: json, body: JSON.stringify({ text: "dvojnik" }) });
  assert.equal(agent.status, 200);
  const agentBody = await agent.json() as { name: string; slug: string };
  assert.equal(agentBody.name, "Hotel Test Izola");
  assert.match(agentBody.slug, /^hotel-test-izola/);

  const before = await currentHostOnboarding(fixture.tenantId, null);
  const [tenantBefore] = await db.select().from(tenantsTable).where(eq(tenantsTable.id, fixture.tenantId));
  let welcomeId = "";
  let offerCategory = "";
  nextOutput = (state) => {
    welcomeId = state.stayEntries[0]!.itemId;
    offerCategory = state.offerCategories[0]!.categoryId;
    return {
      fields: {
        accommodationName: "", address: "Prešernova 1, 6310 Izola", guestPhone: "+386 40 000 001", guestEmail: "",
        website: "", checkInFrom: "99:00", checkOutUntil: "", wifiName: "", wifiPassword: "", houseRulesParking: "",
      },
      whatsapp: "+386 40 000 002",
      entryTexts: [{ itemId: welcomeId, body: "Dobrodošli v hotelu.\n\nLep dan." }, { itemId: "neznan", body: "x" }],
      offerLists: [{ categoryId: offerCategory, items: [{ name: "Med", price: "8 €" }, { name: "Olje", price: "" }] }],
      unplaced: [],
    };
  };
  const previewRes = await fetch(`${form}/import/update`, { method: "POST", headers: json, body: JSON.stringify({ text: "Naslov …" }) });
  assert.equal(previewRes.status, 200, await previewRes.clone().text());
  const preview = await previewRes.json() as {
    revision: number; canonicalRevision: string; patch: Record<string, unknown>; whatsapp: string | null;
    changes: Array<{ area: string; before: string; after: string }>; skipped: Array<{ what: string }>;
  };
  assert.ok(preview.changes.some((c) => c.area === "Naslov" && c.after === "Prešernova 1, 6310 Izola"));
  assert.ok(preview.changes.some((c) => c.area === "WhatsApp"));
  assert.ok(preview.skipped.some((s) => s.what.startsWith("Prijava od")), "invalid time is reported, not applied");
  assert.ok(preview.skipped.some((s) => s.what === "x"));
  // Preview writes nothing.
  const unchanged = await currentHostOnboarding(fixture.tenantId, null);
  assert.equal(unchanged?.round.revision, before?.round.revision);
  assert.equal(unchanged?.round.draftData.address, before?.round.draftData.address);

  // Unknown patch keys are rejected.
  const bad = await fetch(`${form}/import/update/confirm`, { method: "POST", headers: json, body: JSON.stringify({ ...preview, patch: { contacts: [] } }) });
  assert.equal(bad.status, 400);
  const confirmed = await fetch(`${form}/import/update/confirm`, { method: "POST", headers: json, body: JSON.stringify(preview) });
  assert.equal(confirmed.status, 200, await confirmed.clone().text());
  const after = await currentHostOnboarding(fixture.tenantId, null);
  assert.equal(after?.round.draftData.address, "Prešernova 1, 6310 Izola");
  assert.equal(after?.round.draftData.guestPhone, "+386 40 000 001");
  assert.match(after!.round.draftData.canonicalItems!.find((row) => row.id === welcomeId)!.body, /Dobrodošli v hotelu/);
  const firstOffers = after!.round.draftData.offers.filter((o) => o.categoryId === offerCategory);
  assert.deepEqual(firstOffers.map((o) => o.name).sort(), ["Med", "Olje"]);
  const [tenantAfter] = await db.select().from(tenantsTable).where(eq(tenantsTable.id, fixture.tenantId));
  assert.equal(tenantAfter?.whatsapp, "+386 40 000 002");
  assert.equal(tenantAfter?.hasUnpublishedChanges, true);
  assert.notEqual(tenantBefore?.whatsapp, "+386 40 000 002");

  // Replaying the same preview is stale.
  const replay = await fetch(`${form}/import/update/confirm`, { method: "POST", headers: json, body: JSON.stringify(preview) });
  assert.equal(replay.status, 409);

  // A second list for the same category replaces the whole list.
  nextOutput = () => ({
    fields: { accommodationName: "", address: "", guestPhone: "", guestEmail: "", website: "", checkInFrom: "", checkOutUntil: "", wifiName: "", wifiPassword: "", houseRulesParking: "" },
    whatsapp: "",
    entryTexts: [],
    offerLists: [{ categoryId: offerCategory, items: [{ name: "Vino", price: "12 €" }] }],
    unplaced: [],
  });
  const second = await (await fetch(`${form}/import/update`, { method: "POST", headers: json, body: JSON.stringify({ text: "Prodaja: vino" }) })).json() as typeof preview;
  assert.equal(second.changes.length, 1);
  assert.match(second.changes[0]!.before, /Med — 8 €/);
  assert.equal((await fetch(`${form}/import/update/confirm`, { method: "POST", headers: json, body: JSON.stringify(second) })).status, 200);
  const final = await currentHostOnboarding(fixture.tenantId, null);
  assert.deepEqual(final!.round.draftData.offers.filter((o) => o.categoryId === offerCategory).map((o) => o.name), ["Vino"]);
});
