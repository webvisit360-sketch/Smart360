import assert from "node:assert/strict";
import crypto from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import {
  adminSessionsTable,
  categoriesTable,
  db,
  hostImportLessonsTable,
  hostImportPlacementsTable,
  hostMembershipsTable,
  hostOnboardingRoundsTable,
  itemsTable,
  sectionsTable,
} from "@workspace/db";
import app from "../app";
import { ensureRowLevelSecurity } from "../lib/rls";
import { currentHostOnboarding, submitHostOnboarding } from "../lib/hostOnboarding";
import { transferHostOnboarding } from "../lib/hostOnboardingTransfer";
import { _setHostImportModelOverride, type HostImportModelOutput } from "../lib/hostOnboardingImport";
import { _setHostOnboardingDeliveryOverride } from "../lib/hostOnboardingEmail";
import { learnFromItemMove } from "../lib/hostImportLessons";
import {
  cleanupCanonicalOnboardingFixture,
  createCanonicalOnboardingFixture,
} from "./helpers/canonicalOnboardingFixture";

const sha256 = (value: string) => crypto.createHash("sha256").update(value).digest("hex");

test("import agent learns placements and proposes categories without changing content", async (context) => {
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
    tokenHash: sha256(ownerToken),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  }).returning({ id: adminSessionsTable.id });
  const owner = `__Host-s360_admin=${ownerToken}`;
  const json = { cookie: owner, "content-type": "application/json" };
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  _setHostOnboardingDeliveryOverride(async () => ({ ok: true, providerMessageId: "learning-test" }));
  const subject = `${fixture.marker} termalno kopališče`;
  const lessonIds: string[] = [];
  let prompt = "";
  _setHostImportModelOverride(async ({ user }) => {
    prompt = user;
    const content: HostImportModelOutput = {
      fields: {
        accommodationName: "", address: "", guestPhone: "", guestEmail: "", website: "",
        checkInFrom: "", checkOutUntil: "", wifiName: "", wifiPassword: "", houseRulesParking: "",
      },
      contacts: [], offers: [], events: [], recommendations: [], entryTexts: [], newEntries: [],
      newPlaces: [
        { ref: "p1", categoryKey: "shops", title: "Tržnica Ljutomer", body: "Ob sobotah.\n\nDomači sir.", difficulty: "", duration: "1 h" },
        { ref: "p2", categoryKey: "shops", title: "Tržnica Murska Sobota", body: "Vsak dan.", difficulty: "", duration: "" },
      ],
      images: [], gpx: [], unplaced: [],
      categoryProposals: [
        { name: "Tržnice", besideCategory: "shops", reason: "Dve tržnici tvorita svojo vrsto.", refs: ["p1", "p2", "p9"] },
        // A near-duplicate of an existing label is never proposed.
        { name: "Trgovine", besideCategory: "shops", reason: "x", refs: ["p1"] },
      ],
    };
    return { content, inputTokens: 10, outputTokens: 10, costUsd: 0 };
  });
  context.after(async () => {
    _setHostImportModelOverride(null);
    _setHostOnboardingDeliveryOverride(null);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.delete(adminSessionsTable).where(eq(adminSessionsTable.id, session!.id));
    await db.delete(hostImportLessonsTable).where(eq(hostImportLessonsTable.tenantId, fixture.tenantId));
    if (lessonIds.length) await db.delete(hostImportLessonsTable).where(inArray(hostImportLessonsTable.id, lessonIds));
    await db.delete(hostImportPlacementsTable).where(eq(hostImportPlacementsTable.tenantId, fixture.tenantId));
    await cleanupCanonicalOnboardingFixture(fixture);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const api = `http://127.0.0.1:${address.port}/api/admin`;
  const form = `${api}/tenants/${fixture.tenantId}/host/onboarding/form`;
  const opened = await fetch(`${api}/tenants/${fixture.tenantId}/host/onboarding/open`, { method: "POST", headers: json, body: "{}" });
  assert.equal(opened.status, 201, await opened.clone().text());

  // Lessons API is operator-only; an operator-taught rule reaches the prompt.
  assert.equal((await fetch(`${form}/import/lessons`)).status, 401);
  const badLesson = await fetch(`${form}/import/lessons`, {
    method: "POST", headers: json, body: JSON.stringify({ subject: "x", sectionKey: "nowhere", categoryLabel: "y" }),
  });
  assert.equal(badLesson.status, 400);
  const taught = await fetch(`${form}/import/lessons`, {
    method: "POST", headers: json,
    body: JSON.stringify({ subject, sectionKey: "explore", categoryLabel: "Wellness", note: "" }),
  });
  assert.equal(taught.status, 200, await taught.clone().text());
  const { lesson } = await taught.json() as { lesson: { id: string; source: string } };
  lessonIds.push(lesson.id);
  assert.equal(lesson.source, "operator");
  // Teaching the same subject again replaces the old rule (no contradictions).
  const retaught = await fetch(`${form}/import/lessons`, {
    method: "POST", headers: json,
    body: JSON.stringify({ subject: subject.toUpperCase(), sectionKey: "explore", categoryLabel: "Terme" }),
  });
  const { lesson: replaced } = await retaught.json() as { lesson: { id: string } };
  lessonIds.push(replaced.id);
  const listed = await (await fetch(`${form}/import/lessons`, { headers: { cookie: owner } })).json() as {
    lessons: Array<{ id: string; subject: string; categoryLabel: string }>;
  };
  const mine = listed.lessons.filter((row) => row.subject.toLocaleLowerCase("sl") === subject.toLocaleLowerCase("sl"));
  assert.deepEqual(mine.map((row) => row.categoryLabel), ["Terme"]);

  const body = new FormData();
  body.append("text", "Tržnice v okolici.");
  const imported = await fetch(`${form}/import`, { method: "POST", headers: { cookie: owner }, body });
  assert.equal(imported.status, 200, await imported.clone().text());
  const lessonsInPrompt = JSON.parse(/<lessons>\n([\s\S]*?)\n<\/lessons>/.exec(prompt)![1]!) as Array<{ subject: string; category: string }>;
  assert.ok(lessonsInPrompt.some((row) => row.category === "Terme" && row.subject === subject.toUpperCase()));
  const report = await imported.json() as {
    categoryProposals: Array<{ name: string; besideCategoryId: string; sectionKey: string; entries: Array<{ id: string; title: string }> }>;
  };
  assert.equal(report.categoryProposals.length, 1, "duplicate-label proposal dropped");
  const proposal = report.categoryProposals[0]!;
  assert.equal(proposal.name, "Tržnice");
  assert.equal(proposal.sectionKey, "services");
  assert.deepEqual(proposal.entries.map((row) => row.title).sort(), ["Tržnica Ljutomer", "Tržnica Murska Sobota"]);

  // Every new place is remembered with its original placement.
  const placements = await db.select().from(hostImportPlacementsTable)
    .where(eq(hostImportPlacementsTable.tenantId, fixture.tenantId));
  assert.deepEqual(placements.map((row) => row.categoryKey).sort(), ["shops", "shops"]);

  const before = (await currentHostOnboarding(fixture.tenantId, null))!.round.draftData;
  const beforeRows = new Map(before.canonicalItems!.map((row) => [row.id, row]));

  // Accepting is operator-only and only moves; content stays byte-identical.
  const hostless = await fetch(`${form}/import/category-proposal`, { method: "POST", body: "{}" });
  assert.equal(hostless.status, 401);
  const accepted = await fetch(`${form}/import/category-proposal`, {
    method: "POST", headers: json,
    body: JSON.stringify({ name: proposal.name, besideCategoryId: proposal.besideCategoryId, itemIds: proposal.entries.map((row) => row.id), reason: "test" }),
  });
  assert.equal(accepted.status, 200, await accepted.clone().text());
  const result = await accepted.json() as { categoryId: string; created: boolean; moved: Array<{ id: string }> };
  assert.equal(result.created, true);
  assert.equal(result.moved.length, 2);
  const view = (await currentHostOnboarding(fixture.tenantId, null))!;
  const after = view.round.draftData;
  const staged = view.categories.find((row) => row.label === "Tržnice");
  assert.ok(staged?.key.startsWith("host-custom-"), "staged category listed in the form");
  for (const { id } of proposal.entries) {
    const row = after.canonicalItems!.find((entry) => entry.id === id)!;
    const prior = beforeRows.get(id)!;
    assert.equal(row.categoryId, result.categoryId);
    assert.equal(row.categoryKey, staged!.key);
    const { categoryId: _a, categoryKey: _b, ...rest } = row;
    const { categoryId: _c, categoryKey: _d, ...priorRest } = prior;
    assert.deepEqual(rest, priorRest, "only the category changes");
    assert.equal(after.recommendations.find((rec) => rec.id === id)?.categoryId, staged!.key);
    assert.equal(after.recommendations.find((rec) => rec.id === id)?.name, before.recommendations.find((rec) => rec.id === id)?.name);
  }
  const [proposalLesson] = await db.select().from(hostImportLessonsTable).where(and(
    eq(hostImportLessonsTable.tenantId, fixture.tenantId), eq(hostImportLessonsTable.source, "proposal"),
  ));
  assert.equal(proposalLesson?.categoryLabel, "Tržnice");
  assert.equal((await db.select().from(itemsTable).where(eq(itemsTable.id, proposal.entries[0]!.id))).length, 0, "guide untouched");

  // The transfer creates the category in Okolica/services with the moved places.
  const submitted = await submitHostOnboarding(
    fixture.tenantId, null, view.round.round, view.round.revision, view.round.draftData, view.canonicalRevision,
  );
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  const transfer = await transferHostOnboarding(fixture.tenantId, view.round.id);
  assert.equal(transfer.ok, true, JSON.stringify(transfer));
  const [guideCategory] = await db.select({ id: categoriesTable.id, label: categoriesTable.label, sectionKey: sectionsTable.key, exploreGroup: categoriesTable.exploreGroup, layout: categoriesTable.layout })
    .from(categoriesTable).innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
    .where(eq(categoriesTable.id, result.categoryId));
  assert.equal(guideCategory?.label, "Tržnice");
  assert.equal(guideCategory?.sectionKey, "services");
  assert.equal(guideCategory?.layout, "cards");
  const [shops] = await db.select({ exploreGroup: categoriesTable.exploreGroup }).from(categoriesTable)
    .where(eq(categoriesTable.id, proposal.besideCategoryId));
  assert.equal(guideCategory?.exploreGroup, shops?.exploreGroup, "group inherited from the neighbour");
  const guidePlaces = await db.select().from(itemsTable).where(inArray(itemsTable.id, proposal.entries.map((row) => row.id)));
  assert.equal(guidePlaces.length, 2);
  assert.ok(guidePlaces.every((row) => row.categoryId === result.categoryId));
  assert.equal(guidePlaces.find((row) => row.title === "Tržnica Ljutomer")?.body, beforeRows.get(proposal.entries.find((row) => row.title === "Tržnica Ljutomer")!.id)!.body);

  // An operator move of an imported entry becomes a correction lesson.
  const movedId = guidePlaces[0]!.id;
  const correction = await learnFromItemMove(movedId, proposal.besideCategoryId);
  assert.ok(correction);
  assert.equal(correction.source, "correction");
  assert.equal(correction.fromCategoryLabel, "Tržnice");
  assert.equal(correction.subject, guidePlaces[0]!.title);
  assert.equal(await learnFromItemMove(movedId, proposal.besideCategoryId), null, "no lesson when nothing changed");

  // »Pozabi« removes a lesson.
  const forgot = await fetch(`${form}/import/lessons/${replaced.id}`, { method: "DELETE", headers: { cookie: owner } });
  assert.equal(forgot.status, 200);
  assert.equal((await fetch(`${form}/import/lessons/${replaced.id}`, { method: "DELETE", headers: { cookie: owner } })).status, 404);
});
