import { and, eq, isNull, sql } from "drizzle-orm";
import { db, itemsTable, tenantsTable } from "@workspace/db";
import { logger } from "./logger";

/**
 * One-deploy, production-only correction of Nindri Indri event times
 * (owner-approved 13. 12. 2026, exact SQL shown and confirmed in chat).
 * Each row changes only while it still has exactly the inspected state, so
 * later operator edits are never overwritten. Changes land in the draft;
 * guests see them after Objavi. Remove this hook and file after production
 * verification.
 */

type Fix = {
  id: string;
  title: string;
  schedule: { type: "once"; date: string; timeFrom: string; timeTo: string };
  /** Expected current state. */
  expect: { eventStart: string; scheduleTimeTo: string | null; bodyPrefix?: string };
  body?: string;
};

export const NINDRI_TENANT_SLUG = "nindri-indri";

export const NINDRI_EVENT_FIXES: Fix[] = [
  {
    id: "0495ada8-6942-4033-a115-2c1af1b0a6ec", title: "Silvestrska tržnica v Moravskih Toplicah",
    schedule: { type: "once", date: "2026-12-31", timeFrom: "09:00", timeTo: "12:00" },
    expect: { eventStart: "2026-12-31T09:00:00", scheduleTimeTo: "02:00", bodyPrefix: "<p>V razporedu je naveden čas" },
    body: "<p>31. 12. 2026 od 09:00 do 12:00. Moravske Toplice.</p><p>Organizator: TIC Moravske Toplice.</p>",
  },
  {
    id: "a4206733-8150-4078-ac93-48ae8ec27300", title: "Silvestrovanje na prostem",
    schedule: { type: "once", date: "2026-12-31", timeFrom: "22:00", timeTo: "02:00" },
    expect: { eventStart: "2026-12-31T22:00:00", scheduleTimeTo: null },
  },
  {
    id: "ae7c529f-c00b-4c65-b072-050754a05014", title: "Čarobni popoldan za družine",
    schedule: { type: "once", date: "2026-12-19", timeFrom: "14:00", timeTo: "18:00" },
    expect: { eventStart: "2026-12-19T14:00:00", scheduleTimeTo: null },
  },
  {
    id: "15e337fd-1feb-48f7-9e35-1e711f5f0ef8", title: "Gin & Bells v Lončarovcih",
    schedule: { type: "once", date: "2026-12-19", timeFrom: "16:00", timeTo: "00:00" },
    expect: { eventStart: "2026-12-19T16:00:00", scheduleTimeTo: null },
  },
  {
    id: "8336003f-b6d1-49f6-bde3-1d219f281049", title: "Štefanov pohod na Vučji Gomili",
    schedule: { type: "once", date: "2026-12-26", timeFrom: "09:30", timeTo: "12:30" },
    expect: { eventStart: "2026-12-26T09:30:00", scheduleTimeTo: null },
  },
];

export type FixOutcome = { title: string; outcome: "updated" | "skipped" };

export async function applyNindriEventTimesCorrection(
  fixes: Fix[] = NINDRI_EVENT_FIXES,
  tenantSlug: string = NINDRI_TENANT_SLUG,
): Promise<FixOutcome[]> {
  return db.transaction(async (tx) => {
    const out: FixOutcome[] = [];
    for (const fix of fixes) {
      const guards = [
        eq(itemsTable.id, fix.id),
        isNull(itemsTable.deletedAt),
        eq(itemsTable.eventStart, fix.expect.eventStart),
        fix.expect.scheduleTimeTo === null
          ? isNull(itemsTable.eventSchedule)
          : sql`${itemsTable.eventSchedule}->>'timeTo' = ${fix.expect.scheduleTimeTo}`,
        // The item must belong to the approved tenant.
        sql`exists (select 1 from categories c join sections s on s.id = c.section_id join tenants t on t.id = s.tenant_id
          where c.id = ${itemsTable.categoryId} and t.slug = ${tenantSlug})`,
      ];
      if (fix.expect.bodyPrefix) guards.push(sql`${itemsTable.body} like ${`${fix.expect.bodyPrefix}%`}`);
      const rows = await tx.update(itemsTable)
        .set({ eventSchedule: fix.schedule, ...(fix.body ? { body: fix.body } : {}) })
        .where(and(...guards))
        .returning({ id: itemsTable.id });
      out.push({ title: fix.title, outcome: rows.length ? "updated" : "skipped" });
    }
    if (out.some((row) => row.outcome === "updated")) {
      await tx.update(tenantsTable).set({ hasUnpublishedChanges: true }).where(eq(tenantsTable.slug, tenantSlug));
    }
    return out;
  });
}

export async function runNindriEventTimesCorrectionAtStartup(
  options: { nodeEnv?: string } = {},
): Promise<void> {
  if ((options.nodeEnv ?? process.env["NODE_ENV"]) !== "production") return;
  try {
    const result = await applyNindriEventTimesCorrection();
    const skipped = result.filter((row) => row.outcome === "skipped");
    if (skipped.length === result.length) return; // already applied or edited since: no-op
    const log = skipped.length ? logger.error.bind(logger) : logger.info.bind(logger);
    log({ result }, "[nindriEventTimes] owner-approved event time correction");
  } catch (err) {
    logger.error({ err }, "[nindriEventTimes] correction failed; startup continues");
  }
}
