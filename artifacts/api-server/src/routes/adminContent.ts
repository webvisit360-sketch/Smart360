import { syncDescription } from "../lib/itemBodyTranslations";
import { learnFromItemMove } from "../lib/hostImportLessons";
import { Router, type IRouter } from "express";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  db,
  sectionsTable,
  categoriesTable,
  itemsTable,
  itemCategoryAttachmentsTable,
  creatorPlaceMaterializationsTable,
  creatorPlaceProposalsTable,
  mediaTable,
  translationsTable,
  tenantsTable,
} from "@workspace/db";
import {
  CreateSectionBody,
  CreateSectionResponse,
  UpdateSectionBody,
  UpdateSectionResponse,
  ReorderSectionsBody,
  CreateCategoryBody,
  CreateCategoryResponse,
  UpdateCategoryBody,
  UpdateCategoryResponse,
  ReorderCategoriesBody,
  CreateItemBody,
  CreateItemResponse,
  UpdateItemBody,
  UpdateItemResponse,
  DuplicateItemResponse,
  ReorderItemsBody,
  AddItemMediaBody,
  AddItemMediaResponse,
  ReorderMediaBody,
  UpdateMediaBody,
  UpdateMediaResponse,
  ListTranslationsResponse,
  UpsertTranslationBody,
  UpsertTranslationResponse,
  SearchAdminPlacesQueryParams,
  SearchAdminPlacesResponse,
  CreateAdminPlaceBody,
  CreateAdminPlaceResponse,
  DiscoverItemCreatorPhotosResponse,
  GetItemCreatorStatusResponse,
  ListItemCreatorPhotoProposalsResponse,
  RecomputeItemDistanceResponse,
  PinHostDraftItemBody,
  PinHostDraftItemResponse,
  TranslateMissingItemFieldsBody,
  TranslateMissingItemFieldsResponse,
  GetTenantEmergencyContactsResponse,
  UpdateTenantEmergencyContactsBody,
  UpdateTenantEmergencyContactsResponse,
} from "@workspace/api-zod";
import { getAdminUser, requireAdmin } from "../lib/adminAuth";
import { currentActor } from "../lib/actorContext";
import { logChange } from "../lib/changelog";
import { sanitizeBody, sanitizePlain, sanitizeUrl } from "../lib/sanitizeBody";
import { isRichField, normalizeAllContent } from "../lib/normalizeContent";
import { invalidateTenantCache } from "./publicTenants";
import {
  createAdminPlace,
  createHostPlace,
  AdminPlaceConflictError,
  adminPlaceConflictResponse,
  getItemCreatorStatus,
  ItemDistanceError,
  recomputeItemDistance,
  pinHostDraftItem,
  searchAdminPlaces,
} from "../lib/adminPlaceCreation";
import { CreatorBulkApprovalError } from "../lib/creatorProposalLedger";
import {
  CreatorPhotoError,
  discoverCreatorPhotosForItem,
  listCreatorPhotoProposals,
} from "../lib/creatorWikimediaPhotos";
import {
  hasMeaningfulEditorialText,
  TranslationFailure,
  normalizeTranslationFailure,
  translationFailureMessage,
  translateMissingEditorial,
} from "../lib/creatorEditorialTranslation";
import { createCategoryWithTooling } from "../lib/categoryTooling";
import { requireOperator } from "../lib/actorGate";
import { validateEventSchedule } from "../lib/eventSchedule";

/**
 * Server-side sanitization of every guest-facing string, regardless of what
 * the client sent (Word paste, scripts, styles). `body` keeps the small
 * rich-text allowlist; every other string field is stripped to plain text.
 */
function cleanContentFields<T extends Record<string, unknown>>(data: T): T {
  const out: Record<string, unknown> = { ...data };
  for (const key of [
    "title", "label", "sublabel", "subtitle",
    "noteType", "price", "priceUnit", "phone", "hours", "distance",
  ]) {
    if (typeof out[key] === "string") out[key] = sanitizePlain(out[key] as string);
  }
  // noteText ("Nasvet gostitelja") is rendered as HTML in the guest app,
  // so it keeps the same rich-text allowlist as body.
  if (typeof out["noteText"] === "string") out["noteText"] = sanitizeBody(out["noteText"] as string);
  if (Array.isArray(out["bullets"])) {
    out["bullets"] = (out["bullets"] as unknown[]).map((b) =>
      typeof b === "string" ? sanitizePlain(b) : b,
    );
  }
  for (const key of ["website", "mapUrl"]) {
    if (typeof out[key] === "string") out[key] = sanitizeUrl(out[key] as string) || null;
  }
  if (typeof out["body"] === "string") out["body"] = sanitizeBody(out["body"] as string);
  return out as T;
}

const router: IRouter = Router();
router.use("/admin", requireAdmin);

const EMERGENCY_CATEGORY_KEY = "operator-emergency-help";

function firstParam(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v) ?? "";
}

/** Validation belongs at the mutation boundary, not the guest display layer. */
export function validSectionGroupOrder(sectionKey: string, order: string[] | null): boolean {
  const expected = sectionKey === "offer"
    ? ["najem", "izleti_prevozi", "domaci_izdelki", "pri_hisi"]
    : sectionKey === "stay"
      ? ["vase_bivanje", "prihod_dostop", "prakticno"]
      : null;
  return expected !== null && (order === null ||
    (order.length === expected.length &&
      new Set(order).size === expected.length &&
      order.every((key) => expected.includes(key))));
}

async function tenantNameForSection(
  sectionId: string,
): Promise<{ tenantId: string; tenantName: string } | null> {
  const [row] = await db
    .select({ tenantId: tenantsTable.id, tenantName: tenantsTable.name })
    .from(sectionsTable)
    .innerJoin(tenantsTable, eq(sectionsTable.tenantId, tenantsTable.id))
    .where(eq(sectionsTable.id, sectionId));
  return row ?? null;
}

async function activeSection(sectionId: string): Promise<boolean> {
  const [section] = await db.select({ id: sectionsTable.id }).from(sectionsTable)
    .where(and(eq(sectionsTable.id, sectionId), isNull(sectionsTable.deletedAt)));
  return Boolean(section);
}

async function activeCategory(categoryId: string): Promise<boolean> {
  const [category] = await db.select({ id: categoriesTable.id }).from(categoriesTable)
    .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
    .where(and(eq(categoriesTable.id, categoryId), isNull(categoriesTable.deletedAt), isNull(sectionsTable.deletedAt)));
  return Boolean(category);
}

async function tenantContextForCategory(categoryId: string) {
  const [row] = await db
    .select({ tenantId: tenantsTable.id, tenantName: tenantsTable.name })
    .from(categoriesTable)
    .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
    .innerJoin(tenantsTable, eq(sectionsTable.tenantId, tenantsTable.id))
    .where(eq(categoriesTable.id, categoryId));
  return row ?? null;
}

async function tenantContextForItem(itemId: string) {
  const [row] = await db
    .select({ tenantId: tenantsTable.id, tenantName: tenantsTable.name, title: itemsTable.title })
    .from(itemsTable)
    .innerJoin(categoriesTable, eq(itemsTable.categoryId, categoriesTable.id))
    .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
    .innerJoin(tenantsTable, eq(sectionsTable.tenantId, tenantsTable.id))
    .where(eq(itemsTable.id, itemId));
  return row ?? null;
}

async function translationAuditContext(
  model: string,
  recordId: string,
): Promise<{ tenantId: string; tenantName: string; title: string } | null> {
  if (model === "tenant") {
    const [row] = await db.select({ tenantId: tenantsTable.id, tenantName: tenantsTable.name, title: tenantsTable.name })
      .from(tenantsTable).where(eq(tenantsTable.id, recordId));
    return row ?? null;
  }
  if (model === "section") {
    const [row] = await db.select({ tenantId: tenantsTable.id, tenantName: tenantsTable.name, title: sectionsTable.title })
      .from(sectionsTable).innerJoin(tenantsTable, eq(sectionsTable.tenantId, tenantsTable.id))
      .where(eq(sectionsTable.id, recordId));
    return row ?? null;
  }
  if (model === "category") {
    const [row] = await db.select({ tenantId: tenantsTable.id, tenantName: tenantsTable.name, title: categoriesTable.label })
      .from(categoriesTable).innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
      .innerJoin(tenantsTable, eq(sectionsTable.tenantId, tenantsTable.id)).where(eq(categoriesTable.id, recordId));
    return row ?? null;
  }
  if (model === "item") {
    const [row] = await db.select({ tenantId: tenantsTable.id, tenantName: tenantsTable.name, title: itemsTable.title })
      .from(itemsTable).innerJoin(categoriesTable, eq(itemsTable.categoryId, categoriesTable.id))
      .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
      .innerJoin(tenantsTable, eq(sectionsTable.tenantId, tenantsTable.id)).where(eq(itemsTable.id, recordId));
    return row ? { ...row, title: row.title ?? "Item" } : null;
  }
  return null;
}

