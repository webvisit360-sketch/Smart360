import { Router, type IRouter } from "express";
import { and, eq, isNull, or } from "drizzle-orm";
import { categoriesTable, db, itemsTable, sectionsTable, tenantsTable } from "@workspace/db";
import { requireAdmin } from "../lib/adminAuth";
import { logChange } from "../lib/changelog";
import { eventDateFromText } from "../lib/eventDatesFromText";
import { validateEventSchedule } from "../lib/eventSchedule";
import { htmlToParagraphs } from "../lib/hostOnboardingImport";

/**
 * »Datumi iz opisov« (owner, Dec 2026; operator only): events without a date
 * never appear in the guest Programme. This agent reads each undated event's
 * own title and description and proposes a date (or period) from what the
 * text explicitly states. Preview first; confirm writes only the confirmed
 * rows that are still undated, recomputed server-side (the client never
 * supplies dates). Guests see the result after Objava.
 */

const router: IRouter = Router();
router.use("/admin", requireAdmin);

type Proposal = {
  itemId: string;
  title: string;
  excerpt: string;
  label: string | null;
  evidence: string | null;
  reason: string | null;
};

async function undatedEvents(tenantId: string) {
  return db.select({ id: itemsTable.id, title: itemsTable.title, body: itemsTable.body })
    .from(itemsTable)
    .innerJoin(categoriesTable, eq(itemsTable.categoryId, categoriesTable.id))
    .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
    .where(and(
      eq(sectionsTable.tenantId, tenantId),
      or(eq(categoriesTable.key, "events"), eq(categoriesTable.layout, "events")),
      isNull(itemsTable.deletedAt), isNull(categoriesTable.deletedAt), isNull(sectionsTable.deletedAt),
      isNull(itemsTable.eventStart), isNull(itemsTable.eventSchedule),
    ))
    .orderBy(itemsTable.position);
}

function propose(row: { id: string; title: string | null; body: string | null }) {
  const text = htmlToParagraphs(row.body);
  // Description first (it states the dates); the title only as a fallback.
  const result = eventDateFromText(text) ?? eventDateFromText(row.title ?? "");
  const proposal: Proposal = {
    itemId: row.id,
    title: row.title ?? "",
    excerpt: text.slice(0, 200),
    label: result?.label ?? null,
    evidence: result?.evidence ?? null,
    reason: result ? null : "Opis ne navaja datuma (npr. »17. 12. 2026« ali »Od 2. 12. 2026 do 31. 12. 2026«).",
  };
  return { proposal, result };
}

router.post("/admin/tenants/:id/events/dates-from-text", async (req, res): Promise<void> => {
  const tenantId = String(req.params["id"]);
  const [tenant] = await db.select({ id: tenantsTable.id }).from(tenantsTable).where(eq(tenantsTable.id, tenantId));
  if (!tenant) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const rows = await undatedEvents(tenantId);
  res.json({ proposals: rows.map((row) => propose(row).proposal) });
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
  const rows = (await undatedEvents(tenantId)).filter((row) => wanted.has(row.id));
  const updates: Array<{ id: string; values: Partial<typeof itemsTable.$inferInsert> }> = [];
  for (const row of rows) {
    const { result } = propose(row);
    if (!result) continue;
    if (result.kind === "eventStart") {
      updates.push({ id: row.id, values: { eventStart: result.eventStart } });
    } else {
      const checked = validateEventSchedule(result.schedule);
      if (checked.success && checked.data) updates.push({ id: row.id, values: { eventSchedule: checked.data } });
    }
  }
  if (updates.length) {
    await db.transaction(async (tx) => {
      for (const update of updates) {
        // Still undated at write time: never overwrite a date set meanwhile.
        await tx.update(itemsTable).set(update.values).where(and(
          eq(itemsTable.id, update.id), isNull(itemsTable.eventStart), isNull(itemsTable.eventSchedule),
        ));
      }
      await tx.update(tenantsTable).set({ hasUnpublishedChanges: true }).where(eq(tenantsTable.id, tenantId));
    });
    await logChange({
      tenantId,
      tenantName: tenant.name,
      action: "update",
      entity: "item",
      summary: `Datumi dogodkov dopolnjeni iz opisov (${updates.length})`,
    });
  }
  const remaining = (await undatedEvents(tenantId)).filter((row) => inArrayIds(row.id, updates));
  res.json({ updated: updates.length - remaining.length, skipped: itemIds.length - (updates.length - remaining.length) });
});

function inArrayIds(id: string, updates: Array<{ id: string }>): boolean {
  return updates.some((update) => update.id === id);
}

export default router;
