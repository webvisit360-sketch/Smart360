import { createHash, randomUUID } from "node:crypto";
import {
  categoriesTable,
  db,
  escapeHostDbContext,
  hostMembershipsTable,
  hostOnboardingPhotosTable,
  hostOnboardingRoundsTable,
  hostOnboardingTransfersTable,
  itemsTable,
  sectionsTable,
  tenantsTable,
  type HostOnboardingCanonicalItem,
  type HostOnboardingData,
  type HostOnboardingStagedCategory,
  type HostOnboardingRecommendationReview,
  type HostOnboardingTargetReview,
} from "@workspace/db";
import { suggestCategoryIcon } from "@workspace/category-icons";
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import {
  materializeHostRecommendations,
  getHostOnboardingCategories,
  HOST_ONBOARDING_PROVENANCE,
} from "./hostOnboardingCreator";
import { computeRoadRoute } from "./distanceEngine";
import { fetchAdminPlaceNominatim } from "./adminPlaceCreation";
import {
  HOST_ONBOARDING_OPERATOR_EMAIL,
  sendHostOnboardingEmail,
} from "./hostOnboardingEmail";
import { createCategoryWithTooling } from "./categoryTooling";
import { safeDatabaseErrorDiagnostic } from "./infrastructureDiagnostics";
import { samePlaceName } from "./hostOnboardingImport";
import { currentActor } from "./actorContext";
import {
  readCanonicalHostOnboarding,
  readCanonicalHostOnboardingStructure,
  recommendationNeedsCreatorQueue,
  canonicalHostOnboardingRevision,
} from "./hostOnboardingCanonical";
import {
  initPackage,
  packageChanges,
  isPackage,
  mergePackagePatch,
  packagePatchHasForeignIds,
  packageRevision,
  packageStructure,
  packageView,
  resetPackage,
  type PackageData,
  type PackageResetSummary,
  type ResetKeepArea,
} from "./hostOnboardingPackage";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
/** The privileged Creator escape preserves a VERIFIED host draft's origin.
 * SET LOCAL never leaks into a pooled connection or another transaction.
 */
async function attributePrivilegedHostDraft(tx: Transaction, tenantId: string): Promise<void> {
  await tx.execute(sql`
    SELECT set_config('smart360.draft_actor', 'host', true),
           set_config('smart360.draft_tenant', ${tenantId}, true)
  `);
}
export type HostResolutionDependencies = {
  search?: typeof fetchAdminPlaceNominatim;
  route?: typeof computeRoadRoute;
};
const CANONICAL_BINDING_MARKER = "workflow.canonical_binding_v1";
const RECOMMENDATION_PROCESSING_MARKER = "workflow.recommendation_processing_v1";
export type RecommendationProcessing = {
  status: "pending" | "succeeded" | "failed";
  revision: number;
  errorCode?: string;
  statusPersistence?: "failed";
  persistenceErrorCode?: string;
};

export async function settleRecommendationProcessingFailure(
  processing: RecommendationProcessing,
  persist: () => Promise<void>,
): Promise<RecommendationProcessing> {
  try {
    await persist();
    return processing;
  } catch (error) {
    const diagnostic = safeDatabaseErrorDiagnostic(error);
    return {
      ...processing,
      statusPersistence: "failed",
      persistenceErrorCode: diagnostic.databaseCode ?? "STATUS_PERSISTENCE_FAILED",
    };
  }
}
const canonicalBindingReview = (): HostOnboardingTargetReview => ({
  target: CANONICAL_BINDING_MARKER,
  hostValue: true,
  operatorValue: true,
  resolution: "unchanged",
  suggestionVisible: false,
});

function recommendationProcessingReview(
  processing: RecommendationProcessing,
): HostOnboardingTargetReview {
  return {
    target: RECOMMENDATION_PROCESSING_MARKER,
    hostValue: processing,
    operatorValue: null,
    resolution: "unchanged",
    suggestionVisible: false,
  };
}

export function recommendationProcessingStatus(
  targetReview: HostOnboardingTargetReview[],
): RecommendationProcessing | null {
  const value = targetReview.find(({ target }) =>
    target === RECOMMENDATION_PROCESSING_MARKER
  )?.hostValue;
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<RecommendationProcessing>;
  if (
    (candidate.status !== "pending" &&
      candidate.status !== "succeeded" &&
      candidate.status !== "failed") ||
    !Number.isInteger(candidate.revision)
  ) return null;
  return {
    status: candidate.status,
    revision: candidate.revision!,
    ...(typeof candidate.errorCode === "string"
      ? { errorCode: candidate.errorCode }
      : {}),
  };
}

function withRecommendationProcessing(
  targetReview: HostOnboardingTargetReview[],
  processing: RecommendationProcessing,
): HostOnboardingTargetReview[] {
  return [
    ...targetReview.filter(({ target }) => target !== RECOMMENDATION_PROCESSING_MARKER),
    recommendationProcessingReview(processing),
  ];
}

function legacyMeaningfulPatch(data: HostOnboardingData): Partial<HostOnboardingData> {
  const patch: Partial<HostOnboardingData> = {};
  for (const key of [
    "accommodationName", "address", "guestPhone", "guestEmail", "website",
    "checkInFrom", "checkOutUntil", "wifiName", "wifiPassword",
    "houseRulesParking",
  ] as const) {
    if (data[key]?.trim()) patch[key] = data[key];
  }
  for (const key of ["contacts", "offers", "events"] as const) {
    if (data[key]?.length) patch[key] = data[key] as never;
  }
  return patch;
}

export const EMPTY_HOST_ONBOARDING_DATA: HostOnboardingData = {
  accommodationName: "",
  address: "",
  guestPhone: "",
  guestEmail: "",
  website: "",
  checkInFrom: "",
  checkOutUntil: "",
  contacts: [],
  wifiName: "",
  wifiPassword: "",
  houseRulesParking: "",
  offers: [],
  recommendations: [],
  customCategories: [],
  events: [],
};

export type SaveOnboardingResult =
  | {
      ok: true;
      round: typeof hostOnboardingRoundsTable.$inferSelect;
      recommendationProcessing: RecommendationProcessing | null;
    }
  | {
      ok: false;
      kind: "missing" | "submitted" | "stale" | "invalid";
      currentRevision?: number;
      staleReason?: "round_revision" | "canonical_revision" | "cas_update";
    };

function clean(value: string): string {
  return value.trim();
}


function hasText(value: string | null | undefined): value is string {
  return !!value?.trim();
}

export function normalizeHostOnboardingData(
  data: HostOnboardingData | (Omit<HostOnboardingData, "customCategories"> & {
    customCategories?: HostOnboardingData["customCategories"];
  }),
): HostOnboardingData {
  return {
    ...data,
    customCategories: Array.isArray(data.customCategories) ? data.customCategories : [],
  };
}

/**
 * Rounds belong to the tenant's host account, or to no account yet when the
 * operator opened the form before any host account existed (owner decision,
 * Dec 2026). Account creation later attaches those rounds to the new host.
 */
export function roundHost(hostUserId: string | null) {
  return hostUserId === null
    ? isNull(hostOnboardingRoundsTable.hostUserId)
    : eq(hostOnboardingRoundsTable.hostUserId, hostUserId);
}

export function hostCustomCategoriesAreSubmittable(data: HostOnboardingData): boolean {
  return data.customCategories.every((category) =>
    category.name.trim() || !category.entries.some((entry) => entry.name.trim())
  );
}