/** Titles and visibility are safe audit metadata; never put content bodies here. */
function contentUpdateDetail(
  before: { title?: string | null; label?: string | null; isVisible?: boolean },
  after: { title?: string | null; label?: string | null; isVisible?: boolean },
): string | undefined {
  const name = after.title ?? after.label ?? before.title ?? before.label ?? undefined;
  if (before.isVisible !== undefined && before.isVisible !== after.isVisible) {
    return `${name ?? "Vnos"}: ${before.isVisible ? "vidno" : "skrito"} → ${after.isVisible ? "vidno" : "skrito"}`;
  }
  const oldName = before.title ?? before.label;
  const newName = after.title ?? after.label;
  return oldName !== newName && oldName && newName ? `${oldName} → ${newName}` : name;
}

function auditLabel(value: string | null | undefined): string {
  return (value ?? "Vnos").replace(/\s+/g, " ").trim().slice(0, 120) || "Vnos";
}

function auditSummary(verb: string, label?: string | null, language?: string): string {
  return [verb, auditLabel(label), language].filter(Boolean).join(" · ");
}

/** Field names, not values, drive the audit wording: content itself never enters it. */
export function contentMutationSummary(
  entity: "section" | "category" | "item",
  patch: object,
  label: string | null | undefined,
): string {
  const fields = new Set(Object.keys(patch));
  const noun = entity === "section" ? "razdelka" : entity === "category" ? "kategorije" : "vnosa";
  let change = "Spremenjeni podatki";
  if (fields.has("isVisible")) change = "Spremenjena vidnost";
  else if (["title", "label", "subtitle", "sublabel"].some((key) => fields.has(key))) change = "Spremenjen naslov";
  else if (["body", "noteText", "bullets"].some((key) => fields.has(key))) change = "Spremenjeno besedilo";
  else if (["phone", "hours", "website", "mapUrl"].some((key) => fields.has(key))) change = "Spremenjeni kontaktni podatki";
  else if (["price", "priceUnit"].some((key) => fields.has(key))) change = "Spremenjena cena";
  return auditSummary(`${change} ${noun}`, label);
}

export function mediaMutationSummary(
  patch: object,
  itemTitle: string | null | undefined,
): string {
  const fields = new Set(Object.keys(patch));
  const change = fields.has("position") ? "Spremenjen vrstni red predstavnosti"
    : ["focusX", "focusY"].some((key) => fields.has(key)) ? "Spremenjen izrez predstavnosti"
    : ["width", "height", "durationSec", "posterUrl"].some((key) => fields.has(key)) ? "Spremenjeni podatki predstavnosti"
    : "Spremenjeni podatki predstavnosti";
  return auditSummary(change, itemTitle);
}

function languageLabel(lang: string): string {
  return ({ sl: "slovenščina", en: "angleščina", de: "nemščina", it: "italijanščina" } as Record<string, string>)[lang] ?? auditLabel(lang);
}

async function emergencyCategoryForTenant(tenantId: string) {
  const [row] = await db.select({ category: categoriesTable })
    .from(categoriesTable)
    .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
    .where(and(
      eq(sectionsTable.tenantId, tenantId),
      eq(categoriesTable.key, EMERGENCY_CATEGORY_KEY),
      isNull(categoriesTable.deletedAt),
    ))
    .limit(1);
  return row?.category ?? null;
}

router.get("/admin/tenants/:id/emergency-contacts", async (req, res): Promise<void> => {
  const tenantId = firstParam(req.params["id"]);
  const category = await emergencyCategoryForTenant(tenantId);
  if (!category) {
    res.json(GetTenantEmergencyContactsResponse.parse({ categoryId: null, rows: [] }));
    return;
  }
  const rows = await db.select({
    id: itemsTable.id,
    title: itemsTable.title,
    phone: itemsTable.phone,
    position: itemsTable.position,
  }).from(itemsTable).where(and(
    eq(itemsTable.categoryId, category.id),
    isNull(itemsTable.deletedAt),
  )).orderBy(asc(itemsTable.position));
  res.json(GetTenantEmergencyContactsResponse.parse({
    categoryId: category.id,
    rows: rows.map((row) => ({ ...row, title: row.title ?? "", phone: row.phone ?? "" })),
  }));
});

router.put("/admin/tenants/:id/emergency-contacts", async (req, res): Promise<void> => {
  const tenantId = firstParam(req.params["id"]);
  const parsed = UpdateTenantEmergencyContactsBody.safeParse(req.body);
  const inputRows = parsed.success
    ? parsed.data.rows.map((row) => ({ ...row, title: row.title.trim(), phone: row.phone.trim() }))
    : null;
  if (!inputRows || inputRows.some((row) => !row.title || !row.phone)) {
    res.status(400).json({ error: "Vnesite naziv in telefonsko številko za vsak kontakt." });
    return;
  }
  if (inputRows.some((row) => /^(112|113)$/.test(row.phone.replace(/[\s()-]/g, "")))) {
    res.status(400).json({ error: "Številki 112 in 113 sta sistemski in ju ni mogoče dodati ali urejati." });
    return;
  }
  const [tenant] = await db.select({ id: tenantsTable.id, name: tenantsTable.name })
    .from(tenantsTable).where(eq(tenantsTable.id, tenantId)).limit(1);
  if (!tenant) {
    res.status(404).json({ error: "Namestitev ni najdena." });
    return;
  }

  try {
    const saved = await db.transaction(async (tx) => {
      // One tenant lock serializes category lazy-creation and complete
      // replacement writes, preventing duplicate categories and lost updates.
      const [lockedTenant] = await tx.select({ id: tenantsTable.id }).from(tenantsTable)
        .where(eq(tenantsTable.id, tenantId)).for("update");
      if (!lockedTenant) throw new Error("Namestitev ni najdena.");
      let category = await (async () => {
        const [row] = await tx.select({ category: categoriesTable })
          .from(categoriesTable)
          .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
          .where(and(
            eq(sectionsTable.tenantId, tenantId),
            eq(categoriesTable.key, EMERGENCY_CATEGORY_KEY),
            isNull(categoriesTable.deletedAt),
          )).limit(1);
        return row?.category ?? null;
      })();

      if (!category && inputRows.length) {
        const sections = await tx.select().from(sectionsTable)
          .where(eq(sectionsTable.tenantId, tenantId))
          .orderBy(asc(sectionsTable.position));
        const section = sections.find((row) => row.key === "stay") ??
          sections.find((row) => row.isVisible) ?? sections[0];
        if (!section) throw new Error("Namestitev nima razdelka za vsebino.");
        category = await createCategoryWithTooling(tx, section.id, {
          key: EMERGENCY_CATEGORY_KEY,
          label: "Pomoč in nujni primeri",
          icon: "phone",
          layout: "help",
          exploreGroup: "experiences",
          position: 999,
        });
      }
      if (!category) return { categoryId: null, rows: [] };

      await tx.update(categoriesTable).set({
        label: "Pomoč in nujni primeri",
        layout: "help",
        isVisible: true,
      }).where(eq(categoriesTable.id, category.id));

      const existing = await tx.select().from(itemsTable).where(and(
        eq(itemsTable.categoryId, category.id),
        isNull(itemsTable.deletedAt),
      )).for("update");
      const existingById = new Map(existing.map((row) => [row.id, row]));
      const incomingIds = inputRows.flatMap((row) => row.id ? [row.id] : []);
      if (incomingIds.some((id) => !existingById.has(id))) {
        throw new Error("Kontakt ne pripada tej namestitvi.");
      }
      const keep = new Set(incomingIds);
      const removedIds = existing.filter((row) => !keep.has(row.id)).map((row) => row.id);
      if (removedIds.length) {
        await tx.update(itemsTable).set({ deletedAt: new Date() })
          .where(inArray(itemsTable.id, removedIds));
      }
      const rows = [];
      for (let position = 0; position < inputRows.length; position++) {
        const input = inputRows[position]!;
        if (input.id) {
          const previous = existingById.get(input.id)!;
          const title = sanitizePlain(input.title);
          const [updated] = await tx.update(itemsTable).set({
            title,
            phone: sanitizePlain(input.phone),
            position,
            isVisible: true,
          }).where(eq(itemsTable.id, input.id)).returning();
          if (previous.title !== title) {
            await tx.update(translationsTable).set({ stale: true }).where(and(
              eq(translationsTable.model, "item"),
              eq(translationsTable.recordId, input.id),
              eq(translationsTable.field, "title"),
              eq(translationsTable.stale, false),
            ));
          }
          rows.push(updated!);
        } else {
          const [created] = await tx.insert(itemsTable).values({
            categoryId: category.id,
            title: sanitizePlain(input.title),
            phone: sanitizePlain(input.phone),
            position,
            isVisible: true,
          }).returning();
          rows.push(created!);
        }
      }
      return {
        categoryId: category.id,
        rows: rows.map((row) => ({
          id: row.id, title: row.title ?? "", phone: row.phone ?? "", position: row.position,
        })),
      };
    });
    await logChange({
      tenantId,
      tenantName: tenant.name,
      action: "update",
      entity: "item",
      detail: "Pomoč in nujni primeri",
      summary: "Posodobljeni kontakti za pomoč in nujne primere",
    });
    invalidateTenantCache();
    res.json(UpdateTenantEmergencyContactsResponse.parse(saved));
  } catch (error) {
    res.status(409).json({ error: error instanceof Error ? error.message : "Kontaktov ni bilo mogoče shraniti." });
  }
});

