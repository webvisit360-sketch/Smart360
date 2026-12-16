import {eventKey,trashPhotos} from "./guideCommandHistory";
import { clearDescription } from "./guideDescriptionCleanup";
import { emptyDescription } from "./itemBodyTranslations";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  categoriesTable, db, itemsTable, mediaTable, sectionsTable, tenantsTable, translationsTable,
} from "@workspace/db";
import { suggestCategoryIcon } from "@workspace/category-icons";
import { logChange } from "./changelog";
import { createCategoryWithTooling } from "./categoryTooling";
import { addImportLesson, recordImportPlacements } from "./hostImportLessons";
import { invalidateMediaUsage } from "./mediaUsage";
import { sanitizeBody, sanitizePlain } from "./sanitizeBody";
import { slugify } from "./slug";
import { planTenantFiles } from "./tenantCopyFiles";
import { readAsset } from "./guideCommandStaging";
import type { Parent, PlanAsset, PreviewOp, StagedPlan } from "./guideCommandPlan";
import { admitTenantUpload, mediaBaseName, storeItemMediaFile } from "../routes/storage";

/**
 * Executes the confirmed operations of one staged guide command plan, in
 * order. Every target is re-checked against the guide at execution time
 * (it may have changed since the preview). Deletions are soft (trash, 30 days
 * restorable). Copies from other guides get their own files. Guests see
 * nothing until the guide is published.
 */

export type OpResult = { index: number; label: string; ok: boolean; message: string | null };

type Target = { tenantId: string; name: string; slug: string; quotaBytes: number };

class OpError extends Error {}

const SECTION_FALLBACK_GROUP: Record<string, string> = { offer: "najem", stay: "vase_bivanje" };

async function activeSectionOf(tenantId: string, sectionId: string) {
  const [row] = await db.select().from(sectionsTable)
    .where(and(eq(sectionsTable.id, sectionId), eq(sectionsTable.tenantId, tenantId), isNull(sectionsTable.deletedAt)));
  return row ?? null;
}

async function activeCategoryOf(tenantId: string, categoryId: string) {
  const [row] = await db.select({ category: categoriesTable, sectionKey: sectionsTable.key }).from(categoriesTable)
    .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
    .where(and(eq(categoriesTable.id, categoryId), eq(sectionsTable.tenantId, tenantId),
      isNull(categoriesTable.deletedAt), isNull(sectionsTable.deletedAt)));
  return row ?? null;
}

async function activeItemOf(tenantId: string, itemId: string) {
  const [row] = await db.select({ item: itemsTable }).from(itemsTable)
    .innerJoin(categoriesTable, eq(itemsTable.categoryId, categoriesTable.id))
    .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
    .where(and(eq(itemsTable.id, itemId), eq(sectionsTable.tenantId, tenantId),
      isNull(itemsTable.deletedAt), isNull(categoriesTable.deletedAt), isNull(sectionsTable.deletedAt)));
  return row?.item ?? null;
}

/** Source rows for copying: any guide, but only live (not trashed) content. */
async function sourceItem(itemId: string) {
  const [row] = await db.select({ item: itemsTable, tenantId: sectionsTable.tenantId }).from(itemsTable)
    .innerJoin(categoriesTable, eq(itemsTable.categoryId, categoriesTable.id))
    .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
    .where(and(eq(itemsTable.id, itemId), isNull(itemsTable.deletedAt), isNull(categoriesTable.deletedAt), isNull(sectionsTable.deletedAt)));
  return row ?? null;
}

async function nextItemPosition(categoryId: string): Promise<number> {
  const [row] = await db.select({ n: sql<number>`coalesce(max(${itemsTable.position}), -1) + 1` })
    .from(itemsTable).where(eq(itemsTable.categoryId, categoryId));
  return Number(row?.n ?? 0);
}