export async function createHostOnboardingDraft(
  tx: Transaction,
  tenantId: string,
  hostUserId: string | null,
): Promise<typeof hostOnboardingRoundsTable.$inferSelect> {
  const [existing] = await tx
    .select()
    .from(hostOnboardingRoundsTable)
    .where(and(
      eq(hostOnboardingRoundsTable.tenantId, tenantId),
      eq(hostOnboardingRoundsTable.status, "draft"),
    ))
    .limit(1);
  if (existing) return existing;
  const [tenant] = await tx
    .select({ name: tenantsTable.name })
    .from(tenantsTable)
    .where(eq(tenantsTable.id, tenantId))
    .limit(1);
  if (!tenant) throw new Error("Namestitev ne obstaja.");
  const [{ nextRound }] = await tx
    .select({
      nextRound: sql<number>`coalesce(max(${hostOnboardingRoundsTable.round}), 0) + 1`,
    })
    .from(hostOnboardingRoundsTable)
    .where(eq(hostOnboardingRoundsTable.tenantId, tenantId));
  const [created] = await tx
    .insert(hostOnboardingRoundsTable)
    .values({
      tenantId,
      hostUserId,
      round: Number(nextRound),
      draftData: { ...EMPTY_HOST_ONBOARDING_DATA, accommodationName: tenant.name },
      targetReview: [canonicalBindingReview()],
    })
    .returning();
  return created!;
}

export async function initializeWelcomeOnboardingDraft(
  tx: Transaction,
  tenantId: string,
  hostUserId: string | null,
): Promise<void> {
  await createHostOnboardingDraft(tx, tenantId, hostUserId);
}

export async function onboardingRequired(tenantId: string, hostUserId: string | null): Promise<boolean> {
  const [draft] = await db
    .select({ id: hostOnboardingRoundsTable.id })
    .from(hostOnboardingRoundsTable)
    .where(and(
      eq(hostOnboardingRoundsTable.tenantId, tenantId),
      roundHost(hostUserId),
      eq(hostOnboardingRoundsTable.status, "draft"),
    ))
    .limit(1);
  return !!draft;
}

type RoundRow = typeof hostOnboardingRoundsTable.$inferSelect;

/**
 * Returns the round's review package, starting one on first use of a draft.
 * A pre-binding draft's unapplied values become package changes; nothing is
 * written to the guide.
 */
async function ensureDraftPackage(tx: Transaction, round: RoundRow): Promise<{
  round: RoundRow;
  pkg: PackageData | null;
}> {
  const workflow = normalizeHostOnboardingData(round.draftData);
  if (isPackage(workflow)) return { round, pkg: workflow };
  if (round.status !== "draft") return { round, pkg: null };
  const canonicalBound = round.targetReview.some((entry) =>
    entry.target === CANONICAL_BINDING_MARKER
  );
  const pkg = await initPackage(
    tx,
    round.tenantId,
    workflow,
    canonicalBound ? {} : legacyMeaningfulPatch(workflow),
  );
  const [updated] = await tx.update(hostOnboardingRoundsTable).set({
    draftData: pkg,
    targetReview: canonicalBound ? round.targetReview : [canonicalBindingReview()],
  }).where(eq(hostOnboardingRoundsTable.id, round.id)).returning();
  return { round: updated!, pkg };
}

export async function currentHostOnboarding(tenantId: string, hostUserId: string | null) {
  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(hostOnboardingRoundsTable)
      .where(and(
        eq(hostOnboardingRoundsTable.tenantId, tenantId),
        roundHost(hostUserId),
      ))
      .orderBy(desc(hostOnboardingRoundsTable.round))
      .limit(1)
      .for("update");
    if (!locked) return null;
    const { round, pkg } = await ensureDraftPackage(tx, locked);
    const photos = await tx
      .select()
      .from(hostOnboardingPhotosTable)
      .where(eq(hostOnboardingPhotosTable.onboardingId, round.id))
      .orderBy(asc(hostOnboardingPhotosTable.createdAt));
    if (pkg) {
      const { sections } = await packageStructure(tx, tenantId, pkg.staging);
      return {
        round: { ...round, draftData: packageView(pkg) },
        photos,
        // Okolica categories proposed by the import agent and accepted by the
        // operator are staged until the transfer; their places stay listed.
        categories: [
          ...getHostOnboardingCategories(),
          ...pkg.staging.createdCategories
            .filter((category) => category.sectionKey === "explore" || category.sectionKey === "services")
            .map((category) => ({ key: category.key, label: category.label })),
        ],
        contentSections: sections,
        canonicalRevision: packageRevision(pkg),
      };
    }
    // Submitted before review packages existed: its content is already in
    // the guide, so the guide remains the truthful read.
    const workflow = normalizeHostOnboardingData(round.draftData);
    const canonical = await readCanonicalHostOnboarding(tx, tenantId, workflow);
    const contentSections = await readCanonicalHostOnboardingStructure(tx, tenantId);
    const canonicalRevision = await canonicalHostOnboardingRevision(tx, tenantId);
    return {
      round: { ...round, draftData: canonical },
      photos,
      categories: getHostOnboardingCategories(),
      contentSections,
      canonicalRevision,
    };
  });
}

export async function saveHostOnboarding(
  tenantId: string,
  hostUserId: string | null,
  revision: number,
  patch: Partial<HostOnboardingData>,
  expectedCanonicalRevision?: string,
): Promise<SaveOnboardingResult> {
  const saved = await db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(hostOnboardingRoundsTable)
      .where(and(
        eq(hostOnboardingRoundsTable.tenantId, tenantId),
        roundHost(hostUserId),
      ))
      .orderBy(desc(hostOnboardingRoundsTable.round))
      .limit(1)
      .for("update");
    if (!locked) return { ok: false, kind: "missing" } as const;
    if (locked.status !== "draft") return { ok: false, kind: "submitted" } as const;
    if (locked.revision !== revision) {
      return {
        ok: false,
        kind: "stale",
        currentRevision: locked.revision,
        staleReason: "round_revision",
      } as const;
    }
    const { round, pkg } = await ensureDraftPackage(tx, locked);
    if (!pkg) return { ok: false, kind: "missing" } as const;
    if (expectedCanonicalRevision && expectedCanonicalRevision !== packageRevision(pkg)) {
      return {
        ok: false,
        kind: "stale",
        currentRevision: round.revision,
        staleReason: "canonical_revision",
      } as const;
    }
    if (await packagePatchHasForeignIds(tx, pkg, patch)) {
      return { ok: false, kind: "invalid" } as const;
    }
    const { structure } = await packageStructure(tx, tenantId, pkg.staging);
    const merged = mergePackagePatch(pkg, patch, structure);
    if (!merged.ok) return { ok: false, kind: "invalid" } as const;
    const nextRevision = round.revision + 1;
    const [updated] = await tx
      .update(hostOnboardingRoundsTable)
      .set({
        // The review package only. The guide is written exclusively by the
        // operator's transfer after review.
        draftData: merged.data,
        revision: nextRevision,
        updatedAt: new Date(),
      })
      .where(and(
        eq(hostOnboardingRoundsTable.id, round.id),
        eq(hostOnboardingRoundsTable.revision, revision),
        eq(hostOnboardingRoundsTable.status, "draft"),
      ))
      .returning();
    if (!updated) {
      return {
        ok: false,
        kind: "stale",
        currentRevision: round.revision,
        staleReason: "cas_update",
      } as const;
    }
    return { ok: true, round: updated } as const;
  });
  if (!saved.ok) return saved;
  return { ok: true, round: saved.round, recommendationProcessing: null };
}