// ---------- Sections ----------

router.post("/admin/tenants/:id/sections", async (req, res): Promise<void> => {
  const tenantId = firstParam(req.params["id"]);
  const parsed = CreateSectionBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [tenant] = await db
    .select()
    .from(tenantsTable)
    .where(eq(tenantsTable.id, tenantId));
  if (!tenant) {
    res.status(404).json({ error: "Tenant not found" });
    return;
  }
  // Offer is a single stable section per tenant. Lock the tenant/key pair
  // across concurrent requests, then check active rows inside the transaction.
  // Archived sections do not block a new offer.
  const result = parsed.data.key === "offer"
    ? await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('section:offer'), hashtext(${tenantId}))`);
        const [activeOffer] = await tx.select({ id: sectionsTable.id }).from(sectionsTable)
          .where(and(eq(sectionsTable.tenantId, tenantId), eq(sectionsTable.key, "offer"), isNull(sectionsTable.deletedAt)))
          .limit(1);
        if (activeOffer) return { existing: true as const };
        const existing = await tx.select({ position: sectionsTable.position }).from(sectionsTable)
          .where(eq(sectionsTable.tenantId, tenantId));
        const position = parsed.data.position ??
          (existing.length ? Math.max(...existing.map((s) => s.position)) + 1 : 0);
        const [section] = await tx.insert(sectionsTable)
          .values({ ...cleanContentFields(parsed.data), position, tenantId }).returning();
        return { existing: false as const, section: section! };
      })
    : await (async () => {
        const existing = await db.select({ position: sectionsTable.position }).from(sectionsTable)
          .where(eq(sectionsTable.tenantId, tenantId));
        const position = parsed.data.position ??
          (existing.length ? Math.max(...existing.map((s) => s.position)) + 1 : 0);
        const [section] = await db.insert(sectionsTable)
          .values({ ...cleanContentFields(parsed.data), position, tenantId }).returning();
        return { existing: false as const, section: section! };
      })();
  if (result.existing) {
    res.status(409).json({ error: "Sekcija Ponudba že obstaja. Osvežite stran in uredite obstoječo sekcijo." });
    return;
  }
  const section = result.section;
  await logChange({
    tenantId,
    tenantName: tenant.name,
    action: "create",
    entity: "section",
    detail: parsed.data.title,
    summary: auditSummary("Ustvarjen razdelek", section!.title),
  });
  res.status(201).json(CreateSectionResponse.parse(section));
});

router.patch("/admin/sections/:id", async (req, res): Promise<void> => {
  const id = firstParam(req.params["id"]);
  const parsed = UpdateSectionBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [prevSection] = await db
    .select()
    .from(sectionsTable)
    .where(and(eq(sectionsTable.id, id), isNull(sectionsTable.deletedAt)));
  if (!prevSection) {
    res.status(404).json({ error: "Section not found" });
    return;
  }
  if (parsed.data.groupOrder !== undefined) {
    if (!prevSection || !validSectionGroupOrder(prevSection.key, parsed.data.groupOrder) ||
      (parsed.data.key !== undefined && parsed.data.key !== prevSection.key)) {
      res.status(400).json({ error: "Vrstni red zavihkov mora vsebovati vse in samo zavihke te sekcije." });
      return;
    }
  }
  const [section] = await db
    .update(sectionsTable)
    .set({
      ...cleanContentFields(parsed.data),
      // A section renamed away from offer/stay must not retain tab metadata.
      ...(prevSection?.groupOrder && parsed.data.key !== undefined &&
        parsed.data.key !== prevSection.key ? { groupOrder: null } : {}),
    })
    .where(and(eq(sectionsTable.id, id), isNull(sectionsTable.deletedAt)))
    .returning();
  if (!section) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  if (prevSection) {
    await markStaleForChange("section", prevSection, section, section.id);
  }
  const ctx = await tenantNameForSection(section.id);
  await logChange({
    ...ctx,
    action: "update",
    entity: "section",
    detail: contentUpdateDetail(prevSection ?? {}, section),
    summary: contentMutationSummary("section", parsed.data, section.title),
  });
  res.json(UpdateSectionResponse.parse(section));
});

router.post("/admin/sections/:id/trash", async (req, res): Promise<void> => {
  const id = firstParam(req.params["id"]);
  const [section] = await db.transaction(async (tx) => {
    const rows = await tx.update(sectionsTable).set({ deletedAt: new Date() })
      .where(and(eq(sectionsTable.id, id), isNull(sectionsTable.deletedAt))).returning();
    if (rows[0]) await tx.update(tenantsTable).set({ hasUnpublishedChanges: true })
      .where(eq(tenantsTable.id, rows[0].tenantId));
    return rows;
  });
  if (!section) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const ctx = await tenantNameForSection(id);
  await logChange({ ...ctx, action: "delete", entity: "section", detail: section.title,
    summary: auditSummary("Premaknjen v koš razdelek", section.title) });
  res.json({ ok: true });
});

router.post("/admin/sections/:id/restore", async (req, res): Promise<void> => {
  const id = firstParam(req.params["id"]);
  const [section] = await db.transaction(async (tx) => {
    const rows = await tx.update(sectionsTable).set({ deletedAt: null })
      .where(and(eq(sectionsTable.id, id), sql`${sectionsTable.deletedAt} IS NOT NULL`)).returning();
    if (rows[0]) await tx.update(tenantsTable).set({ hasUnpublishedChanges: true })
      .where(eq(tenantsTable.id, rows[0].tenantId));
    return rows;
  });
  if (!section) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const ctx = await tenantNameForSection(id);
  await logChange({ ...ctx, action: "restore", entity: "section", detail: section.title,
    summary: auditSummary("Obnovljen razdelek", section.title) });
  res.json({ ok: true });
});

router.delete("/admin/sections/:id", requireOperator, async (req, res): Promise<void> => {
  const id = firstParam(req.params["id"]);
  const ctx = await tenantNameForSection(id);
  const [section] = await db
    .delete(sectionsTable)
    .where(eq(sectionsTable.id, id))
    .returning();
  if (!section) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  await logChange({
    ...ctx,
    action: "delete",
    entity: "section",
    detail: section.title,
    summary: auditSummary("Odstranjen razdelek", section.title),
  });
  res.sendStatus(204);
});

router.post("/admin/sections/reorder", async (req, res): Promise<void> => {
  const parsed = ReorderSectionsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { ids } = parsed.data;
  if (new Set(ids).size !== ids.length || ids.length === 0) {
    res.status(400).json({ error: "ids must be unique and non-empty" });
    return;
  }
  const rows = await db
    .select({ id: sectionsTable.id, parent: sectionsTable.tenantId })
    .from(sectionsTable)
    .where(and(inArray(sectionsTable.id, ids), isNull(sectionsTable.deletedAt)));
  const parents = new Set(rows.map((r) => r.parent));
  if (rows.length !== ids.length || parents.size !== 1) {
    res.status(400).json({ error: "ids must all belong to the same tenant" });
    return;
  }
  const siblings = await db
    .select({ id: sectionsTable.id })
    .from(sectionsTable)
    .where(and(eq(sectionsTable.tenantId, [...parents][0]!), isNull(sectionsTable.deletedAt)));
  if (siblings.length !== ids.length) {
    res.status(400).json({ error: "ids must include every section of the tenant" });
    return;
  }
  await db.transaction(async (tx) => {
    for (let i = 0; i < ids.length; i++) {
      await tx
        .update(sectionsTable)
        .set({ position: i })
        .where(eq(sectionsTable.id, ids[i]!));
    }
  });
  const ctx = await tenantNameForSection(ids[0]!);
  await logChange({ ...ctx, action: "reorder", entity: "section", detail: `${ids.length} sections`, summary: "Spremenjen vrstni red razdelkov" });
  res.json({ ok: true });
});

// ---------- Categories ----------

router.post(
  "/admin/sections/:id/categories",
  async (req, res): Promise<void> => {
    const sectionId = firstParam(req.params["id"]);
    const parsed = CreateCategoryBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const [section] = await db
      .select()
      .from(sectionsTable)
      .where(and(eq(sectionsTable.id, sectionId), isNull(sectionsTable.deletedAt)));
    if (!section) {
      res.status(404).json({ error: "Section not found" });
      return;
    }
    const category = await createCategoryWithTooling(
      db,
      sectionId,
      cleanContentFields(parsed.data),
    );
    const ctx = await tenantNameForSection(sectionId);
    await logChange({
      ...ctx,
      action: "create",
      entity: "category",
      detail: parsed.data.label,
      summary: auditSummary("Ustvarjena kategorija", category!.label),
      operationKey: `category-create:${category!.id}`,
    });
    res.status(201).json(CreateCategoryResponse.parse(category));
  },
);

router.patch("/admin/categories/:id", async (req, res): Promise<void> => {
  const id = firstParam(req.params["id"]);
  const parsed = UpdateCategoryBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [prevCategory] = await db
    .select()
    .from(categoriesTable)
    .where(eq(categoriesTable.id, id));
  if (!prevCategory || prevCategory.deletedAt || !(await activeSection(prevCategory.sectionId))) {
    res.status(404).json({ error: "Category not found in active section" });
    return;
  }
  const category = await db.transaction(async tx => {
    const [source] = await tx.select().from(sectionsTable)
      .where(eq(sectionsTable.id, prevCategory.sectionId));
    if (!source) return null;
    // Serialize category moves within a tenant; never permit a cross-tenant move.
    await tx.select({ id: tenantsTable.id }).from(tenantsTable)
      .where(eq(tenantsTable.id, source.tenantId)).for("update");
    const [current] = await tx.select().from(categoriesTable)
      .where(and(eq(categoriesTable.id, id), isNull(categoriesTable.deletedAt))).for("update");
    if (!current || current.sectionId !== prevCategory.sectionId) return null;
    const changes = cleanContentFields(parsed.data);
    if (parsed.data.sectionId && parsed.data.sectionId !== current.sectionId) {
      const [target] = await tx.select().from(sectionsTable)
        .where(and(eq(sectionsTable.id, parsed.data.sectionId),
          eq(sectionsTable.tenantId, source.tenantId), isNull(sectionsTable.deletedAt))).for("update");
      if (!target) return null;
      const [last] = await tx.select({ position: sql<number>`coalesce(max(${categoriesTable.position}), -1)` })
        .from(categoriesTable).where(and(eq(categoriesTable.sectionId, target.id), isNull(categoriesTable.deletedAt)));
      changes.position = Number(last?.position ?? -1) + 1;
    }
    const [updated] = await tx.update(categoriesTable).set(changes)
      .where(eq(categoriesTable.id, id)).returning();
    return updated;
  });
  if (!category) {
    res.status(404).json({ error: "Category or target section unavailable" });
    return;
  }
  if (prevCategory) {
    await markStaleForChange("category", prevCategory, category, category.id);
  }
  const ctx = await tenantNameForSection(category.sectionId);
  await logChange({
    ...ctx,
    action: "update",
    entity: "category",
    detail: contentUpdateDetail(prevCategory ?? {}, category),
    summary: contentMutationSummary("category", parsed.data, category.label),
  });
  invalidateTenantCache();
  res.json(UpdateCategoryResponse.parse(category));
});

// Soft delete: the category moves to the trash ("Nedavno izbrisano") and can
// be restored for 30 days. Permanent removal happens via purge.
router.delete("/admin/categories/:id", async (req, res): Promise<void> => {
  const id = firstParam(req.params["id"]);
  const [category] = await db
    .update(categoriesTable)
    .set({ deletedAt: new Date() })
    .where(and(eq(categoriesTable.id, id), isNull(categoriesTable.deletedAt)))
    .returning();
  if (!category) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const ctx = await tenantNameForSection(category.sectionId);
  await logChange({
    ...ctx,
    action: "delete",
    entity: "category",
    detail: category.label,
    summary: auditSummary("Premaknjena v koš kategorija", category.label),
  });
  res.sendStatus(204);
});

router.post("/admin/categories/reorder", async (req, res): Promise<void> => {
  const parsed = ReorderCategoriesBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { ids } = parsed.data;
  if (new Set(ids).size !== ids.length || ids.length === 0) {
    res.status(400).json({ error: "ids must be unique and non-empty" });
    return;
  }
  const rows = await db
    .select({ id: categoriesTable.id, parent: categoriesTable.sectionId })
    .from(categoriesTable)
    .where(inArray(categoriesTable.id, ids));
  const parents = new Set(rows.map((r) => r.parent));
  if (rows.length !== ids.length || parents.size !== 1) {
    res.status(400).json({ error: "ids must all belong to the same section" });
    return;
  }
  if (!(await activeSection([...parents][0]!))) {
    res.status(409).json({ error: "Section is in trash" });
    return;
  }
  // Soft-deleted siblings live in the trash and are not part of the visible order.
  const siblings = await db
    .select({ id: categoriesTable.id })
    .from(categoriesTable)
    .where(and(eq(categoriesTable.sectionId, [...parents][0]!), isNull(categoriesTable.deletedAt)));
  if (siblings.length !== ids.length) {
    res.status(400).json({ error: "ids must include every category of the section" });
    return;
  }
  await db.transaction(async (tx) => {
    for (let i = 0; i < ids.length; i++) {
      await tx
        .update(categoriesTable)
        .set({ position: i })
        .where(eq(categoriesTable.id, ids[i]!));
    }
  });
  const ctx = await tenantContextForCategory(ids[0]!);
  await logChange({ ...ctx, action: "reorder", entity: "category", detail: `${ids.length} categories`, summary: "Spremenjen vrstni red kategorij" });
  res.json({ ok: true });
});

// ---------- Items ----------

router.get("/admin/categories/:id/place-search", async (req, res): Promise<void> => {
  const parsed = SearchAdminPlacesQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  try {
    const result = await searchAdminPlaces(firstParam(req.params["id"]), parsed.data.q);
    res.json(SearchAdminPlacesResponse.parse(result));
  } catch (error) {
    res.status(error instanceof CreatorBulkApprovalError ? 400 : 503)
      .json({ error: error instanceof Error ? error.message : "Iskanje ni uspelo." });
  }
});

/**
 * Turns guest ordering on or off for every entry of one Ponudba category
 * (e.g. »Wellness & Spa« like »Najem opreme«). Only the order switch changes;
 * titles, texts, prices and photos stay as they are. Draft only: guests see
 * it after publish.
 */
router.post("/admin/categories/:id/ordering", async (req, res): Promise<void> => {
  const categoryId = firstParam(req.params["id"]);
  const enabled = (req.body ?? {}).enabled;
  if (typeof enabled !== "boolean") {
    res.status(400).json({ error: "Manjka vrednost »enabled«." });
    return;
  }
  const [category] = await db.select({ label: categoriesTable.label, sectionKey: sectionsTable.key })
    .from(categoriesTable)
    .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
    .where(and(eq(categoriesTable.id, categoryId), isNull(categoriesTable.deletedAt), isNull(sectionsTable.deletedAt)));
  if (!category) {
    res.status(404).json({ error: "Category not found" });
    return;
  }
  if (category.sectionKey !== "offer") {
    res.status(409).json({ error: "Naročanje za celo kategorijo je na voljo samo v Ponudbi." });
    return;
  }
  const updated = await db.update(itemsTable).set({ orderEnabled: enabled })
    .where(and(eq(itemsTable.categoryId, categoryId), isNull(itemsTable.deletedAt), sql`${itemsTable.orderEnabled} IS DISTINCT FROM ${enabled}`))
    .returning({ id: itemsTable.id });
  if (updated.length) {
    const ctx = await tenantContextForCategory(categoryId);
    await logChange({
      ...ctx,
      action: "update",
      entity: "category",
      detail: category.label,
      summary: auditSummary(enabled ? "Vklopljeno naročanje za vse vnose v kategoriji" : "Izklopljeno naročanje za vse vnose v kategoriji", category.label),
    });
  }
  res.json({ updated: updated.length });
});

router.post("/admin/categories/:id/places", async (req, res): Promise<void> => {
  const parsed = CreateAdminPlaceBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const actor = req.actor?.kind === "host" ? null : await getAdminUser();
  if (req.actor?.kind !== "host" && !actor) {
    res.status(403).json({ error: "Dostop je dovoljen samo operaterju." });
    return;
  }
  const categoryId = firstParam(req.params["id"]);
  try {
    const item = req.actor?.kind === "host"
      ? { item: await createHostPlace(categoryId, parsed.data) }
      : await (async () => {
        const proposal = await createAdminPlace({
          categoryId, actorId: actor!.id, selection: parsed.data,
        });
        const [created] = await db.select({ item: itemsTable })
          .from(creatorPlaceMaterializationsTable)
          .innerJoin(itemsTable, eq(creatorPlaceMaterializationsTable.itemId, itemsTable.id))
          .where(eq(creatorPlaceMaterializationsTable.proposalId, proposal.id))
          .limit(1);
        return created;
      })();
    if (!item) throw new Error("Ustvarjenega vnosa ni mogoče prebrati.");
    const ctx = await tenantContextForItem(item.item.id);
    await logChange({
      ...ctx,
      action: "create",
      entity: "item",
      detail: item.item.title ?? undefined,
      summary: auditSummary("Ustvarjen vnos", item.item.title),
    });
    invalidateTenantCache();
    res.status(201).json(CreateAdminPlaceResponse.parse(await itemWithMedia(item.item)));
  } catch (error) {
    res.status(error instanceof CreatorBulkApprovalError ? 409 : 503)
      .json(error instanceof AdminPlaceConflictError
        ? adminPlaceConflictResponse(error)
        : { error: error instanceof Error ? error.message : "Kraja ni bilo mogoče dodati." });
  }
});

async function itemWithMedia(
  item: typeof itemsTable.$inferSelect,
): Promise<Record<string, unknown>> {
  const media = await db
    .select()
    .from(mediaTable)
    .where(eq(mediaTable.itemId, item.id))
    .orderBy(asc(mediaTable.position));
  return { ...item, media };
}

router.post("/admin/categories/:id/items", async (req, res): Promise<void> => {
  const categoryId = firstParam(req.params["id"]);
  if (req.body && Object.prototype.hasOwnProperty.call(req.body, "gpxRoute")) {
    res.status(400).json({ error: "GPX routes can only be set by uploading a GPX file" });
    return;
  }
  if (req.body && Object.prototype.hasOwnProperty.call(req.body, "eventSchedule")) {
    const schedule = validateEventSchedule(req.body.eventSchedule);
    if (!schedule.success || schedule.data === null) {
      res.status(400).json({ error: schedule.success ? "Za nov vnos termin ne sme biti null." : schedule.error });
      return;
    }
    req.body.eventSchedule = schedule.data;
  }
  const parsed = CreateItemBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [category] = await db
    .select({ category: categoriesTable, sectionKey: sectionsTable.key })
    .from(categoriesTable)
    .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
    .where(and(eq(categoriesTable.id, categoryId), isNull(categoriesTable.deletedAt), isNull(sectionsTable.deletedAt)));
  if (!category) {
    res.status(404).json({ error: "Category not found" });
    return;
  }
  // Living Guide keeps its »Dogodki« category inside Okolica; events are not
  // places, so the admin »Dogodki« tab may add them directly.
  const isEventCategory = category.category.key === "events" || category.category.layout === "events";
  if ((category.sectionKey === "explore" || category.sectionKey === "services") && !isEventCategory) {
    res.status(409).json({ error: "Za kraje v OKOLICI uporabite iskanje krajev." });
    return;
  }
  const existing = await db
    .select({ position: itemsTable.position })
    .from(itemsTable)
    .where(eq(itemsTable.categoryId, categoryId));
  const position =
    parsed.data.position ??
    (existing.length ? Math.max(...existing.map((i) => i.position)) + 1 : 0);
  const [item] = await db
    .insert(itemsTable)
    .values({ ...cleanContentFields(parsed.data), position, categoryId })
    .returning();
  const ctx = await tenantNameForSection(category.category.sectionId);
  await logChange({
    ...ctx,
    action: "create",
    entity: "item",
    detail: parsed.data.title ?? category.category.label,
    summary: auditSummary("Ustvarjen vnos", item!.title ?? category.category.label),
  });
  res.status(201).json(CreateItemResponse.parse(await itemWithMedia(item!)));
});

router.patch("/admin/items/:id", async (req, res): Promise<void> => {
  const id = firstParam(req.params["id"]);
  if (req.body && Object.prototype.hasOwnProperty.call(req.body, "gpxRoute")) {
    res.status(400).json({ error: "GPX routes can only be set by uploading a GPX file" });
    return;
  }
  if (req.body && Object.prototype.hasOwnProperty.call(req.body, "eventSchedule")) {
    const schedule = validateEventSchedule(req.body.eventSchedule);
    if (!schedule.success) {
      res.status(400).json({ error: schedule.error });
      return;
    }
    req.body.eventSchedule = schedule.data;
  }
  const parsed = UpdateItemBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [prevItem] = await db
    .select()
    .from(itemsTable)
    .where(eq(itemsTable.id, id));
  if (!prevItem || prevItem.deletedAt || !(await activeCategory(prevItem.categoryId))) {
    res.status(404).json({ error: "Item not found in active section" });
    return;
  }
  if (prevItem && parsed.data.categoryId && parsed.data.categoryId !== prevItem.categoryId) {
    if (!(await activeCategory(parsed.data.categoryId))) {
      res.status(409).json({ error: "Target category is in trash" });
      return;
    }
    const [sourceContext, targetContext] = await Promise.all([
      tenantContextForCategory(prevItem.categoryId),
      tenantContextForCategory(parsed.data.categoryId),
    ]);
    if (!targetContext) {
      res.status(400).json({ error: "Target category not found" });
      return;
    }
    if (!sourceContext || sourceContext.tenantId !== targetContext.tenantId) {
      res.status(400).json({ error: "Items cannot be moved between tenants" });
      return;
    }
  }
  const item = await db.transaction(async (tx) => {
    // Serialize item edits with Creator writes (which also update this row).
    // Only the operator may row-lock Creator's projection: PostgreSQL requires
    // UPDATE privilege for FOR UPDATE, while the host has SELECT only.
    const [locked] = await tx.select({ id: itemsTable.id, body: itemsTable.body }).from(itemsTable)
      .where(eq(itemsTable.id, id)).for("update");
    const activeQuery = tx.select({ id: creatorPlaceMaterializationsTable.id })
      .from(creatorPlaceMaterializationsTable)
      .where(and(
        eq(creatorPlaceMaterializationsTable.itemId, id),
        eq(creatorPlaceMaterializationsTable.isActive, true),
      ))
      .limit(1);
    // Retain the materialization lock for operator edits, especially category
    // moves. Host edits only need a read to protect the machine-owned distance;
    // their item lock orders them against Creator's item mutations.
    const [activeMaterialization] = currentActor()?.kind === "host"
      ? await activeQuery
      : await activeQuery.for("update");
    const fields = cleanContentFields(parsed.data);
    if (activeMaterialization) delete fields.distanceMeters;
    const [updated] = await tx.update(itemsTable)
      .set(fields)
      .where(eq(itemsTable.id, id))
      .returning();
    if (locked && updated && fields.body !== undefined) await syncDescription(tx, id, locked.body, updated.body);
    if (!updated || !parsed.data.categoryId || currentActor()?.kind !== "owner") return updated;
    // Keep the canonical record move and its Creator attachment atomic. The
    // other proposal attachments remain deliberate additional categories.
    const [materialized] = await tx.select()
      .from(creatorPlaceMaterializationsTable)
      .where(eq(creatorPlaceMaterializationsTable.itemId, updated.id))
      .limit(1);
    if (materialized) {
      await tx.update(creatorPlaceProposalsTable)
        .set({ categoryId: parsed.data.categoryId, updatedAt: new Date() })
        .where(eq(creatorPlaceProposalsTable.id, materialized.proposalId));
      await tx.update(itemCategoryAttachmentsTable)
        .set({ categoryId: parsed.data.categoryId })
        .where(eq(itemCategoryAttachmentsTable.sourceProposalId, materialized.proposalId));
    }
    return updated;
  });
  if (!item) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  if (prevItem) {
    await markStaleForChange("item", { ...prevItem, body: item.body }, item, item.id);
  }
  // The import agent learns from operator corrections of its placements.
  // Only the category move is recorded; learning never blocks the edit.
  if (currentActor()?.kind === "owner" && prevItem.categoryId !== item.categoryId) {
    await learnFromItemMove(item.id, item.categoryId).catch((error: unknown) => {
      req.log.warn({ err: error }, "host import lesson not recorded");
    });
  }
  const [category] = await db
    .select()
    .from(categoriesTable)
    .where(eq(categoriesTable.id, item.categoryId));
  const ctx = category ? await tenantNameForSection(category.sectionId) : null;
  await logChange({
    ...ctx,
    action: "update",
    entity: "item",
    detail: contentUpdateDetail(prevItem ?? {}, item),
    summary: contentMutationSummary("item", parsed.data, item.title),
  });
  invalidateTenantCache();
  res.json(UpdateItemResponse.parse(await itemWithMedia(item)));
});

router.post("/admin/items/:id/translate-missing", async (req, res): Promise<void> => {
  const parsed = TranslateMissingItemFieldsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Prevajalski osnutki niso veljavni." });
    return;
  }
  const itemId = firstParam(req.params["id"]);
  const ctx = await tenantContextForItem(itemId);
  if (!ctx) {
    res.status(404).json({ error: "Vnos ni najden." });
    return;
  }
  try {
    const drafts = parsed.data.translations.map((draft) => ({
      language: draft.language,
      title: sanitizePlain(draft.title),
      description: sanitizeBody(draft.description),
    }));
    // Item-dialog generation is deliberately source-first: an empty Slovenian
    // field stays empty instead of falling back to an existing target language.
    const translations = (await translateMissingEditorial(drafts, undefined, "sl", {
      log: (event, metadata) => req.log.warn({ event, ...metadata }, "Item draft translation provider attempt"),
    })).map((translation) => {
      const title = translation.title == null ? null : sanitizePlain(translation.title);
      const description = translation.description == null ? null : sanitizeBody(translation.description);
      if ((title != null && !hasMeaningfulEditorialText(title)) ||
        (description != null && !hasMeaningfulEditorialText(description))) {
        throw new TranslationFailure("invalid_output", null, null);
      }
      return { language: translation.language, title, description };
    });
    res.json(TranslateMissingItemFieldsResponse.parse({ translations }));
  } catch (error) {
    const failure = normalizeTranslationFailure(error);
    req.log.warn({ category: failure.category, httpStatus: failure.httpStatus, code: failure.code, itemId, tenantId: ctx.tenantId }, "Item draft translation failed");
    res.status(502).json({ error: translationFailureMessage(failure) });
  }
});

router.get("/admin/items/:id/creator-status", async (req, res): Promise<void> => {
  try {
    res.json(GetItemCreatorStatusResponse.parse(
      await getItemCreatorStatus(firstParam(req.params["id"])),
    ));
  } catch (error) {
    res.status(404).json({ error: error instanceof Error ? error.message : "Vnos ni najden." });
  }
});

router.post("/admin/items/:id/distance/recompute", async (req, res): Promise<void> => {
  const itemId = firstParam(req.params["id"]);
  const ctx = await tenantContextForItem(itemId);
  try {
    const result = await recomputeItemDistance(itemId);
    await logChange({
      ...ctx,
      action: "update",
      entity: "item",
      summary: "Ponovno izračunana razdalja vnosa",
    });
    invalidateTenantCache();
    res.json(RecomputeItemDistanceResponse.parse(result));
  } catch (error) {
    const status = error instanceof ItemDistanceError
      ? error.kind === "not-found" ? 404 : error.kind === "conflict" ? 409 : 422
      : 500;
    res.status(status).json({
      error: error instanceof Error ? error.message : "Razdalje ni mogoče preračunati.",
    });
  }
});

router.post("/admin/items/:id/coordinates", requireOperator, async (req, res): Promise<void> => {
  const parsed = PinHostDraftItemBody.safeParse(req.body);
  if (!parsed.success || !parsed.data.locationText.trim()) {
    res.status(400).json({ error: "Vnesite veljavno točko in opis lokacije." });
    return;
  }
  const itemId = firstParam(req.params["id"]);
  try {
    const result = await pinHostDraftItem({ itemId, ...parsed.data });
    // The DB mutation has committed. Evict even if the subsequent audit write
    // fails and the generic successful-response invalidator cannot run.
    invalidateTenantCache();
    await logChange({
      ...await tenantContextForItem(itemId), action: "update", entity: "item",
      summary: "Določena točka gostiteljevega osnutka",
    });
    res.json(PinHostDraftItemResponse.parse(result));
  } catch (error) {
    res.status(error instanceof AdminPlaceConflictError ? 409 :
      error instanceof ItemDistanceError
        ? error.kind === "not-found" ? 404 : error.kind === "conflict" ? 409 : 422
        : 503).json(error instanceof AdminPlaceConflictError
      ? adminPlaceConflictResponse(error)
      : { error: error instanceof Error ? error.message : "Točke ni bilo mogoče določiti." });
  }
});

router.post("/admin/items/:id/creator/photos/discover", async (req, res): Promise<void> => {
  const itemId = firstParam(req.params["id"]);
  const ctx = await tenantContextForItem(itemId);
  if (!ctx) {
    res.status(404).json({ error: "Vnos ni najden." });
    return;
  }
  try {
    res.json(DiscoverItemCreatorPhotosResponse.parse(
      await discoverCreatorPhotosForItem(ctx.tenantId, itemId),
    ));
  } catch (error) {
    const status = error instanceof CreatorPhotoError && error.kind === "not-found" ? 404 : 502;
    req.log.warn({ error, itemId }, "Targeted Creator Wikimedia discovery failed");
    res.status(status).json({ error: error instanceof Error ? error.message : "Wikimedia discovery failed." });
  }
});

router.get("/admin/items/:id/creator/photo-proposals", async (req, res): Promise<void> => {
  const itemId = firstParam(req.params["id"]);
  const ctx = await tenantContextForItem(itemId);
  if (!ctx) {
    res.status(404).json({ error: "Vnos ni najden." });
    return;
  }
  res.json(ListItemCreatorPhotoProposalsResponse.parse(
    JSON.parse(JSON.stringify(await listCreatorPhotoProposals(ctx.tenantId, itemId))),
  ));
});

// Soft delete: the item moves to the trash and can be restored for 30 days.
router.delete("/admin/items/:id", async (req, res): Promise<void> => {
  const id = firstParam(req.params["id"]);
  const [item] = await db
    .update(itemsTable)
    .set({ deletedAt: new Date() })
    .where(and(eq(itemsTable.id, id), isNull(itemsTable.deletedAt)))
    .returning();
  if (!item) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const ctx = await tenantContextForItem(item.id);
  await logChange({
    ...ctx,
    action: "delete",
    entity: "item",
    detail: item.title ?? undefined,
    summary: auditSummary("Premaknjen v koš vnos", item.title),
  });
  res.sendStatus(204);
});

router.post("/admin/items/:id/duplicate", async (req, res): Promise<void> => {
  const id = firstParam(req.params["id"]);
  const [source] = await db
    .select()
    .from(itemsTable)
    .where(eq(itemsTable.id, id));
  if (!source || source.deletedAt || !(await activeCategory(source.categoryId))) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const { id: _id, ...rest } = source;
  // Shift later siblings down to keep the duplicate adjacent and positions unique.
  await db
    .update(itemsTable)
    .set({ position: sql`${itemsTable.position} + 1` })
    .where(
      sql`${itemsTable.categoryId} = ${source.categoryId} and ${itemsTable.position} > ${source.position}`,
    );
  const [item] = await db
    .insert(itemsTable)
    .values({
      ...rest,
      title: source.title ? `${source.title} (kopija)` : source.title,
      position: source.position + 1,
    })
    .returning();
  const media = await db
    .select()
    .from(mediaTable)
    .where(eq(mediaTable.itemId, id))
    .orderBy(asc(mediaTable.position));
  if (media.length) {
    await db.insert(mediaTable).values(
      media.map(({ id: _m, itemId: _i, ...mediaRest }) => ({
        ...mediaRest,
        itemId: item!.id,
      })),
    );
  }
  const ctx = await tenantContextForItem(item!.id);
  await logChange({
    ...ctx,
    action: "duplicate",
    entity: "item",
    detail: item!.title ?? undefined,
    summary: auditSummary("Podvojen vnos", item!.title),
  });
  res.status(201).json(DuplicateItemResponse.parse(await itemWithMedia(item!)));
});

router.post("/admin/items/reorder", async (req, res): Promise<void> => {
  const parsed = ReorderItemsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { ids } = parsed.data;
  if (new Set(ids).size !== ids.length || ids.length === 0) {
    res.status(400).json({ error: "ids must be unique and non-empty" });
    return;
  }
  const rows = await db
    .select({ id: itemsTable.id, parent: itemsTable.categoryId })
    .from(itemsTable)
    .where(and(inArray(itemsTable.id, ids), isNull(itemsTable.deletedAt)));
  const parents = new Set(rows.map((r) => r.parent));
  if (rows.length !== ids.length || parents.size !== 1) {
    res.status(400).json({ error: "ids must all belong to the same category" });
    return;
  }
  if (!(await activeCategory([...parents][0]!))) {
    res.status(409).json({ error: "Category or section is in trash" });
    return;
  }
  // Soft-deleted siblings live in the trash and are not part of the visible order.
  const siblings = await db
    .select({ id: itemsTable.id })
    .from(itemsTable)
    .where(and(eq(itemsTable.categoryId, [...parents][0]!), isNull(itemsTable.deletedAt)));
  if (siblings.length !== ids.length) {
    res.status(400).json({ error: "ids must include every item of the category" });
    return;
  }
  await db.transaction(async (tx) => {
    for (let i = 0; i < ids.length; i++) {
      await tx
        .update(itemsTable)
        .set({ position: i })
        .where(eq(itemsTable.id, ids[i]!));
    }
  });
  const ctx = await tenantContextForItem(ids[0]!);
  await logChange({ ...ctx, action: "reorder", entity: "item", detail: `${ids.length} items`, summary: "Spremenjen vrstni red vnosov" });
  res.json({ ok: true });
});

// ---------- Media ----------

router.post("/admin/items/:id/media", async (req, res): Promise<void> => {
  const itemId = firstParam(req.params["id"]);
  const parsed = AddItemMediaBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  // Every writer of item media takes this same row lock (including multipart
  // uploads and Commons approval) before allocating a gallery position.
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT 1 FROM ${itemsTable} WHERE ${itemsTable.id} = ${itemId} FOR UPDATE`);
    const [item] = await tx.select().from(itemsTable)
      .where(eq(itemsTable.id, itemId));
    if (!item) return null;
    const existing = await tx.select({ position: mediaTable.position })
      .from(mediaTable).where(eq(mediaTable.itemId, itemId));
    const position = parsed.data.position ??
      (existing.length ? Math.max(...existing.map((m) => m.position)) + 1 : 0);
    const [media] = await tx.insert(mediaTable)
      .values({ ...parsed.data, position, itemId }).returning();
    return { item, media: media! };
  });
  if (!result) {
    res.status(404).json({ error: "Item not found" });
    return;
  }
  const { item, media } = result;
  const ctx = await tenantContextForItem(itemId);
  await logChange({ ...ctx, action: "create", entity: "media", detail: item.title ?? "Media added", summary: auditSummary("Dodana predstavnost", item.title) });
  res.status(201).json(AddItemMediaResponse.parse(media));
});

