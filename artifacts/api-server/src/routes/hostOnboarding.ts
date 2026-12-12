import { randomUUID } from "node:crypto";
import { Router, type IRouter, type Request, type Response } from "express";
import sharp from "sharp";
import multer from "multer";
import { cropImportImage, prepareImportImage, type PreparedImportImage } from "../lib/hostImportVision";
import {
  buildChatSystemPrompt,
  buildFormOverview,
  hostImportChatModel,
  parseChatMessages,
  parseLastImport,
} from "../lib/hostImportChat";
import {
  emptyExpandedSource,
  gpxSummary,
  mergeSources,
  parseImportUrls,
  urlsInText,
  readPdf,
  newCrawlBudget,
  readWebSource,
  WEB_MAX_URLS,
  type ImportVisualSource,
} from "../lib/hostImportSources";
import {
  AllocateHostOnboardingPhotoUploadBody,
  AutosaveHostOnboardingBody,
  ConfirmHostOnboardingSubmissionBody,
  CreateHostOnboardingCategoryBody,
} from "@workspace/api-zod";
import {
  db,
  hostMembershipsTable,
  hostOnboardingPhotosTable,
  hostOnboardingRoundsTable,
  itemsTable,
  mediaTable,
  tenantsTable,
  type HostOnboardingCanonicalItem,
  type HostOnboardingData,
} from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";
import { requireAdmin } from "../lib/adminAuth";
import {
  currentHostOnboarding,
  createHostOnboardingCategory,
  addHostPackagePlaces,
  hostPlaceCategories,
  stagedHostPlaceCategories,
  acceptHostImportCategoryProposal,
  mutateHostPackage,
  resetHostPackage,
  type PackageMutation,
  hostCustomCategoriesAreSubmittable,
  openHostOnboarding,
  ownerHostOnboarding,
  roundHost,
  processHostRecommendationIntents,
  recommendationProcessingStatus,
  saveHostOnboarding,
  submittedHostOnboardingReplay,
  submitHostOnboarding,
} from "../lib/hostOnboarding";
import { ObjectStorageService } from "../lib/objectStorage";
import { HOST_ONBOARDING_OPERATOR_EMAIL } from "../lib/hostOnboardingEmail";
import { HOST_ONBOARDING_PROVENANCE } from "../lib/hostOnboardingCreator";
import {
  hostOnboardingObjectCounterpart,
  hostOnboardingRawObjectPath,
  hostOnboardingSanitizedObjectPath,
} from "../lib/hostOnboardingPhotoPaths";
import { ensureHostOnboardingGalleryItem } from "../lib/hostOnboardingCanonical";
import { logChange } from "../lib/changelog";
import {
  safeDatabaseErrorDiagnostic,
  safeRequestId,
} from "../lib/infrastructureDiagnostics";
import {
  admitTenantUpload,
  itemMediaUploadMiddleware,
  mediaBaseName,
  storeItemMediaFile,
} from "./storage";
import { gpxActivity, gpxUploadMiddleware, storeGpxUpload } from "./gpx";
import {
  RESET_KEEP_AREAS,
  packageItem,
  withStagedMedia,
  type PackageData,
} from "../lib/hostOnboardingPackage";
import { transferHostOnboarding } from "../lib/hostOnboardingTransfer";
import {
  addImportLesson,
  deleteImportLesson,
  lessonDto,
  lessonsForPrompt,
  listImportLessons,
  movePlacements,
  recordImportPlacements,
} from "../lib/hostImportLessons";
import {
  HOST_IMPORT_MAX_IMAGES,
  HOST_IMPORT_MAX_TEXT_CHARS,
  HOST_IMPORT_MODEL,
  HOST_IMPORT_SCHEMA,
  buildHostImportPrompt,
  type HostImportVisual,
  hostImportModel,
  planHostImport,
} from "../lib/hostOnboardingImport";
import {
  HOST_UPDATE_PATCH_KEYS,
  HOST_UPDATE_SCHEMA,
  buildHostUpdatePrompt,
  planHostUpdate,
  type HostUpdateModelOutput,
} from "../lib/hostImportUpdate";

const router: IRouter = Router();
const storage = new ObjectStorageService();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PHOTO_BYTES = 20 * 1024 * 1024;

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function dataFormatsAreValid(data: HostOnboardingData): boolean {
  if (data.guestEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.guestEmail)) return false;
  if (data.website) {
    try {
      const protocol = new URL(data.website).protocol;
      if (protocol !== "http:" && protocol !== "https:") return false;
    } catch {
      return false;
    }
  }
  if (data.checkInFrom && !TIME_RE.test(data.checkInFrom)) return false;
  if (data.checkOutUntil && !TIME_RE.test(data.checkOutUntil)) return false;
  const customCategoryIds = new Set(data.customCategories.map(({ id }) => id));
  if (customCategoryIds.size !== data.customCategories.length) return false;
  for (const category of data.customCategories) {
    const entryIds = new Set(category.entries.map(({ id }) => id));
    if (entryIds.size !== category.entries.length) return false;
  }
  return data.events.every((event) =>
    (!event.date || DATE_RE.test(event.date)) && (!event.time || TIME_RE.test(event.time)),
  );
}

function fail(res: Response, status: number, message: string, extra?: object): void {
  res.status(status).json({ message, ...extra });
}

function validationPaths(
  issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey> }>,
): string[] {
  return [...new Set(issues.map(({ path }) => path.map(String).join(".") || "body"))];
}

type HostOnboardingFailureReason =
  | "validation_failed"
  | "stale_revision"
  | "session_unavailable"
  | "database_permission_denied"
  | "save_failed"
  | "submit_failed";

function infrastructureFailure(
  error: unknown,
  fallback: "save_failed" | "submit_failed",
) {
  const diagnostic = safeDatabaseErrorDiagnostic(error);
  const reasonCode: HostOnboardingFailureReason =
    diagnostic.databaseCode === "42501" ? "database_permission_denied" : fallback;
  return { diagnostic, reasonCode };
}

function failureDetails(
  req: Request,
  reasonCode: HostOnboardingFailureReason,
  invalidFields?: string[],
) {
  return {
    reasonCode,
    requestId: safeRequestId(req),
    ...(invalidFields ? { invalidFields } : {}),
  };
}

/**
 * Every form endpoint is served twice: the host's own path (tenant from the
 * host session) and the operator's path under the tenant id (owner-only in
 * the central gate). The operator edits the same review package the host
 * edits — never the guide — and stays attributed as the owner.
 */
const OPERATOR_FORM_BASE = "/admin/tenants/:id/host/onboarding/form";
function formPaths(suffix: string): string[] {
  return [`/admin/host/onboarding${suffix}`, `${OPERATOR_FORM_BASE}${suffix}`];
}

type FormActor = { tenantId: string; hostUserId: string | null; operator: boolean };

/** Base for private staged-photo URLs as seen by the current form actor. */
function formApiBase(actor: FormActor): string {
  return actor.operator
    ? `/api/admin/tenants/${actor.tenantId}/host/onboarding/form`
    : "/api/admin/host/onboarding";
}

async function hostActor(req: Request, res: Response): Promise<FormActor | null> {
  const operatorTenant = req.params["id"];
  if (req.actor?.kind === "owner" && typeof operatorTenant === "string") {
    if (!UUID_RE.test(operatorTenant)) {
      fail(res, 404, "Namestitev ne obstaja.");
      return null;
    }
    const [membership] = await db
      .select({ hostUserId: hostMembershipsTable.hostUserId })
      .from(hostMembershipsTable)
      .where(eq(hostMembershipsTable.tenantId, operatorTenant))
      .limit(1);
    // Without a host account the operator works on the tenant's unattached
    // rounds; an unknown tenant simply has no form (404 from the handlers).
    return { tenantId: operatorTenant, hostUserId: membership?.hostUserId ?? null, operator: true };
  }
  if (req.actor?.kind !== "host" || operatorTenant !== undefined) {
    req.log.warn(
      {
        requestId: safeRequestId(req),
        operation: "host_onboarding_request",
        outcome: "rejected",
        reasonCode: "session_unavailable",
      },
      "Host onboarding request rejected",
    );
    fail(
      res,
      401,
      "Za nadaljevanje se prijavite kot gostitelj.",
      failureDetails(req, "session_unavailable"),
    );
    return null;
  }
  return { tenantId: req.actor.tenantId, hostUserId: req.actor.hostUserId, operator: false };
}

function tenantIdParam(req: Request, res: Response): string | null {
  const id = String(req.params["id"] ?? "");
  if (!UUID_RE.test(id)) {
    fail(res, 404, "Namestitev ne obstaja.");
    return null;
  }
  return id;
}

function photoDto(
  row: typeof hostOnboardingPhotosTable.$inferSelect,
  previewUrl: string,
  mediaId?: string,
) {
  return {
    id: row.id,
    fileName: row.fileName,
    contentType: row.contentType,
    size: row.actualSize ?? row.expectedSize,
    status: row.status,
    previewUrl,
    ...(mediaId ? { mediaId } : {}),
  };
}

export function hostDto(
  result: NonNullable<Awaited<ReturnType<typeof currentHostOnboarding>>>,
  apiBase = "/api/admin/host/onboarding",
) {
  const { round } = result;
  return {
    id: round.id,
    tenantId: round.tenantId,
    round: round.round,
    revision: round.revision,
    canonicalRevision: result.canonicalRevision,
    status: round.status,
    data: round.draftData,
    categories: result.categories.map((category, order) => ({
      id: category.key,
      key: category.key,
      name: category.label,
      label: category.label,
      order,
    })),
    contentSections: result.contentSections,
    // Property photos stay private until the operator's transfer.
    photos: result.photos.map((photo) =>
      photoDto(photo, `${apiBase}/photos/${photo.id}`)
    ),
    updatedAt: round.updatedAt.toISOString(),
    submittedAt: round.submittedAt?.toISOString() ?? null,
    recommendationProcessing: recommendationProcessingStatus(round.targetReview),
  };
}

router.get(formPaths(""), async (req, res): Promise<void> => {
  const actor = await hostActor(req, res);
  if (!actor) return;
  const result = await currentHostOnboarding(actor.tenantId, actor.hostUserId);
  if (!result) {
    fail(res, 404, "Obrazec za to namestitev še ni odprt.");
    return;
  }
  res.json(hostDto(result, formApiBase(actor)));
});