export type PackageMutation =
  | { ok: true; data: PackageData; result?: unknown }
  | { ok: false; status: number; message: string };

/**
 * Serialized package edit for media/GPX endpoints. They do not carry a form
 * revision; the round row lock orders them with autosaves, and the bumped
 * revision makes the host form refresh before its next save.
 */
export async function mutateHostPackage(
  tenantId: string,
  hostUserId: string | null,
  mutate: (pkg: PackageData, tx: Transaction) => Promise<PackageMutation> | PackageMutation,
): Promise<PackageMutation> {
  return db.transaction(async (tx) => {
    const [locked] = await tx.select().from(hostOnboardingRoundsTable).where(and(
      eq(hostOnboardingRoundsTable.tenantId, tenantId),
      roundHost(hostUserId),
    )).orderBy(desc(hostOnboardingRoundsTable.round)).limit(1).for("update");
    if (!locked) return { ok: false, status: 404, message: "Obrazec za to namestitev še ni odprt." };
    if (locked.status !== "draft") {
      return { ok: false, status: 409, message: "Oddanega obrazca ni več mogoče spreminjati." };
    }
    const { round, pkg } = await ensureDraftPackage(tx, locked);
    if (!pkg) return { ok: false, status: 404, message: "Obrazec za to namestitev še ni odprt." };
    const outcome = await mutate(pkg, tx);
    if (!outcome.ok) return outcome;
    await tx.update(hostOnboardingRoundsTable).set({
      draftData: outcome.data,
      revision: round.revision + 1,
      updatedAt: new Date(),
    }).where(eq(hostOnboardingRoundsTable.id, round.id));
    return outcome;
  });
}

/** The tenant's Okolica and services categories (events excluded) for new import entries. */
export async function hostPlaceCategories(tenantId: string) {
  const rows = await db.select({
    id: categoriesTable.id, key: categoriesTable.key, label: categoriesTable.label, sectionKey: sectionsTable.key,
  }).from(categoriesTable)
    .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
    .where(and(
      eq(sectionsTable.tenantId, tenantId),
      inArray(sectionsTable.key, ["explore", "services"]),
      isNull(sectionsTable.deletedAt),
      isNull(categoriesTable.deletedAt),
      or(isNull(categoriesTable.key), ne(categoriesTable.key, "events")),
    ));
  return rows.map((row) => ({ id: row.id, key: row.key ?? row.id, label: row.label, sectionKey: row.sectionKey }));
}

/** Okolica/services categories staged in the latest draft package (accepted agent proposals). */
export async function stagedHostPlaceCategories(tenantId: string, hostUserId: string | null) {
  const [round] = await db.select({ draftData: hostOnboardingRoundsTable.draftData, status: hostOnboardingRoundsTable.status })
    .from(hostOnboardingRoundsTable)
    .where(and(eq(hostOnboardingRoundsTable.tenantId, tenantId), roundHost(hostUserId)))
    .orderBy(desc(hostOnboardingRoundsTable.round)).limit(1);
  const staging = (round?.draftData as PackageData | undefined)?.staging;
  return (staging?.createdCategories ?? [])
    .filter((category) => category.sectionKey === "explore" || category.sectionKey === "services")
    .map((category) => ({ id: category.id, key: category.key, label: category.label, sectionKey: category.sectionKey as string }));
}

export type CategoryProposalAcceptance =
  | { ok: true; data: PackageData; result: { categoryId: string; categoryKey: string; created: boolean; label: string; sectionKey: string; moved: Array<{ id: string; title: string }> } }
  | { ok: false; status: number; message: string };

/**
 * Operator accepts an import-agent category proposal: the category is staged
 * in the package (created in the guide only by »Prenesi v vodnik«) and the
 * named package-created entries move into it. Only the category assignment
 * changes; titles, texts, photos and every other field stay exactly as they are.
 * An existing category with the same name is reused instead of duplicated.
 */
export function acceptHostImportCategoryProposal(
  tenantId: string,
  hostUserId: string | null,
  input: { name: string; besideCategoryId: string; itemIds: string[] },
): Promise<PackageMutation> {
  return mutateHostPackage(tenantId, hostUserId, async (pkg, tx) => {
    const label = input.name.replace(/\s+/g, " ").trim();
    if (!label || label.length > 60) return { ok: false, status: 400, message: "Ime kategorije ni veljavno." };
    const sameName = (a: string, b: string) =>
      a.normalize("NFKC").trim().toLocaleLowerCase("sl") === b.normalize("NFKC").trim().toLocaleLowerCase("sl");
    const guide = await tx.select({
      id: categoriesTable.id, key: categoriesTable.key, label: categoriesTable.label,
      exploreGroup: categoriesTable.exploreGroup, sectionKey: sectionsTable.key,
    }).from(categoriesTable)
      .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
      .where(and(
        eq(sectionsTable.tenantId, tenantId),
        inArray(sectionsTable.key, ["stay", "explore", "services"]),
        isNull(sectionsTable.deletedAt),
        isNull(categoriesTable.deletedAt),
      ));
    const staged = pkg.staging.createdCategories
      .filter((row) => row.sectionKey !== "offer")
      .map((row) => ({ id: row.id, key: row.key, label: row.label, exploreGroup: row.exploreGroup ?? null, sectionKey: row.sectionKey as string }));
    const all = [...guide, ...staged];
    const beside = all.find((row) => row.id === input.besideCategoryId);
    if (!beside) return { ok: false, status: 409, message: "Sosednja kategorija ne obstaja več. Ponovite uvoz." };
    const family = beside.sectionKey === "stay" ? ["stay"] : ["explore", "services"];
    let target = all.find((row) => family.includes(row.sectionKey) && sameName(row.label, label));
    let createdCategory: HostOnboardingStagedCategory | null = null;
    if (!target) {
      createdCategory = {
        id: randomUUID(),
        sectionKey: beside.sectionKey as HostOnboardingStagedCategory["sectionKey"],
        sourceId: `proposal:${label.toLocaleLowerCase("sl")}`,
        key: customCategoryKey(tenantId, `${beside.sectionKey}:proposal:${label.toLocaleLowerCase("sl")}`),
        label,
        ...(beside.sectionKey === "stay" ? {} : { exploreGroup: beside.exploreGroup ?? "vase_bivanje" }),
      };
      target = { id: createdCategory.id, key: createdCategory.key, label, exploreGroup: createdCategory.exploreGroup ?? null, sectionKey: createdCategory.sectionKey };
    }
    const created = new Set(pkg.staging.createdItemIds);
    const wanted = new Set(input.itemIds);
    const moved: Array<{ id: string; title: string }> = [];
    const targetKey = target.key ?? target.id;
    const canonicalItems = (pkg.canonicalItems ?? []).map((row) => {
      if (!wanted.has(row.id) || !created.has(row.id) || !family.includes(row.sectionKey ?? "")) return row;
      moved.push({ id: row.id, title: row.title });
      return { ...row, categoryId: target!.id, categoryKey: targetKey, sectionKey: target!.sectionKey };
    });
    if (!moved.length) return { ok: false, status: 409, message: "Predlagani vnosi niso več v obrazcu." };
    const movedIds = new Set(moved.map((row) => row.id));
    return {
      ok: true,
      result: { categoryId: target.id, categoryKey: targetKey, created: Boolean(createdCategory), label: target.label, sectionKey: target.sectionKey, moved },
      data: {
        ...pkg,
        canonicalItems,
        recommendations: pkg.recommendations.map((row) => movedIds.has(row.id) ? { ...row, categoryId: targetKey } : row),
        staging: createdCategory
          ? { ...pkg.staging, createdCategories: [...pkg.staging.createdCategories, createdCategory] }
          : pkg.staging,
      },
    };
  });
}