async function uniqueSectionKey(tenantId: string, title: string): Promise<string> {
  const base = slugify(title) || "podstran";
  const rows = await db.select({ key: sectionsTable.key }).from(sectionsTable).where(eq(sectionsTable.tenantId, tenantId));
  const used = new Set(rows.map((r) => r.key));
  // Reserved keys carry fixed behaviour (offer is unique, stay/explore drive navigation).
  for (const reserved of ["offer", "stay", "explore", "services", "events", "home"]) used.add(reserved);
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base}-${i}`)) return `${base}-${i}`;
}

/** Copies the item's translations (all fields, all languages) to a new record. */
async function copyTranslations(model: "item" | "category", fromId: string, toId: string) {
  const rows = await db.select().from(translationsTable)
    .where(and(eq(translationsTable.model, model), eq(translationsTable.recordId, fromId)));
  if (!rows.length) return;
  await db.insert(translationsTable).values(rows.map(({ id: _id, updatedAt: _u, recordId: _r, ...rest }) => ({ ...rest, recordId: toId })))
    .onConflictDoNothing();
}

async function insertMediaRows(itemId: string, rows: Array<Omit<typeof mediaTable.$inferInsert, "itemId" | "position">>) {
  if (!rows.length) return;
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT 1 FROM ${itemsTable} WHERE ${itemsTable.id} = ${itemId} FOR UPDATE`);
    const [last] = await tx.select({ n: sql<number>`coalesce(max(${mediaTable.position}), -1)` })
      .from(mediaTable).where(eq(mediaTable.itemId, itemId));
    let position = Number(last?.n ?? -1);
    await tx.insert(mediaTable).values(rows.map((row) => ({ ...row, itemId, position: ++position })));
  });
}

/**
 * Copies one source item (fields, translations, optionally media and GPX)
 * into a category of the target guide with isolated storage objects.
 */
async function copyItemInto(target: Target, sourceId: string, categoryId: string, withMedia: boolean): Promise<string> {
  const source = await sourceItem(sourceId);
  if (!source) throw new OpError("Izvorni vnos ne obstaja več.");
  const media = withMedia ? await db.select().from(mediaTable)
    .where(eq(mediaTable.itemId, sourceId)).orderBy(asc(mediaTable.position)) : [];
  const { id: _id, categoryId: _c, position: _p, deletedAt: _d, ...fields } = source.item;
  const crossGuide = source.tenantId !== target.tenantId;
  const data = {
    fields: {
      ...fields,
      // Distances belong to the source guide's location; the target computes its own.
      ...(crossGuide ? { distance: null, distanceMeters: null } : {}),
    },
    media: media.map(({ id: _m, itemId: _i, tenantId: _t, position: _q, ...rest }) => rest),
  };
  const files = await planTenantFiles(data, source.tenantId, target.tenantId, target.slug);
  let admission: { release: () => void } | null = null;
  if (files.bytes > 0) {
    const admitted = await admitTenantUpload(target.tenantId, target.quotaBytes, files.bytes);
    if (!admitted.ok) throw new OpError("Prostor za medije tega vodnika je poln.");
    admission = admitted;
  }
  try {
    await files.copy();
    const copied = files.rewrite(data);
    const [item] = await db.insert(itemsTable).values({
      ...copied.fields, categoryId, position: await nextItemPosition(categoryId),
    }).returning({ id: itemsTable.id });
    await insertMediaRows(item!.id, copied.media);
    await copyTranslations("item", sourceId, item!.id);
    return item!.id;
  } catch (error) {
    await files.rollback().catch(() => undefined);
    throw error;
  } finally {
    admission?.release();
    invalidateMediaUsage();
  }
}