async function save(req: Request, res: Response): Promise<void> {
  const actor = await hostActor(req, res);
  if (!actor) return;
  const parsed = AutosaveHostOnboardingBody.safeParse(req.body);
  if (
    !parsed.success ||
    !Number.isInteger(parsed.data.revision) ||
    parsed.data.revision < 1
  ) {
    const invalidFields = !parsed.success
      ? validationPaths(parsed.error.issues)
      : ["revision"];
    req.log.warn(
      {
        requestId: safeRequestId(req),
        operation: "host_onboarding_save",
        tenantId: actor.tenantId,
        outcome: "rejected",
        reasonCode: "validation_failed",
        invalidFields,
      },
      "Host onboarding save rejected",
    );
    fail(
      res,
      400,
      "Podatki obrazca niso veljavni.",
      failureDetails(req, "validation_failed", invalidFields),
    );
    return;
  }
  const diagnosticBase = {
    requestId: safeRequestId(req),
    operation: "host_onboarding_save",
    tenantId: actor.tenantId,
    requestedRevision: parsed.data.revision,
  };
  let current;
  try {
    current = await currentHostOnboarding(actor.tenantId, actor.hostUserId);
  } catch (error) {
    const failure = infrastructureFailure(error, "save_failed");
    req.log.error(
      {
        ...diagnosticBase,
        outcome: "failed",
        reasonCode: failure.reasonCode,
        ...failure.diagnostic,
      },
      "Host onboarding save infrastructure failure",
    );
    fail(
      res,
      500,
      "Shranjevanje trenutno ni uspelo. Poskusite znova.",
      failureDetails(req, failure.reasonCode),
    );
    return;
  }
  if (!current) {
    req.log.warn(
      { ...diagnosticBase, outcome: "rejected", reasonCode: "session_unavailable" },
      "Host onboarding save rejected",
    );
    fail(
      res,
      404,
      "Obrazec za to namestitev še ni odprt.",
      failureDetails(req, "session_unavailable"),
    );
    return;
  }
  const merged = ConfirmHostOnboardingSubmissionBody.safeParse({
    round: current.round.round,
    revision: parsed.data.revision,
    data: { ...current.round.draftData, ...parsed.data.data },
  });
  if (!merged.success || !merged.data.data || !dataFormatsAreValid(merged.data.data)) {
    const invalidFields = !merged.success
      ? validationPaths(merged.error.issues)
      : ["data"];
    req.log.warn(
      {
        ...diagnosticBase,
        outcome: "rejected",
        reasonCode: "validation_failed",
        invalidFields,
      },
      "Host onboarding save rejected",
    );
    fail(
      res,
      400,
      "Podatki obrazca niso veljavni.",
      failureDetails(req, "validation_failed", invalidFields),
    );
    return;
  }
  let result;
  try {
    result = await saveHostOnboarding(
      actor.tenantId,
      actor.hostUserId,
      parsed.data.revision,
      parsed.data.data,
      (req.body as { canonicalRevision?: string }).canonicalRevision,
    );
  } catch (error) {
    const failure = infrastructureFailure(error, "save_failed");
    req.log.error(
      {
        ...diagnosticBase,
        round: current.round.round,
        outcome: "failed",
        reasonCode: failure.reasonCode,
        ...failure.diagnostic,
      },
      "Host onboarding save infrastructure failure",
    );
    fail(
      res,
      500,
      "Shranjevanje trenutno ni uspelo. Poskusite znova.",
      failureDetails(req, failure.reasonCode),
    );
    return;
  }
  if (!result.ok) {
    const reasonCode: HostOnboardingFailureReason = result.kind === "stale"
      ? "stale_revision"
      : result.kind === "missing"
        ? "session_unavailable"
        : "save_failed";
    req.log.warn(
      {
        ...diagnosticBase,
        round: current.round.round,
        outcome: "rejected",
        reasonCode,
        reason: result.kind === "stale" ? result.staleReason : result.kind,
        currentRevision: result.currentRevision,
      },
      "Host onboarding save rejected",
    );
    if (result.kind === "stale") {
      fail(
        res,
        409,
        "Osnutek je bil medtem spremenjen. Osvežite obrazec in poskusite znova.",
        {
          ...failureDetails(req, reasonCode),
          currentRevision: result.currentRevision,
        },
      );
    } else if (result.kind === "invalid") {
      fail(
        res,
        400,
        "Podatki obrazca niso veljavni.",
        failureDetails(req, "validation_failed"),
      );
    } else {
      fail(
        res,
        result.kind === "missing" ? 404 : 409,
        result.kind === "missing"
          ? "Obrazec za to namestitev še ni odprt."
          : "Oddanega obrazca ni več mogoče spreminjati.",
        failureDetails(req, reasonCode),
      );
    }
    return;
  }
  let canonical;
  try {
    canonical = await currentHostOnboarding(actor.tenantId, actor.hostUserId);
  } catch (error) {
    const failure = infrastructureFailure(error, "save_failed");
    req.log.error(
      {
        ...diagnosticBase,
        round: current.round.round,
        outcome: "failed",
        phase: "response_read",
        reasonCode: failure.reasonCode,
        ...failure.diagnostic,
      },
      "Host onboarding save infrastructure failure",
    );
    fail(
      res,
      500,
      "Sprememba je bila shranjena, vendar osvežitev podatkov ni uspela.",
      failureDetails(req, failure.reasonCode),
    );
    return;
  }
  if (!canonical) {
    req.log.warn(
      {
        ...diagnosticBase,
        round: current.round.round,
        outcome: "rejected",
        reasonCode: "session_unavailable",
      },
      "Host onboarding save rejected",
    );
    fail(
      res,
      404,
      "Obrazec za to namestitev še ni odprt.",
      failureDetails(req, "session_unavailable"),
    );
    return;
  }
  const dto = hostDto(canonical, formApiBase(actor));
  if (result.recommendationProcessing?.status === "failed") {
    req.log.warn(
      {
        ...diagnosticBase,
        round: canonical.round.round,
        outcome: "recommendation_processing_failed",
        recommendationRevision: result.recommendationProcessing.revision,
        errorCode: result.recommendationProcessing.errorCode,
        statusPersistence: result.recommendationProcessing.statusPersistence,
        persistenceErrorCode: result.recommendationProcessing.persistenceErrorCode,
      },
      "Host onboarding recommendation processing failed after save committed",
    );
  }
  req.log.info(
    {
      ...diagnosticBase,
      round: canonical.round.round,
      outcome: "saved",
      resultingRevision: dto.revision,
    },
    "Host onboarding save completed",
  );
  res.json({
    ok: true,
    revision: dto.revision,
    canonicalRevision: dto.canonicalRevision,
    updatedAt: dto.updatedAt,
    data: dto.data,
    photos: dto.photos,
    categories: dto.categories,
    contentSections: dto.contentSections,
    recommendationProcessing: result.recommendationProcessing,
  });
}

router.patch(formPaths(""), save);
router.post(formPaths("/save"), save);

router.post(formPaths("/recommendations/retry"), async (req, res): Promise<void> => {
  const actor = await hostActor(req, res);
  if (!actor) return;
  const current = await currentHostOnboarding(actor.tenantId, actor.hostUserId);
  if (!current) {
    fail(res, 404, "Obrazec za to namestitev še ni odprt.");
    return;
  }
  const recommendationProcessing = await processHostRecommendationIntents(
    current.round.id,
    current.round.revision,
  );
  res.json({ ok: recommendationProcessing.status !== "failed", recommendationProcessing });
});

router.post(formPaths("/categories"), async (req, res): Promise<void> => {
  const actor = await hostActor(req, res);
  if (!actor) return;
  const parsed = CreateHostOnboardingCategoryBody.safeParse(req.body);
  if (!parsed.success || !Number.isInteger(parsed.data.revision)) {
    fail(res, 400, "Podatki kategorije niso veljavni.");
    return;
  }
  const result = await createHostOnboardingCategory(
    actor.tenantId,
    actor.hostUserId,
    parsed.data,
  );
  if (!result.ok) {
    if (result.kind === "stale") {
      fail(res, 409, "Osnutek je bil medtem spremenjen. Osvežite obrazec in poskusite znova.", {
        currentRevision: result.currentRevision,
      });
      return;
    }
    fail(
      res,
      result.kind === "missing" || result.kind === "missing_section" ? 404 : 409,
      result.kind === "submitted"
        ? "Oddanega obrazca ni več mogoče spreminjati."
        : "Obrazec ali razdelek za to namestitev ne obstaja.",
    );
    return;
  }
  const canonical = await currentHostOnboarding(actor.tenantId, actor.hostUserId);
  if (!canonical) {
    fail(res, 404, "Obrazec za to namestitev še ni odprt.");
    return;
  }
  await logChange({
    tenantId: actor.tenantId,
    action: "create",
    entity: "category",
    summary: `Ustvarjena kategorija: ${parsed.data.name}`,
    operationKey: `category-create:${result.categoryId}`,
  });
  res.status(201).json(hostDto(canonical, formApiBase(actor)));
});