// Žariščna točka izreza (izrez-wifi-eposta.md §1a): odstotka, ki povesta,
// katera točka fotografije mora ostati vidna v vsakem okvirju.
router.patch("/admin/media/:id", async (req, res): Promise<void> => {
  const id = firstParam(req.params["id"]);
  const parsed = UpdateMediaBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [before] = await db.select().from(mediaTable).where(eq(mediaTable.id, id));
  if (parsed.data.isPanorama && before && (before.kind !== "image" || before.purpose !== "item")) {
    res.status(400).json({ error: "Panorama mora biti fotografija vnosa." });
    return;
  }
  const [media] = await db
    .update(mediaTable)
    .set(parsed.data)
    .where(eq(mediaTable.id, id))
    .returning();
  if (!media) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const ctx = media.itemId ? await tenantContextForItem(media.itemId) : null;
  await logChange({
    ...ctx,
    action: "update",
    entity: "media",
    detail: before?.position !== media.position ? "Media position updated" : "Media metadata updated",
    summary: mediaMutationSummary(parsed.data, ctx?.title),
  });
  res.json(UpdateMediaResponse.parse(media));
});

router.delete("/admin/media/:id", async (req, res): Promise<void> => {
  const id = firstParam(req.params["id"]);
  const [media] = await db
    .delete(mediaTable)
    .where(eq(mediaTable.id, id))
    .returning();
  if (!media) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const ctx = media.itemId ? await tenantContextForItem(media.itemId) : null;
  await logChange({ ...ctx, action: "delete", entity: "media", detail: "Media removed", summary: auditSummary("Odstranjena predstavnost", ctx?.title) });
  res.sendStatus(204);
});

