import assert from "node:assert/strict";
import test from "node:test";
import { eq, inArray } from "drizzle-orm";
import { db, itemsTable, tenantsTable } from "@workspace/db";
import { applyNindriEventTimesCorrection, runNindriEventTimesCorrectionAtStartup } from "../lib/nindriEventTimesCorrection";
import { cleanupCanonicalOnboardingFixture, createCanonicalOnboardingFixture } from "./helpers/canonicalOnboardingFixture";

test("Nindri event time correction updates only rows still in the inspected state", async (context) => {
  assert.notEqual(process.env.NODE_ENV, "production");
  if (!process.env.DATABASE_URL) {
    context.skip("development database is unavailable");
    return;
  }
  const fixture = await createCanonicalOnboardingFixture();
  const events = fixture.categoryIds["events"]!;
  const rows = await db.insert(itemsTable).values([
    { categoryId: events, title: "Tržnica", body: "<p>V razporedu je naveden čas od 09:00 do 13:00.</p>", eventStart: "2026-12-31T09:00:00",
      eventSchedule: { type: "once", date: "2026-12-31", timeFrom: "09:00", timeTo: "02:00" }, position: 1 },
    { categoryId: events, title: "Silvestrovanje", body: "<p>Do 02:00.</p>", eventStart: "2026-12-31T22:00:00", position: 2 },
    // Edited since inspection: must be skipped.
    { categoryId: events, title: "Pohod", body: "<p>Do 12:30.</p>", eventStart: "2026-12-26T10:00:00", position: 3 },
  ]).returning({ id: itemsTable.id });
  context.after(async () => {
    await db.delete(itemsTable).where(inArray(itemsTable.id, rows.map((r) => r.id)));
    await cleanupCanonicalOnboardingFixture(fixture);
  });
  await db.update(tenantsTable).set({ hasUnpublishedChanges: false }).where(eq(tenantsTable.id, fixture.tenantId));
  const fixes = [
    { id: rows[0]!.id, title: "Tržnica", schedule: { type: "once" as const, date: "2026-12-31", timeFrom: "09:00", timeTo: "12:00" },
      expect: { eventStart: "2026-12-31T09:00:00", scheduleTimeTo: "02:00", bodyPrefix: "<p>V razporedu je naveden čas" }, body: "<p>Nov.</p>" },
    { id: rows[1]!.id, title: "Silvestrovanje", schedule: { type: "once" as const, date: "2026-12-31", timeFrom: "22:00", timeTo: "02:00" },
      expect: { eventStart: "2026-12-31T22:00:00", scheduleTimeTo: null } },
    { id: rows[2]!.id, title: "Pohod", schedule: { type: "once" as const, date: "2026-12-26", timeFrom: "09:30", timeTo: "12:30" },
      expect: { eventStart: "2026-12-26T09:30:00", scheduleTimeTo: null } },
  ];
  // Another tenant's slug never matches.
  assert.deepEqual((await applyNindriEventTimesCorrection(fixes, "no-such-tenant")).map((r) => r.outcome), ["skipped", "skipped", "skipped"]);
  assert.deepEqual((await applyNindriEventTimesCorrection(fixes, fixture.tenantSlug)).map((r) => r.outcome), ["updated", "updated", "skipped"]);
  const after = new Map((await db.select().from(itemsTable).where(inArray(itemsTable.id, rows.map((r) => r.id)))).map((r) => [r.id, r]));
  assert.deepEqual(after.get(rows[0]!.id)!.eventSchedule, fixes[0]!.schedule);
  assert.equal(after.get(rows[0]!.id)!.body, "<p>Nov.</p>");
  assert.deepEqual(after.get(rows[1]!.id)!.eventSchedule, fixes[1]!.schedule);
  assert.equal(after.get(rows[1]!.id)!.body, "<p>Do 02:00.</p>");
  assert.equal(after.get(rows[2]!.id)!.eventSchedule, null);
  const [tenant] = await db.select({ dirty: tenantsTable.hasUnpublishedChanges }).from(tenantsTable).where(eq(tenantsTable.id, fixture.tenantId));
  assert.equal(tenant!.dirty, true);
  // Second run is a no-op.
  assert.deepEqual((await applyNindriEventTimesCorrection(fixes, fixture.tenantSlug)).map((r) => r.outcome), ["skipped", "skipped", "skipped"]);
  // Startup hook never runs outside production.
  await runNindriEventTimesCorrectionAtStartup({ nodeEnv: "development" });
});