router.post(formPaths("/submit"), async (req, res): Promise<void> => {
  const actor = await hostActor(req, res);
  if (!actor) return;
  const requestedRound =
    req.body && typeof req.body === "object"
      ? (req.body as Record<string, unknown>)["round"]
      : undefined;
  if (
    typeof requestedRound !== "number" ||
    !Number.isInteger(requestedRound) ||
    requestedRound < 1
  ) {
    req.log.warn(
      {
        requestId: safeRequestId(req),
        operation: "host_onboarding_submit",
        tenantId: actor.tenantId,
        outcome: "rejected",
        reasonCode: "validation_failed",
        invalidFields: ["round"],
      },
      "Host onboarding submit rejected",
    );
    fail(
      res,
      400,
      "Krog obrazca ni veljaven.",
      failureDetails(req, "validation_failed", ["round"]),
    );
    return;
  }
  const submitRequestDiagnostic = {
    requestId: safeRequestId(req),
    operation: "host_onboarding_submit",
    tenantId: actor.tenantId,
    round: requestedRound,
  };

  // Immutable replay is resolved before mutable payload validation. It never
  // maps data, publishes, or admits another notification attempt.
  let replay;
  try {
    replay = await submittedHostOnboardingReplay(
      actor.tenantId,
      actor.hostUserId,
      requestedRound,
    );
  } catch (error) {
    const failure = infrastructureFailure(error, "submit_failed");
    req.log.error(
      {
        ...submitRequestDiagnostic,
        outcome: "failed",
        phase: "replay_lookup",
        reasonCode: failure.reasonCode,
        ...failure.diagnostic,
      },
      "Host onboarding submit infrastructure failure",
    );
    fail(
      res,
      500,
      "Oddaja trenutno ni uspela. Poskusite znova.",
      failureDetails(req, failure.reasonCode),
    );
    return;
  }
  if (replay) {
    req.log.info(
      { ...submitRequestDiagnostic, outcome: "replayed" },
      "Host onboarding submit completed",
    );
    res.json({
      ok: true,
      alreadySubmitted: true,
      message: "Hvala! Vaš vodnik pripravljamo — obvestili vas bomo, ko bo pripravljen za pregled.",
    });
    return;
  }

  const parsed = ConfirmHostOnboardingSubmissionBody.safeParse(req.body);
  if (!parsed.success) {
    const invalidFields = validationPaths(parsed.error.issues);
    req.log.warn(
      {
        ...submitRequestDiagnostic,
        outcome: "rejected",
        reasonCode: "validation_failed",
        invalidFields,
      },
      "Host onboarding submit rejected",
    );
    fail(
      res,
      400,
      "Za prvo oddajo pošljite trenutno revizijo osnutka.",
      failureDetails(req, "validation_failed", invalidFields),
    );
    return;
  }
  if (
    parsed.data.revision === undefined ||
    !Number.isInteger(parsed.data.revision) ||
    parsed.data.revision < 1
  ) {
    req.log.warn(
      {
        ...submitRequestDiagnostic,
        outcome: "rejected",
        reasonCode: "validation_failed",
        invalidFields: ["revision"],
      },
      "Host onboarding submit rejected",
    );
    fail(
      res,
      400,
      "Za prvo oddajo pošljite trenutno revizijo osnutka.",
      failureDetails(req, "validation_failed", ["revision"]),
    );
    return;
  }
  let data = parsed.data.data;
  if (!data) {
    let current;
    try {
      current = await currentHostOnboarding(actor.tenantId, actor.hostUserId);
    } catch (error) {
      const failure = infrastructureFailure(error, "submit_failed");
      req.log.error(
        {
          ...submitRequestDiagnostic,
          requestedRevision: parsed.data.revision,
          outcome: "failed",
          phase: "draft_read",
          reasonCode: failure.reasonCode,
          ...failure.diagnostic,
        },
        "Host onboarding submit infrastructure failure",
      );
      fail(
        res,
        500,
        "Oddaja trenutno ni uspela. Poskusite znova.",
        failureDetails(req, failure.reasonCode),
      );
      return;
    }
    if (
      !current ||
      current.round.round !== requestedRound ||
      current.round.status !== "draft"
    ) {
      const reasonCode: HostOnboardingFailureReason = current
        ? "validation_failed"
        : "session_unavailable";
      req.log.warn(
        {
          ...submitRequestDiagnostic,
          requestedRevision: parsed.data.revision,
          outcome: "rejected",
          reasonCode,
          invalidFields: ["round"],
        },
        "Host onboarding submit rejected",
      );
      fail(
        res,
        409,
        "Krog obrazca ni veljaven.",
        failureDetails(req, reasonCode, ["round"]),
      );
      return;
    }
    data = current.round.draftData;
  }
  const validated = ConfirmHostOnboardingSubmissionBody.safeParse({
    round: requestedRound,
    revision: parsed.data.revision,
    data,
  });
  if (!validated.success || !validated.data.data || !dataFormatsAreValid(validated.data.data)) {
    const invalidFields = !validated.success
      ? validationPaths(validated.error.issues)
      : ["data"];
    req.log.warn(
      {
        ...submitRequestDiagnostic,
        requestedRevision: parsed.data.revision,
        outcome: "rejected",
        reasonCode: "validation_failed",
        invalidFields,
      },
      "Host onboarding submit rejected",
    );
    fail(
      res,
      400,
      "Podatki obrazca niso veljavni.",
      failureDetails(req, "validation_failed", invalidFields),
    );
    return;
  }
  data = validated.data.data;
  // Owner decision (Dec 2026): no field is mandatory for submission — basic
  // data, contacts and event dates may be completed later. Formats of filled
  // values are still validated above.
  if (!hostCustomCategoriesAreSubmittable(data)) {
    req.log.warn(
      {
        ...submitRequestDiagnostic,
        requestedRevision: parsed.data.revision,
        outcome: "rejected",
        reasonCode: "validation_failed",
        invalidFields: ["data.customCategories"],
      },
      "Host onboarding submit rejected",
    );
    fail(
      res,
      400,
      "Vnesite ime svoje kategorije ali odstranite njene vnose.",
      failureDetails(req, "validation_failed", ["data.customCategories"]),
    );
    return;
  }
  const diagnosticBase = {
    ...submitRequestDiagnostic,
    requestedRevision: parsed.data.revision,
  };
  let result;
  try {
    result = await submitHostOnboarding(
      actor.tenantId,
      actor.hostUserId,
      requestedRound,
      parsed.data.revision,
      data,
      parsed.data.canonicalRevision,
    );
  } catch (error) {
    const failure = infrastructureFailure(error, "submit_failed");
    req.log.error(
      {
        ...diagnosticBase,
        outcome: "failed",
        reasonCode: failure.reasonCode,
        ...failure.diagnostic,
      },
      "Host onboarding submit infrastructure failure",
    );
    fail(
      res,
      500,
      "Oddaja trenutno ni uspela. Poskusite znova.",
      failureDetails(req, failure.reasonCode),
    );
    return;
  }
  if (!result.ok) {
    const reasonCode: HostOnboardingFailureReason = result.kind === "stale"
      ? "stale_revision"
      : result.kind === "missing"
        ? "session_unavailable"
        : result.kind === "invalid_custom_category" || result.kind === "wrong_round" || result.kind === "invalid"
          ? "validation_failed"
          : "submit_failed";
    req.log.warn(
      {
        ...diagnosticBase,
        outcome: "rejected",
        reasonCode,
        reason: result.kind === "stale" ? result.staleReason : result.kind,
        currentRevision: result.currentRevision,
      },
      "Host onboarding submit rejected",
    );
    const messages = {
      missing: "Obrazec za to namestitev še ni odprt.",
      wrong_round: "Krog obrazca ni veljaven.",
      stale: "Osnutek je bil medtem spremenjen. Osvežite obrazec in poskusite znova.",
      photo_uploading: "Počakajte, da se nalaganje fotografij konča.",
      invalid_custom_category: "Vnesite ime svoje kategorije ali odstranite njene vnose.",
      invalid: "Podatki obrazca niso veljavni.",
    } as const;
    fail(res, result.kind === "missing" ? 404 : result.kind === "invalid" ? 400 : 409, messages[result.kind], {
      ...failureDetails(
        req,
        reasonCode,
        result.kind === "invalid_custom_category"
          ? ["data.customCategories"]
          : result.kind === "wrong_round"
            ? ["round"]
            : undefined,
      ),
      ...(result.currentRevision ? { currentRevision: result.currentRevision } : {}),
    });
    return;
  }
  if (result.recommendationProcessing?.status === "failed") {
    req.log.warn(
      {
        ...diagnosticBase,
        outcome: "recommendation_processing_failed",
        recommendationRevision: result.recommendationProcessing.revision,
        errorCode: result.recommendationProcessing.errorCode,
        statusPersistence: result.recommendationProcessing.statusPersistence,
        persistenceErrorCode: result.recommendationProcessing.persistenceErrorCode,
      },
      "Host onboarding recommendation processing failed after submit committed",
    );
  }
  req.log.info(
    { ...diagnosticBase, outcome: result.alreadySubmitted ? "replayed" : "submitted" },
    "Host onboarding submit completed",
  );
  res.json({
    ok: true,
    alreadySubmitted: result.alreadySubmitted,
    recommendationProcessing: result.recommendationProcessing,
    message: "Hvala! Vaš vodnik pripravljamo — obvestili vas bomo, ko bo pripravljen za pregled.",
  });
});

router.post(formPaths("/photos/upload-url"), async (req, res): Promise<void> => {
  const actor = await hostActor(req, res);
  if (!actor) return;
  const parsed = AllocateHostOnboardingPhotoUploadBody.safeParse(req.body);
  if (
    !parsed.success ||
    !parsed.data.fileName.trim() ||
    !Number.isInteger(parsed.data.size)
  ) {
    fail(res, 400, "Izberite veljavno sliko do 20 MB.");
    return;
  }
  const photoId = randomUUID();
  const allocation = await db.transaction(async (tx) => {
    const [round] = await tx
      .select()
      .from(hostOnboardingRoundsTable)
      .where(and(
        eq(hostOnboardingRoundsTable.tenantId, actor.tenantId),
        roundHost(actor.hostUserId),
        eq(hostOnboardingRoundsTable.status, "draft"),
      ))
      .limit(1)
      .for("update");
    if (!round) return null;
    const [{ count }] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(hostOnboardingPhotosTable)
      .where(eq(hostOnboardingPhotosTable.onboardingId, round.id));
    if (Number(count) >= 20) return { full: true as const };
    const objectPath = hostOnboardingRawObjectPath(actor.tenantId, round.id, photoId);
    await tx.insert(hostOnboardingPhotosTable).values({
      id: photoId,
      onboardingId: round.id,
      tenantId: actor.tenantId,
      objectPath,
      fileName: parsed.data.fileName.replace(/[^\p{L}\p{N}_. -]+/gu, "_"),
      contentType: parsed.data.contentType,
      expectedSize: parsed.data.size,
    });
    return { full: false as const, objectPath };
  });
  if (!allocation) {
    fail(res, 404, "Aktivni osnutek ne obstaja.");
    return;
  }
  if (allocation.full) {
    fail(res, 409, "Dodate lahko največ 20 fotografij.");
    return;
  }
  try {
    const uploadUrl = await storage.getObjectEntityUploadURLForPath(allocation.objectPath);
    res.status(201).json({ uploadUrl, objectPath: allocation.objectPath, photoId });
  } catch (error) {
    await db.delete(hostOnboardingPhotosTable).where(eq(hostOnboardingPhotosTable.id, photoId));
    req.log.error({ err: error }, "host onboarding staged upload signing failed");
    fail(res, 503, "Povezave za nalaganje trenutno ni mogoče pripraviti.");
  }
});

router.post(formPaths("/photos/:photoId/complete"), async (req, res): Promise<void> => {
  const actor = await hostActor(req, res);
  if (!actor) return;
  const photoId = String(req.params["photoId"] ?? "");
  if (!UUID_RE.test(photoId)) {
    fail(res, 404, "Fotografija ne obstaja.");
    return;
  }
  let rawPath: string | null = null;
  let finalPath: string | null = null;
  try {
    const updated = await db.transaction(async (tx) => {
      // The row lock serializes concurrent completion attempts. A waiter sees
      // the ready row and returns it without decoding or writing another key.
      const [photo] = await tx
        .select()
        .from(hostOnboardingPhotosTable)
        .where(and(
          eq(hostOnboardingPhotosTable.id, photoId),
          eq(hostOnboardingPhotosTable.tenantId, actor.tenantId),
        ))
        .limit(1)
        .for("update");
      if (!photo) return null;
      if (photo.status === "ready") return photo;
      if (photo.status !== "uploading") throw new Error("immutable_photo");

      rawPath = hostOnboardingRawObjectPath(
        actor.tenantId,
        photo.onboardingId,
        photo.id,
      );
      finalPath = hostOnboardingSanitizedObjectPath(
        actor.tenantId,
        photo.onboardingId,
        photo.id,
      );
      if (photo.objectPath !== rawPath || finalPath === rawPath) {
        throw new Error("invalid_object_path");
      }

      const rawFile = await storage.getObjectEntityFile(rawPath);
      const [metadata] = await rawFile.getMetadata();
      const actualUploadSize = Number(metadata.size ?? 0);
      if (
        !Number.isSafeInteger(actualUploadSize) ||
        actualUploadSize <= 0 ||
        actualUploadSize > MAX_PHOTO_BYTES ||
        actualUploadSize !== photo.expectedSize
      ) {
        throw new Error("size_mismatch");
      }
      const [original] = await rawFile.download();
      const source = sharp(original).rotate();
      const metadataDecoded = await source.metadata();
      if (
        !metadataDecoded.width ||
        !metadataDecoded.height ||
        metadataDecoded.width * metadataDecoded.height > 60_000_000
      ) {
        throw new Error("invalid_dimensions");
      }
      const stripped = await source
        .resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 82, mozjpeg: true })
        .toBuffer();
      const outputMeta = await sharp(stripped).metadata();
      const finalFile = storage.getHostOnboardingSanitizedFileForWrite(finalPath);
      // Private-object directory, no public ACL, and no signed URL for this key.
      await finalFile.save(stripped, {
        contentType: "image/jpeg",
        metadata: { cacheControl: "private, no-store" },
        resumable: false,
      });
      const [ready] = await tx
        .update(hostOnboardingPhotosTable)
        .set({
          objectPath: finalPath,
          contentType: "image/jpeg",
          actualSize: stripped.length,
          width: outputMeta.width ?? null,
          height: outputMeta.height ?? null,
          status: "ready",
          completedAt: new Date(),
        })
        .where(and(
          eq(hostOnboardingPhotosTable.id, photo.id),
          eq(hostOnboardingPhotosTable.status, "uploading"),
          eq(hostOnboardingPhotosTable.objectPath, rawPath),
        ))
        .returning();
      if (!ready) throw new Error("completion_cas_failed");
      await rawFile.delete({ ignoreNotFound: true });
      return ready;
    });
    if (!updated) {
      fail(res, 404, "Fotografija ne obstaja.");
      return;
    }
    res.json(photoDto(updated, `${formApiBase(actor)}/photos/${updated.id}`));
  } catch (error) {
    for (const path of [rawPath, finalPath]) {
      if (!path) continue;
      const file = await storage.getObjectEntityFile(path).catch(() => null);
      if (file) await file.delete({ ignoreNotFound: true }).catch(() => {});
    }
    await db.delete(hostOnboardingPhotosTable).where(and(
      eq(hostOnboardingPhotosTable.id, photoId),
      eq(hostOnboardingPhotosTable.tenantId, actor.tenantId),
      eq(hostOnboardingPhotosTable.status, "uploading"),
    ));
    req.log.warn({ err: error }, "host onboarding staged upload rejected");
    fail(res, 400, "Datoteka ni veljavna slika ali pa se njena velikost ne ujema.");
  }
});