/**
 * Import-only: adds new Okolica entries (with a pre-allocated guide id) to the
 * package. Each also gets a recommendation row with the same id, so the form
 * lists it and the transfer creates exactly this entry.
 */
export function addHostPackagePlaces(tenantId: string, hostUserId: string | null, places: Array<{
  item: HostOnboardingCanonicalItem;
  recommendation: HostOnboardingData["recommendations"][number];
  replaces?: string;
}>): Promise<PackageMutation> {
  return mutateHostPackage(tenantId, hostUserId, async (pkg, tx) => {
    const categoryIds = [...new Set(places.map(({ item }) => item.categoryId))];
    const valid = new Set((await tx.select({ id: categoriesTable.id }).from(categoriesTable)
      .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
      .where(and(
        eq(sectionsTable.tenantId, tenantId),
        inArray(categoriesTable.id, categoryIds),
        inArray(sectionsTable.key, ["explore", "services"]),
        isNull(sectionsTable.deletedAt),
        isNull(categoriesTable.deletedAt),
      ))).map((row) => row.id));
    for (const category of pkg.staging.createdCategories) {
      if (category.sectionKey === "explore" || category.sectionKey === "services") valid.add(category.id);
    }
    if (places.some(({ item }) => !valid.has(item.categoryId))) {
      return { ok: false, status: 409, message: "Kategorija v Okolici se je medtem spremenila. Poskusite znova." };
    }
    // The guide itself may already hold the place (outside this package), or
    // the row to upgrade may stand for a guide place: never duplicate either.
    const guide = await tx.select({ id: itemsTable.id, title: itemsTable.title, categoryId: itemsTable.categoryId })
      .from(itemsTable)
      .innerJoin(categoriesTable, eq(itemsTable.categoryId, categoriesTable.id))
      .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
      .where(and(
        eq(sectionsTable.tenantId, tenantId),
        inArray(sectionsTable.key, ["explore", "services"]),
        isNull(sectionsTable.deletedAt),
        isNull(categoriesTable.deletedAt),
        isNull(itemsTable.deletedAt),
      ));
    const guideIds = new Set(guide.map((row) => row.id));
    const currentRecs = new Set(pkg.recommendations.map((row) => row.id));
    const dropped: Array<{ id: string; title: string; reason: string }> = [];
    const kept = places.filter(({ item, replaces }) => {
      const existing = guide.find((row) => row.categoryId === item.categoryId && samePlaceName(row.title ?? "", item.title));
      if (existing) {
        dropped.push({ id: item.id, title: item.title, reason: `Vnos »${existing.title}« je že v vodniku; uvoz ga ne podvoji.` });
        return false;
      }
      if (replaces && (guideIds.has(replaces) || !currentRecs.has(replaces))) {
        dropped.push({ id: item.id, title: item.title, reason: "Priporočilo s tem imenom se je medtem spremenilo ali je že v vodniku; uvoz ga ne podvoji." });
        return false;
      }
      return true;
    });
    const replaced = new Set(kept.flatMap(({ replaces }) => replaces ? [replaces] : []));
    return {
      ok: true,
      result: { dropped },
      data: {
        ...pkg,
        canonicalItems: [...(pkg.canonicalItems ?? []), ...kept.map(({ item }) => ({ ...item, gpxRoute: null }))],
        recommendations: [
          ...pkg.recommendations.filter((row) => !replaced.has(row.id)),
          ...kept.map(({ recommendation }) => recommendation),
        ],
        staging: { ...pkg.staging, createdItemIds: [...pkg.staging.createdItemIds, ...kept.map(({ item }) => item.id)] },
      },
    };
  });
}

export type ResetHostPackageResult =
  | { ok: true; removed: PackageResetSummary & { photos: number }; photoPaths: string[] }
  | { ok: false; status: number; message: string };

/**
 * Operator "Počisti obrazec": returns every package area outside `keep` to the
 * guide baseline and removes not-yet-submitted round photos (unless kept).
 * `dryRun` reports the same summary without writing. Never touches the guide.
 */
export async function resetHostPackage(
  tenantId: string,
  hostUserId: string | null,
  keep: ReadonlySet<ResetKeepArea | "photos">,
  dryRun: boolean,
): Promise<ResetHostPackageResult> {
  return db.transaction(async (tx) => {
    const [locked] = await tx.select().from(hostOnboardingRoundsTable).where(and(
      eq(hostOnboardingRoundsTable.tenantId, tenantId),
      roundHost(hostUserId),
    )).orderBy(desc(hostOnboardingRoundsTable.round)).limit(1).for("update");
    if (!locked) return { ok: false, status: 404, message: "Obrazec za to namestitev še ni odprt." };
    if (locked.status !== "draft") {
      return { ok: false, status: 409, message: "Oddanega obrazca ni več mogoče spreminjati." };
    }
    const { round, pkg } = await ensureDraftPackage(tx, locked);
    if (!pkg) return { ok: false, status: 404, message: "Obrazec za to namestitev še ni odprt." };
    const { data, removed } = resetPackage(pkg, keep as ReadonlySet<ResetKeepArea>);
    const photoFilter = and(
      eq(hostOnboardingPhotosTable.onboardingId, round.id),
      sql`${hostOnboardingPhotosTable.status} IN ('uploading','ready')`,
    );
    const photos = keep.has("photos")
      ? []
      : dryRun
        ? await tx.select({ objectPath: hostOnboardingPhotosTable.objectPath }).from(hostOnboardingPhotosTable).where(photoFilter)
        : await tx.delete(hostOnboardingPhotosTable).where(photoFilter)
            .returning({ objectPath: hostOnboardingPhotosTable.objectPath });
    if (!dryRun) {
      await tx.update(hostOnboardingRoundsTable).set({
        draftData: data,
        revision: round.revision + 1,
        updatedAt: new Date(),
      }).where(eq(hostOnboardingRoundsTable.id, round.id));
    }
    return {
      ok: true,
      removed: { ...removed, photos: photos.length },
      photoPaths: dryRun ? [] : photos.map((row) => row.objectPath),
    };
  });
}

export type CreateHostOnboardingCategoryResult =
  | { ok: true; round: typeof hostOnboardingRoundsTable.$inferSelect; categoryId: string }
  | { ok: false; kind: "missing" | "submitted" | "stale" | "missing_section"; currentRevision?: number };

/**
 * Adds a host-owned Stay/Offer category to the review package. No guide row
 * is created; the id is pre-allocated so entries can reference it and the
 * operator's transfer inserts the category with exactly this id.
 */