router.post("/admin/media/reorder", async (req, res): Promise<void> => {
  const parsed = ReorderMediaBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { ids } = parsed.data;
  if (new Set(ids).size !== ids.length || ids.length === 0) {
    res.status(400).json({ error: "ids must be unique and non-empty" });
    return;
  }
  const rows = await db
    .select({ id: mediaTable.id, parent: mediaTable.itemId })
    .from(mediaTable)
    .where(inArray(mediaTable.id, ids));
  const parents = new Set(rows.map((r) => r.parent));
  if (rows.length !== ids.length || parents.size !== 1) {
    res.status(400).json({ error: "ids must all belong to the same item" });
    return;
  }
  await db.transaction(async (tx) => {
    for (let i = 0; i < ids.length; i++) {
      await tx
        .update(mediaTable)
        .set({ position: i })
        .where(eq(mediaTable.id, ids[i]!));
    }
  });
  const ctx = rows[0]!.parent ? await tenantContextForItem(rows[0]!.parent) : null;
  await logChange({ ...ctx, action: "reorder", entity: "media", detail: `${ids.length} media`, summary: auditSummary("Spremenjen vrstni red predstavnosti", ctx?.title) });
  res.json({ ok: true });
});

// ---------- Translations ----------

/**
 * Item descriptions are handled in the item transaction by syncDescription.
 * Mark existing translations of other changed source fields as STALE — never
 * delete them. The admin shows "izvirnik se je spremenil" and keeps the old
 * translation visible; losing an afternoon of translation work because the
 * source moved a comma is the worse failure.
 */
