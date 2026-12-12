import { Router, type IRouter } from "express";
import { and, eq, isNull, or, sql } from "drizzle-orm";
import { categoriesTable, db, itemsTable, sectionsTable, tenantsTable, type EventSchedule } from "@workspace/db";
import { requireAdmin } from "../lib/adminAuth";
import { logChange } from "../lib/changelog";
import { readEventDate, type EventDateResult } from "../lib/eventDatesFromText";
import { validateEventSchedule } from "../lib/eventSchedule";
import { htmlToParagraphs } from "../lib/hostOnboardingImport";

/**
 * »Datumi iz opisov« (owner, Dec 2026; operator only): events without a date
 * never appear in the guest Programme, and imported dates can disagree with
 * the description. The owner decided the description (website text) is
 * authoritative for dates and times. This agent reads each event's own
 * description and proposes (a) a date for undated events and (b) a
 * correction where a dated event's stored date/time differs from what the
 * description explicitly states. Preview first; confirm writes only the
 * confirmed rows whose stored value is still the one previewed, recomputed
 * server-side (the client never supplies dates). Guests see it after Objava.
 */

const router: IRouter = Router();
router.use("/admin", requireAdmin);

type Proposal = {
  itemId: string;
  title: string;
  excerpt: string;
  kind: "missing" | "correction";
  current: string | null;
  label: string | null;
  evidence: string | null;
  reason: string | null;
};

type EventRow = { id: string; title: string | null; body: string | null; eventStart: string | null; eventSchedule: EventSchedule | null };

async function tenantEvents(tenantId: string): Promise<EventRow[]> {
  return db.select({
    id: itemsTable.id, title: itemsTable.title, body: itemsTable.body,
    eventStart: itemsTable.eventStart, eventSchedule: itemsTable.eventSchedule,
  })
    .from(itemsTable)
    .innerJoin(categoriesTable, eq(itemsTable.categoryId, categoriesTable.id))
    .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
    .where(and(
      eq(sectionsTable.tenantId, tenantId),
      or(eq(categoriesTable.key, "events"), eq(categoriesTable.layout, "events")),
      isNull(itemsTable.deletedAt), isNull(categoriesTable.deletedAt), isNull(sectionsTable.deletedAt),
    ))
    .orderBy(itemsTable.position);
}

const human = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return `${d}. ${m}. ${y}`;
};

/** Stored value in the same words the proposal uses. */
export function storedLabel(row: Pick<EventRow, "eventStart" | "eventSchedule">): string | null {
  const s = row.eventSchedule;
  if (s) {
    const time = s.timeFrom ? `, ${s.timeFrom}–${s.timeTo}` : ", ves dan";
    if (s.type === "once" && s.date) return `${human(s.date)}${time}`;
    const days = s.days?.length === 7 ? "vsak dan" : `dnevi ${s.days?.join(", ")}`;
    const bounds = s.validFrom && s.validTo ? ` ${human(s.validFrom)} – ${human(s.validTo)}` : "";
    return `${days}${bounds}${time}`;
  }
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(row.eventStart ?? "");
  return m ? `${human(m[1]!)} ob ${m[2]}` : row.eventStart;
}

/** True when the stored value already says what the description says.
 * A stored start on the same date (and same start time, if the text names
 * one) is consistent: the text only adds an end or nothing. */
export function storedMatches(row: Pick<EventRow, "eventStart" | "eventSchedule">, result: EventDateResult): boolean {
  const s = row.eventSchedule;
  const start = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(row.eventStart ?? "");
  if (result.kind === "eventStart") {
    const [date, time] = [result.eventStart.slice(0, 10), result.eventStart.slice(11, 16)];
    if (s) return s.type === "once" && s.date === date && s.timeFrom === time;
    return !!start && start[1] === date && start[2] === time;
  }
  const r = result.schedule;
  if (s) {
    return s.type === r.type && (s.date ?? null) === (r.date ?? null) && (s.validFrom ?? null) === (r.validFrom ?? null) &&
      (s.validTo ?? null) === (r.validTo ?? null) && s.timeFrom === r.timeFrom && s.timeTo === r.timeTo &&
      JSON.stringify(s.days ?? null) === JSON.stringify(r.days ?? null);
  }
  if (r.type !== "once" || !start) return false;
  return start[1] === r.date && (!r.timeFrom || start[2] === r.timeFrom);
}