export async function executePlan(input: {
  plan: StagedPlan;
  planId: string;
  selected: Set<number>;
}): Promise<{ results: OpResult[]; createdItems: number }> {
  const { plan } = input;
  const [tenant] = await db.select().from(tenantsTable).where(eq(tenantsTable.id, plan.tenantId));
  if (!tenant) throw new OpError("Vodnik ne obstaja več.");
  const target: Target = { tenantId: tenant.id, name: tenant.name, slug: tenant.slug, quotaBytes: tenant.mediaQuotaBytes };
  const created = new Map<string, { id: string; kind: "section" | "category" | "item" }>();
  const done = new Set<number>();
  const results: OpResult[] = [];
  const placements: Parameters<typeof recordImportPlacements>[0] = [];
  const parentId = (parent: Parent): string => {
    if ("id" in parent) return parent.id;
    const row = created.get(parent.ref);
    if (!row) throw new OpError("Nadrejeni element ni bil ustvarjen.");
    return row.id;
  };

  for (const op of plan.operations) {
    if (!input.selected.has(op.index)) continue;
    if (op.dependsOn.some((dep) => !done.has(dep))) {
      results.push({ index: op.index, label: op.label, ok: false, message: "Preskočeno: nadrejena sprememba ni bila izvedena." });
      continue;
    }
    try {
      await runOp(op);
      done.add(op.index);
      results.push({ index: op.index, label: op.label, ok: true, message: null });
    } catch (error) {
      results.push({
        index: op.index, label: op.label, ok: false,
        message: error instanceof OpError ? error.message : "Sprememba ni uspela.",
      });
      if (!(error instanceof OpError)) console.error("guide command op failed", op.op, error);
    }
  }
  if (placements.length) await recordImportPlacements(placements).catch(() => undefined);
  return { results, createdItems: placements.length };

  async function runOp(op: PreviewOp): Promise<void> {
    const audit = (action:string,entity:string,summary:string,target = "id" in op ? op.id : "") =>
      logChange({tenantId:plan.tenantId,action,entity,summary:`Agent · ${summary}`.slice(0,200),operationKey:eventKey(input.planId,op,target)});
    switch (op.op) {
      case "remove_photos": {
        if (!await trashPhotos(plan.tenantId,op)) throw new OpError("Vnos ali fotografije so se po predogledu spremenili. Pripravite nov načrt.");
        await audit("delete","media-upload",`fotografije v košu (${op.count}) · ${op.label}`);
        return;
      }
      case "create_section": {
        const key = await uniqueSectionKey(tenant!.id, op.title);
        const [last] = await db.select({ n: sql<number>`coalesce(max(${sectionsTable.position}), -1) + 1` })
          .from(sectionsTable).where(eq(sectionsTable.tenantId, tenant!.id));
        const [section] = await db.insert(sectionsTable).values({
          tenantId: tenant!.id, key, title: sanitizePlain(op.title), icon: suggestCategoryIcon(op.title), position: Number(last?.n ?? 0),
        }).returning({ id: sectionsTable.id });
        created.set(op.ref, { id: section!.id, kind: "section" });
        await audit("create", "section", `ustvarjen razdelek ${op.title}`, section!.id);
        return;
      }
      case "trash_section": {
        const rows = await db.update(sectionsTable).set({ deletedAt: new Date() })
          .where(and(eq(sectionsTable.id, op.id), eq(sectionsTable.tenantId, tenant!.id), isNull(sectionsTable.deletedAt)))
          .returning({ title: sectionsTable.title });
        if (!rows[0]) throw new OpError("Podstran ne obstaja več.");
        await audit("delete", "section", `v koš premaknjen razdelek ${rows[0].title}`);
        return;
      }
      case "create_category": {
        const sectionId = parentId(op.parent);
        const section = await activeSectionOf(tenant!.id, sectionId);
        if (!section) throw new OpError("Podstran ne obstaja več.");
        const [sibling] = await db.select({ group: categoriesTable.exploreGroup }).from(categoriesTable)
          .where(and(eq(categoriesTable.sectionId, sectionId), isNull(categoriesTable.deletedAt)))
          .orderBy(asc(categoriesTable.position)).limit(1);
        const category = await createCategoryWithTooling(db, sectionId, {
          label: op.name, icon: "catalog:auto", layout: op.layout,
          exploreGroup: sibling?.group ?? SECTION_FALLBACK_GROUP[section.key] ?? "experiences",
        });
        created.set(op.ref, { id: category.id, kind: "category" });
        await audit("create", "category", `ustvarjena kategorija ${op.name}`, category.id);
        return;
      }
      case "trash_category": {
        const owned = await activeCategoryOf(tenant!.id, op.id);
        if (!owned) throw new OpError("Kategorija ne obstaja več.");
        await db.update(categoriesTable).set({ deletedAt: new Date() })
          .where(and(eq(categoriesTable.id, op.id), isNull(categoriesTable.deletedAt)));
        await audit("delete", "category", `v koš premaknjena kategorija ${owned.category.label}`);
        return;
      }
      case "create_item": {
        const categoryId = parentId(op.parent);
        const owned = await activeCategoryOf(tenant!.id, categoryId);
        if (!owned) throw new OpError("Kategorija ne obstaja več.");
        const [item] = await db.insert(itemsTable).values({
          categoryId, title: sanitizePlain(op.title), body: op.body ? sanitizeBody(op.body) : null,
          position: await nextItemPosition(categoryId),
        }).returning({ id: itemsTable.id });
        created.set(op.ref, { id: item!.id, kind: "item" });
        placements.push({
          itemId: item!.id, tenantId: tenant!.id, title: op.title, sectionKey: owned.sectionKey,
          categoryKey: owned.category.key ?? owned.category.id, categoryLabel: owned.category.label,
        });
        await audit("create", "item", `ustvarjen vnos ${op.title}`, item!.id);
        return;
      }
      case "clear_body": {
        if (!await clearDescription(tenant!.id, op)) throw new OpError("Vnos ali prevodi so se po predogledu spremenili. Pripravite nov načrt.");
        await audit("update", "item", `izbris opisa (${[...(op.clearSl ? ["sl"] : []), ...op.languages].join(", ")}) · ${op.label}`);
        return;
      }
      case "update_item": {
        const item = await activeItemOf(tenant!.id, op.id);
        if (!item) throw new OpError("Vnos ne obstaja več.");
        const changes: { title?: string; body?: string } = {};
        if (op.title) changes.title = sanitizePlain(op.title);
        if (op.body) {
          changes.body = sanitizeBody(op.body);
          if (emptyDescription(changes.body)) throw new OpError("Za izbris opisa uporabite ukaz za brisanje besedila.");
        }
        await db.update(itemsTable).set(changes).where(eq(itemsTable.id, op.id));
        const changed = Object.entries(changes).filter(([key, value]) => item[key as "title" | "body"] !== value).map(([key]) => key);
        if (changed.length) {
          // Existing translations stay visible but are marked stale, as in the editor.
          await db.update(translationsTable).set({ stale: true }).where(and(
            eq(translationsTable.model, "item"), eq(translationsTable.recordId, op.id),
            inArray(translationsTable.field, changed), eq(translationsTable.stale, false)));
        }
        await audit("update", "item", `urejen vnos ${changes.title ?? item.title ?? ""}`);
        return;
      }
      case "trash_item": {
        const item = await activeItemOf(tenant!.id, op.id);
        if (!item) throw new OpError("Vnos ne obstaja več.");
        await db.update(itemsTable).set({ deletedAt: new Date() }).where(and(eq(itemsTable.id, op.id), isNull(itemsTable.deletedAt)));
        await audit("delete", "item", `v koš premaknjen vnos ${item.title ?? ""}`);
        return;
      }
      case "add_media": {
        const itemId = parentId(op.parent);
        const item = await activeItemOf(tenant!.id, itemId);
        if (!item) throw new OpError("Vnos ne obstaja več.");
        const asset = plan.assets.find((a) => a.index === op.asset) as PlanAsset | undefined;
        if (!asset) throw new OpError("Priloga ni več na voljo.");
        const buffer = await readAsset(input.planId, asset.index);
        const admission = await admitTenantUpload(tenant!.id, tenant!.mediaQuotaBytes, buffer.length);
        if (!admission.ok) throw new OpError("Prostor za medije tega vodnika je poln.");
        try {
          const [{ n }] = await db.select({ n: sql<number>`coalesce(max(${mediaTable.position}), -1) + 2` })
            .from(mediaTable).where(eq(mediaTable.itemId, itemId)) as [{ n: number }];
          const file = {
            buffer, size: buffer.length, originalname: asset.name,
            mimetype: asset.kind === "video" ? "video/mp4" : "image/jpeg",
          } as Express.Multer.File;
          const stored = await storeItemMediaFile(tenant!.slug, mediaBaseName(tenant!.slug, item.title, Number(n)), file, false);
          if (!stored.ok) throw new OpError(stored.status === 400 ? stored.error : "Shranjevanje datoteke ni uspelo.");
          await insertMediaRows(itemId, [{
            url: stored.url, kind: stored.video ? "video" : "image", posterUrl: stored.posterUrl,
            durationSec: stored.durationSec, width: stored.width, height: stored.height,
          }]);
        } finally {
          admission.release();
          invalidateMediaUsage();
        }
        await audit("create", "media-upload", `dodana predstavnost · ${item.title ?? "vnos"}`, itemId);
        return;
      }
      case "copy_item": {
        const categoryId = parentId(op.parent);
        const owned = await activeCategoryOf(tenant!.id, categoryId);
        if (!owned) throw new OpError("Ciljna kategorija ne obstaja več.");
        const id = await copyItemInto(target, op.sourceId, categoryId, op.withMedia);
        await audit("create", "item", "kopiran vnos iz drugega vodnika",id);
        return;
      }
      case "copy_media": {
        const itemId = parentId(op.parent);
        const item = await activeItemOf(tenant!.id, itemId);
        if (!item) throw new OpError("Ciljni vnos ne obstaja več.");
        const source = await sourceItem(op.sourceId);
        if (!source) throw new OpError("Izvorni vnos ne obstaja več.");
        const media = await db.select().from(mediaTable).where(eq(mediaTable.itemId, op.sourceId)).orderBy(asc(mediaTable.position));
        if (!media.length) throw new OpError("Izvorni vnos nima fotografij ali videov.");
        const data = media.map(({ id: _m, itemId: _i, tenantId: _t, position: _q, ...rest }) => rest);
        const files = await planTenantFiles(data, source.tenantId, tenant!.id, tenant!.slug);
        const admission = await admitTenantUpload(tenant!.id, tenant!.mediaQuotaBytes, files.bytes);
        if (!admission.ok) throw new OpError("Prostor za medije tega vodnika je poln.");
        try {
          await files.copy();
          await insertMediaRows(itemId, files.rewrite(data));
        } catch (error) {
          await files.rollback().catch(() => undefined);
          throw error;
        } finally {
          admission.release();
          invalidateMediaUsage();
        }
        await audit("create", "media-upload", `kopirane predstavnosti · ${item.title ?? "vnos"}`, itemId);
        return;
      }
      case "copy_category": {
        const sectionId = parentId(op.parent);
        const section = await activeSectionOf(tenant!.id, sectionId);
        if (!section) throw new OpError("Ciljna podstran ne obstaja več.");
        const [source] = await db.select({ category: categoriesTable, tenantId: sectionsTable.tenantId }).from(categoriesTable)
          .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
          .where(and(eq(categoriesTable.id, op.sourceId), isNull(categoriesTable.deletedAt), isNull(sectionsTable.deletedAt)));
        if (!source) throw new OpError("Izvorna kategorija ne obstaja več.");
        // A functional key (e.g. events) is kept only when this guide has none yet.
        let key: string | undefined;
        if (source.category.key) {
          const [clash] = await db.select({ id: categoriesTable.id }).from(categoriesTable)
            .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
            .where(and(eq(sectionsTable.tenantId, tenant!.id), eq(categoriesTable.key, source.category.key), isNull(categoriesTable.deletedAt)))
            .limit(1);
          if (!clash) key = source.category.key;
        }
        const category = await createCategoryWithTooling(db, sectionId, {
          label: source.category.label, icon: source.category.icon, layout: source.category.layout,
          exploreGroup: source.category.exploreGroup, key,
        });
        await copyTranslations("category", source.category.id, category.id);
        const items = await db.select({ id: itemsTable.id }).from(itemsTable)
          .where(and(eq(itemsTable.categoryId, source.category.id), isNull(itemsTable.deletedAt)))
          .orderBy(asc(itemsTable.position));
        for (const row of items) await copyItemInto(target, row.id, category.id, true);
        await audit("create", "category", `kopirana kategorija ${source.category.label} (${items.length} vnosov)`, category.id);
        return;
      }
      case "remember": {
        const lesson = await addImportLesson({
          kind: "rule", subject: op.rule, sectionKey: "", categoryKey: null, categoryLabel: "pravilo",
          source: "operator", tenantId: tenant!.id,
        });
        if (lesson) await audit("create","rule","shranjeno pravilo");
        if (!lesson) throw new OpError("Pravila ni bilo mogoče shraniti.");
        return;
      }
    }
  }
}