async function markStaleForChange(
  model: "tenant" | "section" | "category" | "item",
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  recordId: string
): Promise<void> {
  const changed: string[] = [];
  for (const key of Object.keys(after)) {
    if (key in before && before[key] !== after[key]) changed.push(key);
  }
  if (changed.includes("eventSchedule")) {
    const previous = before["eventSchedule"] as Record<string, unknown> | null;
    const next = after["eventSchedule"] as Record<string, unknown> | null;
    for (const key of ["locationText", "ageText"]) {
      if (previous?.[key] !== next?.[key]) changed.push(`eventSchedule.${key}`);
    }
  }
  if (!changed.length) return;
  const rows = await db
    .select()
    .from(translationsTable)
    .where(
      and(
        eq(translationsTable.recordId, recordId),
        eq(translationsTable.stale, false)
      )
    );
  const staleIds = rows
    .filter((r) => r.model === model)
    .filter((r) =>
      changed.some((f) => r.field === f || r.field.startsWith(`${f}[`))
    )
    .map((r) => r.id);
  if (staleIds.length) {
    await db
      .update(translationsTable)
      .set({ stale: true })
      .where(inArray(translationsTable.id, staleIds));
  }
}

router.get("/admin/translations", async (req, res): Promise<void> => {
  const model =
    typeof req.query["model"] === "string" ? req.query["model"] : undefined;
  const recordId =
    typeof req.query["recordId"] === "string"
      ? req.query["recordId"]
      : undefined;
  if (!model || !recordId) {
    res.status(400).json({ error: "model and recordId are required" });
    return;
  }
  const rows = await db
    .select()
    .from(translationsTable)
    .where(
      inArray(translationsTable.recordId, [recordId]),
    );
  res.json(
    ListTranslationsResponse.parse(rows.filter((r) => r.model === model)),
  );
});

