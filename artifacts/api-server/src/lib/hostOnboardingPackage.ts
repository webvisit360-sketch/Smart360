import { createHash, randomUUID } from "node:crypto";
import {
  itemsTable,
  type HostOnboardingCanonicalItem,
  type HostOnboardingData,
  type HostOnboardingMedia,
  type HostOnboardingStaging,
} from "@workspace/db";
import { inArray } from "drizzle-orm";
import {
  readCanonicalHostOnboarding,
  readCanonicalHostOnboardingStructure,
} from "./hostOnboardingCanonical";

/**
 * Host onboarding review package.
 *
 * The host form never writes the guide. Everything the host enters is held in
 * the round's draft_data as `current` top-level fields plus `staging`
 * bookkeeping (the guide baseline the host started from, pre-allocated ids of
 * created entries/categories, staged media and GPX, explicit deletions). Only
 * the operator's transfer applies the difference between `current` and
 * `baseline` to the guide draft.
 */

type Transaction = Parameters<Parameters<typeof import("@workspace/db").db.transaction>[0]>[0];

export type PackageData = HostOnboardingData & { staging: HostOnboardingStaging };
export type HostContentSections = Awaited<ReturnType<typeof readCanonicalHostOnboardingStructure>>;

export const PACKAGE_SCALAR_FIELDS = [
  "accommodationName",
  "address",
  "guestPhone",
  "guestEmail",
  "website",
  "checkInFrom",
  "checkOutUntil",
  "wifiName",
  "wifiPassword",
  "houseRulesParking",
] as const;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isPackage(data: HostOnboardingData | null | undefined): data is PackageData {
  return data?.staging?.version === 1;
}

/** Host- and review-visible form data: no bookkeeping, no one-shot delete markers. */
export function packageView(data: HostOnboardingData): HostOnboardingData {
  const {
    staging: _staging,
    deleteContactIds: _contacts,
    deleteOfferIds: _offers,
    deleteEventIds: _events,
    deleteMediaIds: _media,
    ...rest
  } = data;
  return rest;
}