export async function createHostOnboardingCategory(
  tenantId: string,
  hostUserId: string | null,
  input: {
    sourceId: string;
    sectionKey: "stay" | "offer";
    name: string;
    revision: number;
    canonicalRevision: string;
  },
): Promise<CreateHostOnboardingCategoryResult> {
  return db.transaction(async (tx) => {
    const [locked] = await tx.select().from(hostOnboardingRoundsTable).where(and(
      eq(hostOnboardingRoundsTable.tenantId, tenantId),
      roundHost(hostUserId),
    )).orderBy(desc(hostOnboardingRoundsTable.round)).limit(1).for("update");
    if (!locked) return { ok: false, kind: "missing" };
    if (locked.status !== "draft") return { ok: false, kind: "submitted" };
    if (locked.revision !== input.revision) {
      return { ok: false, kind: "stale", currentRevision: locked.revision };
    }
    const { round, pkg } = await ensureDraftPackage(tx, locked);
    if (!pkg) return { ok: false, kind: "missing" };
    if (packageRevision(pkg) !== input.canonicalRevision) {
      return { ok: false, kind: "stale", currentRevision: round.revision };
    }
    const [section] = await tx.select({ id: sectionsTable.id }).from(sectionsTable).where(and(
      eq(sectionsTable.tenantId, tenantId),
      eq(sectionsTable.key, input.sectionKey),
      isNull(sectionsTable.deletedAt),
    )).limit(1);
    if (!section) return { ok: false, kind: "missing_section" };

    const key = customCategoryKey(round.id, `${input.sectionKey}:${input.sourceId}`);
    const staged = pkg.staging.createdCategories.find((category) => category.key === key);
    const [existing] = staged ? [] : await tx.select({ id: categoriesTable.id }).from(categoriesTable).where(and(
      eq(categoriesTable.sectionId, section.id),
      eq(categoriesTable.key, key),
      isNull(categoriesTable.deletedAt),
    )).limit(1);
    const categoryId = staged?.id ?? existing?.id ?? randomUUID();
    const data: PackageData = staged || existing ? pkg : {
      ...pkg,
      staging: {
        ...pkg.staging,
        createdCategories: [...pkg.staging.createdCategories, {
          id: categoryId,
          sectionKey: input.sectionKey,
          sourceId: input.sourceId,
          key,
          label: input.name.trim(),
        }],
      },
    };
    const [updated] = await tx.update(hostOnboardingRoundsTable).set({
      draftData: data,
      revision: round.revision + 1,
      updatedAt: new Date(),
    }).where(and(
      eq(hostOnboardingRoundsTable.id, round.id),
      eq(hostOnboardingRoundsTable.revision, input.revision),
      eq(hostOnboardingRoundsTable.status, "draft"),
    )).returning();
    if (!updated) return { ok: false, kind: "stale", currentRevision: round.revision };
    return { ok: true, round: updated, categoryId };
  });
}

async function canonicalCategory(
  tx: Transaction,
  tenantId: string,
  categoryKey: string,
) {
  const [category] = await tx
    .select({ id: categoriesTable.id })
    .from(categoriesTable)
    .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
    .where(and(
      eq(sectionsTable.tenantId, tenantId),
      eq(categoriesTable.key, categoryKey),
      isNull(sectionsTable.deletedAt),
      isNull(categoriesTable.deletedAt),
    ))
    .orderBy(asc(categoriesTable.position))
    .limit(1);
  return category ?? null;
}

async function firstSectionCategory(tx: Transaction, tenantId: string, sectionKey: string) {
  const [category] = await tx
    .select({ id: categoriesTable.id })
    .from(categoriesTable)
    .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
    .where(and(
      eq(sectionsTable.tenantId, tenantId),
      eq(sectionsTable.key, sectionKey),
      isNull(sectionsTable.deletedAt),
      isNull(categoriesTable.deletedAt),
    ))
    .orderBy(asc(categoriesTable.position))
    .limit(1);
  return category ?? null;
}

function customCategoryKey(onboardingId: string, sourceId: string): string {
  return `host-custom-${createHash("sha256")
    .update("smart360-host-custom-category\0")
    .update(onboardingId)
    .update("\0")
    .update(sourceId)
    .digest("hex")
    .slice(0, 24)}`;
}

async function ensureHostCustomCategory(
  tx: Transaction,
  tenantId: string,
  onboardingId: string,
  sourceId: string,
  label: string,
) {
  const key = customCategoryKey(onboardingId, sourceId);
  const [existing] = await tx
    .select({ category: categoriesTable })
    .from(categoriesTable)
    .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
    .where(and(
      eq(sectionsTable.tenantId, tenantId),
      inArray(sectionsTable.key, ["explore", "services"]),
      isNull(sectionsTable.deletedAt),
      eq(categoriesTable.key, key),
      isNull(categoriesTable.deletedAt),
    ))
    .limit(1);
  if (existing) return existing.category;
  const [section] = await tx
    .select({ id: sectionsTable.id })
    .from(sectionsTable)
    .where(and(
      eq(sectionsTable.tenantId, tenantId),
      eq(sectionsTable.key, "explore"),
      isNull(sectionsTable.deletedAt),
    ))
    .limit(1);
  if (!section) throw new Error("Razdelek Odkrij okolico za namestitev ne obstaja.");
  return createCategoryWithTooling(tx, section.id, {
    key,
    label,
    icon: suggestCategoryIcon(label),
    layout: "poi",
    exploreGroup: "experiences",
  });
}

async function mapSimpleTenantField(
  tx: Transaction,
  tenantId: string,
  target: string,
  hostValue: string,
  operatorValue: string | null,
  field: "name" | "address" | "phone" | "email" | "wifiSsid" | "wifiPass",
  review: HostOnboardingTargetReview[],
): Promise<void> {
  const value = clean(hostValue);
  if (!value) return;
  if (!hasText(operatorValue)) {
    await tx
      .update(tenantsTable)
      .set({ [field]: value })
      .where(eq(tenantsTable.id, tenantId));
    review.push({
      target,
      hostValue: value,
      operatorValue,
      resolution: "filled_blank",
      suggestionVisible: true,
    });
    return;
  }
  review.push({
    target,
    hostValue: value,
    operatorValue,
    resolution: operatorValue.trim() === value ? "unchanged" : "suggestion",
    suggestionVisible: operatorValue.trim() !== value,
  });
}

async function mapCanonicalItem(
  tx: Transaction,
  tenantId: string,
  categoryKey: string,
  title: string,
  body: string,
  target: string,
  review: HostOnboardingTargetReview[],
): Promise<void> {
  if (!clean(body)) return;
  const category = await canonicalCategory(tx, tenantId, categoryKey);
  if (!category) {
    review.push({
      target,
      hostValue: body,
      operatorValue: null,
      resolution: "suggestion",
      suggestionVisible: true,
    });
    return;
  }
  const [existing] = await tx
    .select()
    .from(itemsTable)
    .where(and(eq(itemsTable.categoryId, category.id), isNull(itemsTable.deletedAt)))
    .orderBy(asc(itemsTable.position))
    .limit(1)
    .for("update");
  if (!existing) {
    await tx.insert(itemsTable).values({
      categoryId: category.id,
      title,
      body,
      position: 0,
    });
    review.push({
      target,
      hostValue: body,
      operatorValue: null,
      resolution: "filled_blank",
      suggestionVisible: true,
    });
    return;
  }
  if (!hasText(existing.body)) {
    await tx.update(itemsTable).set({ body }).where(eq(itemsTable.id, existing.id));
    review.push({
      target,
      hostValue: body,
      operatorValue: existing.body,
      resolution: "filled_blank",
      suggestionVisible: true,
    });
    return;
  }
  review.push({
    target,
    hostValue: body,
    operatorValue: existing.body,
    resolution: existing.body.trim() === body.trim() ? "unchanged" : "suggestion",
    suggestionVisible: existing.body.trim() !== body.trim(),
  });
}

