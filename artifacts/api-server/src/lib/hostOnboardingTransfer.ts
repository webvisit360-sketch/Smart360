import {
  categoriesTable,
  db,
  hostOnboardingPhotosTable,
  hostOnboardingRoundsTable,
  hostOnboardingTransfersTable,
  itemsTable,
  mediaTable,
  sectionsTable,
  tenantsTable,
  type HostOnboardingData,
} from "@workspace/db";
import { suggestCategoryIcon } from "@workspace/category-icons";
import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { ObjectStorageService } from "./objectStorage";
import { storePhotoVariants } from "../routes/storage";
import { createCategoryWithTooling } from "./categoryTooling";
import {
  applyCanonicalHostOnboardingPatch,
  ensureHostOnboardingGalleryItem,
} from "./hostOnboardingCanonical";
import {
  isPackage,
  packageChanges,
  PACKAGE_SCALAR_FIELDS,
  same,
  withoutGpx,
  type PackageData,
} from "./hostOnboardingPackage";
import {
  normalizeHostOnboardingData,
  processHostRecommendationIntents,
  type HostResolutionDependencies,
  type RecommendationProcessing,
} from "./hostOnboarding";
import { logChange } from "./changelog";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Photo = typeof hostOnboardingPhotosTable.$inferSelect;

const storage = new ObjectStorageService();

export const onboardingPhotoProvenance = (photoId: string) =>
  JSON.stringify({ source: "host-onboarding", photoId });
export const onboardingPhotoFileName = (photoId: string) => `onboarding-${photoId}.jpg`;