router.delete(formPaths("/photos/:photoId"), async (req, res): Promise<void> => {
  const actor = await hostActor(req, res);
  if (!actor) return;
  const photoId = String(req.params["photoId"] ?? "");
  if (!UUID_RE.test(photoId)) {
    fail(res, 404, "Fotografija ne obstaja.");
    return;
  }
  const [photo] = await db
    .delete(hostOnboardingPhotosTable)
    .where(and(
      eq(hostOnboardingPhotosTable.id, photoId),
      eq(hostOnboardingPhotosTable.tenantId, actor.tenantId),
      sql`${hostOnboardingPhotosTable.status} IN ('uploading','ready')`,
    ))
    .returning();
  if (!photo) {
    fail(res, 409, "Oddane fotografije ni mogoče odstraniti.");
    return;
  }
  const file = await storage.getObjectEntityFile(photo.objectPath).catch(() => null);
  if (file) await file.delete({ ignoreNotFound: true });
  const counterpart = hostOnboardingObjectCounterpart(photo.objectPath);
  if (counterpart) {
    const counterpartFile = await storage.getObjectEntityFile(counterpart).catch(() => null);
    if (counterpartFile) await counterpartFile.delete({ ignoreNotFound: true });
  }
  res.status(204).end();
});

async function streamPhoto(req: Request, res: Response, tenantId: string): Promise<void> {
  const photoId = String(req.params["photoId"] ?? "");
  if (!UUID_RE.test(photoId)) {
    fail(res, 404, "Fotografija ne obstaja.");
    return;
  }
  const [photo] = await db
    .select()
    .from(hostOnboardingPhotosTable)
    .where(and(
      eq(hostOnboardingPhotosTable.id, photoId),
      eq(hostOnboardingPhotosTable.tenantId, tenantId),
      sql`${hostOnboardingPhotosTable.status} IN ('ready','submitted')`,
    ));
  if (!photo) {
    fail(res, 404, "Fotografija ne obstaja.");
    return;
  }
  try {
    const file = await storage.getObjectEntityFile(photo.objectPath);
    const [metadata] = await file.getMetadata();
    res.setHeader("Content-Type", String(metadata.contentType ?? "image/jpeg"));
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    file.createReadStream().pipe(res);
  } catch (error) {
    req.log.error({ err: error }, "host onboarding staged photo stream failed");
    if (!res.headersSent) fail(res, 404, "Fotografije ni mogoče prebrati.");
  }
}

router.get(formPaths("/photos/:photoId"), async (req, res): Promise<void> => {
  const actor = await hostActor(req, res);
  if (!actor) return;
  await streamPhoto(req, res, actor.tenantId);
});

router.get(
  "/admin/tenants/:id/host/onboarding",
  requireAdmin,
  async (req, res): Promise<void> => {
    const tenantId = tenantIdParam(req, res);
    if (!tenantId) return;
    const result = await ownerHostOnboarding(tenantId);
    if (!result) {
      fail(res, 404, "Namestitev ne obstaja.");
      return;
    }
    res.json({
      tenantId: result.tenant.id,
      tenantName: result.tenant.name,
      rounds: result.rounds.map(({ round, photos, events, package: pkg }) => ({
        id: round.id,
        round: round.round,
        revision: round.revision,
        status: round.status,
        data: round.draftData,
        package: pkg,
        targetReview: round.targetReview,
        recommendations: round.recommendationReview.filter((entry) => !entry.hostCreated),
        customCategories: round.draftData.customCategories
          .filter((category) => category.name.trim())
          .map((category) => {
            const categoryReview = round.recommendationReview.find((entry) =>
              entry.hostCreated && entry.customCategoryId === category.id
            );
            return {
              id: category.id,
              name: category.name.trim(),
              hostCreated: true as const,
              provenance: HOST_ONBOARDING_PROVENANCE,
              categoryId: categoryReview?.categoryId ?? null,
              entries: category.entries
                .filter((entry) => entry.name.trim())
                .map((entry) => ({
                  id: entry.id,
                  name: entry.name.trim(),
                  proposalId: round.recommendationReview.find((review) =>
                    review.hostCreated &&
                    review.customCategoryId === category.id &&
                    review.customEntryId === entry.id
                  )?.proposalId ?? null,
                  itemId: round.recommendationReview.find((review) =>
                    review.hostCreated && review.customCategoryId === category.id &&
                    review.customEntryId === entry.id
                  )?.itemId ?? null,
                  materializationStatus: round.recommendationReview.find((review) =>
                    review.hostCreated && review.customCategoryId === category.id &&
                    review.customEntryId === entry.id
                  )?.materializationStatus ?? null,
                  existingArchived: round.recommendationReview.find((review) =>
                    review.hostCreated && review.customCategoryId === category.id &&
                    review.customEntryId === entry.id
                  )?.existingArchived ?? false,
                  provenance: HOST_ONBOARDING_PROVENANCE,
                })),
            };
          }),
        events: events.map((event) => ({
          id: event.id,
          name: event.name,
          date: event.eventDate,
          time: event.eventTime,
          description: "description" in event ? event.description : "",
          status: event.status,
        })),
        photos: photos.map((photo) =>
          photoDto(
            photo,
            `/api/admin/tenants/${tenantId}/host/onboarding/photos/${photo.id}`,
          ),
        ),
        notification: {
          status: round.notificationStatus === "not_admitted"
            ? "pending"
            : round.notificationStatus,
          recipient: round.notificationRecipient ?? HOST_ONBOARDING_OPERATOR_EMAIL,
          providerMessageId: round.notificationProviderMessageId,
          error: round.notificationError,
          attemptedAt: round.notificationAttemptedAt?.toISOString() ?? null,
        },
        createdAt: round.createdAt.toISOString(),
        updatedAt: round.updatedAt.toISOString(),
        submittedAt: round.submittedAt?.toISOString() ?? null,
      })),
    });
  },
);

for (const action of ["open", "reopen"] as const) {
  router.post(
    `/admin/tenants/:id/host/onboarding/${action}`,
    requireAdmin,
    async (req, res): Promise<void> => {
      const tenantId = tenantIdParam(req, res);
      if (!tenantId) return;
      const round = await openHostOnboarding(tenantId, action === "reopen");
      if (!round) {
        fail(res, 409, "Namestitev še nima gostiteljskega računa.");
        return;
      }
      res.status(201).json({
        id: round.id,
        round: round.round,
        revision: round.revision,
        status: round.status,
      });
    },
  );
}

router.get(
  "/admin/tenants/:id/host/onboarding/photos/:photoId",
  requireAdmin,
  async (req, res): Promise<void> => {
    const tenantId = tenantIdParam(req, res);
    if (!tenantId) return;
    await streamPhoto(req, res, tenantId);
  },
);

// ---------------------------------------------------------------------------
// Review-package entry media and GPX. Files are stored immediately (as in the
// guide editor) but only the package references them; no media row or item
// field changes until the operator's transfer.
// ---------------------------------------------------------------------------

/** The shared media/GPX editors read `error`; the host form reads `message`. */
function mediaFail(res: Response, status: number, message: string) {
  res.status(status).json({ message, error: message });
}

function packageFail(res: Response, outcome: { status: number; message: string }) {
  mediaFail(res, outcome.status, outcome.message);
}

type GpxRoute = NonNullable<HostOnboardingCanonicalItem["gpxRoute"]>;

type StageMediaOutcome =
  | { ok: true; media: unknown }
  | { ok: false; status: number; message: string; cause?: unknown };

/**
 * Stores one entry photo/video and references it from the package only (no
 * media row, no guide change). Shared by the form upload and the import.
 */
async function stageEntryMedia(
  actor: FormActor,
  itemId: string,
  file: Express.Multer.File,
  isPanorama: boolean,
  onRelease: (release: () => void) => void,
): Promise<StageMediaOutcome> {
  const current = await currentHostOnboarding(actor.tenantId, actor.hostUserId);
  const item = current?.round.draftData.canonicalItems?.find((row) => row.id === itemId);
  if (!current || current.round.status !== "draft" || !item) {
    return { ok: false, status: 404, message: "Vnos ne obstaja v obrazcu." };
  }
  const [tenant] = await db.select({ slug: tenantsTable.slug, quotaBytes: tenantsTable.mediaQuotaBytes })
    .from(tenantsTable).where(eq(tenantsTable.id, actor.tenantId)).limit(1);
  if (!tenant) return { ok: false, status: 404, message: "Namestitev ne obstaja." };
  const admission = await admitTenantUpload(actor.tenantId, tenant.quotaBytes, file.size);
  if (!admission.ok) {
    return { ok: false, status: 400, message: "Prostor za medije te namestitve je poln. Novo nalaganje ni mogoče." };
  }
  onRelease(admission.release);
  const siblings = (current.round.draftData.media ?? []).filter((row) => row.itemId === itemId).length;
  const stored = await storeItemMediaFile(
    tenant.slug,
    mediaBaseName(tenant.slug, item.title || null, siblings + 1),
    file,
    isPanorama,
  );
  if (!stored.ok) return { ok: false, status: stored.status, message: stored.error, cause: stored.cause };
  const outcome = await mutateHostPackage(actor.tenantId, actor.hostUserId, (pkg) => {
    if (!packageItem(pkg, itemId)) return { ok: false, status: 404, message: "Vnos ne obstaja v obrazcu." };
    const { data, media } = withStagedMedia(pkg, {
      itemId,
      kind: stored.video ? "video" : "image",
      isPanorama: !stored.video && isPanorama,
      url: stored.url,
      posterUrl: stored.posterUrl,
      durationSec: stored.durationSec,
      width: stored.width,
      height: stored.height,
    });
    return { ok: true, data, result: media };
  });
  if (!outcome.ok) return outcome;
  return { ok: true, media: outcome.result };
}