/** Optimistic-concurrency token returned to the host as canonicalRevision. */
/**
 * Key-order-independent JSON. Packages round-trip through jsonb, which
 * reorders object keys, so plain JSON.stringify is not a stable identity.
 */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => entry === undefined ? "null" : canonicalJson(entry)).join(",")}]`;
  }
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export function packageRevision(data: PackageData): string {
  return createHash("sha256")
    .update("smart360-host-onboarding-package\0")
    .update(canonicalJson(data))
    .digest("hex");
}

function stripGpx<T extends { gpxRoute?: unknown }>(row: T): Omit<T, "gpxRoute"> {
  const { gpxRoute: _gpx, ...rest } = row;
  return rest;
}

export function emptyStaging(baseline: HostOnboardingData): HostOnboardingStaging {
  return {
    version: 1,
    baseline: packageView(baseline),
    createdCategories: [],
    createdItemIds: [],
    stagedMediaIds: [],
    deleted: { contacts: [], offers: [], events: [], media: [] },
    gpx: {},
    inheritedRoundIds: [],
  };
}

/**
 * Starts a package from the guide content as it is now. `legacyPatch` carries
 * values of a pre-binding draft that were never applied to the guide; they
 * become package changes instead of direct guide writes.
 */
export async function initPackage(
  tx: Transaction,
  tenantId: string,
  workflow: HostOnboardingData,
  legacyPatch: Partial<HostOnboardingData> = {},
): Promise<PackageData> {
  const canonical = await readCanonicalHostOnboarding(tx, tenantId, packageView(workflow));
  const baseline = packageView(canonical as HostOnboardingData);
  return { ...baseline, ...legacyPatch, staging: emptyStaging(baseline) };
}

export type PackageStructure = {
  /** stay category id → category key (key ?? id), incl. created categories. */
  stay: Map<string, string>;
  offer: Set<string>;
};

export async function packageStructure(
  tx: Transaction,
  tenantId: string,
  staging: HostOnboardingStaging,
): Promise<{ sections: HostContentSections; structure: PackageStructure }> {
  const dbSections = await readCanonicalHostOnboardingStructure(tx, tenantId);
  const sections = dbSections.map((section) => {
    const created = staging.createdCategories.filter((category) =>
      category.sectionKey === section.key
    );
    return {
      ...section,
      categories: [
        ...section.categories,
        ...created.map((category, index) => ({
          id: category.id,
          key: category.key,
          label: category.label,
          order: section.categories.length + index,
        })),
      ],
    };
  });
  const structure: PackageStructure = { stay: new Map(), offer: new Set() };
  for (const section of sections) {
    for (const category of section.categories) {
      if (section.key === "stay") structure.stay.set(category.id, category.key);
      else structure.offer.add(category.id);
    }
  }
  return { sections, structure };
}

export type MergeResult =
  | { ok: true; data: PackageData }
  | { ok: false; reason: "unknown_item" | "invalid_category" | "unknown_media" | "invalid_media_item" };

function mergeRows<T extends { id: string }>(
  current: T[],
  patchRows: T[] | undefined,
  deleteIds: string[] | undefined,
  baselineIds: Set<string>,
  deletedAcc: string[],
): T[] {
  let rows = current;
  if (patchRows) {
    const ids = new Set(patchRows.map((row) => row.id));
    rows = [...patchRows, ...current.filter((row) => !ids.has(row.id))];
  }
  if (deleteIds?.length) {
    const remove = new Set(deleteIds);
    rows = rows.filter((row) => !remove.has(row.id));
    for (const id of remove) {
      if (baselineIds.has(id) && !deletedAcc.includes(id)) deletedAcc.push(id);
    }
  }
  return rows;
}

const ids = (rows?: Array<{ id: string }>) => new Set((rows ?? []).map((row) => row.id));

/**
 * Applies one host save to the package. Never touches the guide. Omission
 * never deletes; deletions are explicit. Server-owned fields (ids of created
 * rows, GPX, media files and dimensions) cannot be set from the request.
 */
export function mergePackagePatch(
  pkg: PackageData,
  rawPatch: Partial<HostOnboardingData>,
  structure: PackageStructure,
): MergeResult {
  const staging: HostOnboardingStaging = structuredClone(pkg.staging);
  const next: PackageData = { ...pkg, staging };
  for (const key of PACKAGE_SCALAR_FIELDS) {
    const value = rawPatch[key];
    if (value !== undefined) next[key] = value;
  }
  if (rawPatch.recommendations !== undefined) next.recommendations = rawPatch.recommendations;
  if (rawPatch.customCategories !== undefined) next.customCategories = rawPatch.customCategories;

  const baseline = staging.baseline;
  next.contacts = mergeRows(
    pkg.contacts, rawPatch.contacts, rawPatch.deleteContactIds,
    ids(baseline.contacts), staging.deleted.contacts,
  );
  if (rawPatch.offers?.some((offer) => offer.categoryId && !structure.offer.has(offer.categoryId))) {
    return { ok: false, reason: "invalid_category" };
  }
  next.offers = mergeRows(
    pkg.offers, rawPatch.offers, rawPatch.deleteOfferIds,
    ids(baseline.offers), staging.deleted.offers,
  );
  next.events = mergeRows(
    pkg.events, rawPatch.events, rawPatch.deleteEventIds,
    ids(baseline.events), staging.deleted.events,
  );

  const items: HostOnboardingCanonicalItem[] = [...(pkg.canonicalItems ?? [])];
  const index = new Map(items.map((row, position) => [row.id, position]));
  const touchedHouse = new Set<number>();
  for (const row of rawPatch.canonicalItems ?? []) {
    const at = index.get(row.id);
    if (at === undefined) {
      if (!row.id.startsWith("new-")) return { ok: false, reason: "unknown_item" };
      const key = structure.stay.get(row.categoryId);
      if (key === undefined || row.sectionKey !== "stay") {
        return { ok: false, reason: "invalid_category" };
      }
      const id = randomUUID();
      staging.createdItemIds.push(id);
      items.push({ ...stripGpx(row), id, categoryKey: key, sectionKey: "stay", gpxRoute: null });
      index.set(row.id, items.length - 1);
      if (key === "house") touchedHouse.add(items.length - 1);
      continue;
    }
    const existing = items[at]!;
    items[at] = {
      ...stripGpx(row),
      id: existing.id,
      categoryId: existing.categoryId,
      categoryKey: existing.categoryKey,
      sectionKey: existing.sectionKey,
      gpxRoute: existing.gpxRoute ?? null,
    };
    if (existing.categoryKey === "house") touchedHouse.add(at);
  }
  next.canonicalItems = items;
  // houseRulesParking and the first house entry are two views of one guide
  // field; keep them consistent so the transfer cannot apply both values.
  const firstHouse = items.findIndex((row) => row.categoryKey === "house");
  if (firstHouse >= 0) {
    if (rawPatch.houseRulesParking !== undefined && !touchedHouse.size) {
      items[firstHouse] = { ...items[firstHouse]!, body: rawPatch.houseRulesParking };
    } else if (touchedHouse.has(firstHouse) && rawPatch.houseRulesParking === undefined) {
      next.houseRulesParking = items[firstHouse]!.body;
    }
  }

  const itemIds = new Set(items.map((row) => row.id));
  let media: HostOnboardingMedia[] = [...(pkg.media ?? [])];
  for (const row of rawPatch.media ?? []) {
    const at = media.findIndex((entry) => entry.id === row.id);
    if (at < 0) return { ok: false, reason: "unknown_media" };
    const existing = media[at]!;
    if (row.itemId !== existing.itemId && (!row.itemId || !itemIds.has(row.itemId))) {
      return { ok: false, reason: "invalid_media_item" };
    }
    media[at] = {
      ...existing,
      itemId: row.itemId,
      alt: row.alt ?? existing.alt,
      position: Number.isInteger(row.position) ? row.position : existing.position,
      isPanorama: existing.kind !== "video" && (row.isPanorama ?? existing.isPanorama ?? false),
      focusX: row.focusX ?? existing.focusX ?? null,
      focusY: row.focusY ?? existing.focusY ?? null,
    };
  }
  if (rawPatch.deleteMediaIds?.length) {
    const remove = new Set(rawPatch.deleteMediaIds);
    media = media.filter((row) => !remove.has(row.id));
    const baselineMedia = ids(baseline.media);
    for (const id of remove) {
      if (baselineMedia.has(id) && !staging.deleted.media.includes(id)) staging.deleted.media.push(id);
    }
    staging.stagedMediaIds = staging.stagedMediaIds.filter((id) => !remove.has(id));
  }
  next.media = media;
  return { ok: true, data: next };
}

/**
 * Client-generated ids of new contacts/offers/events are kept in the package.
 * Reject any that collide with an existing guide row (another tenant's or a
 * row outside this package), so a forged id can never target foreign content
 * at transfer time.
 */
export async function packagePatchHasForeignIds(
  tx: Transaction,
  pkg: PackageData,
  patch: Partial<HostOnboardingData>,
): Promise<boolean> {
  const known = new Set([
    ...ids(pkg.contacts), ...ids(pkg.offers), ...ids(pkg.events),
    ...ids(pkg.staging.baseline.contacts), ...ids(pkg.staging.baseline.offers),
    ...ids(pkg.staging.baseline.events),
  ]);
  const candidates = [
    ...(patch.contacts ?? []), ...(patch.offers ?? []), ...(patch.events ?? []),
  ].map((row) => row.id).filter((id) => uuidPattern.test(id) && !known.has(id));
  if (!candidates.length) return false;
  const [existing] = await tx.select({ id: itemsTable.id }).from(itemsTable)
    .where(inArray(itemsTable.id, candidates)).limit(1);
  return !!existing;
}

/** Append a staged media row for a package entry; files are already stored. */
export function withStagedMedia(
  pkg: PackageData,
  row: Omit<HostOnboardingMedia, "id" | "position" | "alt" | "focusX" | "focusY">,
): { data: PackageData; media: HostOnboardingMedia } {
  const siblings = (pkg.media ?? []).filter((entry) => entry.itemId === row.itemId);
  const media: HostOnboardingMedia = {
    ...row,
    id: randomUUID(),
    alt: "",
    position: siblings.length ? Math.max(...siblings.map((entry) => entry.position)) + 1 : 0,
    focusX: null,
    focusY: null,
  };
  return {
    media,
    data: {
      ...pkg,
      media: [...(pkg.media ?? []), media],
      staging: { ...pkg.staging, stagedMediaIds: [...pkg.staging.stagedMediaIds, media.id] },
    },
  };
}

export function packageItem(pkg: PackageData, itemId: string) {
  return (pkg.canonicalItems ?? []).find((row) => row.id === itemId) ?? null;
}

export const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);

/** One row of the operator's comparison: guide value now vs. package value. */
export type TransferChange = {
  area: "field" | "contacts" | "offers" | "events" | "entry" | "media" | "gpx" | "category" | "photos";
  label: string;
  guide: unknown;
  package: unknown;
  /** The guide changed after the host started, so this transfer overwrites it. */
  guideChangedMeanwhile: boolean;
};

const FIELD_LABELS: Record<(typeof PACKAGE_SCALAR_FIELDS)[number], string> = {
  accommodationName: "Ime nastanitve",
  address: "Naslov",
  guestPhone: "Telefon za goste",
  guestEmail: "E-pošta za goste",
  website: "Spletna stran",
  checkInFrom: "Prijava od",
  checkOutUntil: "Odjava do",
  wifiName: "Wi-Fi omrežje",
  wifiPassword: "Wi-Fi geslo",
  houseRulesParking: "Hišni red in parkiranje",
};

export const withoutGpx = <T extends { gpxRoute?: unknown }>(row: T | undefined) => {
  if (!row) return row;
  const { gpxRoute: _gpx, ...rest } = row;
  return rest;
};

/**
 * Lists what a transfer would change. `guide` is the guide draft now; it is
 * compared with the package baseline to flag edits made in the meantime.
 */
export function packageChanges(pkg: PackageData, guide: HostOnboardingData, photoCount: number): TransferChange[] {
  const base = pkg.staging.baseline;
  const changes: TransferChange[] = [];
  for (const key of PACKAGE_SCALAR_FIELDS) {
    if (same(pkg[key], base[key])) continue;
    changes.push({
      area: "field", label: FIELD_LABELS[key], guide: guide[key], package: pkg[key],
      guideChangedMeanwhile: !same(guide[key], base[key]),
    });
  }
  for (const area of ["contacts", "offers", "events"] as const) {
    const deleted = pkg.staging.deleted[area];
    if (same(pkg[area], base[area]) && !deleted.length) continue;
    changes.push({
      area,
      label: area === "contacts" ? "Kontakti" : area === "offers" ? "Ponudba" : "Dogodki",
      guide: guide[area], package: pkg[area],
      guideChangedMeanwhile: !same(guide[area], base[area]),
    });
  }
  const baseItems = new Map((base.canonicalItems ?? []).map((row) => [row.id, row]));
  const guideItems = new Map((guide.canonicalItems ?? []).map((row) => [row.id, row]));
  const created = new Set(pkg.staging.createdItemIds);
  for (const row of pkg.canonicalItems ?? []) {
    const before = baseItems.get(row.id);
    if (!created.has(row.id) && same(withoutGpx(row), withoutGpx(before))) continue;
    changes.push({
      area: "entry",
      label: `${created.has(row.id) ? "Nov vnos" : "Vnos"}: ${row.title || "brez naslova"}`,
      guide: guideItems.get(row.id) ? { title: guideItems.get(row.id)!.title, body: guideItems.get(row.id)!.body } : null,
      package: { title: row.title, body: row.body },
      guideChangedMeanwhile: !created.has(row.id) && !same(withoutGpx(guideItems.get(row.id)), withoutGpx(before)),
    });
  }
  const trashedPlaces = pkg.staging.deleted.recommendations?.length ?? 0;
  const trashedEntries = pkg.staging.deleted.items?.length ?? 0;
  if (trashedPlaces || trashedEntries) {
    changes.push({
      area: "entry",
      label: `V koš ob prenosu: ${trashedEntries} vnosov nastanitve, ${trashedPlaces} krajev v okolici`,
      guide: null, package: null, guideChangedMeanwhile: false,
    });
  }
  for (const category of pkg.staging.createdCategories) {
    changes.push({
      area: "category", label: `Nova kategorija: ${category.label}`, guide: null,
      package: category.label, guideChangedMeanwhile: false,
    });
  }
  const baseMedia = new Map((base.media ?? []).map((row) => [row.id, row]));
  const mediaChanged = pkg.staging.stagedMediaIds.length + pkg.staging.deleted.media.length +
    (pkg.media ?? []).filter((row) => baseMedia.has(row.id) && !same(row, baseMedia.get(row.id))).length;
  if (mediaChanged) {
    changes.push({
      area: "media",
      label: `Fotografije in video vnosov: ${pkg.staging.stagedMediaIds.length} novih, ${pkg.staging.deleted.media.length} odstranjenih`,
      guide: null, package: null, guideChangedMeanwhile: false,
    });
  }
  const gpx = Object.keys(pkg.staging.gpx);
  if (gpx.length) {
    changes.push({
      area: "gpx", label: `Poti GPX: ${gpx.length}`, guide: null, package: null,
      guideChangedMeanwhile: false,
    });
  }
  if (photoCount) {
    changes.push({
      area: "photos", label: `Fotografije nastanitve: ${photoCount}`, guide: null, package: null,
      guideChangedMeanwhile: false,
    });
  }
  return changes;
}


/** Basic scalar fields the reset can keep (Wi-Fi and house rules live in stay entries). */
export const RESET_KEEP_FIELDS = ["address", "guestPhone", "guestEmail", "website", "checkInFrom", "checkOutUntil"] as const;
export const RESET_KEEP_AREAS = [
  "accommodationName", ...RESET_KEEP_FIELDS, "events", "contacts", "offers", "recommendations",
] as const;
export type ResetKeepArea = typeof RESET_KEEP_AREAS[number];

export type PackageResetSummary = {
  fields: string[];
  contacts: number;
  offers: number;
  events: number;
  recommendations: number;
  entries: number;
  newEntries: number;
  media: number;
  customCategories: number;
};

/**
 * Operator "Počisti obrazec" (owner decision, Dec 2026): everything outside
 * `keep` is removed from the package, and rows that exist in the guide are
 * marked for deletion. The guide itself is untouched until the operator's
 * transfer, which then moves those entries/places to the trash and clears the
 * fields; guests see it only after Publish. Kept areas stay exactly as they are.
 */
export function resetPackage(
  pkg: PackageData,
  keep: ReadonlySet<ResetKeepArea>,
): { data: PackageData; removed: PackageResetSummary } {
  const base = pkg.staging.baseline;
  const baseIds = (rows: Array<{ id: string }>) => rows.map((row) => row.id);
  const keptRows = <K extends "contacts" | "offers" | "events" | "recommendations">(area: K) =>
    keep.has(area) ? pkg[area] : [];
  const contacts = keptRows("contacts");
  const offers = keptRows("offers");
  const events = keptRows("events");
  const recommendations = keptRows("recommendations");
  const keptItemIds = new Set([...contacts, ...offers, ...events, ...recommendations].map((row) => row.id));

  const created = new Set(pkg.staging.createdItemIds);
  const items = pkg.canonicalItems ?? [];
  const keptItems = items.filter((row) => keptItemIds.has(row.id));
  const droppedItems = items.filter((row) => !keptItemIds.has(row.id));
  const stagedMedia = new Set(pkg.staging.stagedMediaIds);
  const media = pkg.media ?? [];
  const keptMedia = media.filter((row) => row.itemId && keptItemIds.has(row.itemId));
  const baseMedia = new Map((base.media ?? []).map((row) => [row.id, row]));

  // houseRulesParking is the body of the first house entry; that entry is
  // trashed with the other stay entries, so the field itself stays unchanged.
  const clearedFields = PACKAGE_SCALAR_FIELDS.filter((key) =>
    key !== "houseRulesParking" && !keep.has(key as ResetKeepArea) &&
    (pkg[key] ?? "") !== "");
  const removed: PackageResetSummary = {
    fields: clearedFields,
    contacts: pkg.contacts.length - contacts.length,
    offers: pkg.offers.length - offers.length,
    events: pkg.events.length - events.length,
    recommendations: pkg.recommendations.length - recommendations.length,
    entries: droppedItems.filter((row) => !created.has(row.id) && row.sectionKey === "stay").length,
    newEntries: droppedItems.filter((row) => created.has(row.id)).length,
    media: media.length - keptMedia.length,
    customCategories: (keep.has("recommendations") ? 0 : pkg.customCategories.length) +
      pkg.staging.createdCategories.filter((row) => !(keep.has("offers") && row.sectionKey === "offer")).length,
  };

  const guideItemIds = new Set((base.canonicalItems ?? []).map((row) => row.id));
  const deletedFor = <K extends "contacts" | "offers" | "events">(area: K) => keep.has(area)
    ? pkg.staging.deleted[area]
    : baseIds(base[area]);
  const data: PackageData = {
    ...pkg,
    ...Object.fromEntries(clearedFields.map((key) => [key, ""])),
    houseRulesParking: base.houseRulesParking,
    contacts,
    offers,
    events,
    recommendations,
    customCategories: keep.has("recommendations") ? pkg.customCategories : [],
    canonicalItems: keptItems,
    media: keptMedia,
    staging: {
      ...pkg.staging,
      createdCategories: keep.has("offers")
        ? pkg.staging.createdCategories.filter((row) => row.sectionKey === "offer")
        : [],
      createdItemIds: pkg.staging.createdItemIds.filter((id) => keptItemIds.has(id)),
      stagedMediaIds: keptMedia.filter((row) => stagedMedia.has(row.id)).map((row) => row.id),
      gpx: Object.fromEntries(Object.entries(pkg.staging.gpx).filter(([id]) => keptItemIds.has(id))),
      deleted: {
        contacts: deletedFor("contacts"),
        offers: deletedFor("offers"),
        events: deletedFor("events"),
        // Media of trashed entries stays with them so restoring from the trash
        // restores the photos too; only explicit deletions of kept entries remain.
        media: pkg.staging.deleted.media.filter((id) => {
          const row = baseMedia.get(id);
          return !!row?.itemId && keptItemIds.has(row.itemId);
        }),
        recommendations: keep.has("recommendations")
          ? pkg.staging.deleted.recommendations ?? []
          : [...new Set([...(pkg.staging.deleted.recommendations ?? []), ...baseIds(base.recommendations)])],
        items: [...new Set([
          ...(pkg.staging.deleted.items ?? []),
          ...(base.canonicalItems ?? [])
            .filter((row) => row.sectionKey === "stay" && !keptItemIds.has(row.id))
            .map((row) => row.id),
        ])].filter((id) => guideItemIds.has(id)),
      },
    },
  };
  return { data, removed };
}