/** Ids the package updates or deletes that must still exist in the guide draft. */
async function missingReferences(tx: Transaction, tenantId: string, pkg: PackageData): Promise<string[]> {
  const base = pkg.staging.baseline;
  const created = new Set(pkg.staging.createdItemIds);
  const baseItems = new Map((base.canonicalItems ?? []).map((row) => [row.id, row]));
  const labels = new Map<string, string>();
  for (const row of pkg.canonicalItems ?? []) {
    if (created.has(row.id)) continue;
    if (!same(withoutGpx(row), withoutGpx(baseItems.get(row.id))) || pkg.staging.gpx[row.id] !== undefined ||
        (pkg.media ?? []).some((media) => media.itemId === row.id && pkg.staging.stagedMediaIds.includes(media.id))) {
      labels.set(row.id, `Vnos »${row.title || "brez naslova"}«`);
    }
  }
  for (const area of ["contacts", "offers", "events"] as const) {
    const baseIds = new Set(base[area].map((row) => row.id));
    if (!same(pkg[area], base[area])) {
      for (const row of pkg[area]) if (baseIds.has(row.id)) labels.set(row.id, `»${row.name}«`);
    }
    for (const id of pkg.staging.deleted[area]) {
      const row = base[area].find((entry) => entry.id === id);
      labels.set(id, `»${row?.name ?? id}« (brisanje)`);
    }
  }
  const itemIds = [...labels.keys()];
  const present = itemIds.length
    ? new Set((await tx.select({ id: itemsTable.id }).from(itemsTable)
        .innerJoin(categoriesTable, eq(itemsTable.categoryId, categoriesTable.id))
        .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
        .where(and(
          eq(sectionsTable.tenantId, tenantId),
          inArray(itemsTable.id, itemIds),
          isNull(itemsTable.deletedAt),
          isNull(categoriesTable.deletedAt),
          isNull(sectionsTable.deletedAt),
        ))).map((row) => row.id))
    : new Set<string>();
  const missing = itemIds.filter((id) => !present.has(id)).map((id) => labels.get(id)!);

  const baseMedia = new Map((base.media ?? []).map((row) => [row.id, row]));
  const mediaIds = [
    ...(pkg.media ?? []).filter((row) => baseMedia.has(row.id) && !same(row, baseMedia.get(row.id)))
      .map((row) => row.id),
    ...pkg.staging.deleted.media,
  ];
  if (mediaIds.length) {
    // Scope through the owning entry: legacy media rows have no tenant_id.
    const found = new Set((await tx.select({ id: mediaTable.id }).from(mediaTable)
      .innerJoin(itemsTable, eq(mediaTable.itemId, itemsTable.id))
      .innerJoin(categoriesTable, eq(itemsTable.categoryId, categoriesTable.id))
      .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
      .where(and(eq(sectionsTable.tenantId, tenantId), inArray(mediaTable.id, mediaIds))))
      .map((row) => row.id));
    const lost = mediaIds.filter((id) => !found.has(id)).length;
    if (lost) missing.push(`${lost} fotografij/videov vnosov`);
  }
  return missing;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type TransferResult =
  | { ok: true; transferId: string; changes: number; recommendationProcessing: RecommendationProcessing }
  | { ok: false; status: number; message: string; missing?: string[] };

/** Ids of the round and every earlier untransferred round it carries. */
const carriedRoundIds = (roundId: string, pkg: PackageData) => [roundId, ...pkg.staging.inheritedRoundIds];

/**
 * The only path from a host package into the guide draft. Runs on the
 * operator's explicit command, in one transaction, and records the transfer
 * so it can never apply twice. Guest-visible content still waits for Publish.
 */
export async function transferHostOnboarding(
  tenantId: string,
  roundId: string,
  dependencies: HostResolutionDependencies = {},
): Promise<TransferResult> {
  const [round] = await db.select().from(hostOnboardingRoundsTable).where(and(
    eq(hostOnboardingRoundsTable.id, roundId),
    eq(hostOnboardingRoundsTable.tenantId, tenantId),
  )).limit(1);
  if (!round) return { ok: false, status: 404, message: "Obrazec ne obstaja." };
  const pkg = normalizeHostOnboardingData(round.draftData);
  if (!isPackage(pkg)) {
    return { ok: false, status: 409, message: "Ta obrazec je bil oddan pred pregledom in je že v vodniku." };
  }
  if (round.status !== "submitted") {
    return { ok: false, status: 409, message: "Gostitelj obrazca še ni oddal." };
  }
  const [tenant] = await db.select({ slug: tenantsTable.slug, name: tenantsTable.name })
    .from(tenantsTable).where(eq(tenantsTable.id, tenantId)).limit(1);
  if (!tenant) return { ok: false, status: 404, message: "Namestitev ne obstaja." };

  // Image variants are written before the transaction (object storage is not
  // transactional). Re-running after a failure rewrites the same keys.
  const photos = await db.select().from(hostOnboardingPhotosTable).where(and(
    inArray(hostOnboardingPhotosTable.onboardingId, carriedRoundIds(round.id, pkg)),
    eq(hostOnboardingPhotosTable.status, "submitted"),
  ));
  for (const photo of photos) {
    const [bytes] = await storage.getObjectEntityFile(photo.objectPath).then((file) => file.download());
    await storePhotoVariants(tenant.slug, onboardingPhotoFileName(photo.id), bytes);
  }

  const outcome = await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(hostOnboardingRoundsTable)
      .where(eq(hostOnboardingRoundsTable.id, round.id)).limit(1).for("update");
    if (!locked || locked.revision !== round.revision || locked.status !== "submitted") {
      return { ok: false, status: 409, message: "Obrazec se je medtem spremenil. Osvežite stran." } as const;
    }
    const [done] = await tx.select({ id: hostOnboardingTransfersTable.id }).from(hostOnboardingTransfersTable)
      .where(eq(hostOnboardingTransfersTable.onboardingId, round.id)).limit(1);
    if (done) return { ok: false, status: 409, message: "Ta obrazec je že prenesen v vodnik." } as const;
    const [later] = await tx.select({ id: hostOnboardingRoundsTable.id }).from(hostOnboardingRoundsTable)
      .where(and(
        eq(hostOnboardingRoundsTable.tenantId, tenantId),
        gt(hostOnboardingRoundsTable.round, round.round),
      )).limit(1);
    if (later) {
      return { ok: false, status: 409, message: "Obrazec je ponovno odprt; prenesite novejšo oddajo." } as const;
    }
    const missing = await missingReferences(tx, tenantId, pkg);
    if (missing.length) {
      return {
        ok: false, status: 409, missing,
        message: "Nekateri vnosi, ki jih obrazec spreminja, v vodniku ne obstajajo več.",
      } as const;
    }
    const base = pkg.staging.baseline;

    for (const category of pkg.staging.createdCategories) {
      const [exists] = await tx.select({ id: categoriesTable.id }).from(categoriesTable)
        .where(eq(categoriesTable.id, category.id)).limit(1);
      if (exists) continue;
      const [section] = await tx.select({ id: sectionsTable.id }).from(sectionsTable).where(and(
        eq(sectionsTable.tenantId, tenantId),
        eq(sectionsTable.key, category.sectionKey),
        isNull(sectionsTable.deletedAt),
      )).limit(1);
      if (!section) throw new Error("Razdelek za novo kategorijo ne obstaja.");
      await createCategoryWithTooling(tx, section.id, {
        id: category.id,
        key: category.key,
        label: category.label,
        icon: suggestCategoryIcon(category.label),
        layout: category.sectionKey === "offer" ? "products" : "cards",
        exploreGroup: category.exploreGroup ?? (category.sectionKey === "offer" ? "najem" : "vase_bivanje"),
      });
    }

    const created = new Set(pkg.staging.createdItemIds);
    const baseItems = new Map((base.canonicalItems ?? []).map((row) => [row.id, row]));
    const patch: Partial<HostOnboardingData> = {};
    for (const key of PACKAGE_SCALAR_FIELDS) {
      if (!same(pkg[key], base[key])) patch[key] = pkg[key];
    }
    if (!same(pkg.contacts, base.contacts)) patch.contacts = pkg.contacts;
    if (!same(pkg.offers, base.offers)) patch.offers = pkg.offers;
    if (!same(pkg.events, base.events)) patch.events = pkg.events;
    // Imported Okolica places are listed in the form as recommendation rows
    // with the same id: a row the operator removed is not created, and a
    // renamed row carries its new name.
    const placeNames = new Map(pkg.recommendations.map((row) => [row.id, row.name.trim()]));
    const droppedPlaces = new Set((pkg.canonicalItems ?? [])
      .filter((row) => created.has(row.id) && row.sectionKey !== "stay" && !placeNames.get(row.id))
      .map((row) => row.id));
    const items = (pkg.canonicalItems ?? [])
      .filter((row) => !droppedPlaces.has(row.id))
      .filter((row) => created.has(row.id) || !same(withoutGpx(row), withoutGpx(baseItems.get(row.id))))
      .map((row) => created.has(row.id) && row.sectionKey !== "stay" ? { ...row, title: placeNames.get(row.id)! } : row);
    if (items.length) patch.canonicalItems = items;
    if (pkg.staging.deleted.contacts.length) patch.deleteContactIds = pkg.staging.deleted.contacts;
    if (pkg.staging.deleted.offers.length) patch.deleteOfferIds = pkg.staging.deleted.offers;
    if (pkg.staging.deleted.events.length) patch.deleteEventIds = pkg.staging.deleted.events;
    await applyCanonicalHostOnboardingPatch(tx, tenantId, patch, { createdItemIds: created });

    // Operator reset: Okolica places and stay entries go to the trash
    // (restorable with their photos). Rows already gone are skipped.
    const trashIds = [...new Set([
      ...(pkg.staging.deleted.recommendations ?? []),
      ...(pkg.staging.deleted.items ?? []),
    ])].filter((id) => UUID_PATTERN.test(id));
    if (trashIds.length) {
      const owned = (await tx.select({ id: itemsTable.id }).from(itemsTable)
        .innerJoin(categoriesTable, eq(itemsTable.categoryId, categoriesTable.id))
        .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
        .where(and(
          eq(sectionsTable.tenantId, tenantId),
          inArray(itemsTable.id, trashIds),
          isNull(itemsTable.deletedAt),
        )).for("update")).map((row) => row.id);
      if (owned.length) {
        await tx.update(itemsTable).set({ deletedAt: new Date() }).where(inArray(itemsTable.id, owned));
      }
    }

    const staged = new Set(pkg.staging.stagedMediaIds);
    for (const media of (pkg.media ?? []).filter((row) => staged.has(row.id) && !(row.itemId && droppedPlaces.has(row.itemId)))) {
      await tx.insert(mediaTable).values({
        id: media.id,
        itemId: media.itemId,
        tenantId,
        kind: media.kind,
        isPanorama: media.kind !== "video" && !!media.isPanorama,
        url: media.url,
        alt: media.alt || null,
        position: media.position,
        posterUrl: media.posterUrl,
        durationSec: media.durationSec,
        width: media.width ?? null,
        height: media.height ?? null,
        focusX: media.focusX ?? 50,
        focusY: media.focusY ?? 50,
      });
    }
    const baseMedia = new Map((base.media ?? []).map((row) => [row.id, row]));
    const mediaUpdates = (pkg.media ?? []).filter((row) =>
      baseMedia.has(row.id) && !same(row, baseMedia.get(row.id))
    );
    if (mediaUpdates.length || pkg.staging.deleted.media.length) {
      await applyCanonicalHostOnboardingPatch(tx, tenantId, {
        ...(mediaUpdates.length ? { media: mediaUpdates } : {}),
        ...(pkg.staging.deleted.media.length ? { deleteMediaIds: pkg.staging.deleted.media } : {}),
      });
    }

    for (const [itemId, route] of Object.entries(pkg.staging.gpx)) {
      if (droppedPlaces.has(itemId)) continue;
      await tx.update(itemsTable).set({ gpxRoute: route }).where(eq(itemsTable.id, itemId));
    }

    let galleryPhotos = 0;
    if (photos.length) {
      const galleryId = await ensureHostOnboardingGalleryItem(tx, tenantId);
      for (const photo of photos) {
        galleryPhotos += await insertGalleryPhoto(tx, tenantId, tenant.slug, galleryId, photo);
      }
    }

    const changes = packageChanges(pkg, base, photos.length).length;
    const [transfer] = await tx.insert(hostOnboardingTransfersTable).values({
      onboardingId: round.id,
      tenantId,
      appliedBy: "operator",
      result: { changes, galleryPhotos, carriedRounds: pkg.staging.inheritedRoundIds },
    }).returning({ id: hostOnboardingTransfersTable.id });
    await tx.update(tenantsTable).set({ hasUnpublishedChanges: true })
      .where(eq(tenantsTable.id, tenantId));
    return { ok: true, transferId: transfer!.id, changes } as const;
  });
  if (!outcome.ok) return outcome;
  await logChange({
    tenantId,
    action: "update",
    entity: "host-onboarding",
    summary: `Obrazec gostitelja (krog ${round.round}) prenesen v osnutek vodnika`,
    operationKey: `host-onboarding-transfer:${round.id}`,
  });
  const recommendationProcessing = await processHostRecommendationIntents(round.id, round.revision, dependencies);
  return { ...outcome, recommendationProcessing };
}

async function insertGalleryPhoto(
  tx: Transaction,
  tenantId: string,
  slug: string,
  galleryId: string,
  photo: Photo,
): Promise<number> {
  const provenanceJson = onboardingPhotoProvenance(photo.id);
  const [duplicate] = await tx.select({ id: mediaTable.id }).from(mediaTable).where(and(
    eq(mediaTable.tenantId, tenantId),
    eq(mediaTable.provenanceJson, provenanceJson),
  )).limit(1);
  if (duplicate) return 0;
  await tx.insert(mediaTable).values({
    itemId: galleryId,
    tenantId,
    url: `/api/storage/img/${slug}/${onboardingPhotoFileName(photo.id)}`,
    alt: photo.fileName,
    kind: "image",
    width: photo.width,
    height: photo.height,
    provenanceProvider: "host-onboarding",
    provenanceFile: photo.objectPath,
    provenanceJson,
    position: sql<number>`(select coalesce(max(${mediaTable.position}), -1) + 1 from ${mediaTable} where ${mediaTable.itemId} = ${galleryId})`,
  });
  return 1;
}