router.post(
  formPaths("/items/:itemId/media/upload"),
  itemMediaUploadMiddleware,
  async (req, res): Promise<void> => {
    const actor = await hostActor(req, res);
    if (!actor) return;
    const itemId = String(req.params["itemId"] ?? "");
    if (!req.file) {
      mediaFail(res, 400, "Izberite datoteko.");
      return;
    }
    const staged = await stageEntryMedia(
      actor, itemId, req.file, req.body?.isPanorama === "true",
      (release) => res.once("finish", release),
    );
    if (!staged.ok) {
      if (staged.status >= 500) req.log.error({ err: staged.cause }, "host package media upload failed");
      mediaFail(res, staged.status, staged.message);
      return;
    }
    res.status(201).json(staged.media);
  },
);

type HostMediaPatch = { isPanorama?: boolean; focusX?: number; focusY?: number; alt?: string };

function parseHostMediaPatch(body: unknown): HostMediaPatch | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const input = body as Record<string, unknown>;
  const out: HostMediaPatch = {};
  for (const [key, value] of Object.entries(input)) {
    if (key === "isPanorama" && typeof value === "boolean") out.isPanorama = value;
    else if ((key === "focusX" || key === "focusY") && Number.isInteger(value) &&
      (value as number) >= 0 && (value as number) <= 100) out[key] = value as number;
    else if (key === "alt" && typeof value === "string" && value.length <= 500) out.alt = value;
    else return null;
  }
  return Object.keys(out).length ? out : null;
}

router.patch(formPaths("/media/:mediaId"), async (req, res): Promise<void> => {
  const actor = await hostActor(req, res);
  if (!actor) return;
  const mediaId = String(req.params["mediaId"] ?? "");
  const parsed = parseHostMediaPatch(req.body);
  if (!parsed) {
    mediaFail(res, 400, "Podatki niso veljavni.");
    return;
  }
  const outcome = await mutateHostPackage(actor.tenantId, actor.hostUserId, (pkg) => {
    const media = pkg.media ?? [];
    const at = media.findIndex((row) => row.id === mediaId);
    if (at < 0) return { ok: false, status: 404, message: "Predstavnost ne obstaja." };
    const row = media[at]!;
    if (parsed.isPanorama && row.kind !== "image") {
      return { ok: false, status: 400, message: "Panorama mora biti fotografija vnosa." };
    }
    const next = [...media];
    next[at] = { ...row, ...parsed };
    return { ok: true, data: { ...pkg, media: next }, result: next[at] };
  });
  if (!outcome.ok) {
    packageFail(res, outcome);
    return;
  }
  res.json(outcome.result);
});

router.delete(formPaths("/media/:mediaId"), async (req, res): Promise<void> => {
  const actor = await hostActor(req, res);
  if (!actor) return;
  const mediaId = String(req.params["mediaId"] ?? "");
  const outcome = await mutateHostPackage(actor.tenantId, actor.hostUserId, (pkg) => {
    if (!(pkg.media ?? []).some((row) => row.id === mediaId)) {
      return { ok: false, status: 404, message: "Predstavnost ne obstaja." };
    }
    const inGuide = (pkg.staging.baseline.media ?? []).some((row) => row.id === mediaId);
    return {
      ok: true,
      data: {
        ...pkg,
        media: (pkg.media ?? []).filter((row) => row.id !== mediaId),
        staging: {
          ...pkg.staging,
          stagedMediaIds: pkg.staging.stagedMediaIds.filter((id) => id !== mediaId),
          deleted: {
            ...pkg.staging.deleted,
            media: inGuide && !pkg.staging.deleted.media.includes(mediaId)
              ? [...pkg.staging.deleted.media, mediaId]
              : pkg.staging.deleted.media,
          },
        },
      },
    };
  });
  if (!outcome.ok) {
    packageFail(res, outcome);
    return;
  }
  res.status(204).end();
});


router.post(formPaths("/media/reorder"), async (req, res): Promise<void> => {
  const actor = await hostActor(req, res);
  if (!actor) return;
  const ids: unknown = (req.body as { ids?: unknown } | undefined)?.ids;
  if (
    !Array.isArray(ids) || !ids.length || ids.length > 200 ||
    !ids.every((id) => typeof id === "string") || new Set(ids).size !== ids.length
  ) {
    mediaFail(res, 400, "Vrstni red ni veljaven.");
    return;
  }
  const outcome = await mutateHostPackage(actor.tenantId, actor.hostUserId, (pkg) => {
    const media = pkg.media ?? [];
    const rows = ids.map((id) => media.find((row) => row.id === id));
    const parents = new Set(rows.map((row) => row?.itemId));
    if (rows.some((row) => !row) || parents.size !== 1) {
      return { ok: false, status: 400, message: "Predstavnost mora pripadati istemu vnosu." };
    }
    const position = new Map(ids.map((id, index) => [id, index]));
    return {
      ok: true,
      data: {
        ...pkg,
        media: media.map((row) => position.has(row.id) ? { ...row, position: position.get(row.id)! } : row),
      },
    };
  });
  if (!outcome.ok) {
    packageFail(res, outcome);
    return;
  }
  res.json({ ok: true });
});

function setPackageGpx(itemId: string, route: GpxRoute | null) {
  return (pkg: PackageData): PackageMutation => {
    if (!packageItem(pkg, itemId)) return { ok: false, status: 404, message: "Vnos ne obstaja v obrazcu." };
    return {
      ok: true,
      result: route,
      data: {
        ...pkg,
        canonicalItems: (pkg.canonicalItems ?? []).map((row) =>
          row.id === itemId ? { ...row, gpxRoute: route } : row
        ),
        staging: { ...pkg.staging, gpx: { ...pkg.staging.gpx, [itemId]: route } },
      },
    };
  };
}

router.post(
  formPaths("/items/:itemId/gpx"),
  gpxUploadMiddleware,
  async (req, res): Promise<void> => {
    const actor = await hostActor(req, res);
    if (!actor) return;
    const itemId = String(req.params["itemId"] ?? "");
    const activity = gpxActivity(req.body?.activity);
    if (!req.file || !req.file.buffer.length || !activity) {
      mediaFail(res, 400, "Izberite datoteko GPX in dejavnost (kolesarjenje, pohodništvo ali tek).");
      return;
    }
    const current = await currentHostOnboarding(actor.tenantId, actor.hostUserId);
    if (!current || current.round.status !== "draft" ||
        !current.round.draftData.canonicalItems?.some((row) => row.id === itemId)) {
      mediaFail(res, 404, "Vnos ne obstaja v obrazcu.");
      return;
    }
    const stored = await storeGpxUpload(req.file, activity, actor.tenantId);
    if (!stored.ok) {
      if (stored.status >= 500) req.log.error({ error: stored.cause }, "host package GPX upload failed");
      mediaFail(res, stored.status, stored.error);
      return;
    }
    const outcome = await mutateHostPackage(actor.tenantId, actor.hostUserId, setPackageGpx(itemId, stored.route));
    if (!outcome.ok) {
      await stored.object.delete({ ignoreNotFound: true }).catch(() => undefined);
      packageFail(res, outcome);
      return;
    }
    res.json(stored.route);
  },
);

router.delete(formPaths("/items/:itemId/gpx"), async (req, res): Promise<void> => {
  const actor = await hostActor(req, res);
  if (!actor) return;
  const itemId = String(req.params["itemId"] ?? "");
  const outcome = await mutateHostPackage(actor.tenantId, actor.hostUserId, setPackageGpx(itemId, null));
  if (!outcome.ok) {
    packageFail(res, outcome);
    return;
  }
  res.status(204).end();
});

router.post(
  "/admin/tenants/:id/host/onboarding/:roundId/transfer",
  requireAdmin,
  async (req, res): Promise<void> => {
    const tenantId = tenantIdParam(req, res);
    if (!tenantId) return;
    const roundId = String(req.params["roundId"] ?? "");
    if (!UUID_RE.test(roundId)) {
      fail(res, 404, "Obrazec ne obstaja.");
      return;
    }
    let result;
    try {
      result = await transferHostOnboarding(tenantId, roundId);
    } catch (error) {
      req.log.error({ err: error }, "host onboarding transfer failed");
      fail(res, 500, "Prenos v vodnik ni uspel. Vodnik ni bil spremenjen.");
      return;
    }
    if (!result.ok) {
      fail(res, result.status, result.message, result.missing ? { missing: result.missing } : undefined);
      return;
    }
    res.json(result);
  },
);

// ---------------------------------------------------------------------------
// Operator "Počisti obrazec": package areas outside `keep` return to the
// guide baseline. dryRun previews the summary. Owner-only path.
// ---------------------------------------------------------------------------
const RESET_KEEP = new Set<string>([...RESET_KEEP_AREAS, "photos"]);

// Operator conversation with the import agent about the current form
// (what is empty, what is missing). Read-only; the overview is computed here.
// ---------------------------------------------------------------------------
// »Posodobi podatke« (operator only, owner Dec 2026): for a guide copied from
// another one, the agent overwrites only what the operator's text gives as
// new data. Step 1 returns an old → new preview and writes nothing; step 2
// (the operator's »Potrdi spremembe«) saves exactly that preview into the
// package. The guide changes only with »Prenesi v vodnik«.
// ---------------------------------------------------------------------------
router.post(`${OPERATOR_FORM_BASE}/import/update`, async (req, res): Promise<void> => {
  const actor = await hostActor(req, res);
  if (!actor) return;
  if (!actor.operator) {
    fail(res, 404, "Not found");
    return;
  }
  const pasted = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  const fieldUrls = typeof req.body?.urls === "string" ? req.body.urls : "";
  if (pasted.length > HOST_IMPORT_MAX_TEXT_CHARS) {
    fail(res, 400, "Besedilo je predolgo (največ 60.000 znakov).");
    return;
  }
  const links = parseImportUrls([fieldUrls, ...urlsInText(pasted)].join("\n"));
  if (!pasted && !links.urls.length) {
    fail(res, 400, "Vpišite, kaj je pri tej nastanitvi drugače.");
    return;
  }
  const current = await currentHostOnboarding(actor.tenantId, actor.hostUserId);
  if (!current) {
    fail(res, 404, "Obrazec za to namestitev še ni odprt.");
    return;
  }
  if (current.round.status !== "draft") {
    fail(res, 409, "Oddanega obrazca ni več mogoče spreminjati.");
    return;
  }
  const skipped: Array<{ what: string; reason: string }> = links.invalid.map((bad) => ({ what: bad, reason: "Povezava ni veljaven spletni naslov." }));
  const sources = emptyExpandedSource();
  const crawl = newCrawlBudget();
  for (const url of links.urls.slice(0, WEB_MAX_URLS)) mergeSources(sources, await readWebSource(url, crawl));
  skipped.push(...sources.skipped);
  const material = [pasted, sources.texts.join("\n\n").slice(0, IMPORT_EXTRACTED_MAX_CHARS)].filter(Boolean).join("\n\n");
  const [tenant] = await db.select({ whatsapp: tenantsTable.whatsapp }).from(tenantsTable).where(eq(tenantsTable.id, actor.tenantId));
  const context = {
    data: current.round.draftData,
    contentSections: current.contentSections,
    recommendationCategories: current.categories,
    whatsapp: tenant?.whatsapp ?? "",
  };
  let modelResult;
  try {
    modelResult = await hostImportModel({ ...buildHostUpdatePrompt(context, material), schema: HOST_UPDATE_SCHEMA });
  } catch (error) {
    req.log.error({ err: error, tenantId: actor.tenantId }, "host onboarding update model failed");
    fail(res, 502, "Agent trenutno ni uspel. Poskusite znova.");
    return;
  }
  if (!modelResult.content) {
    fail(res, 502, "Agent ni vrnil rezultata. Poskusite znova.");
    return;
  }
  const plan = planHostUpdate(context, modelResult.content as unknown as HostUpdateModelOutput);
  req.log.info({
    tenantId: actor.tenantId, operation: "host_onboarding_update_preview",
    changes: plan.changes.length, skipped: plan.skipped.length, costUsd: modelResult.costUsd,
  }, "Host onboarding update preview");
  res.json({
    revision: current.round.revision,
    canonicalRevision: current.canonicalRevision,
    patch: plan.patch,
    whatsapp: plan.whatsapp,
    changes: plan.changes,
    skipped: [...skipped, ...plan.skipped],
    read: sources.read,
    cost: { model: HOST_IMPORT_MODEL, inputTokens: modelResult.inputTokens, outputTokens: modelResult.outputTokens, usd: modelResult.costUsd },
  });
});