router.put("/admin/translations", async (req, res): Promise<void> => {
  const parsed = UpsertTranslationBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { model, recordId, field, lang, value } = parsed.data;
  if (model === "tenant" && field === "address") {
    res.status(409).json({ error: "Naslov je enoten za vse jezike. Uredite ga v nastavitvah nastanitve." });
    return;
  }
  const existing = await db
    .select()
    .from(translationsTable)
    .where(eq(translationsTable.recordId, recordId));
  const match = existing.find(
    (t) => t.model === model && t.field === field && t.lang === lang,
  );
  // body/noteText and their paragraphs are rich text like the source field
  // (noteText is rendered as HTML in the guest app — plain bi mu slekel oznake).
  const rich = isRichField(field);
  const clean = rich ? sanitizeBody(value) : sanitizePlain(value);
  if (match) {
    if (value === "") {
      await db
        .delete(translationsTable)
        .where(eq(translationsTable.id, match.id));
    } else {
      await db
        .update(translationsTable)
        .set({ value: clean, stale: false, updatedAt: new Date() })
        .where(eq(translationsTable.id, match.id));
    }
  } else if (value !== "") {
    await db.insert(translationsTable).values({
      model,
      recordId,
      field,
      lang,
      value: clean,
    });
  }
  invalidateTenantCache();
  const ctx = await translationAuditContext(model, recordId);
  await logChange({
    ...ctx,
    action: value === "" ? "delete" : match ? "update" : "create",
    entity: "translation",
    detail: `${ctx?.title ?? model} · ${lang} · ${field}`,
    summary: auditSummary(value === "" ? "Odstranjen prevod" : "Spremenjeno besedilo", ctx?.title, languageLabel(lang)),
  });
  res.json(UpsertTranslationResponse.parse({ ok: true }));
});

