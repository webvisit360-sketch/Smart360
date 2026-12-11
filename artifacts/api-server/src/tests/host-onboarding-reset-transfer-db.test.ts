import assert from "node:assert/strict";
import test from "node:test";
import { db, hostOnboardingRoundsTable, itemsTable, mediaTable, tenantsTable } from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import { ensureRowLevelSecurity } from "../lib/rls";
import {
  addHostPackagePlaces,
  currentHostOnboarding,
  hostPlaceCategories,
  resetHostPackage,
  saveHostOnboarding,
  submitHostOnboarding,
} from "../lib/hostOnboarding";
import { planHostImport } from "../lib/hostOnboardingImport";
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

test("imported Okolica places: transfer creates kept ones in their category, skips removed ones, never geocodes", async (context) => {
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
  const opened = await currentHostOnboarding(fixture.tenantId, fixture.hostUserId);
  assert.ok(opened);
  const placeCategories = await hostPlaceCategories(fixture.tenantId);
  assert.ok(placeCategories.some((row) => row.key === "shops"));
  assert.ok(!placeCategories.some((row) => row.key === "events"));
  const plan = planHostImport({
    data: opened.round.draftData, contentSections: [], recommendationCategories: [], placeCategories,
  }, {
    fields: {
      accommodationName: "", address: "", guestPhone: "", guestEmail: "", website: "",
      checkInFrom: "", checkOutUntil: "", wifiName: "", wifiPassword: "", houseRulesParking: "",
    },
    contacts: [], offers: [], events: [], recommendations: [], entryTexts: [], newEntries: [], images: [], unplaced: [],
    newPlaces: [
      { ref: "p1", categoryKey: "shops", title: "K štrkon na obisk", body: "Dolžina 8 km.", difficulty: "lahka", duration: "1 h" },
      { ref: "p2", categoryKey: "shops", title: "Odstranjena tura", body: "x", difficulty: "", duration: "" },
    ],
  }, []);
  assert.equal(plan.newPlaces.length, 2);
  const added = await addHostPackagePlaces(fixture.tenantId, fixture.hostUserId, plan.newPlaces);
  assert.equal(added.ok, true, JSON.stringify(added));
  const [kept, removed] = plan.newPlaces.map(({ item }) => item.id);

  // The operator removes one row and renames the other in the form.
  const withPlaces = await currentHostOnboarding(fixture.tenantId, fixture.hostUserId);
  const recommendations = withPlaces!.round.draftData.recommendations
    .filter((row) => row.id !== removed)
    .map((row) => row.id === kept ? { ...row, name: "K štrkon na obisk (K štorkljam)" } : row);
  const saved = await saveHostOnboarding(fixture.tenantId, fixture.hostUserId, withPlaces!.round.revision, { recommendations });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const ready = await currentHostOnboarding(fixture.tenantId, fixture.hostUserId);
  const submitted = await submitHostOnboarding(
    fixture.tenantId, fixture.hostUserId, ready!.round.round, ready!.round.revision,
    ready!.round.draftData, ready!.canonicalRevision,
  );
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  const searches: string[] = [];
  const transfer = await transferHostOnboarding(fixture.tenantId, ready!.round.id, {
    search: async (...args: unknown[]) => {
      searches.push(JSON.stringify(args));
      return [];
    },
    route: async () => ({ distanceMeters: 0, durationMinutes: 0 }),
  });
  assert.equal(transfer.ok, true, JSON.stringify(transfer));
  const rows = await db.select().from(itemsTable).where(inArray(itemsTable.id, [kept!, removed!]));
  assert.equal(rows.length, 1, "removed place is not created");
  assert.equal(rows[0]!.id, kept);
  assert.equal(rows[0]!.categoryId, fixture.categoryIds["shops"]);
  assert.equal(rows[0]!.title, "K štrkon na obisk (K štorkljam)");
  assert.equal(rows[0]!.body, "<p>Dolžina 8 km.</p>");
  assert.equal(rows[0]!.difficulty, "lahka");
  assert.equal(rows[0]!.distance, null);
  assert.ok(!searches.some((row) => /štrkon/i.test(row)), `imported places are not geocoded as name hints: ${searches.join(" | ")}`);
  const [round] = await db.select().from(hostOnboardingRoundsTable).where(eq(hostOnboardingRoundsTable.id, ready!.round.id));
  const review = (round!.recommendationReview ?? []) as Array<{ itemId: string | null; name: string }>;
  assert.ok(review.some((row) => row.itemId === kept && row.name === "K štrkon na obisk (K štorkljam)"), JSON.stringify({ review, processing: (transfer as { recommendationProcessing?: unknown }).recommendationProcessing }));
});