router.post(`${OPERATOR_FORM_BASE}/import/update/confirm`, async (req, res): Promise<void> => {
  const actor = await hostActor(req, res);
  if (!actor) return;
  if (!actor.operator) {
    fail(res, 404, "Not found");
    return;
  }
  const body = req.body ?? {};
  const patch = body.patch;
  const whatsapp = body.whatsapp;
  if (
    typeof body.revision !== "number" || typeof body.canonicalRevision !== "string" ||
    !patch || typeof patch !== "object" || Array.isArray(patch) ||
    Object.keys(patch).some((key) => !HOST_UPDATE_PATCH_KEYS.has(key)) ||
    (whatsapp !== null && whatsapp !== undefined && (typeof whatsapp !== "string" || !/^\+?[0-9][0-9 ()/.-]{4,28}$/.test(whatsapp.trim())))
  ) {
    fail(res, 400, "Neveljavne spremembe.");
    return;
  }
  const current = await currentHostOnboarding(actor.tenantId, actor.hostUserId);
  if (!current) {
    fail(res, 404, "Obrazec za to namestitev še ni odprt.");
    return;
  }
  if (Object.keys(patch).length) {
    const merged = ConfirmHostOnboardingSubmissionBody.safeParse({
      round: current.round.round,
      revision: current.round.revision,
      data: { ...current.round.draftData, ...patch },
    });
    if (!merged.success || !merged.data.data || !dataFormatsAreValid(merged.data.data)) {
      fail(res, 422, "Sprememb ni bilo mogoče shraniti v obrazec.");
      return;
    }
    const saved = await saveHostOnboarding(
      actor.tenantId, actor.hostUserId, body.revision, patch as Partial<HostOnboardingData>, body.canonicalRevision,
    );
    if (!saved.ok) {
      fail(res, saved.kind === "submitted" ? 409 : saved.kind === "stale" ? 409 : 422, saved.kind === "stale"
        ? "Obrazec je bil medtem spremenjen. Zaženite posodobitev znova."
        : saved.kind === "submitted" ? "Oddanega obrazca ni več mogoče spreminjati." : "Sprememb ni bilo mogoče shraniti v obrazec.");
      return;
    }
  }
  // WhatsApp is a guide contact setting outside the form package: it is a
  // draft change like any admin settings edit (guests see it after Publish).
  if (typeof whatsapp === "string" && whatsapp.trim()) {
    await db.transaction(async (tx) => {
      await tx.update(tenantsTable).set({ whatsapp: whatsapp.trim(), hasUnpublishedChanges: true })
        .where(eq(tenantsTable.id, actor.tenantId));
    });
    await logChange({
      tenantId: actor.tenantId,
      action: "update",
      entity: "tenant",
      summary: "Posodobljen WhatsApp (agent »Posodobi podatke«)",
    });
  }
  res.json({ ok: true });
});

router.post(`${OPERATOR_FORM_BASE}/import/ask`, async (req, res): Promise<void> => {
  const actor = await hostActor(req, res);
  if (!actor) return;
  if (!actor.operator) {
    fail(res, 404, "Not found");
    return;
  }
  const messages = parseChatMessages(req.body?.messages);
  if (!messages) {
    fail(res, 400, "Neveljavno vprašanje.");
    return;
  }
  const current = await currentHostOnboarding(actor.tenantId, actor.hostUserId);
  if (!current) {
    fail(res, 404, "Obrazec za to namestitev še ni odprt.");
    return;
  }
  const overview = buildFormOverview({
    data: current.round.draftData,
    contentSections: current.contentSections,
    recommendationCategories: current.categories,
    generalPhotos: current.photos.filter((photo) => photo.status === "ready").length,
  });
  const system = buildChatSystemPrompt(overview, {
    status: current.round.status,
    lastImport: parseLastImport(req.body?.lastImport),
    lessons: lessonsForPrompt(await listImportLessons()),
  });
  try {
    const result = await hostImportChatModel({ system, messages });
    if (!result.answer) {
      fail(res, 502, "Agent ni vrnil odgovora. Poskusite znova.");
      return;
    }
    // A clearing command becomes a proposal only: the dry run shows what
    // would be removed, and the operator confirms it with the ordinary
    // »Počisti obrazec« endpoint. The chat itself never writes.
    let proposal: { keep: string[]; removed: unknown } | null = null;
    let answer = result.answer;
    if (result.resetKeep) {
      const keep = [...new Set(result.resetKeep.filter((key) => RESET_KEEP.has(key)))];
      const preview = await resetHostPackage(actor.tenantId, actor.hostUserId, new Set(keep as never[]), true);
      if (preview.ok) proposal = { keep, removed: preview.removed };
      else answer = `${answer}\n\nČiščenja ni mogoče pripraviti: ${preview.message}`;
    }
    req.log.info({
      tenantId: actor.tenantId, operation: "host_import_ask", proposal: proposal ? proposal.keep : null,
      inputTokens: result.inputTokens, outputTokens: result.outputTokens,
    }, "Host import agent answered");
    res.json({
      answer,
      proposal,
      // Proposed only; »Zapomni si« saves it through …/import/lessons.
      lesson: result.lesson ?? null,
      cost: { model: HOST_IMPORT_MODEL, inputTokens: result.inputTokens, outputTokens: result.outputTokens, usd: result.costUsd },
    });
  } catch (error) {
    req.log.error({ err: error, tenantId: actor.tenantId }, "host import agent chat failed");
    fail(res, 502, "Agent trenutno ne odgovarja. Poskusite znova.");
  }
});

router.post(`${OPERATOR_FORM_BASE}/reset`, async (req, res): Promise<void> => {
  const actor = await hostActor(req, res);
  if (!actor) return;
  if (!actor.operator) {
    fail(res, 404, "Not found");
    return;
  }
  const body = (req.body ?? {}) as { keep?: unknown; dryRun?: unknown };
  if (
    !Array.isArray(body.keep) || body.keep.length > RESET_KEEP.size ||
    !body.keep.every((key) => typeof key === "string" && RESET_KEEP.has(key)) ||
    typeof body.dryRun !== "boolean"
  ) {
    fail(res, 400, "Neveljavna izbira.");
    return;
  }
  const result = await resetHostPackage(
    actor.tenantId, actor.hostUserId, new Set(body.keep as never[]), body.dryRun,
  );
  if (!result.ok) {
    fail(res, result.status, result.message);
    return;
  }
  for (const objectPath of result.photoPaths) {
    for (const path of [objectPath, hostOnboardingObjectCounterpart(objectPath)]) {
      if (!path) continue;
      const file = await storage.getObjectEntityFile(path).catch(() => null);
      if (file) await file.delete({ ignoreNotFound: true }).catch((error: unknown) => {
        req.log.warn({ err: error }, "host onboarding reset photo file delete failed");
      });
    }
  }
  if (!body.dryRun) {
    req.log.info({ tenantId: actor.tenantId, operation: "host_onboarding_reset", keep: body.keep, removed: result.removed },
      "Host onboarding package reset");
  }
  res.json({ removed: result.removed });
});

// ---------------------------------------------------------------------------
// Operator material import: texts and named images are sorted by the model
// into the package (fill-only, never the guide). Owner-only path.
// ---------------------------------------------------------------------------
const importUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 30 * 1024 * 1024, files: HOST_IMPORT_MAX_IMAGES + 10 },
}).fields([{ name: "texts", maxCount: 10 }, { name: "images", maxCount: HOST_IMPORT_MAX_IMAGES }]);

function decodedFilename(originalname: string): string {
  const decoded = Buffer.from(originalname, "latin1").toString("utf8");
  const name = decoded.includes("\ufffd") || Buffer.from(decoded, "utf8").toString("latin1") !== originalname
    ? originalname : decoded;
  return name.replace(/[\/\\\x00-\x1f\x7f]/g, "_").slice(0, 200);
}

const TEXT_FILE_RE = /\.(txt|md|markdown|csv|text)$/i;
/** Extracted (PDF/web) text joins the pasted material up to this size. */
const IMPORT_EXTRACTED_MAX_CHARS = 120_000;

/** An in-memory file in the shape the media pipeline accepts. */
function memoryFile(name: string, buffer: Buffer, mimetype: string): Express.Multer.File {
  return {
    fieldname: "import", originalname: name, encoding: "7bit", mimetype, buffer, size: buffer.length,
    destination: "", filename: "", path: "", stream: undefined as never,
  };
}

const VISUAL_ROLE_LABEL: Record<ImportVisualSource["role"], string> = {
  "pdf-page": "stran dokumenta PDF",
  "pdf-image": "fotografija, vdelana v PDF",
  "web-image": "fotografija s spletne strani",
};

/**
 * Import-only: a photo the model recognised as a general photo of the
 * accommodation joins the form's general photos, sanitised exactly like a
 * completed host upload (re-encoded JPEG, private object, max 20 per round).
 */
async function addImportedGeneralPhoto(
  actor: FormActor,
  buffer: Buffer,
  fileName: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const stripped = await sharp(buffer).rotate()
    .resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer();
  const meta = await sharp(stripped).metadata();
  const photoId = randomUUID();
  const reserved = await db.transaction(async (tx) => {
    const [round] = await tx.select().from(hostOnboardingRoundsTable).where(and(
      eq(hostOnboardingRoundsTable.tenantId, actor.tenantId),
      roundHost(actor.hostUserId),
      eq(hostOnboardingRoundsTable.status, "draft"),
    )).limit(1).for("update");
    if (!round) return { ok: false as const, message: "Aktivni osnutek ne obstaja." };
    const [{ count }] = await tx.select({ count: sql<number>`count(*)::int` })
      .from(hostOnboardingPhotosTable).where(eq(hostOnboardingPhotosTable.onboardingId, round.id));
    if (Number(count) >= 20) return { ok: false as const, message: "Obrazec že ima največ 20 splošnih fotografij." };
    const objectPath = hostOnboardingSanitizedObjectPath(actor.tenantId, round.id, photoId);
    await tx.insert(hostOnboardingPhotosTable).values({
      id: photoId,
      onboardingId: round.id,
      tenantId: actor.tenantId,
      objectPath,
      fileName: fileName.replace(/[^\p{L}\p{N}_. -]+/gu, "_").slice(0, 200),
      contentType: "image/jpeg",
      expectedSize: stripped.length,
    });
    return { ok: true as const, objectPath };
  });
  if (!reserved.ok) return reserved;
  try {
    await storage.getHostOnboardingSanitizedFileForWrite(reserved.objectPath).save(stripped, {
      contentType: "image/jpeg",
      metadata: { cacheControl: "private, no-store" },
      resumable: false,
    });
    await db.update(hostOnboardingPhotosTable).set({
      actualSize: stripped.length,
      width: meta.width ?? null,
      height: meta.height ?? null,
      status: "ready",
      completedAt: new Date(),
    }).where(eq(hostOnboardingPhotosTable.id, photoId));
    return { ok: true };
  } catch {
    await db.delete(hostOnboardingPhotosTable).where(eq(hostOnboardingPhotosTable.id, photoId));
    return { ok: false, message: "Fotografije ni bilo mogoče shraniti." };
  }
}