// ---------- Vzdrževanje ----------

/**
 * Enkratna normalizacija vse vsebine skozi sanitizer (b→strong, i→em, …).
 * Idempotentno — drugi zagon vrne 0. Vrne seznam spremenjenih polj in število.
 */
router.post("/admin/maintenance/normalize-content", async (_req, res): Promise<void> => {
  const { count, changes } = await normalizeAllContent();
  // Samo metapodatki — vrednosti lahko vsebujejo WiFi gesla in kontakte,
  // zato ne sodijo v centralne dnevnike.
  for (const c of changes) {
    console.log(`[normalize-content] ${c.table} ${c.id} ${c.field}`);
  }
  await logChange({
    action: "maintenance",
    entity: "normalize-content",
    detail: `Normalizacija vsebine: ${count} spremenjenih polj`,
    summary: "Normalizirana vsebina vodnika",
  });
  invalidateTenantCache();
  res.json({
    ok: true,
    count,
    changes: changes.map((c) => ({ table: c.table, id: c.id, field: c.field })),
  });
});

// ---------- Trash ("Nedavno izbrisano") ----------

const TRASH_DAYS = 30;

/** Permanently remove entries deleted more than 30 days ago (lazy purge). */
async function purgeExpired(tenantId: string): Promise<void> {
  const cutoff = new Date(Date.now() - TRASH_DAYS * 24 * 60 * 60 * 1000);
  const sectionIds = (
    await db
      .select({ id: sectionsTable.id })
      .from(sectionsTable)
      .where(and(eq(sectionsTable.tenantId, tenantId), isNull(sectionsTable.deletedAt)))
  ).map((s) => s.id);
  if (sectionIds.length === 0) return;
  const catIds = (
    await db
      .select({ id: categoriesTable.id })
      .from(categoriesTable)
      .where(inArray(categoriesTable.sectionId, sectionIds))
  ).map((c) => c.id);
  await db.transaction(async (tx) => {
    if (catIds.length > 0) {
      await tx
        .delete(itemsTable)
        .where(
          and(
            inArray(itemsTable.categoryId, catIds),
            sql`${itemsTable.deletedAt} < ${cutoff}`,
          ),
        );
    }
    await tx
      .delete(categoriesTable)
      .where(
        and(
          inArray(categoriesTable.sectionId, sectionIds),
          sql`${categoriesTable.deletedAt} < ${cutoff}`,
        ),
      );
  });
}

router.get("/admin/tenants/:id/trash", async (req, res): Promise<void> => {
  res.set("Cache-Control", "no-store");
  const tenantId = firstParam(req.params["id"]);
  const [tenant] = await db
    .select({ id: tenantsTable.id })
    .from(tenantsTable)
    .where(eq(tenantsTable.id, tenantId));
  if (!tenant) {
    res.status(404).json({ error: "Tenant not found" });
    return;
  }
  // Expiry cleanup is permanent deletion, so it must never run inside a
  // client request. Smart360 performs it when an operator opens the trash.
  if (currentActor()?.kind === "owner") {
    await purgeExpired(tenantId);
  }
  const sections = await db.select({
    id: sectionsTable.id,
    title: sectionsTable.title,
    deletedAt: sectionsTable.deletedAt,
  }).from(sectionsTable).where(and(
    eq(sectionsTable.tenantId, tenantId),
    sql`${sectionsTable.deletedAt} IS NOT NULL`,
  ));
  const categories = await db
    .select({
      id: categoriesTable.id,
      label: categoriesTable.label,
      sectionId: sectionsTable.id,
      sectionTitle: sectionsTable.title,
      parentTrashed: sectionsTable.deletedAt,
      deletedAt: categoriesTable.deletedAt,
    })
    .from(categoriesTable)
    .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
    .where(
      and(
        eq(sectionsTable.tenantId, tenantId),
        sql`${categoriesTable.deletedAt} IS NOT NULL`,
      ),
    );
  // Items deleted directly (their category is still alive); items that went to
  // the trash together with their category are represented by the category row.
  const items = await db
    .select({
      id: itemsTable.id,
      title: itemsTable.title,
      categoryLabel: categoriesTable.label,
      sectionId: sectionsTable.id,
      parentTrashed: sectionsTable.deletedAt,
      deletedAt: itemsTable.deletedAt,
    })
    .from(itemsTable)
    .innerJoin(categoriesTable, eq(itemsTable.categoryId, categoriesTable.id))
    .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
    .where(
      and(
        eq(sectionsTable.tenantId, tenantId),
        sql`${itemsTable.deletedAt} IS NOT NULL`,
        isNull(categoriesTable.deletedAt),
      ),
    );
  res.json({
    sections: sections.map((s) => ({ ...s, deletedAt: s.deletedAt?.toISOString() ?? null })),
    categories: categories.map((c) => ({
      ...c,
      parentTrashed: Boolean(c.parentTrashed),
      deletedAt: c.deletedAt?.toISOString() ?? null,
    })),
    items: items.map((i) => ({
      ...i,
      parentTrashed: Boolean(i.parentTrashed),
      deletedAt: i.deletedAt?.toISOString() ?? null,
    })),
    retentionDays: TRASH_DAYS,
  });
});

router.post("/admin/categories/:id/restore", async (req, res): Promise<void> => {
  const id = firstParam(req.params["id"]);
  const [parent] = await db.select({ sectionId: categoriesTable.sectionId })
    .from(categoriesTable).where(eq(categoriesTable.id, id));
  if (!parent || !(await activeSection(parent.sectionId))) {
    res.status(409).json({ error: "Restore the section first" });
    return;
  }
  const [category] = await db
    .update(categoriesTable)
    .set({ deletedAt: null })
    .where(and(eq(categoriesTable.id, id), sql`${categoriesTable.deletedAt} IS NOT NULL`))
    .returning();
  if (!category) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const ctx = await tenantNameForSection(category.sectionId);
  await logChange({ ...ctx, action: "restore", entity: "category", detail: category.label, summary: auditSummary("Obnovljena kategorija", category.label) });
  res.json({ ok: true });
});

router.post("/admin/items/:id/restore", async (req, res): Promise<void> => {
  const id = firstParam(req.params["id"]);
  const [parent] = await db.select({ sectionId: categoriesTable.sectionId })
    .from(itemsTable).innerJoin(categoriesTable, eq(itemsTable.categoryId, categoriesTable.id))
    .where(eq(itemsTable.id, id));
  if (!parent || !(await activeSection(parent.sectionId))) {
    res.status(409).json({ error: "Restore the section first" });
    return;
  }
  const [item] = await db
    .update(itemsTable)
    .set({ deletedAt: null })
    .where(and(eq(itemsTable.id, id), sql`${itemsTable.deletedAt} IS NOT NULL`))
    .returning();
  if (!item) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  // If the parent category is itself in the trash, bring it back too —
  // otherwise the restored item would be invisible everywhere.
  await db
    .update(categoriesTable)
    .set({ deletedAt: null })
    .where(and(eq(categoriesTable.id, item.categoryId), sql`${categoriesTable.deletedAt} IS NOT NULL`));
  const ctx = await tenantContextForItem(item.id);
  await logChange({ ...ctx, action: "restore", entity: "item", detail: item.title ?? undefined, summary: auditSummary("Obnovljen vnos", item.title) });
  res.json({ ok: true });
});

router.delete("/admin/categories/:id/purge", async (req, res): Promise<void> => {
  const id = firstParam(req.params["id"]);
  const [category] = await db
    .delete(categoriesTable)
    .where(and(eq(categoriesTable.id, id), sql`${categoriesTable.deletedAt} IS NOT NULL`))
    .returning();
  if (!category) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const ctx = await tenantNameForSection(category.sectionId);
  await logChange({ ...ctx, action: "purge", entity: "category", detail: category.label, summary: auditSummary("Trajno odstranjena kategorija", category.label) });
  res.sendStatus(204);
});

router.delete("/admin/items/:id/purge", async (req, res): Promise<void> => {
  const id = firstParam(req.params["id"]);
  const ctx = await tenantContextForItem(id);
  const [item] = await db
    .delete(itemsTable)
    .where(and(eq(itemsTable.id, id), sql`${itemsTable.deletedAt} IS NOT NULL`))
    .returning();
  if (!item) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  await logChange({ ...ctx, action: "purge", entity: "item", detail: item.title ?? undefined, summary: auditSummary("Trajno odstranjen vnos", item.title) });
  res.sendStatus(204);
});

export default router;