function propose(row: EventRow): { proposal: Proposal; result: EventDateResult | null } | null {
  const text = htmlToParagraphs(row.body);
  const dated = !!(row.eventStart || row.eventSchedule);
  // Description first (it states the dates); the title only as a fallback for undated rows.
  let reading = readEventDate(text);
  if (!reading.result && !dated) {
    const fromTitle = readEventDate(row.title ?? "");
    if (fromTitle.result) reading = fromTitle;
  }
  const base = { itemId: row.id, title: row.title ?? "", excerpt: text.slice(0, 200) };
  if (!dated) {
    const r = reading.result;
    return { result: r, proposal: { ...base, kind: "missing", current: null, label: r?.label ?? null, evidence: r?.evidence ?? null, reason: r ? null : reading.reason } };
  }
  // Dated rows are listed only when the description clearly states something different.
  if (!reading.result || storedMatches(row, reading.result)) return null;
  const r = reading.result;
  return { result: r, proposal: { ...base, kind: "correction", current: storedLabel(row), label: r.label, evidence: r.evidence, reason: null } };
}

router.post("/admin/tenants/:id/events/dates-from-text", async (req, res): Promise<void> => {
  const tenantId = String(req.params["id"]);
  const [tenant] = await db.select({ id: tenantsTable.id }).from(tenantsTable).where(eq(tenantsTable.id, tenantId));
  if (!tenant) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const proposals = (await tenantEvents(tenantId)).map(propose).filter((row) => row !== null).map((row) => row.proposal);
  res.json({ proposals });
});

router.post("/admin/tenants/:id/events/dates-from-text/confirm", async (req, res): Promise<void> => {
  const tenantId = String(req.params["id"]);
  const itemIds = (req.body ?? {}).itemIds;
  if (!Array.isArray(itemIds) || !itemIds.length || itemIds.length > 500 || itemIds.some((id) => typeof id !== "string")) {
    res.status(400).json({ error: "Izberite vsaj en dogodek." });
    return;
  }
  const [tenant] = await db.select({ id: tenantsTable.id, name: tenantsTable.name }).from(tenantsTable).where(eq(tenantsTable.id, tenantId));
  if (!tenant) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const wanted = new Set(itemIds as string[]);
  const rows = (await tenantEvents(tenantId)).filter((row) => wanted.has(row.id));
  const updates: Array<{ row: EventRow; values: { eventStart: string | null; eventSchedule: EventSchedule | null } }> = [];
  for (const row of rows) {
    const result = propose(row)?.result;
    if (!result) continue;
    if (result.kind === "eventStart") {
      updates.push({ row, values: { eventStart: result.eventStart, eventSchedule: null } });
    } else {
      // Keep the host's place/age/camp details on a corrected schedule.
      const extras: Partial<EventSchedule> = {};
      for (const key of ["locationText", "ageText", "inCamp"] as const) {
        if (row.eventSchedule && row.eventSchedule[key] !== undefined) (extras as any)[key] = row.eventSchedule[key];
      }
      const checked = validateEventSchedule({ ...result.schedule, ...extras });
      if (checked.success && checked.data) updates.push({ row, values: { eventStart: row.eventSchedule ? null : row.eventStart, eventSchedule: checked.data } });
    }
  }
  let updated = 0;
  if (updates.length) {
    await db.transaction(async (tx) => {
      for (const { row, values } of updates) {
        // Write only if the stored value is still the one we read: never
        // overwrite a date changed meanwhile.
        const written = await tx.update(itemsTable).set(values).where(and(
          eq(itemsTable.id, row.id),
          row.eventStart === null ? isNull(itemsTable.eventStart) : eq(itemsTable.eventStart, row.eventStart),
          row.eventSchedule === null
            ? isNull(itemsTable.eventSchedule)
            : sql`${itemsTable.eventSchedule} = ${JSON.stringify(row.eventSchedule)}::jsonb`,
        )).returning({ id: itemsTable.id });
        updated += written.length;
      }
      if (updated) await tx.update(tenantsTable).set({ hasUnpublishedChanges: true }).where(eq(tenantsTable.id, tenantId));
    });
    if (updated) {
      await logChange({
        tenantId,
        tenantName: tenant.name,
        action: "update",
        entity: "item",
        summary: `Datumi dogodkov dopolnjeni/popravljeni iz opisov (${updated})`,
      });
    }
  }
  res.json({ updated, skipped: itemIds.length - updated });
});

export default router;
