import {
  categoriesTable,
  db,
  hostImportLessonsTable,
  hostImportPlacementsTable,
  sectionsTable,
  type HostImportLesson,
} from "@workspace/db";
import { and, desc, eq, inArray } from "drizzle-orm";

/**
 * Import agent experience. Lessons only steer where material is placed
 * (category / subpage) and which new categories to propose; they never carry
 * or change texts, photos or other data. Shared by every guide; operator-only.
 */
export const LESSON_PROMPT_LIMIT = 80;
const SUBJECT_MAX = 200;
const NOTE_MAX = 300;

const norm = (value: string) => value.normalize("NFKC").replace(/\s+/g, " ").trim().toLocaleLowerCase("sl");

export type PlacementRecord = {
  itemId: string;
  tenantId: string;
  title: string;
  sectionKey: string;
  categoryKey: string;
  categoryLabel: string;
};

/** Remembers where the import put each new place; a later operator move is a correction. */
export async function recordImportPlacements(rows: PlacementRecord[]): Promise<void> {
  for (const row of rows) {
    await db.insert(hostImportPlacementsTable).values(row).onConflictDoUpdate({
      target: hostImportPlacementsTable.itemId,
      set: { title: row.title, sectionKey: row.sectionKey, categoryKey: row.categoryKey, categoryLabel: row.categoryLabel },
    });
  }
}

/** An accepted proposal moved these entries: their placement now is the new category. */
export async function movePlacements(itemIds: string[], target: { sectionKey: string; categoryKey: string; categoryLabel: string }): Promise<void> {
  if (!itemIds.length) return;
  await db.update(hostImportPlacementsTable).set(target)
    .where(inArray(hostImportPlacementsTable.itemId, itemIds));
}

/**
 * One lesson per subject and kind: a newer correction replaces an older one,
 * so the agent never receives two contradicting rules for the same thing.
 */
export async function addImportLesson(input: {
  kind: "placement" | "category" | "rule";
  subject: string;
  sectionKey: string;
  categoryKey: string | null;
  categoryLabel: string;
  fromCategoryLabel?: string | null;
  note?: string | null;
  source: "correction" | "operator" | "proposal";
  tenantId: string | null;
}): Promise<HostImportLesson | null> {
  const subject = input.subject.replace(/\s+/g, " ").trim().slice(0, SUBJECT_MAX);
  const categoryLabel = input.categoryLabel.replace(/\s+/g, " ").trim().slice(0, 80);
  if (!subject || !categoryLabel) return null;
  return db.transaction(async (tx) => {
    const same = await tx.select({ id: hostImportLessonsTable.id, subject: hostImportLessonsTable.subject })
      .from(hostImportLessonsTable).where(eq(hostImportLessonsTable.kind, input.kind));
    const stale = same.filter((row) => norm(row.subject) === norm(subject)).map((row) => row.id);
    if (stale.length) await tx.delete(hostImportLessonsTable).where(inArray(hostImportLessonsTable.id, stale));
    const [created] = await tx.insert(hostImportLessonsTable).values({
      kind: input.kind,
      subject,
      sectionKey: input.sectionKey,
      categoryKey: input.categoryKey,
      categoryLabel,
      fromCategoryLabel: input.fromCategoryLabel ?? null,
      note: input.note?.replace(/\s+/g, " ").trim().slice(0, NOTE_MAX) || null,
      source: input.source,
      tenantId: input.tenantId,
    }).returning();
    return created ?? null;
  });
}

/**
 * Operator moved a guide entry to another category. When the import placed
 * that entry, the move is a correction the agent learns from. Never throws
 * into the caller: learning must not break an ordinary edit.
 */
export async function learnFromItemMove(itemId: string, categoryId: string): Promise<HostImportLesson | null> {
  const [placement] = await db.select().from(hostImportPlacementsTable)
    .where(eq(hostImportPlacementsTable.itemId, itemId)).limit(1);
  if (!placement) return null;
  const [target] = await db.select({
    id: categoriesTable.id, key: categoriesTable.key, label: categoriesTable.label, sectionKey: sectionsTable.key,
  }).from(categoriesTable)
    .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
    .where(and(eq(categoriesTable.id, categoryId), eq(sectionsTable.tenantId, placement.tenantId))).limit(1);
  if (!target) return null;
  const targetKey = target.key ?? target.id;
  if (targetKey === placement.categoryKey) return null;
  const lesson = await addImportLesson({
    kind: "placement",
    subject: placement.title,
    sectionKey: target.sectionKey,
    categoryKey: target.key,
    categoryLabel: target.label,
    fromCategoryLabel: placement.categoryLabel,
    source: "correction",
    tenantId: placement.tenantId,
  });
  await db.update(hostImportPlacementsTable)
    .set({ sectionKey: target.sectionKey, categoryKey: targetKey, categoryLabel: target.label })
    .where(eq(hostImportPlacementsTable.itemId, itemId));
  return lesson;
}

export function listImportLessons(limit = 200): Promise<HostImportLesson[]> {
  return db.select().from(hostImportLessonsTable)
    .orderBy(desc(hostImportLessonsTable.createdAt)).limit(limit);
}

/** Operator language rules must not disappear behind recent placement corrections. */
export async function listCommandLessons() {
  const [rules, recent] = await Promise.all([
    db.select().from(hostImportLessonsTable).where(eq(hostImportLessonsTable.kind,"rule"))
      .orderBy(desc(hostImportLessonsTable.createdAt)),
    listImportLessons(),
  ]);
  return [...rules, ...recent.filter(row => row.kind !== "rule")];
}

export async function deleteImportLesson(id: string): Promise<boolean> {
  const rows = await db.delete(hostImportLessonsTable)
    .where(eq(hostImportLessonsTable.id, id)).returning({ id: hostImportLessonsTable.id });
  return rows.length > 0;
}

/** Compact, newest-first lines for the model prompt. */
export function lessonsForPrompt(lessons: HostImportLesson[]) {
  return lessons.slice(0, LESSON_PROMPT_LIMIT).map((row) => ({
    kind: row.kind,
    subject: row.subject,
    section: row.sectionKey,
    categoryKey: row.categoryKey ?? "",
    category: row.categoryLabel,
    ...(row.fromCategoryLabel ? { notIn: row.fromCategoryLabel } : {}),
    ...(row.note ? { note: row.note } : {}),
  }));
}

export function lessonDto(row: HostImportLesson) {
  return {
    id: row.id,
    kind: row.kind,
    subject: row.subject,
    sectionKey: row.sectionKey,
    categoryLabel: row.categoryLabel,
    fromCategoryLabel: row.fromCategoryLabel,
    note: row.note,
    source: row.source,
    createdAt: row.createdAt.toISOString(),
  };
}