async function mapContactItem(
  tx: Transaction,
  tenantId: string,
  websiteRaw: string,
  contacts: HostOnboardingData["contacts"],
  review: HostOnboardingTargetReview[],
): Promise<void> {
  const category = await canonicalCategory(tx, tenantId, "welcome");
  const website = clean(websiteRaw);
  const people = contacts
    .filter((contact) => clean(contact.name) || clean(contact.phone))
    .map((contact) => `${clean(contact.name)}${clean(contact.phone) ? `: ${clean(contact.phone)}` : ""}`)
    .join("\n");
  if (!website && !people) return;
  if (!category) {
    if (website) review.push({
      target: "contact.website",
      hostValue: website,
      operatorValue: null,
      resolution: "suggestion",
      suggestionVisible: true,
    });
    if (people) review.push({
      target: "contact.people",
      hostValue: people,
      operatorValue: null,
      resolution: "suggestion",
      suggestionVisible: true,
    });
    return;
  }
  let [item] = await tx
    .select()
    .from(itemsTable)
    .where(and(
      eq(itemsTable.categoryId, category.id),
      sql`lower(trim(coalesce(${itemsTable.title}, ''))) = 'kontakt'`,
      isNull(itemsTable.deletedAt),
    ))
    .limit(1)
    .for("update");
  if (!item) {
    [item] = await tx
      .insert(itemsTable)
      .values({
        categoryId: category.id,
        title: "Kontakt",
        position: sql<number>`(select coalesce(max(${itemsTable.position}), -1) + 1 from ${itemsTable} where ${itemsTable.categoryId} = ${category.id})`,
      })
      .returning();
  }
  if (!item) throw new Error("Kontaktnega vnosa ni bilo mogoče pripraviti.");
  const updates: { website?: string; body?: string } = {};
  if (website) {
    const operatorValue = item.website;
    const blank = !hasText(operatorValue);
    if (blank) updates.website = website;
    review.push({
      target: "contact.website",
      hostValue: website,
      operatorValue,
      resolution: blank ? "filled_blank" : operatorValue.trim() === website ? "unchanged" : "suggestion",
      suggestionVisible: blank || operatorValue.trim() !== website,
    });
  }
  if (people) {
    const operatorValue = item.body;
    const blank = !hasText(operatorValue);
    if (blank) updates.body = people;
    review.push({
      target: "contact.people",
      hostValue: people,
      operatorValue,
      resolution: blank ? "filled_blank" : operatorValue.trim() === people ? "unchanged" : "suggestion",
      suggestionVisible: blank || operatorValue.trim() !== people,
    });
  }
  if (Object.keys(updates).length > 0) {
    await tx.update(itemsTable).set(updates).where(eq(itemsTable.id, item.id));
  }
}

async function mapSubmission(
  tx: Transaction,
  tenantId: string,
  onboardingId: string,
  data: HostOnboardingData,
  dependencies: HostResolutionDependencies = {},
): Promise<{
  targetReview: HostOnboardingTargetReview[];
  recommendationReview: HostOnboardingRecommendationReview[];
}> {
  // Guide content is applied only by the operator's transfer; this step
  // materializes recommendation intents into drafts afterwards.
  const review: HostOnboardingTargetReview[] = [];

  const canonicalRows = await tx.select({
    id: itemsTable.id,
    title: itemsTable.title,
    categoryKey: categoriesTable.key,
  }).from(itemsTable)
    .innerJoin(categoriesTable, eq(itemsTable.categoryId, categoriesTable.id))
    .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
    .where(and(
      eq(sectionsTable.tenantId, tenantId),
      inArray(sectionsTable.key, ["explore", "services"]),
      isNull(sectionsTable.deletedAt),
      isNull(itemsTable.deletedAt),
      isNull(categoriesTable.deletedAt),
    ));
  const canonicalById = new Map(canonicalRows.map((row) => [row.id, row]));
  const canonicalByIdentity = new Set(canonicalRows.map((row) =>
    `${row.categoryKey ?? ""}\0${clean(row.title ?? "").toLocaleLowerCase("sl")}`
  ));
  const incomingIds = data.recommendations.map((row) => row.id)
    .filter((id) => /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(id));
  if (incomingIds.length) {
    const knownIds = new Set((await tx.select({ id: itemsTable.id }).from(itemsTable)
      .where(inArray(itemsTable.id, incomingIds))).map((row) => row.id));
    for (const row of data.recommendations) {
      if (knownIds.has(row.id) && !canonicalById.has(row.id)) {
        throw new Error("Izbrani kraj ne pripada kanonični Okolici te namestitve.");
      }
    }
  }
  // Places the material import created as full entries already exist in the
  // guide after the transfer (same id); they are not geocoded as name hints.
  const packageCreated = new Set(data.staging?.createdItemIds ?? []);
  const imported = data.recommendations.filter((row) => packageCreated.has(row.id) && canonicalById.has(row.id));
  const recommendations = data.recommendations
    .filter((row) => !imported.includes(row))
    .map((row) => ({ categoryKey: clean(row.categoryId), name: clean(row.name) }))
    .filter((row) => row.name);
  const created = await materializeHostRecommendations(tx, {
    tenantId,
    recommendations,
  }, dependencies);
  const recommendationReview: HostOnboardingRecommendationReview[] = [
    ...created,
    ...imported.map((row) => ({
      categoryKey: canonicalById.get(row.id)!.categoryKey ?? clean(row.categoryId),
      name: clean(row.name),
      proposalId: null,
      itemId: row.id,
      materializationStatus: "created_without_coordinates" as const,
      provenance: HOST_ONBOARDING_PROVENANCE,
    })),
  ];
  for (const customCategory of data.customCategories) {
    const categoryName = clean(customCategory.name);
    if (!categoryName) continue;
    const category = await ensureHostCustomCategory(
      tx,
      tenantId,
      onboardingId,
      customCategory.id,
      categoryName,
    );
    const entries = customCategory.entries
      .map((entry) => ({ ...entry, name: clean(entry.name) }))
      .filter((entry) => entry.name);
    const createdEntries = await materializeHostRecommendations(tx, {
      tenantId,
      recommendations: entries.map((entry) => ({
        categoryKey: category.key ?? category.id,
        categoryId: category.id,
        name: entry.name,
      })),
    }, dependencies);
    recommendationReview.push(...entries.map((entry, index) => ({
      ...createdEntries[index]!,
      hostCreated: true,
      provenance: HOST_ONBOARDING_PROVENANCE,
      customCategoryId: customCategory.id,
      customEntryId: entry.id,
    })));
    if (entries.length === 0) {
      recommendationReview.push({
        categoryKey: category.key ?? category.id,
        categoryId: category.id,
        name: "",
        proposalId: null,
        hostCreated: true,
        provenance: HOST_ONBOARDING_PROVENANCE,
        customCategoryId: customCategory.id,
      });
    }
  }
  await tx.update(tenantsTable).set({ hasUnpublishedChanges: true }).where(eq(tenantsTable.id, tenantId));
  return { targetReview: review, recommendationReview };
}

/**
 * Processes already-committed recommendation intents outside the canonical
 * save transaction. The privileged context is deliberate: the tenant-scoped
 * host role may edit its onboarding draft but has no access to Creator tables.
 * Revision checks make retries idempotent and prevent an older attempt from
 * marking a newer draft successful.
 */