router.post(
  `${OPERATOR_FORM_BASE}/import`,
  (req, res, next) => {
    importUpload(req, res, (error: unknown) => {
      if (error) {
        mediaFail(res, 400, "Datotek ni bilo mogoče prebrati (največ 40 slik in 10 dokumentov, do 30 MB na datoteko).");
        return;
      }
      next();
    });
  },
  async (req, res): Promise<void> => {
    const actor = await hostActor(req, res);
    if (!actor) return;
    if (!actor.operator) {
      fail(res, 404, "Not found");
      return;
    }
    const files = (req.files ?? {}) as Record<string, Express.Multer.File[] | undefined>;
    const skippedFiles: Array<{ what: string; reason: string }> = [];
    const parts: string[] = [];
    const pasted = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (pasted) parts.push(pasted);
    const sources = emptyExpandedSource();
    for (const file of files["texts"] ?? []) {
      const name = decodedFilename(file.originalname);
      if (/\.pdf$/i.test(name) || file.mimetype === "application/pdf") {
        mergeSources(sources, await readPdf(name, file.buffer));
        continue;
      }
      if (/\.gpx$/i.test(name)) {
        const summary = gpxSummary(file.buffer);
        if (summary) sources.gpx.push({ name, buffer: file.buffer, summary });
        else skippedFiles.push({ what: name, reason: "Datoteka GPX ni veljavna." });
        continue;
      }
      if (!TEXT_FILE_RE.test(name) && !file.mimetype.startsWith("text/")) {
        skippedFiles.push({ what: name, reason: "Podprti so PDF, GPX in besedilne datoteke (.txt, .md, .csv)." });
        continue;
      }
      parts.push(`--- ${name} ---\n${file.buffer.toString("utf8").trim()}`);
    }
    // Links pasted into the text box count like links in the links field.
    const fieldUrls = typeof req.body?.urls === "string" ? req.body.urls : "";
    const links = parseImportUrls([fieldUrls, ...urlsInText(pasted)].join("\n"));
    for (const bad of links.invalid) skippedFiles.push({ what: bad, reason: "Povezava ni veljaven spletni naslov." });
    for (const url of links.urls.slice(WEB_MAX_URLS)) {
      skippedFiles.push({ what: url, reason: `Na en uvoz je mogočih največ ${WEB_MAX_URLS} povezav.` });
    }
    const images: Array<{ name: string; file: Express.Multer.File; label?: string }> = [];
    const seen = new Set<string>();
    for (const file of files["images"] ?? []) {
      const name = decodedFilename(file.originalname);
      if (!file.mimetype.startsWith("image/") && !file.mimetype.startsWith("video/")) {
        skippedFiles.push({ what: name, reason: "Datoteka ni slika ali video." });
        continue;
      }
      if (seen.has(name)) {
        skippedFiles.push({ what: name, reason: "Slika z enakim imenom je bila naložena dvakrat." });
        continue;
      }
      seen.add(name);
      images.push({ name, file });
    }
    const typed = parts.join("\n\n");
    if (!typed && !images.length && !sources.texts.length && !sources.visuals.length && !sources.gpx.length && !links.urls.length) {
      fail(res, 400, "Dodajte besedilo, datoteke ali povezave.");
      return;
    }
    if (typed.length > HOST_IMPORT_MAX_TEXT_CHARS) {
      fail(res, 400, "Besedilo je predolgo (največ 60.000 znakov na uvoz). Razdelite ga na več uvozov.");
      return;
    }
    const current = await currentHostOnboarding(actor.tenantId, actor.hostUserId);
    if (!current) {
      fail(res, 404, "Obrazec za to namestitev še ni odprt.");
      return;
    }
    if (current.round.status !== "draft") {
      fail(res, 409, "Oddanega obrazca ni več mogoče spreminjati.");
      return;
    }
    const crawl = newCrawlBudget();
    for (const url of links.urls.slice(0, WEB_MAX_URLS)) mergeSources(sources, await readWebSource(url, crawl));
    skippedFiles.push(...sources.skipped);
    // Extracted visuals join the uploads (uploads first), under one cap.
    for (const visual of sources.visuals) {
      if (seen.has(visual.name)) continue;
      if (images.length >= HOST_IMPORT_MAX_IMAGES) {
        skippedFiles.push({ what: visual.name, reason: `Na en uvoz agent pregleda največ ${HOST_IMPORT_MAX_IMAGES} slik.` });
        continue;
      }
      seen.add(visual.name);
      const label = [
        VISUAL_ROLE_LABEL[visual.role],
        visual.origin ? `vir ${visual.origin}` : null,
        visual.hint ? `opis »${visual.hint}«` : null,
      ].filter(Boolean).join("; ");
      images.push({ name: visual.name, file: memoryFile(visual.name, visual.buffer, visual.mimetype), label });
    }
    const gpxByName = new Map<string, (typeof sources.gpx)[number]>();
    for (const track of sources.gpx) {
      let name = track.name;
      for (let n = 2; gpxByName.has(name); n += 1) name = `${track.name} (${n})`;
      gpxByName.set(name, { ...track, name });
    }
    let extracted = sources.texts.join("\n\n");
    if (extracted.length > IMPORT_EXTRACTED_MAX_CHARS) {
      extracted = `${extracted.slice(0, IMPORT_EXTRACTED_MAX_CHARS)}\n[… skrajšano]`;
      skippedFiles.push({ what: "Besedilo dokumentov in strani", reason: "Predolgo; upoštevanih je prvih 120.000 znakov." });
    }
    const material = [typed, extracted].filter(Boolean).join("\n\n");
    const context = {
      data: current.round.draftData,
      contentSections: current.contentSections,
      recommendationCategories: current.categories,
      placeCategories: [
        ...await hostPlaceCategories(actor.tenantId),
        ...await stagedHostPlaceCategories(actor.tenantId, actor.hostUserId),
      ],
      // Experience from earlier imports and operator corrections (all guides).
      lessons: lessonsForPrompt(await listImportLessons()),
    };
    // Every picture is shown to the model; screenshots get their photo
    // regions detected and outlined so crops are pixel-exact.
    const prepared = new Map<string, PreparedImportImage>();
    const videoNames = new Set<string>();
    const visuals: HostImportVisual[] = [];
    for (const [index, { name, file, label }] of images.entries()) {
      if (file.mimetype.startsWith("video/")) {
        videoNames.add(name);
        visuals.push({ filename: name, header: `[Slika ${index + 1}] ${name} — video (vidno samo ime datoteke)`, dataUrl: null });
        continue;
      }
      try {
        const image = await prepareImportImage(file.buffer);
        prepared.set(name, image);
        const regions = image.candidates.length
          ? `; označena območja fotografij: ${image.candidates.map(({ id, box }) => `${id} [${box.x0},${box.y0},${box.x1},${box.y1}]`).join(", ")}`
          : "; brez samodejno označenih območij";
        visuals.push({ filename: name, header: `[Slika ${index + 1}] ${name}${label ? ` (${label})` : ""} — ${image.width} × ${image.height} px${regions}`, dataUrl: image.modelDataUrl });
      } catch {
        skippedFiles.push({ what: name, reason: "Slike ni bilo mogoče prebrati." });
      }
    }
    const readable = images.filter((row) => videoNames.has(row.name) || prepared.has(row.name));
    const readableNames = readable.map((row) => row.name);
    if (!material && !readable.length && !gpxByName.size) {
      res.json({
        placed: [], skipped: skippedFiles, images: [], screenshots: [], gpx: [], read: sources.read, unassignedImages: [],
        cost: { model: HOST_IMPORT_MODEL, inputTokens: 0, outputTokens: 0, usd: 0 },
      });
      return;
    }
    const prompt = buildHostImportPrompt(
      context, material || "(samo slike)", readableNames,
      [...gpxByName.values()].map((track) => ({
        filename: track.name,
        summary: track.origin ? `${track.summary}; vir ${track.origin}` : track.summary,
      })),
    );
    let modelResult;
    try {
      modelResult = await hostImportModel({ ...prompt, schema: HOST_IMPORT_SCHEMA, images: visuals });
    } catch (error) {
      req.log.error({ err: error, tenantId: actor.tenantId }, "host onboarding import model failed");
      fail(res, 502, "Razvrščanje gradiva trenutno ni uspelo. Poskusite znova.");
      return;
    }
    if (!modelResult.content) {
      fail(res, 502, "Razvrščanje gradiva ni vrnilo rezultata. Poskusite znova.");
      return;
    }
    const plan = planHostImport(
      context, modelResult.content, readableNames,
      Object.fromEntries([...prepared].map(([name, image]) => [name, image.candidates])),
      videoNames,
      [...gpxByName.keys()],
    );
    if (Object.keys(plan.patch).length) {
      const merged = ConfirmHostOnboardingSubmissionBody.safeParse({
        round: current.round.round,
        revision: current.round.revision,
        data: { ...current.round.draftData, ...plan.patch },
      });
      if (!merged.success || !merged.data.data || !dataFormatsAreValid(merged.data.data)) {
        req.log.warn({ tenantId: actor.tenantId, outcome: "rejected" }, "host onboarding import patch invalid");
        fail(res, 422, "Razvrščenih podatkov ni bilo mogoče shraniti v obrazec.");
        return;
      }
      const saved = await saveHostOnboarding(
        actor.tenantId, actor.hostUserId, current.round.revision, plan.patch, current.canonicalRevision,
      );
      if (!saved.ok) {
        fail(res, 409, saved.kind === "stale"
          ? "Obrazec je bil medtem spremenjen. Osvežite in poskusite znova."
          : "Razvrščenih podatkov ni bilo mogoče shraniti v obrazec.");
        return;
      }
    }
    if (plan.newPlaces.length) {
      const added = await addHostPackagePlaces(actor.tenantId, actor.hostUserId, plan.newPlaces);
      if (!added.ok) {
        fail(res, added.status, added.message);
        return;
      }
      // Places the guide already holds are reported, not added; their photo
      // and GPX have no entry to go to.
      const dropped = (added.result as { dropped: Array<{ id: string; title: string; reason: string }> }).dropped;
      if (dropped.length) {
        const droppedIds = new Set(dropped.map((row) => row.id));
        const droppedTitles = new Set(dropped.map((row) => row.title));
        plan.placed = plan.placed.filter((row) => !(droppedTitles.has(row.what) && row.where.includes("Okolici")));
        plan.skipped.push(...dropped.map((row) => ({ what: row.title, reason: row.reason })));
        for (const list of [plan.images, plan.gpx] as const) {
          for (let index = list.length - 1; index >= 0; index -= 1) {
            const row = list[index]!;
            if (row.itemId && droppedIds.has(row.itemId)) {
              plan.unassignedImages.push({ what: row.filename, reason: "Vnos je že v vodniku; uvoz ga ne podvoji." });
              list.splice(index, 1);
            }
          }
        }
      }
    }
    const after = await currentHostOnboarding(actor.tenantId, actor.hostUserId);
    const created = new Set(current.round.draftData.canonicalItems?.map((row) => row.id) ?? []);
    const titleToId = new Map((after?.round.draftData.canonicalItems ?? [])
      .filter((row) => !created.has(row.id)).map((row) => [row.title, row.id]));
    const releases: Array<() => void> = [];
    res.once("finish", () => releases.forEach((release) => release()));
    const placedImages: Array<{ filename: string; where: string }> = [];
    const imageFailures: Array<{ what: string; reason: string }> = [];
    const byName = new Map(images.map((row) => [row.name, row.file]));
    const placedGpx: Array<{ filename: string; where: string }> = [];
    for (const target of plan.gpx) {
      const track = gpxByName.get(target.filename)!;
      const stored = await storeGpxUpload(
        memoryFile(track.name.endsWith(".gpx") ? track.name : `${track.name}.gpx`, track.buffer, "application/gpx+xml"),
        target.activity, actor.tenantId,
      );
      if (!stored.ok) {
        if (stored.status >= 500) req.log.error({ err: stored.cause }, "host onboarding import GPX failed");
        imageFailures.push({ what: target.filename, reason: stored.error });
        continue;
      }
      const outcome = await mutateHostPackage(actor.tenantId, actor.hostUserId, setPackageGpx(target.itemId, stored.route));
      if (!outcome.ok) {
        await stored.object.delete({ ignoreNotFound: true }).catch(() => undefined);
        imageFailures.push({ what: target.filename, reason: outcome.message });
        continue;
      }
      placedGpx.push({ filename: target.filename, where: target.where });
    }
    for (const target of plan.images) {
      const itemId = target.itemId ?? (target.newTitle ? titleToId.get(target.newTitle) : undefined);
      const source = byName.get(target.source);
      if ((!itemId && !target.general) || !source) {
        imageFailures.push({ what: target.filename, reason: "Ciljni vnos ni bil najden po shranjevanju." });
        continue;
      }
      let file = source;
      if (target.crop) {
        const image = prepared.get(target.source);
        const cut = image ? await cropImportImage(image, target.crop.box, target.crop.snap) : null;
        if (!cut?.ok) {
          imageFailures.push({ what: target.filename, reason: cut?.reason ?? "Izreza ni bilo mogoče narediti." });
          continue;
        }
        const base = target.source.replace(/\.[^.]+$/, "");
        file = {
          ...source,
          originalname: `${base}-izrez.jpg`,
          mimetype: "image/jpeg",
          buffer: cut.buffer,
          size: cut.buffer.length,
        };
      }
      if (target.general) {
        if (!file.mimetype.startsWith("image/")) {
          imageFailures.push({ what: target.filename, reason: "Med splošne fotografije sodijo samo slike." });
          continue;
        }
        const added = await addImportedGeneralPhoto(actor, file.buffer, target.filename);
        if (added.ok) placedImages.push({ filename: target.filename, where: target.where });
        else imageFailures.push({ what: target.filename, reason: added.message });
        continue;
      }
      const staged = await stageEntryMedia(actor, itemId!, file, false, (release) => releases.push(release));
      if (staged.ok) placedImages.push({ filename: target.filename, where: target.where });
      else {
        if (staged.status >= 500) req.log.error({ err: staged.cause }, "host onboarding import media failed");
        imageFailures.push({ what: target.filename, reason: staged.message });
      }
    }
    // Remember where this import put every new entry: a later operator move
    // of that entry is a correction the agent learns from.
    const categoryLabelById = new Map<string, string>([
      ...current.contentSections.flatMap((section) => section.categories.map((c) => [c.id, c.label] as const)),
      ...context.placeCategories.map((c) => [c.id, c.label] as const),
    ]);
    const createdRows = (after?.round.draftData.canonicalItems ?? []).filter((row) => !created.has(row.id));
    try {
      await recordImportPlacements(createdRows.map((row) => ({
        itemId: row.id,
        tenantId: actor.tenantId,
        title: row.title.slice(0, 200),
        sectionKey: row.sectionKey ?? "stay",
        categoryKey: row.categoryKey ?? row.categoryId,
        categoryLabel: categoryLabelById.get(row.categoryId) ?? row.categoryKey ?? "",
      })).filter((row) => row.title));
    } catch (error) {
      req.log.warn({ err: error, tenantId: actor.tenantId }, "host import placements not recorded");
    }
    const createdIds = new Set(createdRows.map((row) => row.id));
    const categoryProposals = plan.categoryProposals.map((proposal) => ({
      name: proposal.name,
      reason: proposal.reason,
      sectionKey: proposal.sectionKey,
      besideCategoryId: proposal.besideCategoryId,
      besideCategoryLabel: proposal.besideCategoryLabel,
      entries: proposal.entries
        .map((entry) => ({ id: entry.itemId ?? (entry.newTitle ? titleToId.get(entry.newTitle) : undefined), title: entry.title }))
        .filter((entry): entry is { id: string; title: string } => Boolean(entry.id && createdIds.has(entry.id))),
    })).filter((proposal) => proposal.entries.length > 0);
    req.log.info({
      tenantId: actor.tenantId, operation: "host_onboarding_import",
      placed: plan.placed.length, skipped: plan.skipped.length,
      images: placedImages.length, unassignedImages: plan.unassignedImages.length,
      inputTokens: modelResult.inputTokens, outputTokens: modelResult.outputTokens,
      costUsd: modelResult.costUsd,
    }, "Host onboarding import completed");
    res.json({
      placed: plan.placed,
      skipped: [...skippedFiles, ...plan.skipped],
      images: placedImages,
      screenshots: plan.screenshots,
      gpx: placedGpx,
      categoryProposals,
      read: sources.read,
      unassignedImages: [...plan.unassignedImages, ...imageFailures],
      cost: {
        model: HOST_IMPORT_MODEL,
        inputTokens: modelResult.inputTokens,
        outputTokens: modelResult.outputTokens,
        usd: modelResult.costUsd,
      },
    });
  },
);

