import assert from "node:assert/strict";
import crypto from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import sharp from "sharp";
import { eq, inArray } from "drizzle-orm";
import {
  adminSessionsTable,
  db,
  hostMembershipsTable,
  hostOnboardingRoundsTable,
  hostUsersTable,
  itemsTable,
  mediaTable,
  tenantsTable,
} from "@workspace/db";
import app from "../app";
import { ensureRowLevelSecurity } from "../lib/rls";
import { currentHostOnboarding } from "../lib/hostOnboarding";
import { _setHostOnboardingDeliveryOverride } from "../lib/hostOnboardingEmail";
import { _setHostImportModelOverride, type HostImportModelOutput } from "../lib/hostOnboardingImport";
import {
  cleanupCanonicalOnboardingFixture,
  createCanonicalOnboardingFixture,
} from "./helpers/canonicalOnboardingFixture";

const sha256 = (value: string) => crypto.createHash("sha256").update(value).digest("hex");

test("operator opens a form without a host account and imports material into the package", async (context) => {
  assert.notEqual(process.env.NODE_ENV, "production");
  if (!process.env.DATABASE_URL) {
    context.skip("development database is unavailable");
    return;
  }
  await ensureRowLevelSecurity();
  const fixture = await createCanonicalOnboardingFixture();
  // Make this a tenant with no host account and no form yet.
  await db.delete(hostOnboardingRoundsTable).where(eq(hostOnboardingRoundsTable.tenantId, fixture.tenantId));
  await db.delete(hostMembershipsTable).where(eq(hostMembershipsTable.tenantId, fixture.tenantId));
  const lateHostEmail = `${fixture.marker}-late@example.invalid`;
  const ownerToken = crypto.randomBytes(32).toString("base64url");
  const [session] = await db.insert(adminSessionsTable).values({
    tokenHash: sha256(ownerToken),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  }).returning({ id: adminSessionsTable.id });
  const owner = `__Host-s360_admin=${ownerToken}`;
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  let emails = 0;
  _setHostOnboardingDeliveryOverride(async () => {
    emails += 1;
    return { ok: true, providerMessageId: "import-test" };
  });
  let prompts = 0;
  _setHostImportModelOverride(async ({ user }) => {
    prompts += 1;
    const state = JSON.parse(/<current_form_state>\n([\s\S]*?)\n<\/current_form_state>/.exec(user)![1]!) as {
      stayCategories: Array<{ categoryId: string; key: string }>;
      offerCategories: Array<{ categoryId: string }>;
      recommendationCategories: Array<{ key: string }>;
      stayEntries: Array<{ itemId: string; hasText: boolean; categoryKey: string }>;
      placeCategories: Array<{ key: string }>;
    };
    assert.ok(state.placeCategories.some((row) => row.key === "shops"));
    assert.ok(!state.placeCategories.some((row) => row.key === "events"), "events are never a place category");
    assert.match(user, /Wi-Fi omrežje TestNet/);
    const empty = state.stayEntries.find((row) => !row.hasText);
    const filled = state.stayEntries.find((row) => row.hasText);
    const content: HostImportModelOutput = {
      fields: {
        accommodationName: "Drugo ime", address: "", guestPhone: "", guestEmail: "ni-email",
        website: "", checkInFrom: "25:00", checkOutUntil: "10:00", wifiName: "TestNet",
        wifiPassword: "geslo123", houseRulesParking: "",
      },
      contacts: [{ name: "Ana", phone: "+386 40 111 222" }],
      offers: [{ name: "Izposoja koles", price: "15 € / dan", categoryId: state.offerCategories[0]?.categoryId ?? "" }],
      events: [
        { name: "Vaški praznik", date: "2027-07-04", time: "18:00", description: "Odprto tudi 5. 7. od 10:00.\n\nInformacije: Maja 041 374 851." },
        { name: "Vaški praznik", date: "2027-07-04", time: "", description: "Do 2. ure zjutraj." },
        { name: "Vaški praznik", date: "2027-07-04", time: "18:00", description: "" },
      ],
      recommendations: [{ categoryKey: state.recommendationCategories[0]!.key, name: "Gostilna Pri Mostu" }],
      entryTexts: [
        ...(empty ? [{ itemId: empty.itemId, body: "Prvi odstavek.\n\nDrugi odstavek." }] : []),
        ...(filled ? [{ itemId: filled.itemId, body: "Ne sme prepisati." }] : []),
      ],
      newEntries: [{ ref: "n1", categoryId: state.stayCategories[0]!.categoryId, title: "Uvožen vnos", body: "Opis <b>vnosa</b>." }],
      newPlaces: [{ ref: "p1", categoryKey: "shops", title: "Tržnica na trgu", body: "Ob sobotah.\n\nLokalni pridelki.", difficulty: "", duration: "2 h" }],
      images: [
        { filename: "Uvožen vnos.jpg", target: "n1", reason: "Ime ustreza." },
        { filename: "Tržnica.jpg", target: "p1", reason: "Fotografija s podstrani." },
        { filename: "neznano.jpg", target: "", reason: "Ne ustreza nobenemu vnosu." },
      ],
      unplaced: [{ excerpt: "Zgodba o dedku", reason: "Ni ustreznega polja." }],
    };
    return { content, inputTokens: 1000, outputTokens: 500, costUsd: 0.008 };
  });
  context.after(async () => {
    _setHostOnboardingDeliveryOverride(null);
    _setHostImportModelOverride(null);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.delete(adminSessionsTable).where(eq(adminSessionsTable.id, session!.id));
    await cleanupCanonicalOnboardingFixture(fixture);
    await db.delete(hostUsersTable).where(eq(hostUsersTable.email, lateHostEmail));
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const api = `http://127.0.0.1:${address.port}/api/admin`;
  const form = `${api}/tenants/${fixture.tenantId}/host/onboarding/form`;
  const [tenantBefore] = await db.select().from(tenantsTable).where(eq(tenantsTable.id, fixture.tenantId));

  // Opening needs no host account and sends nothing.
  const opened = await fetch(`${api}/tenants/${fixture.tenantId}/host/onboarding/open`, {
    method: "POST", headers: { cookie: owner, "content-type": "application/json" }, body: "{}",
  });
  assert.equal(opened.status, 201, await opened.clone().text());
  const [round] = await db.select().from(hostOnboardingRoundsTable)
    .where(eq(hostOnboardingRoundsTable.tenantId, fixture.tenantId));
  assert.equal(round?.hostUserId, null);
  const read = await fetch(form, { headers: { cookie: owner } });
  assert.equal(read.status, 200, await read.clone().text());

  // Import is owner-only.
  const anonymous = await fetch(`${form}/import`, { method: "POST", body: new FormData() });
  assert.equal(anonymous.status, 401);
  const emptyImport = await fetch(`${form}/import`, { method: "POST", headers: { cookie: owner }, body: new FormData() });
  assert.equal(emptyImport.status, 400);

  const before = await currentHostOnboarding(fixture.tenantId, null);
  const itemIds = (before?.round.draftData.canonicalItems ?? []).map((row) => row.id);
  const guideMediaBefore = (await db.select().from(mediaTable).where(inArray(mediaTable.itemId, itemIds))).length;
  const jpeg = await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: 30, g: 120, b: 80 } } })
    .jpeg().toBuffer();
  const body = new FormData();
  body.append("text", "Wi-Fi omrežje TestNet, geslo geslo123. Odjava do 10:00.");
  body.append("images", new Blob([jpeg], { type: "image/jpeg" }), "Uvožen vnos.jpg");
  body.append("images", new Blob([jpeg], { type: "image/jpeg" }), "neznano.jpg");
  body.append("images", new Blob([jpeg], { type: "image/jpeg" }), "Tržnica.jpg");
  body.append("texts", new Blob(["%PDF"], { type: "application/pdf" }), "ponudba.pdf");
  const imported = await fetch(`${form}/import`, { method: "POST", headers: { cookie: owner }, body });
  assert.equal(imported.status, 200, await imported.clone().text());
  const report = await imported.json() as {
    placed: Array<{ what: string; where: string }>;
    skipped: Array<{ what: string; reason: string }>;
    images: Array<{ filename: string; where: string }>;
    unassignedImages: Array<{ what: string; reason: string }>;
    cost: { usd: number };
  };
  assert.equal(prompts, 1);
  assert.equal(report.cost.usd, 0.008);
  assert.deepEqual(report.images.map((row) => row.filename), ["Uvožen vnos.jpg", "Tržnica.jpg"]);
  assert.deepEqual(report.unassignedImages.map((row) => row.what), ["neznano.jpg"]);
  const skippedText = report.skipped.map((row) => row.what).join("|");
  assert.match(skippedText, /ponudba\.pdf/);
  assert.match(skippedText, /Ime nastanitve/, "filled field is never overwritten");
  assert.match(skippedText, /Prijava od/, "invalid time is skipped");
  assert.match(skippedText, /E-pošta za goste/, "invalid email is skipped");
  assert.match(skippedText, /Zgodba o dedku/);

  const after = await currentHostOnboarding(fixture.tenantId, null);
  const data = after!.round.draftData;
  const prior = before!.round.draftData;
  for (const [key, value] of [["wifiName", "TestNet"], ["wifiPassword", "geslo123"], ["checkOutUntil", "10:00"]] as const) {
    // Fill-only: empty fields take the import, filled fields keep their value.
    assert.equal(data[key], prior[key]?.trim() ? prior[key] : value, key);
  }
  assert.equal(data.accommodationName, before!.round.draftData.accommodationName);
  assert.ok(data.contacts.some((row) => row.name === "Ana"));
  assert.ok(data.offers.some((row) => row.name === "Izposoja koles"));
  const festival = data.events.filter((row) => row.name === "Vaški praznik");
  assert.equal(festival.length, 1, "extra details merge into the same event");
  assert.equal(festival[0]!.description, "Odprto tudi 5. 7. od 10:00.\n\nInformacije: Maja 041 374 851.\n\nDo 2. ure zjutraj.");
  assert.ok(data.recommendations.some((row) => row.name === "Gostilna Pri Mostu"));
  const created = data.canonicalItems!.find((row) => row.title === "Uvožen vnos");
  assert.ok(created, "new entry is in the package");
  assert.equal(created.body, "<p>Opis &lt;b&gt;vnosa&lt;/b&gt;.</p>", "model text is escaped");
  assert.equal((data.media ?? []).filter((row) => row.itemId === created.id).length, 1, "image staged on the new entry");
  const place = data.canonicalItems!.find((row) => row.title === "Tržnica na trgu");
  assert.ok(place, "described place is a new Okolica entry in the package");
  assert.equal(place.sectionKey, "services");
  assert.equal(place.categoryKey, "shops");
  assert.equal(place.duration, "2 h");
  assert.equal(place.distance, "", "distance stays machine-owned");
  assert.deepEqual(data.recommendations.find((row) => row.id === place.id), { id: place.id, categoryId: "shops", name: "Tržnica na trgu" });
  const [stored] = await db.select().from(hostOnboardingRoundsTable)
    .where(eq(hostOnboardingRoundsTable.tenantId, fixture.tenantId));
  assert.ok((stored!.draftData as typeof data).staging!.createdItemIds.includes(place.id), "transfer will create it");
  assert.equal((data.media ?? []).filter((row) => row.itemId === place.id).length, 1, "subpage photo staged on the place");
  assert.equal((await db.select().from(itemsTable).where(eq(itemsTable.id, place.id))).length, 0, "guide untouched before transfer");

  // Guide untouched: no new items, no media rows, tenant fields unchanged.
  const guideItem = await db.select().from(itemsTable).where(eq(itemsTable.id, created.id));
  assert.equal(guideItem.length, 0);
  const guideMediaAfter = (await db.select().from(mediaTable).where(inArray(mediaTable.itemId, itemIds))).length;
  assert.equal(guideMediaAfter, guideMediaBefore);
  const [tenantAfter] = await db.select().from(tenantsTable).where(eq(tenantsTable.id, fixture.tenantId));
  assert.equal(tenantAfter?.wifiSsid, tenantBefore?.wifiSsid);
  assert.equal(tenantAfter?.hasUnpublishedChanges, tenantBefore?.hasUnpublishedChanges);

  // A host account created later takes over the prepared form; still no email.
  const account = await fetch(`${api}/tenants/${fixture.tenantId}/host`, {
    method: "PUT", headers: { cookie: owner, "content-type": "application/json" },
    body: JSON.stringify({ email: lateHostEmail }),
  });
  assert.equal(account.status, 200, await account.clone().text());
  const [lateHost] = await db.select().from(hostUsersTable).where(eq(hostUsersTable.email, lateHostEmail));
  const [attached] = await db.select().from(hostOnboardingRoundsTable)
    .where(eq(hostOnboardingRoundsTable.tenantId, fixture.tenantId));
  assert.equal(attached?.hostUserId, lateHost?.id);
  const hostView = await currentHostOnboarding(fixture.tenantId, lateHost!.id);
  assert.ok(hostView?.round.draftData.contacts.some((row) => row.name === "Ana"));
  assert.equal(emails, 0);
});