export async function processHostRecommendationIntents(
  onboardingId: string,
  intendedRevision: number,
  dependencies: HostResolutionDependencies = {},
): Promise<RecommendationProcessing> {
  // Never call this while a caller-owned transaction still holds the round
  // lock. All production call sites invoke it only after their awaited commit.
  // escapeHostDbContext exits AsyncLocalStorage routing to the host connection;
  // db.transaction below consequently checks out a separate base-pool client.
  try {
    return await escapeHostDbContext(() => db.transaction(async (tx) => {
      const [round] = await tx.select().from(hostOnboardingRoundsTable)
        .where(eq(hostOnboardingRoundsTable.id, onboardingId))
        .limit(1)
        .for("update");
      if (!round) {
        return { status: "failed", revision: intendedRevision, errorCode: "ROUND_MISSING" };
      }
      if (round.status !== "submitted") {
        return { status: "failed", revision: intendedRevision, errorCode: "ROUND_NOT_SUBMITTED" };
      }
      if (round.revision !== intendedRevision) {
        return recommendationProcessingStatus(round.targetReview) ?? {
          status: "pending",
          revision: round.revision,
        };
      }
      const alreadyProcessed = recommendationProcessingStatus(round.targetReview);
      if (alreadyProcessed?.status === "succeeded") return alreadyProcessed;
      if (isPackage(normalizeHostOnboardingData(round.draftData))) {
        // A review package reaches the guide only through the operator's
        // transfer; its recommendations wait for the same command.
        const [transfer] = await tx.select({ id: hostOnboardingTransfersTable.id })
          .from(hostOnboardingTransfersTable)
          .where(eq(hostOnboardingTransfersTable.onboardingId, round.id)).limit(1);
        if (!transfer) return { status: "pending", revision: round.revision };
      }

      // The persisted submitted round, not an HTTP parameter, proves that
      // this privileged materialization belongs to a host-authored draft.
      if (round.hostUserId) await attributePrivilegedHostDraft(tx, round.tenantId);
      const mapped = await mapSubmission(
        tx,
        round.tenantId,
        round.id,
        normalizeHostOnboardingData(round.draftData),
        dependencies,
      );
      // Legacy queue evidence stays dormant and untouched; only submitted
      // names are materialized as ordinary items.
      const processing = { status: "succeeded" as const, revision: intendedRevision };
      await tx.update(hostOnboardingRoundsTable).set({
        recommendationReview: mapped.recommendationReview,
        targetReview: withRecommendationProcessing(round.targetReview, processing),
      }).where(and(
        eq(hostOnboardingRoundsTable.id, round.id),
        eq(hostOnboardingRoundsTable.revision, intendedRevision),
      ));
      return processing;
    }));
  } catch (error) {
    const diagnostic = safeDatabaseErrorDiagnostic(error);
    const processing: RecommendationProcessing = {
      status: "failed",
      revision: intendedRevision,
      errorCode: diagnostic.databaseCode ?? "RECOMMENDATION_PROCESSING_FAILED",
    };
    return settleRecommendationProcessingFailure(processing, () =>
      escapeHostDbContext(() => db.transaction(async (tx) => {
        const [round] = await tx.select().from(hostOnboardingRoundsTable)
          .where(eq(hostOnboardingRoundsTable.id, onboardingId))
          .limit(1)
          .for("update");
        if (!round || round.revision !== intendedRevision) return;
        await tx.update(hostOnboardingRoundsTable).set({
          targetReview: withRecommendationProcessing(round.targetReview, processing),
        }).where(and(
          eq(hostOnboardingRoundsTable.id, onboardingId),
          eq(hostOnboardingRoundsTable.revision, intendedRevision),
        ));
      }))
    );
  }
}

export type SubmitResult =
  | {
      ok: true;
      id: string;
      round: number;
      alreadySubmitted: boolean;
      recommendationProcessing: RecommendationProcessing | null;
    }
  | {
      ok: false;
      kind: "missing" | "wrong_round" | "stale" | "photo_uploading" | "invalid_custom_category" | "invalid";
      currentRevision?: number;
      staleReason?: "round_revision" | "canonical_revision";
    };

/**
 * Resolve immutable replay before parsing fields that matter only to a mutable
 * draft. This intentionally addresses the requested round rather than the
 * latest round, so round 1 remains replayable after round 2 is opened.
 */
export async function submittedHostOnboardingReplay(
  tenantId: string,
  hostUserId: string | null,
  roundNumber: number,
): Promise<{ id: string; round: number } | null> {
  const [round] = await db
    .select({
      id: hostOnboardingRoundsTable.id,
      round: hostOnboardingRoundsTable.round,
    })
    .from(hostOnboardingRoundsTable)
    .where(and(
      eq(hostOnboardingRoundsTable.tenantId, tenantId),
      roundHost(hostUserId),
      eq(hostOnboardingRoundsTable.round, roundNumber),
      eq(hostOnboardingRoundsTable.status, "submitted"),
    ))
    .limit(1);
  return round ?? null;
}

export async function submitHostOnboarding(
  tenantId: string,
  hostUserId: string | null,
  roundNumber: number,
  revision: number,
  data: HostOnboardingData,
  expectedCanonicalRevision?: string,
  dependencies: HostResolutionDependencies = {},
): Promise<SubmitResult> {
  const result = await escapeHostDbContext(() => db.transaction(async (tx) => {
    const [round] = await tx
      .select()
      .from(hostOnboardingRoundsTable)
      .where(and(
        eq(hostOnboardingRoundsTable.tenantId, tenantId),
        roundHost(hostUserId),
        eq(hostOnboardingRoundsTable.round, roundNumber),
      ))
      .limit(1)
      .for("update");
    if (!round) return { ok: false, kind: "missing" } as const;
    if (round.status === "submitted") {
      return {
        ok: true,
        id: round.id,
        round: round.round,
        alreadySubmitted: true,
        recommendationProcessing: recommendationProcessingStatus(round.targetReview),
      } as const;
    }
    if (round.round !== roundNumber) return { ok: false, kind: "wrong_round" } as const;
    if (round.revision !== revision) {
      return {
        ok: false,
        kind: "stale",
        currentRevision: round.revision,
        staleReason: "round_revision",
      } as const;
    }
    const { pkg } = await ensureDraftPackage(tx, round);
    if (!pkg) return { ok: false, kind: "missing" } as const;
    if (expectedCanonicalRevision && expectedCanonicalRevision !== packageRevision(pkg)) {
      return {
        ok: false,
        kind: "stale",
        currentRevision: round.revision,
        staleReason: "canonical_revision",
      } as const;
    }
    if (!hostCustomCategoriesAreSubmittable(data)) {
      return { ok: false, kind: "invalid_custom_category" } as const;
    }
    const [uploading] = await tx
      .select({ id: hostOnboardingPhotosTable.id })
      .from(hostOnboardingPhotosTable)
      .where(and(
        eq(hostOnboardingPhotosTable.onboardingId, round.id),
        eq(hostOnboardingPhotosTable.status, "uploading"),
      ))
      .limit(1);
    if (uploading) return { ok: false, kind: "photo_uploading" } as const;
    // The submitted form is merged exactly like an autosave, so a last edit
    // that never reached a separate save is not lost.
    if (await packagePatchHasForeignIds(tx, pkg, data)) return { ok: false, kind: "invalid" } as const;
    const { structure } = await packageStructure(tx, tenantId, pkg.staging);
    const merged = mergePackagePatch(pkg, data, structure);
    if (!merged.ok) return { ok: false, kind: "invalid" } as const;
    // Submission freezes the review package. The guide is not touched; the
    // operator's »Prenesi v vodnik« applies it after review.
    const now = new Date();
    const nextRevision = round.revision + 1;
    const processing = { status: "pending" as const, revision: nextRevision };
    await tx
      .update(hostOnboardingPhotosTable)
      .set({ status: "submitted", submittedAt: now })
      .where(and(
        eq(hostOnboardingPhotosTable.onboardingId, round.id),
        eq(hostOnboardingPhotosTable.status, "ready"),
      ));
    await tx
      .update(hostOnboardingRoundsTable)
      .set({
        draftData: merged.data,
        targetReview: withRecommendationProcessing([canonicalBindingReview()], processing),
        status: "submitted",
        revision: nextRevision,
        submittedAt: now,
        updatedAt: now,
        notificationStatus: "pending",
        notificationRecipient: HOST_ONBOARDING_OPERATOR_EMAIL,
      })
      .where(eq(hostOnboardingRoundsTable.id, round.id));
    return {
      ok: true,
      id: round.id,
      round: round.round,
      alreadySubmitted: false,
      recommendationProcessing: processing,
    } as const;
  }));
  // Recommendations materialize only after the operator's transfer.
  void dependencies;
  if (result.ok) await dispatchHostOnboardingNotification(result.id);
  return result;
}