// ---------------------------------------------------------------------------
// Import agent experience (operator-only, shared by every guide). Lessons only
// steer categorisation; texts, photos and other data are never changed.
// ---------------------------------------------------------------------------
const LESSON_SECTIONS = new Set(["stay", "offer", "explore", "services"]);

router.post(`${OPERATOR_FORM_BASE}/import/category-proposal`, async (req, res): Promise<void> => {
  const actor = await hostActor(req, res);
  if (!actor) return;
  if (!actor.operator) {
    fail(res, 404, "Not found");
    return;
  }
  const body = (req.body ?? {}) as { name?: unknown; besideCategoryId?: unknown; itemIds?: unknown; reason?: unknown };
  if (
    typeof body.name !== "string" || !body.name.trim() || body.name.length > 60 ||
    typeof body.besideCategoryId !== "string" || !Array.isArray(body.itemIds) ||
    body.itemIds.length === 0 || body.itemIds.length > 100 ||
    !body.itemIds.every((id) => typeof id === "string" && id.length <= 100)
  ) {
    fail(res, 400, "Neveljaven predlog.");
    return;
  }
  const outcome = await acceptHostImportCategoryProposal(actor.tenantId, actor.hostUserId, {
    name: body.name, besideCategoryId: body.besideCategoryId, itemIds: body.itemIds as string[],
  });
  if (!outcome.ok) {
    fail(res, outcome.status, outcome.message);
    return;
  }
  const result = outcome.result as {
    categoryId: string; categoryKey: string; created: boolean; label: string; sectionKey: string; moved: Array<{ id: string; title: string }>;
  };
  try {
    await movePlacements(result.moved.map((row) => row.id), {
      sectionKey: result.sectionKey, categoryKey: result.categoryKey, categoryLabel: result.label,
    });
    await addImportLesson({
      kind: "category",
      subject: result.moved.map((row) => row.title).join(", ").slice(0, 200),
      sectionKey: result.sectionKey,
      categoryKey: null,
      categoryLabel: result.label,
      note: typeof body.reason === "string" ? body.reason : null,
      source: "proposal",
      tenantId: actor.tenantId,
    });
  } catch (error) {
    req.log.warn({ err: error, tenantId: actor.tenantId }, "host import proposal lesson not recorded");
  }
  req.log.info({ tenantId: actor.tenantId, operation: "host_import_category_proposal", created: result.created, moved: result.moved.length },
    "Host import category proposal accepted");
  res.json(result);
});

router.get(`${OPERATOR_FORM_BASE}/import/lessons`, async (req, res): Promise<void> => {
  const actor = await hostActor(req, res);
  if (!actor) return;
  if (!actor.operator) {
    fail(res, 404, "Not found");
    return;
  }
  res.json({ lessons: (await listImportLessons()).map(lessonDto) });
});

router.post(`${OPERATOR_FORM_BASE}/import/lessons`, async (req, res): Promise<void> => {
  const actor = await hostActor(req, res);
  if (!actor) return;
  if (!actor.operator) {
    fail(res, 404, "Not found");
    return;
  }
  const body = (req.body ?? {}) as { subject?: unknown; sectionKey?: unknown; categoryLabel?: unknown; note?: unknown };
  if (
    typeof body.subject !== "string" || !body.subject.trim() || body.subject.length > 200 ||
    typeof body.sectionKey !== "string" || !LESSON_SECTIONS.has(body.sectionKey) ||
    typeof body.categoryLabel !== "string" || !body.categoryLabel.trim() || body.categoryLabel.length > 80 ||
    (body.note !== undefined && body.note !== null && (typeof body.note !== "string" || body.note.length > 300))
  ) {
    fail(res, 400, "Neveljavno pravilo.");
    return;
  }
  const lesson = await addImportLesson({
    kind: "placement",
    subject: body.subject,
    sectionKey: body.sectionKey,
    categoryKey: null,
    categoryLabel: body.categoryLabel,
    note: typeof body.note === "string" ? body.note : null,
    source: "operator",
    tenantId: actor.tenantId,
  });
  if (!lesson) {
    fail(res, 400, "Neveljavno pravilo.");
    return;
  }
  res.json({ lesson: lessonDto(lesson) });
});

router.delete(`${OPERATOR_FORM_BASE}/import/lessons/:lessonId`, async (req, res): Promise<void> => {
  const actor = await hostActor(req, res);
  if (!actor) return;
  if (!actor.operator) {
    fail(res, 404, "Not found");
    return;
  }
  const id = String(req.params["lessonId"] ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id) || !(await deleteImportLesson(id))) {
    fail(res, 404, "Pravilo ne obstaja.");
    return;
  }
  res.json({ ok: true });
});

export default router;