test("re-import: a place the guide already holds is not added; a name-only row is upgraded in place", async (context) => {
  assert.notEqual(process.env.NODE_ENV, "production");
  if (!process.env.DATABASE_URL) {
    context.skip("development database is unavailable");
    return;
  }
  await ensureRowLevelSecurity();
  const fixture = await createCanonicalOnboardingFixture();
  context.after(async () => {
    await cleanupCanonicalOnboardingFixture(fixture);
  });
  await db.insert(itemsTable).values({ categoryId: fixture.categoryIds["shops"]!, title: "Pot ob Muri (Mura)", position: 99 });
  const opened = await currentHostOnboarding(fixture.tenantId, fixture.hostUserId);
  assert.ok(opened);
  assert.ok(opened.round.draftData.recommendations.some((row) => row.id === "queue-hint-stable"));
  const placeCategories = await hostPlaceCategories(fixture.tenantId);
  const plan = planHostImport({
    data: opened.round.draftData, contentSections: [], recommendationCategories: [], placeCategories,
  }, {
    fields: {
      accommodationName: "", address: "", guestPhone: "", guestEmail: "", website: "",
      checkInFrom: "", checkOutUntil: "", wifiName: "", wifiPassword: "", houseRulesParking: "",
    },
    contacts: [], offers: [], events: [], recommendations: [], entryTexts: [], newEntries: [], images: [], unplaced: [],
    newPlaces: [
      { ref: "p1", categoryKey: "shops", title: "Pot ob Muri-3", body: "x", difficulty: "", duration: "" },
      { ref: "p2", categoryKey: "shops", title: "Trgovina iz čakalne vrste (Shop)", body: "Odprto vsak dan.", difficulty: "", duration: "" },
    ],
  }, []);
  // The package lists guide places too, so the plan already skips it.
  assert.deepEqual(plan.newPlaces.map((row) => row.item.title), ["Trgovina iz čakalne vrste"]);
  // The empty guide place is filled with the text instead of duplicated.
  assert.ok(plan.placed.some((row) => row.what === "Pot ob Muri (Mura)" && row.where.startsWith("Besedilo obstoječega vnosa")));
  assert.equal(plan.newPlaces[0]!.replaces, "queue-hint-stable");
  // Server-side fallback: a place proposed while the guide already holds it is dropped.
  const proposed = planHostImport({
    data: { ...opened.round.draftData, canonicalItems: [] }, contentSections: [], recommendationCategories: [], placeCategories,
  }, {
    fields: {
      accommodationName: "", address: "", guestPhone: "", guestEmail: "", website: "",
      checkInFrom: "", checkOutUntil: "", wifiName: "", wifiPassword: "", houseRulesParking: "",
    },
    contacts: [], offers: [], events: [], recommendations: [], entryTexts: [], newEntries: [], images: [], unplaced: [],
    newPlaces: [{ ref: "p1", categoryKey: "shops", title: "Pot ob Muri-3", body: "x", difficulty: "", duration: "" }],
  }, []);
  const added = await addHostPackagePlaces(fixture.tenantId, fixture.hostUserId, [...proposed.newPlaces, ...plan.newPlaces]);
  assert.equal(added.ok, true, JSON.stringify(added));
  const dropped = (added as { result: { dropped: Array<{ title: string }> } }).result.dropped;
  assert.deepEqual(dropped.map((row) => row.title), ["Pot ob Muri (Mura)"]);
  const after = await currentHostOnboarding(fixture.tenantId, fixture.hostUserId);
  const data = after!.round.draftData;
  const upgradedId = plan.newPlaces[0]!.item.id;
  assert.ok(!data.recommendations.some((row) => row.id === "queue-hint-stable"), "name-only row replaced");
  assert.deepEqual(data.recommendations.filter((row) => row.id === upgradedId).map((row) => row.name), ["Trgovina iz čakalne vrste"]);
  assert.equal(data.canonicalItems!.find((row) => row.id === upgradedId)?.body, "<p>Odprto vsak dan.</p>");
  assert.ok(!data.canonicalItems!.some((row) => row.id === proposed.newPlaces[0]!.item.id), "guide place not duplicated");
});

test("re-import: an existing empty guide place gets text from the import and keeps its name; transfer writes it", async (context) => {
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
  const [empty] = await db.insert(itemsTable).values({ categoryId: fixture.categoryIds["shops"]!, title: "Sladka pot", position: 99 }).returning();
  const opened = await currentHostOnboarding(fixture.tenantId, fixture.hostUserId);
  const placeCategories = await hostPlaceCategories(fixture.tenantId);
  const plan = planHostImport({
    data: opened!.round.draftData, contentSections: [], recommendationCategories: [], placeCategories,
  }, {
    fields: {
      accommodationName: "", address: "", guestPhone: "", guestEmail: "", website: "",
      checkInFrom: "", checkOutUntil: "", wifiName: "", wifiPassword: "", houseRulesParking: "",
    },
    contacts: [], offers: [], events: [], recommendations: [], entryTexts: [], newEntries: [], images: [], unplaced: [],
    newPlaces: [{ ref: "p1", categoryKey: "shops", title: "Sladka pot (krajša)", body: "Krožna pot med vinogradi.", difficulty: "", duration: "" }],
    gpx: [{ filename: "sladka.gpx", target: "p1", activity: "hiking", reason: "Podstran." }],
  }, [], {}, new Set(), ["sladka.gpx"]);
  assert.deepEqual(plan.newPlaces, [], "no duplicate entry");
  assert.deepEqual(plan.gpx.map((row) => row.itemId), [empty!.id], "GPX goes to the existing entry");
  const saved = await saveHostOnboarding(fixture.tenantId, fixture.hostUserId, opened!.round.revision, plan.patch, opened!.canonicalRevision);
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const ready = await currentHostOnboarding(fixture.tenantId, fixture.hostUserId);
  assert.equal(ready!.round.draftData.canonicalItems!.find((row) => row.id === empty!.id)?.body, "<p>Krožna pot med vinogradi.</p>");
  const submitted = await submitHostOnboarding(
    fixture.tenantId, fixture.hostUserId, ready!.round.round, ready!.round.revision,
    ready!.round.draftData, ready!.canonicalRevision,
  );
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  const transfer = await transferHostOnboarding(fixture.tenantId, ready!.round.id, {
    search: async () => [], route: async () => ({ distanceMeters: 0, durationMinutes: 0 }),
  });
  assert.equal(transfer.ok, true, JSON.stringify(transfer));
  const [row] = await db.select().from(itemsTable).where(eq(itemsTable.id, empty!.id));
  assert.equal(row!.title, "Sladka pot");
  assert.equal(row!.body, "<p>Krožna pot med vinogradi.</p>");
});