export async function dispatchHostOnboardingNotification(onboardingId: string): Promise<void> {
  const claimed = await escapeHostDbContext(() => db.transaction(async (tx) => {
    const [round] = await tx
      .update(hostOnboardingRoundsTable)
      .set({
        notificationStatus: "sending",
        notificationAttemptedAt: new Date(),
        notificationError: null,
      })
      .where(and(
        eq(hostOnboardingRoundsTable.id, onboardingId),
        eq(hostOnboardingRoundsTable.notificationStatus, "pending"),
      ))
      .returning({
        id: hostOnboardingRoundsTable.id,
        tenantId: hostOnboardingRoundsTable.tenantId,
        round: hostOnboardingRoundsTable.round,
      });
    if (!round) return null;
    const [tenant] = await tx
      .select({ name: tenantsTable.name })
      .from(tenantsTable)
      .where(eq(tenantsTable.id, round.tenantId));
    return tenant ? { ...round, propertyName: tenant.name } : null;
  }));
  if (!claimed) return;
  const sent = await sendHostOnboardingEmail(
    claimed.propertyName,
    claimed.tenantId,
    claimed.round,
    claimed.id,
  );
  await escapeHostDbContext(() =>
    db
      .update(hostOnboardingRoundsTable)
      .set(sent.ok
        ? {
            notificationStatus: "sent",
            notificationProviderMessageId: sent.providerMessageId,
            notificationError: null,
          }
        : {
            notificationStatus: "failed",
            notificationProviderMessageId: null,
            notificationError: sent.error,
          })
      .where(and(
        eq(hostOnboardingRoundsTable.id, claimed.id),
        eq(hostOnboardingRoundsTable.notificationStatus, "sending"),
      )),
  );
}

export async function openHostOnboarding(tenantId: string, reopen: boolean) {
  return db.transaction(async (tx) => {
    const [membership] = await tx
      .select({ hostUserId: hostMembershipsTable.hostUserId })
      .from(hostMembershipsTable)
      .where(eq(hostMembershipsTable.tenantId, tenantId))
      .limit(1)
      .for("update");
    const [latest] = await tx
      .select()
      .from(hostOnboardingRoundsTable)
      .where(eq(hostOnboardingRoundsTable.tenantId, tenantId))
      .orderBy(desc(hostOnboardingRoundsTable.round))
      .limit(1)
      .for("update");
    if (latest && (!reopen || latest.status === "draft")) return latest;
    const created = await createHostOnboardingDraft(tx, tenantId, membership?.hostUserId ?? null);
    const previous = latest ? normalizeHostOnboardingData(latest.draftData) : null;
    if (latest && isPackage(previous)) {
      const [transfer] = await tx.select({ id: hostOnboardingTransfersTable.id })
        .from(hostOnboardingTransfersTable)
        .where(eq(hostOnboardingTransfersTable.onboardingId, latest.id)).limit(1);
      if (!transfer) {
        // An untransferred submission is carried, not lost: the new round
        // continues the same package and its transfer includes the old photos.
        const [carried] = await tx.update(hostOnboardingRoundsTable).set({
          draftData: {
            ...previous,
            staging: {
              ...previous.staging,
              inheritedRoundIds: [...previous.staging.inheritedRoundIds, latest.id],
            },
          },
        }).where(eq(hostOnboardingRoundsTable.id, created.id)).returning();
        return carried!;
      }
    }
    return created;
  });
}

export async function ownerHostOnboarding(tenantId: string) {
  return db.transaction(async (tx) => {
    const [tenant] = await tx
      .select({ id: tenantsTable.id, name: tenantsTable.name })
      .from(tenantsTable)
      .where(eq(tenantsTable.id, tenantId));
    if (!tenant) return null;
    const rounds = await tx
      .select()
      .from(hostOnboardingRoundsTable)
      .where(eq(hostOnboardingRoundsTable.tenantId, tenantId))
      .orderBy(desc(hostOnboardingRoundsTable.round));
    const output = [];
    for (const round of rounds) {
      const photos = await tx.select().from(hostOnboardingPhotosTable)
        .where(eq(hostOnboardingPhotosTable.onboardingId, round.id))
        .orderBy(asc(hostOnboardingPhotosTable.createdAt));
      const stored = normalizeHostOnboardingData(round.draftData);
      const guide = await readCanonicalHostOnboarding(tx, tenantId, packageView(stored));
      const [transfer] = await tx.select().from(hostOnboardingTransfersTable)
        .where(eq(hostOnboardingTransfersTable.onboardingId, round.id)).limit(1);
      const pkg = isPackage(stored) ? stored : null;
      const carriedPhotos = pkg && pkg.staging.inheritedRoundIds.length
        ? await tx.select().from(hostOnboardingPhotosTable).where(and(
            inArray(hostOnboardingPhotosTable.onboardingId, pkg.staging.inheritedRoundIds),
            eq(hostOnboardingPhotosTable.status, "submitted"),
          ))
        : [];
      const canonical = pkg ? packageView(pkg) : guide;
      const submittedPhotos = photos.filter((photo) => photo.status === "submitted").length +
        carriedPhotos.length;
      output.push({
        package: pkg
          ? {
              transfer: transfer
                ? { appliedAt: transfer.appliedAt.toISOString(), result: transfer.result }
                : null,
              superseded: !transfer && rounds.some((other) => other.round > round.round),
              changes: packageChanges(pkg, guide, submittedPhotos),
            }
          : null,
        round: { ...round, draftData: canonical },
        photos,
        events: canonical.events.map((event) => ({
          id: event.id,
          onboardingId: round.id,
          tenantId,
          sourceRowId: event.id,
          name: event.name,
          eventDate: event.date,
          eventTime: event.time,
          description: event.description ?? "",
          status: "reviewed",
          createdAt: round.updatedAt,
        })),
      });
    }
    return { tenant, rounds: output };
  });
}
