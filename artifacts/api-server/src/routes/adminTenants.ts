import { Router, type IRouter } from "express";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  db,
  tenantsTable,
  translationsTable,
  tenantRenewalsTable,
  sectionsTable,
  categoriesTable,
  itemsTable,
  itemCategoryAttachmentsTable,
  mediaTable,
  changelogTable,
  validateLivingGuideNav,
  runWithDatabase,
  type Db,
} from "@workspace/db";
import {
  GetAdminOverviewResponse,
  ListTenantsResponse,
  ListTenantOverviewResponse,
  ListTenantChangelogResponse,
  CreateTenantBody,
  CreateTenantResponse,
  GetTenantResponse,
  UpdateTenantBody,
  UpdateTenantResponse,
  DuplicateTenantBody,
  DuplicateTenantResponse,
  RenewTenantResponse,
  ListTenantRenewalsResponse,
  PreviewTenantPublicationResponse,
  AlignTenantSkeletonParams,
  AlignTenantSkeletonResponse,
  GetTenantLabelPdfQueryParams,
} from "@workspace/api-zod";
import { requireAdmin, getAdminUser } from "../lib/adminAuth";
import { cleanupIncompleteCopy } from "../lib/tenantCopyRecovery";
import { logChange, safeSummary } from "../lib/changelog";
import { buildTenantOverviews } from "../lib/tenantOverview";
import {
  seedTenantContent,
  tenantSeedPlan,
  TENANT_TYPES,
  type TenantType,
} from "../lib/tenantSeeds";
import { sendPublishedEmail } from "../lib/lifecycleEmails";
import { buildTenantContent } from "../lib/contentTree";
import {
  previewPublication, replacePublishedSnapshot, buildDraftPublication,
  publicationChangesForTenant, readPublishedContent,
  ensureTenantPublication,
} from "../lib/publishedSnapshots";
import { checkSlugAvailability } from "../lib/slug";
import { checkTenantMedia, dropBrokenReferences } from "../lib/mediaCheck";
import { invalidateTenantCache } from "./publicTenants";
import { tenantAliasesTable } from "@workspace/db";
import { claimSlug, releaseUnpublishedSlug, SlugTakenError, SLUG_TAKEN_MESSAGE } from "../lib/tenantSlugReservations";

function isSlugCollision(error: unknown): boolean {
  if (error instanceof SlugTakenError) return true;
  const dbError = (error as { cause?: { code?: string; constraint?: string } })?.cause ??
    error as { code?: string; constraint?: string };
  return dbError?.code === "23505" && Boolean(dbError.constraint?.includes("slug"));
}
import QRCode from "qrcode";
import { guestUrl, guestQrSvg } from "../lib/guestUrl";
import { makeGuideSticker } from "../lib/guideStickers";
import {
  extractVirtualTourUrl,
  VirtualTourUrlError,
} from "../lib/virtualTour";
import {
  normalizeTenantMapUrl,
  TenantLocationError,
  validateTenantCoordinatePair,
} from "../lib/tenant-location";
import { extractCoordsFromGoogleMapsUrl } from "../lib/maps-link";
import {
  isValidE164,
  isWhatsappConfigured,
  normalizeWhatsappPhonePatch,
} from "../lib/whatsapp";
import { hasTenantAdminChanges } from "../lib/guestPublishState";
import { alignTenantSkeleton } from "../lib/tenantSkeletonAlignment";
import { requireOperator } from "../lib/actorGate";
import { coverPatchSideEffects, validateCoverPatch } from "../lib/tenantCover";
import {
  changeTenantManagementMode,
  isManagementMode,
} from "../lib/tenantManagementMode";
import { operatorDraftAfterWrite } from "../lib/publicationSafety";
import { denyAuthorization } from "../lib/authorizationDenial";
import { duplicateProject } from "../lib/duplicateProject";
import { matchSourceGuides, newGuideModel, slugFromName } from "../lib/newGuideAgent";
import { TenantDuplicateError } from "../lib/tenantCopyFiles";

/** Public guest address for a slug (dev domain now, smart360.info later). */
function serialize<T>(value: T): unknown {
  return JSON.parse(JSON.stringify(value));
}

const router: IRouter = Router();
router.use("/admin", requireAdmin);

router.get("/admin/tenants/:id/publish-preview", async (req, res): Promise<void> => {
  const id = String(req.params["id"]);
  const [tenant] = await db.select({ id: tenantsTable.id }).from(tenantsTable)
    .where(eq(tenantsTable.id, id));
  if (!tenant) { res.status(404).json({ error: "Namestitev ni najdena." }); return; }
  res.set("Cache-Control", "no-store").json(PreviewTenantPublicationResponse.parse(await previewPublication(id)));
});

router.post("/admin/tenants/:id/align-skeleton", requireOperator, async (req, res): Promise<void> => {
  const parsed = AlignTenantSkeletonParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: "Neveljaven ID nastanitve." });
    return;
  }
  let result;
  try {
    result = await alignTenantSkeleton(parsed.data.id);
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "40001") {
      res.status(409).json({ error: "Struktura se je med usklajevanjem spremenila. Osvežite stran in poskusite znova." });
      return;
    }
    throw error;
  }
  if (!result) {
    res.status(404).json({ error: "Namestitev ni najdena." });
    return;
  }
  if (result.changed) {
    await logChange({
      tenantId: parsed.data.id,
      action: "maintenance",
      entity: "category",
      summary: [
        "Smart360 je uskladil strukturo Okolice s skupnim skeletom.",
        result.stayTitleNormalization.summary,
      ].filter(Boolean).join("\n"),
    });
  } else {
    // The centralized admin mutation invalidator must not evict guest caches
    // for an idempotent replay that did not write any guide data.
    res.locals["skipAdminMutationInvalidation"] = true;
  }
  res.set("Cache-Control", "no-store").json(AlignTenantSkeletonResponse.parse(result));
});

function firstParam(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v) ?? "";
}

function tenantCopyIsEnabled(): boolean {
  return false;
}

/** renewsAt default on create: exactly one year after createdAt. */
function plusOneYear(d: Date): Date {
  const out = new Date(d);
  out.setFullYear(out.getFullYear() + 1);
  return out;
}

/** A tenant name is useful context in the audit trail, but never without a bound. */
function auditTenantName(name: string): string {
  const normalized = name.replace(/\s+/g, " ").trim().slice(0, 80);
  return normalized || "neimenovana nastanitev";
}

const tenantSettingCategories: ReadonlyArray<readonly [readonly string[], string]> = [
  [["slug", "name", "subtitle", "rating", "reviewsCount"], "osnovni podatki"],
  [["customDomain"], "povezava z domeno"],
  [["logoUrl", "logoSquareUrl", "heroUrl", "livingGuideHeroUrl", "tourUrl", "coverMode", "coverVideoUrl", "coverVideoPosterUrl", "coverPhotos", "tourRecordingEnabled"], "predstavitev in podoba"],
  [["phone", "whatsapp", "viber", "instagram", "email"], "kontaktni podatki"],
  [["orderNotifyEmail", "messageNotifyEmail", "notificationChannel", "notificationWhatsappPhone"], "obvestila"],
  [["orderPassword"], "dostop do naročil"],
  [["address", "mapQuery", "mapUrl", "latitude", "longitude", "coordinateOverride"], "lokacija"],
  [["wifiSsid", "wifiPass", "wifiEnc"], "Wi-Fi dostop"],
  [[
    "bgColor", "theme", "guestDesign", "simplePalette", "simpleBaseColor", "simpleDynamicBackground", "systemTileVisibility", "coverTitle", "coverSubtitle", "coverTitleSize",
    "coverTitleOpacity", "coverTextColor", "coverSubSize", "coverSubOpacity",
    "coverMetaSize", "coverMetaOpacity", "coverVeil", "tileVeil", "textScale",
    "textFont", "textColor", "coverAlign", "coverShowRating", "logoX", "logoY",
    "logoW", "logoOpacity", "navColorCover", "navColor", "navColorOn",
  ], "videz"],
  [["guestUiMode", "languages", "livingGuideNav"], "uporabniški vmesnik za goste"],
  [["renewsAt"], "obdobje veljavnosti"],
  [["isTemplate", "mediaQuotaBytes"], "skrbniške nastavitve"],
];

function changedTenantSettingCategories(data: Record<string, unknown>): string[] {
  return tenantSettingCategories
    .filter(([keys]) => keys.some((key) => data[key] !== undefined))
    .map(([, category]) => category);
}

function tenantSettingsSummary(name: string, data: Record<string, unknown>): string {
  const categories = changedTenantSettingCategories(data);
  const label = auditTenantName(name);
  return categories.length
    ? `Posodobljene so nastavitve nastanitve »${label}«: ${categories.join(", ")}.`
    : `Posodobitev nastanitve »${label}« ni spremenila nastavitev.`;
}

function tenantSettingsSuffix(data: Record<string, unknown>): string {
  const categories = changedTenantSettingCategories(data);
  return categories.length
    ? ` Hkrati so posodobljene nastavitve: ${categories.join(", ")}.`
    : "";
}

router.get("/admin/overview", async (_req, res): Promise<void> => {
  const [tenantCounts] = await db
    .select({
      total: sql<number>`count(*)::int`,
      published: sql<number>`count(*) filter (where ${tenantsTable.isPublished})::int`,
    })
    .from(tenantsTable);
  const [itemCounts] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(itemsTable);
  const recentChanges = await db
    .select()
    .from(changelogTable)
    .orderBy(desc(changelogTable.createdAt))
    .limit(20);
  // "Obnove v naslednjih 60 dneh" — includes ALREADY OVERDUE tenants (they
  // sort first because their date is smallest). Never hides or disables
  // anyone: payment is between the operator and the client.
  const horizon = new Date(Date.now() + 60 * 24 * 60 * 60 * 1000);
  const renewalsDue = await db
    .select({
      tenantId: tenantsTable.id,
      name: tenantsTable.name,
      slug: tenantsTable.slug,
      renewsAt: tenantsTable.renewsAt,
    })
    .from(tenantsTable)
    .where(sql`${tenantsTable.renewsAt} is not null and ${tenantsTable.renewsAt} <= ${horizon}`)
    .orderBy(asc(tenantsTable.renewsAt));
  res.json(
    GetAdminOverviewResponse.parse(serialize({
      tenantsCount: tenantCounts?.total ?? 0,
      publishedCount: tenantCounts?.published ?? 0,
      itemsCount: itemCounts?.total ?? 0,
      recentChanges: recentChanges.map((change) => ({
        ...change,
        summary: change.summary || safeSummary(change.action, change.entity),
      })),
      renewalsDue,
    })),
  );
});

router.get("/admin/tenants", async (_req, res): Promise<void> => {
  const tenants = await db
    .select()
    .from(tenantsTable)
    .orderBy(asc(tenantsTable.name));
  res.json(ListTenantsResponse.parse(serialize(tenants)));
});

// Owner's cockpit landing data (CP2b): readiness + pending work per tenant.
// NOTE: must stay declared BEFORE any /admin/tenants/:id matching.
router.get("/admin/tenants/overview", async (_req, res): Promise<void> => {
  const rows = await buildTenantOverviews();
  res.json(ListTenantOverviewResponse.parse(serialize(rows)));
});

router.post("/admin/tenants", async (req, res): Promise<void> => {
  const parsed = CreateTenantBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { slug, name, subtitle, fromTemplate, tourRecordingEnabled } = parsed.data;
  const typeRaw = (parsed.data as Record<string, unknown>)["type"];
  const tenantType: TenantType | null =
    typeof typeRaw === "string" && (TENANT_TYPES as readonly string[]).includes(typeRaw)
      ? (typeRaw as TenantType)
      : null;
  if (typeRaw !== undefined && tenantType === null) {
    res.status(400).json({ error: `type must be one of: ${TENANT_TYPES.join(", ")}` });
    return;
  }
  const verdict = await checkSlugAvailability(slug);
  if (!verdict.available) {
    res.status(409).json({ error: `slug ${verdict.reason}` });
    return;
  }

  if (fromTemplate) {
    const [template] = await db
      .select()
      .from(tenantsTable)
      .where(eq(tenantsTable.isTemplate, true));
    if (template) {
      let created: typeof tenantsTable.$inferSelect;
      try {
        created = await copyTenant(template.id, {
          slug,
          name,
          copyContent: false,
        });
      } catch (error) {
        if (isSlugCollision(error)) {
          res.status(409).json({ error: SLUG_TAKEN_MESSAGE });
          return;
        }
        if (error instanceof TenantCopyContentError) {
          res.status(400).json({ code: "TENANT_COPY_CONTENT_BLOCKED", error: error.message });
          return;
        }
        throw error;
      }
      invalidateTenantCache(); // a public 404 may have been negatively cached for this slug
      // Every new tenant starts with a renewal date one year out.
      const renewsAt = plusOneYear(new Date());
      await db
        .update(tenantsTable)
        .set({ renewsAt, ...(subtitle !== undefined ? { subtitle } : {}),
          tourRecordingEnabled: tourRecordingEnabled ?? false })
        .where(eq(tenantsTable.id, created.id));
      created.renewsAt = renewsAt;
      created.tourRecordingEnabled = tourRecordingEnabled ?? false;
      if (subtitle !== undefined) created.subtitle = subtitle;
      await ensureTenantPublication(created.id);
      await logChange({
        tenantId: created.id,
        tenantName: name,
        action: "create",
        entity: "tenant",
        summary: `Ustvarjena je nastanitev »${auditTenantName(name)}« iz predloge.`,
      });
      res.status(201).json(CreateTenantResponse.parse(serialize(created)));
      return;
    }
  }

  // Creation and type seeding are one transaction: a seed failure must not
  // leave a structureless tenant squatting on the slug.
  let tenant: typeof tenantsTable.$inferSelect | undefined;
  try {
    [tenant] = await db.transaction(async (tx) => {
    const rows = await tx
      .insert(tenantsTable)
      .values({
        slug,
        name,
        subtitle: subtitle ?? null,
        tenantType: tenantType ?? "apartmaji",
        guestUiMode: "living-guide",
        tourRecordingEnabled: tourRecordingEnabled ?? false,
        renewsAt: plusOneYear(new Date()),
      })
      .returning();
    await claimSlug(tx, slug, rows[0]!.id);
    // The chosen type seeds the default sections, categories and groups
    // (CP2b). The bottom bar derives from sections / the Living Guide default.
    await seedTenantContent(rows[0]!.id, tenantType ?? "apartmaji", tx);
    return rows;
    });
  } catch (error) {
    if (isSlugCollision(error)) {
      res.status(409).json({ error: SLUG_TAKEN_MESSAGE });
      return;
    }
    throw error;
  }
  invalidateTenantCache();
  await logChange({
    tenantId: tenant!.id,
    tenantName: name,
    action: "create",
    entity: "tenant",
    summary: `Ustvarjena je nova nastanitev »${auditTenantName(name)}«.`,
  });
  await ensureTenantPublication(tenant!.id);
  res.status(201).json(CreateTenantResponse.parse(serialize(tenant)));
});

// Per-tenant changelog for the cockpit: every change inside a tenant with
// central attribution (owner acting on the host's behalf vs the host).
router.get("/admin/tenants/:id/changelog", async (req, res): Promise<void> => {
  const id = firstParam(req.params["id"]);
  const rows = await db
    .select({
      id: changelogTable.id,
      tenantId: changelogTable.tenantId,
      action: changelogTable.action,
      entity: changelogTable.entity,
      summary: changelogTable.summary,
      // Derive from durable actor type as well as the new display column so
      // historic host rows (written before actor_label existed) are labelled
      // correctly without exposing the underlying role.
      actorLabel: sql<string>`case when ${changelogTable.actorType} = 'host' then 'Stranka' else 'Smart360' end`,
      // Host IPs are useful to the tenant as an audit signal. Operator and
      // background IPs are never disclosed through this endpoint.
      requestIp: sql<string | null>`case when ${changelogTable.actorType} = 'host' then ${changelogTable.requestIp} else null end`,
      createdAt: changelogTable.createdAt,
    })
    .from(changelogTable)
    .where(eq(changelogTable.tenantId, id))
    .orderBy(desc(changelogTable.createdAt));
  // This explicit projection is the API privacy boundary: actor identity and
  // legacy detail never leave it, and request IP is host-action-only.
  res.json(ListTenantChangelogResponse.parse(serialize(rows)));
});

/** Explicit owner cockpit event; GET history remains read-only. */
router.post("/admin/tenants/:id/operator-entry", async (req, res): Promise<void> => {
  const id = firstParam(req.params["id"]);
  const key = req.get("Idempotency-Key")?.trim();
  if (!key || key.length > 200 || !/^[A-Za-z0-9._:-]+$/.test(key)) {
    res.status(400).json({ error: "Manjka veljaven Idempotency-Key." });
    return;
  }
  const [tenant] = await db.select({ id: tenantsTable.id }).from(tenantsTable).where(eq(tenantsTable.id, id));
  if (!tenant) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  await logChange({
    tenantId: id,
    action: "cockpit-entry",
    entity: "tenant",
    summary: "Smart360 je odprl pregled nastanitve.",
    operationKey: `operator-entry:${id}:${key}`,
  });
  res.sendStatus(204);
});

router.get("/admin/slug-check", async (req, res): Promise<void> => {
  const slug = String(req.query["slug"] ?? "").trim().toLowerCase();
  const tenantId = req.query["tenantId"] ? String(req.query["tenantId"]) : undefined;
  const verdict = await checkSlugAvailability(slug, tenantId);
  res.json({ slug, available: verdict.available, reason: verdict.reason });
});

router.get("/admin/tenants/:id/qr.png", async (req, res): Promise<void> => {
  const id = firstParam(req.params["id"]);
  const [tenant] = await db
    .select({ slug: tenantsTable.slug })
    .from(tenantsTable)
    .where(eq(tenantsTable.id, id));
  if (!tenant) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const png = await QRCode.toBuffer(guestUrl(tenant.slug), {
    type: "png",
    width: 1024,
    margin: 2,
    errorCorrectionLevel: "M",
  });
  res.setHeader("Content-Type", "image/png");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="smart360-${tenant.slug}-qr.png"`,
  );
  res.send(png);
});

// Shared print artwork, identical to the two guide-ready email attachments.
router.get("/admin/tenants/:id/label.pdf", async (req, res): Promise<void> => {
  const query = GetTenantLabelPdfQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: "Neveljavna velikost nalepke. Izberite large ali small." });
    return;
  }
  const size = query.data.size ?? "large";
  const id = firstParam(req.params["id"]);
  const [tenant] = await db
    .select({ slug: tenantsTable.slug, name: tenantsTable.name })
    .from(tenantsTable)
    .where(eq(tenantsTable.id, id));
  if (!tenant) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const url = guestUrl(tenant.slug);
  const pdf = await makeGuideSticker(tenant.name, url, size);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="smart360-nalepka-${size === "large" ? "velika" : "mala"}.pdf"`,
  );
  res.send(pdf);
});

router.get("/admin/tenants/:id", async (req, res): Promise<void> => {
  res.set("Cache-Control", "no-store");
  const id = firstParam(req.params["id"]);
  const [tenant] = await db
    .select()
    .from(tenantsTable)
    .where(eq(tenantsTable.id, id));
  if (!tenant) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const tree = await buildTenantContent(tenant, { visibleOnly: false });
  const publicUrl = guestUrl(tenant.slug);
  const qrSvg = await guestQrSvg(publicUrl);
  res.json(GetTenantResponse.parse(serialize({
    ...tree,
    whatsappConfigured: isWhatsappConfigured(),
    publicUrl,
    qrSvg,
  })));
});

router.patch(
  "/admin/tenants/:tenantId/management-mode",
  requireOperator,
  async (req, res): Promise<void> => {
    // Access policy is deliberately outside the ordinary tenant PATCH so host
    // requests can never reach it and content-dirty middleware can be bypassed.
    res.locals["skipAdminMutationInvalidation"] = true;
    const tenantId = firstParam(req.params["tenantId"]);
    const managementMode = (req.body as Record<string, unknown> | undefined)?.["managementMode"];
    if (!isManagementMode(managementMode)) {
      res.status(400).json({ error: "managementMode must be self_service or concierge" });
      return;
    }
    const result = await changeTenantManagementMode(tenantId, managementMode, req);
    if (!result.found) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    res.json({ managementMode: result.managementMode });
  },
);

router.get("/admin/tenants/:id/notification-configuration", async (req, res): Promise<void> => {
  const id = firstParam(req.params["id"]);
  const [tenant] = await db
    .select({ id: tenantsTable.id })
    .from(tenantsTable)
    .where(eq(tenantsTable.id, id));
  if (!tenant) {
    res.status(404).json({ error: "Nastanitev ni bila najdena." });
    return;
  }
  res.json({ configured: isWhatsappConfigured() });
});

/** Enforces documented ranges/enums from ui/urejevalnik-naslovnice.md; returns error message or null. */
function validateThemeCoverFields(data: Record<string, unknown>): string | null {
  const inRange = (v: unknown, min: number, max: number) =>
    v === undefined || v === null || (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max);
  if (data["theme"] !== undefined && !["mediterran", "swipe"].includes(String(data["theme"])))
    return "theme must be 'mediterran' or 'swipe'";
  if (data["coverAlign"] !== undefined && data["coverAlign"] !== null && !["left", "center"].includes(String(data["coverAlign"])))
    return "coverAlign must be 'left' or 'center'";
  if (data["coverTextColor"] !== undefined && data["coverTextColor"] !== null && !/^#[0-9a-fA-F]{6}$/.test(String(data["coverTextColor"])))
    return "coverTextColor must be a hex color like #FFFFFF";
  for (const key of ["navColorCover", "navColor", "navColorOn"]) {
    if (data[key] !== undefined && data[key] !== null && !/^#[0-9a-fA-F]{6}$/.test(String(data[key])))
      return `${key} must be a hex color like #FFFFFF`;
  }
  if (!inRange(data["coverTitleSize"], 24, 84)) return "coverTitleSize must be 24-84";
  if (!inRange(data["coverTitleOpacity"], 20, 100)) return "coverTitleOpacity must be 20-100";
  if (!inRange(data["coverSubSize"], 12, 40)) return "coverSubSize must be 12-40";
  if (!inRange(data["coverSubOpacity"], 20, 100)) return "coverSubOpacity must be 20-100";
  if (!inRange(data["coverMetaSize"], 12, 32)) return "coverMetaSize must be 12-32";
  if (!inRange(data["coverMetaOpacity"], 20, 100)) return "coverMetaOpacity must be 20-100";
  if (!inRange(data["coverVeil"], 0, 60)) return "coverVeil must be 0-60";
  if (!inRange(data["tileVeil"], 0, 60)) return "tileVeil must be 0-60";
  if (!inRange(data["textScale"], 80, 200)) return "textScale must be 80-200";
  // First-screen logo placement (logotip-stranke-naslovnica.md §3).
  if (!inRange(data["logoW"], 8, 60)) return "logoW must be 8-60";
  if (!inRange(data["logoX"], 0, 100)) return "logoX must be 0-100";
  if (!inRange(data["logoY"], 0, 100)) return "logoY must be 0-100";
  if (!inRange(data["logoOpacity"], 20, 100)) return "logoOpacity must be 20-100";
  if (data["textFont"] !== undefined && data["textFont"] !== null &&
      !["figtree", "system", "georgia", "verdana", "menlo"].includes(String(data["textFont"])))
    return "textFont must be one of figtree, system, georgia, verdana, menlo";
  if (data["textColor"] !== undefined && data["textColor"] !== null && !/^#[0-9a-fA-F]{6}$/.test(String(data["textColor"])))
    return "textColor must be a hex color like #14201F";
  if (data["bgColor"] !== undefined && data["bgColor"] !== null && !/^#[0-9a-fA-F]{6}$/.test(String(data["bgColor"])))
    return "bgColor must be a hex color like #FFFFFF";
  if (data["guestDesign"] != null && !["trend", "simple"].includes(String(data["guestDesign"])))
    return "guestDesign must be trend or simple";
  if (data["simplePalette"] != null && !["bordo", "modra", "custom"].includes(String(data["simplePalette"])))
    return "simplePalette must be bordo, modra or custom";
  if (data["simpleBaseColor"] != null && !/^#[0-9a-fA-F]{6}$/.test(String(data["simpleBaseColor"])))
    return "simpleBaseColor must be a hex RGB color";
  if (data["wifiEnc"] !== undefined && data["wifiEnc"] !== null && !["WPA", "WEP", "nopass"].includes(String(data["wifiEnc"])))
    return "wifiEnc must be WPA, WEP or nopass";
  if (data["guestUiMode"] !== undefined && data["guestUiMode"] !== "living-guide")
    return "guestUiMode must be 'living-guide'";
  // livingGuideNav: null is allowed (reset to default); when set, must be valid.
  if (data["livingGuideNav"] !== undefined && data["livingGuideNav"] !== null) {
    const navResult = validateLivingGuideNav(data["livingGuideNav"]);
    if (!navResult.ok) return navResult.error;
  }
  return null;
}

router.patch("/admin/tenants/:id", async (req, res): Promise<void> => {
  const id = firstParam(req.params["id"]);
  if (req.body && typeof req.body === "object" &&
      Object.prototype.hasOwnProperty.call(req.body, "operatorDraftPending")) {
    res.status(400).json({ error: "Polje operatorDraftPending upravlja samo strežnik." });
    return;
  }
  const rawNotificationChannel =
    req.body && typeof req.body === "object"
      ? (req.body as Record<string, unknown>)["notificationChannel"]
      : undefined;
  if (
    rawNotificationChannel !== undefined &&
    rawNotificationChannel !== "email" &&
    rawNotificationChannel !== "whatsapp"
  ) {
    res.status(400).json({
      error: "Izbran mora biti natanko en kanal: e-pošta ali WhatsApp.",
    });
    return;
  }
  const parsed = UpdateTenantBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const invalid = validateThemeCoverFields(parsed.data);
  if (invalid) {
    res.status(400).json({ error: invalid });
    return;
  }
  const [before] = await db
    .select()
    .from(tenantsTable)
    .where(eq(tenantsTable.id, id));
  if (!before) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const requestData = parsed.data as Record<string, unknown>;
  const requestedChannel = requestData["notificationChannel"];
  if (
    requestedChannel !== undefined &&
    requestedChannel !== "email" &&
    requestedChannel !== "whatsapp"
  ) {
    res.status(400).json({ error: "Izbran mora biti natanko en kanal: e-pošta ali WhatsApp." });
    return;
  }
  const requestedWhatsappPhone = requestData["notificationWhatsappPhone"];
  const trimmedWhatsappPhone = normalizeWhatsappPhonePatch(requestedWhatsappPhone);
  if (trimmedWhatsappPhone && !isValidE164(trimmedWhatsappPhone)) {
    res.status(400).json({
      error: "WhatsApp številka mora biti v mednarodni obliki E.164 (na primer +38640123456).",
    });
    return;
  }
  const effectiveChannel = requestedChannel ?? before.notificationChannel;
  const effectiveWhatsappPhone =
    trimmedWhatsappPhone || before.notificationWhatsappPhone?.trim() || null;
  const effectiveEmail =
    requestData["email"] === undefined
      ? before.email?.trim() || null
      : typeof requestData["email"] === "string"
        ? requestData["email"].trim() || null
        : null;
  if (effectiveChannel === "whatsapp") {
    if (!isWhatsappConfigured()) {
      res.status(400).json({ error: "WhatsApp še ni nastavljen." });
      return;
    }
    if (!effectiveWhatsappPhone || !isValidE164(effectiveWhatsappPhone)) {
      res.status(400).json({
        error: "Za WhatsApp je zahtevana veljavna mednarodna številka E.164.",
      });
      return;
    }
    if (!effectiveEmail) {
      res.status(400).json({
        error: "Za varnostno nadomestno dostavo mora biti nastavljen e-poštni naslov.",
      });
      return;
    }
  }
  // Self-service hosts may edit their coordinates, but never impersonate the
  // separate operator-only correction flag.
  const coordinateOverride = requestData["coordinateOverride"] === true ||
    (req.actor?.kind === "host" && req.actor.managementMode === "self_service" &&
      (requestData["latitude"] !== undefined || requestData["longitude"] !== undefined));
  const requestedLatitude = requestData["latitude"];
  const requestedLongitude = requestData["longitude"];
  if (
    !coordinateOverride &&
    (requestedLatitude !== undefined || requestedLongitude !== undefined)
  ) {
    res.status(400).json({
      error: "Koordinate se samodejno določijo iz Google Maps povezave.",
    });
    return;
  }
  if (coordinateOverride) {
    const coordinateError = validateTenantCoordinatePair(
      requestedLatitude === undefined ? before.latitude : requestedLatitude as number | null,
      requestedLongitude === undefined ? before.longitude : requestedLongitude as number | null,
    );
    if (coordinateError) {
      res.status(400).json({ error: coordinateError });
      return;
    }
  }
  const coverError = validateCoverPatch(requestData, before);
  if (coverError) {
    res.status(400).json({ error: coverError });
    return;
  }
  const newSlug = (parsed.data as Record<string, unknown>)["slug"];
  if (typeof newSlug === "string" && newSlug !== before.slug) {
    const verdict = await checkSlugAvailability(newSlug, id);
    if (!verdict.available) {
      res.status(409).json({ error: SLUG_TAKEN_MESSAGE });
      return;
    }
  }
  // renewsAt arrives as an ISO string; drizzle timestamp wants a Date.
  const {
    renewsAt: renewsAtRaw,
    orderPassword: orderPasswordRaw,
    tourUrl: tourUrlRaw,
    livingGuideNav: livingGuideNavRaw,
    mapUrl: mapUrlRaw,
    publishNow: publishNowRaw,
    publishToken: publishTokenRaw,
    coordinateOverride: _coordinateOverride,
    latitude: _latitude,
    longitude: _longitude,
    ...restData
  } = parsed.data;
  const updateData: Record<string, unknown> = { ...restData, ...coverPatchSideEffects(requestData) };
  delete updateData["slug"];
  // Unchanged video URL in a full-form save is a no-op, not a rewrite.
  if (updateData["coverVideoUrl"] !== undefined && updateData["coverVideoUrl"] !== null) {
    delete updateData["coverVideoUrl"];
  }
  // Empty input is omission, never a delete command.
  if (requestedWhatsappPhone !== undefined) {
    if (trimmedWhatsappPhone) updateData["notificationWhatsappPhone"] = trimmedWhatsappPhone;
    else delete updateData["notificationWhatsappPhone"];
  }
  // livingGuideNav: null resets to null; array is already validated above.
  if (livingGuideNavRaw !== undefined) {
    updateData["livingGuideNav"] = livingGuideNavRaw ?? null;
  }
  if (tourUrlRaw !== undefined) {
    try {
      updateData["tourUrl"] = extractVirtualTourUrl(tourUrlRaw);
    } catch (error) {
      if (error instanceof VirtualTourUrlError) {
        res.status(400).json({ error: error.message });
        return;
      }
      throw error;
    }
  }
  if (mapUrlRaw !== undefined) {
    try {
      const mapUrl = normalizeTenantMapUrl(mapUrlRaw);
      updateData["mapUrl"] = mapUrl;
      // Location is owned by the pasted Maps URL; a short link is retained as
      // a destination, but cannot be resolved without expanding it.
      if (!coordinateOverride) {
        const coords = extractCoordsFromGoogleMapsUrl(mapUrl);
        const hasConfirmedCreatorOrigin =
          before.creatorDraft &&
          Boolean(before.creatorOriginRegion?.trim()) &&
          before.latitude !== null &&
          before.longitude !== null;
        if (coords) {
          updateData["latitude"] = coords.lat;
          updateData["longitude"] = coords.lng;
        } else if (!hasConfirmedCreatorOrigin) {
          updateData["latitude"] = null;
          updateData["longitude"] = null;
        }
      }
    } catch (error) {
      if (error instanceof TenantLocationError) {
        res.status(400).json({ error: error.message });
        return;
      }
      throw error;
    }
  }
  if (coordinateOverride) {
    updateData["latitude"] =
      requestedLatitude === undefined ? before.latitude : requestedLatitude;
    updateData["longitude"] =
      requestedLongitude === undefined ? before.longitude : requestedLongitude;
  }
  if (orderPasswordRaw !== undefined) {
    updateData["orderPassword"] = orderPasswordRaw?.trim() || null;
  }
  let renewsAtChanged = false;
  if (renewsAtRaw !== undefined) {
    const next = renewsAtRaw === null ? null : new Date(renewsAtRaw);
    if (next !== null && Number.isNaN(next.getTime())) {
      res.status(400).json({ error: "renewsAt must be an ISO date" });
      return;
    }
    updateData["renewsAt"] = next;
    renewsAtChanged =
      (next?.getTime() ?? null) !== (before.renewsAt?.getTime() ?? null);
  }
  const wantsPublish = updateData["isPublished"] === true;
  // The tenant row is the serialization point between admin-change dirty
  // markers and publish. If publish owns the lock first, a concurrent marker
  // waits and leaves the row dirty afterwards. If the marker owns it first,
  // publish sees that completed change and clears it.
  const writeTransaction = () => db.transaction(async (tx) => {
    const [lockedBefore] = await tx
      .select()
      .from(tenantsTable)
      .where(eq(tenantsTable.id, id))
      .for("update");
    if (!lockedBefore) {
      return {
        updated: null,
        beforeAtWrite: null,
        firstPublish: false,
      };
    }
    const writeData = { ...updateData };
    const requestedSlug = typeof newSlug === "string" ? newSlug : null;
    // Until first publish, the row slug is not a printed guest address.
    // Afterwards it stays canonical while a replacement is only a draft.
    if (requestedSlug !== null && lockedBefore.firstPublishedAt !== null) {
      writeData["draftSlug"] = requestedSlug === lockedBefore.slug ? null : requestedSlug;
    }
    if (requestedSlug !== null && lockedBefore.firstPublishedAt === null &&
        requestedSlug !== lockedBefore.slug) {
      writeData["slug"] = requestedSlug;
    }
    const firstPublish =
      wantsPublish && lockedBefore.firstPublishedAt === null;
    const successfulPublish =
      wantsPublish &&
      (
        publishNowRaw === true ||
        lockedBefore.isPublished === false ||
        firstPublish
      );
    // Recheck publication capability at the serialization point too. Approved
    // self-service publication acknowledges the entire shared content draft.
    if (req.actor?.kind === "host" && successfulPublish &&
        lockedBefore.managementMode !== "self_service") {
      return { updated: null, beforeAtWrite: lockedBefore, firstPublish: false,
        hostOperatorDraftDenied: true };
    }
    const unpublishing =
      writeData["isPublished"] === false && lockedBefore.isPublished === true;
    const publishTime = successfulPublish ? new Date() : null;
    const publishedSlug = successfulPublish
      ? req.actor?.kind === "host" ? lockedBefore.slug
        : requestedSlug ?? lockedBefore.draftSlug ?? lockedBefore.slug
      : lockedBefore.slug;
    if (successfulPublish && publishedSlug !== lockedBefore.slug) {
      writeData["slug"] = publishedSlug;
      writeData["draftSlug"] = null;
    } else if (successfulPublish && req.actor?.kind !== "host") {
      writeData["draftSlug"] = null;
    }
    if (successfulPublish) {
      const changes = await runWithDatabase(tx as unknown as Db, async () =>
        publicationChangesForTenant(id, await buildDraftPublication({
          ...lockedBefore, ...writeData, slug: publishedSlug,
        } as typeof lockedBefore), await readPublishedContent(id)));
      if ((publishTokenRaw && changes.token !== publishTokenRaw) || (!publishTokenRaw && changes.total > 0)) {
        return { updated: null, beforeAtWrite: lockedBefore, firstPublish: false,
          stalePublication: true };
      }
    }
    // No namespace writes are allowed until the review token has been
    // verified: a stale confirmation must commit NOTHING, including aliases.
    if (successfulPublish && req.actor?.kind !== "host") {
      await claimSlug(tx, publishedSlug, id);
      if (publishedSlug !== lockedBefore.slug && lockedBefore.firstPublishedAt) {
        await tx.insert(tenantAliasesTable)
          .values({ slug: lockedBefore.slug, tenantId: id });
      }
    } else if (requestedSlug !== null && lockedBefore.firstPublishedAt === null &&
        requestedSlug !== lockedBefore.slug) {
      await claimSlug(tx, requestedSlug, id);
    }
    if (requestedSlug !== null && lockedBefore.firstPublishedAt === null &&
        requestedSlug !== lockedBefore.slug) {
      await releaseUnpublishedSlug(tx, lockedBefore.slug, id);
    }
    if (successfulPublish) {
      // A pending operator rename is deliberately not published or discarded.
      writeData["hasUnpublishedChanges"] = req.actor?.kind === "host" && !!lockedBefore.draftSlug;
      writeData["operatorDraftPending"] = operatorDraftAfterWrite(
        lockedBefore.operatorDraftPending, req.actor?.kind ?? "system", "publish",
        lockedBefore.managementMode === "self_service",
      );
      writeData["lastPublishedAt"] = publishTime;
    } else if (
      unpublishing ||
      hasTenantAdminChanges(
        lockedBefore as unknown as Record<string, unknown>,
        writeData,
      )
    ) {
      writeData["hasUnpublishedChanges"] = true;
      writeData["operatorDraftPending"] = operatorDraftAfterWrite(
        lockedBefore.operatorDraftPending, req.actor?.kind ?? "system", "dirty",
      );
    }
    if (firstPublish) {
      writeData["firstPublishedAt"] = publishTime ?? new Date();
    }
    const [updated] = await tx
      .update(tenantsTable)
      .set(writeData)
      .where(eq(tenantsTable.id, id))
      .returning();
    if (updated && Object.prototype.hasOwnProperty.call(writeData, "address")) {
      await tx.insert(translationsTable).values(
        ["sl", "en", "de", "it", "fr", "nl", "hr"].map(lang => ({
          model: "tenant", recordId: id, field: "address", lang,
          value: updated.address ?? "", stale: false,
        })),
      ).onConflictDoUpdate({
        target: [translationsTable.model, translationsTable.recordId, translationsTable.field, translationsTable.lang],
        set: { value: updated.address ?? "", stale: false, updatedAt: new Date() },
      });
    }
    if (successfulPublish && updated) {
      await runWithDatabase(tx as unknown as Db, () => replacePublishedSnapshot(updated));
    }
    return {
      updated: updated ?? null,
      beforeAtWrite: lockedBefore,
      firstPublish,
      successfulPublish,
    };
  }, { isolationLevel: "repeatable read" });
  let writeResult: Awaited<ReturnType<typeof writeTransaction>> | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      writeResult = await writeTransaction();
      break;
    } catch (error) {
      const dbError = (error as { cause?: { code?: string } }).cause ?? error as { code?: string };
      // REPEATABLE READ may abort a concurrent first publish after a row
      // lock; retry with a fresh snapshot so the loser sees the CAS winner.
      if (dbError.code === "40001" && attempt < 2) continue;
      if (isSlugCollision(error) || dbError.code === "40001") {
        res.status(409).json({ error: SLUG_TAKEN_MESSAGE });
        return;
      }
      throw error;
    }
  }
  if (!writeResult) throw new Error("Tenant publication did not produce a result");
  const {
    updated,
    beforeAtWrite,
    firstPublish,
  } = writeResult;
  if ("stalePublication" in writeResult && writeResult.stalePublication) {
    res.status(409).json({ error: "Osnutek se je spremenil. Pred objavo ponovno preglejte spremembe." });
    return;
  }
  if ("hostOperatorDraftDenied" in writeResult && writeResult.hostOperatorDraftDenied) {
    await denyAuthorization(req, res, {
      reason: "operator_draft_pending",
      tenantId: id,
      route: "/admin/tenants/:id",
      message: "Objavo vodnika opravi Smart360 — sporočite nam, ko so spremembe pripravljene.",
    });
    return;
  }
  if (!updated) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  let tenant = updated;
  invalidateTenantCache();
  renewsAtChanged =
    (tenant.renewsAt?.getTime() ?? null) !==
    (beforeAtWrite!.renewsAt?.getTime() ?? null);
  if (renewsAtChanged) {
    // A manually moved renewal date is part of the same proof trail as the
    // renew button — record it (late payer, free months, corrections).
    const admin = await getAdminUser();
    await db.insert(tenantRenewalsTable).values({
      tenantId: tenant.id,
      prevDate: beforeAtWrite!.renewsAt,
      newDate: tenant.renewsAt ?? new Date(0),
      actor: admin?.email ?? null,
    });
  }
  const publicationTransition =
    typeof requestData["isPublished"] === "boolean" &&
    beforeAtWrite!.isPublished !== tenant.isPublished;
  const action = firstPublish
    ? "publish"
    : "successfulPublish" in writeResult && writeResult.successfulPublish
      ? "republish"
      : publicationTransition && !tenant.isPublished
        ? "unpublish"
        : "update";
  const settingSummary = tenantSettingsSummary(tenant.name, requestData);
  const settingsSuffix = tenantSettingsSuffix(requestData);
  const summary = firstPublish
    ? `Nastanitev »${auditTenantName(tenant.name)}« je prvič objavljena.${settingsSuffix}`
    : action === "republish"
      ? `Nastanitev »${auditTenantName(tenant.name)}« je ponovno objavljena.${settingsSuffix}`
      : action === "unpublish"
        ? `Nastanitev »${auditTenantName(tenant.name)}« je umaknjena iz objave.${settingsSuffix}`
        : settingSummary;
  await logChange({
    tenantId: tenant.id,
    tenantName: tenant.name,
    action,
    entity: "tenant",
    summary,
  });
  if (firstPublish && tenant.email?.trim()) {
    // Best-effort congratulation mail (template 6); idempotency key is bound
    // to the tenant so even a concurrent double-PATCH sends at most once.
    await sendPublishedEmail(
      { to: tenant.email.trim(), tenantName: tenant.name, slug: tenant.slug },
      `published-${tenant.id}`,
    ).catch(() => {
      /* logged inside; publish itself must never fail on e-mail */
    });
  }
  res.json(
    UpdateTenantResponse.parse(
      serialize({
        ...tenant,
        orderPasswordConfigured: Boolean(tenant.orderPassword?.trim()),
        whatsappConfigured: isWhatsappConfigured(),
      }),
    ),
  );
});

router.post("/admin/tenants/:id/renew", async (req, res): Promise<void> => {
  const id = firstParam(req.params["id"]);
  const [before] = await db
    .select({ name: tenantsTable.name, renewsAt: tenantsTable.renewsAt, createdAt: tenantsTable.createdAt })
    .from(tenantsTable)
    .where(eq(tenantsTable.id, id));
  if (!before) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  // Exactly one year from the CURRENT value, never from today — a client who
  // pays two weeks late must not silently gain two weeks every year.
  const base = before.renewsAt ?? plusOneYear(before.createdAt);
  const next = plusOneYear(base);
  const admin = await getAdminUser();
  const tenant = await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(tenantsTable)
      .set({ renewsAt: next, hasUnpublishedChanges: true, operatorDraftPending: true })
      .where(eq(tenantsTable.id, id))
      .returning();
    if (!updated) return null;
    await tx.insert(tenantRenewalsTable).values({
      tenantId: id,
      prevDate: before.renewsAt,
      newDate: next,
      actor: admin?.email ?? null,
    });
    return updated;
  });
  if (!tenant) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  await logChange({
    tenantId: id,
    tenantName: before.name,
    action: "renew",
    entity: "tenant",
    summary: `Podaljšana je veljavnost nastanitve »${auditTenantName(before.name)}«.`,
  });
  res.json(RenewTenantResponse.parse(serialize(tenant)));
});

router.get("/admin/tenants/:id/renewals", async (req, res): Promise<void> => {
  const id = firstParam(req.params["id"]);
  const rows = await db
    .select()
    .from(tenantRenewalsTable)
    .where(eq(tenantRenewalsTable.tenantId, id))
    .orderBy(desc(tenantRenewalsTable.createdAt));
  res.json(ListTenantRenewalsResponse.parse(serialize(rows)));
});

router.delete("/admin/tenants/:id", async (req, res): Promise<void> => {
  const id = firstParam(req.params["id"]);
  const [tenant] = await db
    .delete(tenantsTable)
    .where(eq(tenantsTable.id, id))
    .returning();
  if (!tenant) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  invalidateTenantCache();
  await logChange({
    tenantName: tenant.name,
    action: "delete",
    entity: "tenant",
    summary: `Odstranjena je nastanitev »${auditTenantName(tenant.name)}«.`,
  });
  res.sendStatus(204);
});

router.delete("/admin/tenants/:id/incomplete-copy", requireOperator, async (req, res): Promise<void> => {
  try {
    await cleanupIncompleteCopy(firstParam(req.params["id"]));
    invalidateTenantCache();
    res.sendStatus(204);
  } catch (error) {
    res.status(error instanceof TenantDuplicateError ? 409 : 503).json({
      error: error instanceof TenantDuplicateError ? error.message :
        "Čiščenje datotek ni uspelo. Nedokončana kopija ostaja na seznamu; poskusite znova.",
    });
  }
});

/**
 * Admin »Agent«: proposes a guide copy from one sentence. Writes nothing; the
 * operator confirms in the ordinary »Podvoji« dialog (same endpoint below).
 */
router.post("/admin/agent/new-guide", requireOperator, async (req, res): Promise<void> => {
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!text || text.length > 2000) {
    res.status(400).json({ error: "Napišite, kateri vodnik naj agent ustvari in iz katerega." });
    return;
  }
  let intent;
  try {
    intent = await newGuideModel(text);
  } catch (error) {
    req.log.error({ err: error }, "new guide agent failed");
    res.status(502).json({ error: "Agent trenutno ni uspel. Poskusite znova." });
    return;
  }
  if (!intent?.newName || !intent.sourceName) {
    res.status(422).json({ error: "Agent ni razbral imena novega vodnika ali vodnika, ki naj ga podvoji. Primer: »Ustvari nov vodnik Hotel Keltika Izola kot dvojnik Meli Pu.«" });
    return;
  }
  const tenants = await db.select({ id: tenantsTable.id, name: tenantsTable.name, slug: tenantsTable.slug }).from(tenantsTable);
  const candidates = matchSourceGuides(intent.sourceName, tenants).slice(0, 8);
  const base = slugFromName(intent.newName);
  let slug = "";
  for (let n = 1; n <= 20 && base.length >= 3; n += 1) {
    const option = n === 1 ? base : `${base.slice(0, 40 - String(n).length - 1).replace(/-+$/, "")}-${n}`;
    if ((await checkSlugAvailability(option)).available) {
      slug = option;
      break;
    }
  }
  res.json({ name: intent.newName.slice(0, 200), slug, sourceHint: intent.sourceName, candidates });
});

router.post("/admin/tenants/:id/duplicate", requireOperator, async (req, res): Promise<void> => {
  const id = firstParam(req.params["id"]);
  const parsed = DuplicateTenantBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (!parsed.data.name.trim() || parsed.data.name.length > 200) {
    res.status(400).json({ error: "Vnesite ime (največ 200 znakov). Podvajanje vedno kopira celotno vsebino." });
    return;
  }
  const { slug } = parsed.data;
  const name = parsed.data.name.trim();
  const dupVerdict = await checkSlugAvailability(slug);
  if (!dupVerdict.available) {
    res.status(409).json({ error: dupVerdict.reason === "invalid_format"
      ? "Slug mora imeti od 3 do 40 malih črk, številk ali vezajev; na začetku in koncu mora biti črka ali številka."
      : dupVerdict.reason === "reserved" ? "Ta naslov je rezerviran. Izberite drug slug." : SLUG_TAKEN_MESSAGE });
    return;
  }
  const [source] = await db
    .select({ id: tenantsTable.id })
    .from(tenantsTable)
    .where(eq(tenantsTable.id, id));
  if (!source) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  let created: typeof tenantsTable.$inferSelect;
  try {
    created = await duplicateProject(id, name, slug);
  } catch (error) {
    if (isSlugCollision(error)) {
      res.status(409).json({ error: SLUG_TAKEN_MESSAGE });
      return;
    }
    if (error instanceof TenantDuplicateError) {
      res.status(400).json({ code: "TENANT_COPY_CONTENT_BLOCKED", error: error.message });
      return;
    }
    throw error;
  }
  invalidateTenantCache(); // a public 404 may have been negatively cached for this slug
  res.status(201).json(
    DuplicateTenantResponse.parse({
      tenant: serialize(created),
      dropped: [],
    }),
  );
});

router.get("/admin/tenants/:id/media-check", async (req, res): Promise<void> => {
  const id = firstParam(req.params["id"]);
  const [exists] = await db.select({ id: tenantsTable.id }).from(tenantsTable).where(eq(tenantsTable.id, id));
  if (!exists) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const issues = await checkTenantMedia(id);
  res.json({
    issues: issues.map(({ field, label, url, reason, adminPath }) => ({ field, label, url, reason, adminPath })),
  });
});

export class TenantCopyContentError extends Error {
  constructor(sectionKey: string, categoryKey: string | null) {
    const printableKey = categoryKey ?? "(brez ključa)";
    super(
      `Kopije ni mogoče ustvariti: nestandardna kategorija »${printableKey}« ` +
      `v razdelku »${sectionKey}« vsebuje vsebino. Vsebino najprej ročno ` +
      "razvrstite v trenutno strukturo okolice.",
    );
    this.name = "TenantCopyContentError";
  }
}

export async function copyTenant(
  sourceId: string,
  opts: { slug: string; name: string; copyContent: boolean },
): Promise<typeof tenantsTable.$inferSelect> {
  const [source] = await db
    .select()
    .from(tenantsTable)
    .where(eq(tenantsTable.id, sourceId));
  if (!source) throw new Error("Source tenant not found");

  // Subscription dates are per-tenant, never inherited: the copy is a NEW
  // establishment, so createdAt = now (DB default) and renewal = now + 1 year.
  const {
    id: _id,
    updatedAt: _u,
    createdAt: _c,
    renewsAt: _r,
    orderPassword: _orderPassword,
    guestUiMode: _guestUiMode,
    ...rest
  } = source;
  const sections = await db
    .select()
    .from(sectionsTable)
    .where(eq(sectionsTable.tenantId, sourceId))
    .orderBy(asc(sectionsTable.position));

  const sourceType = (TENANT_TYPES as readonly string[]).includes(source.tenantType ?? "")
    ? source.tenantType as TenantType
    : "apartmaji";

  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(tenantsTable)
      .values({
        ...rest,
        slug: opts.slug,
        name: opts.name,
        tenantType: sourceType,
        guestUiMode: "living-guide",
        isTemplate: false,
        isPublished: false,
        // Security settings belong to the new establishment and must never be
        // inherited from a template or duplicated tenant.
        orderPassword: null,
        // livingGuideNav is a per-establishment navigation decision. Reset to null
        // so the frontend applies the approved default rather than silently
        // inheriting a nav layout that may not fit the new establishment's content.
        livingGuideNav: null,
        // Provenance marker (CP2b): copies must be unmistakably flagged in the
        // admin header — the owner once edited the wrong tenant.
        copiedFromTenantId: sourceId,
        // The copy has never been published; its slug stays editable.
        firstPublishedAt: null,
        draftSlug: null,
        renewsAt: plusOneYear(new Date()),
      })
      .returning();
    await claimSlug(tx, opts.slug, created!.id);

    // Build every new copy from the current master first. A legacy/template
    // source may be incomplete or have old labels and ordering, so it must
    // never act as the constructor for the new tenant.
    await seedTenantContent(created!.id, sourceType, tx);
    const targetSections = await tx
      .select()
      .from(sectionsTable)
      .where(eq(sectionsTable.tenantId, created!.id))
      .orderBy(asc(sectionsTable.position));
    const standardCategoryKeys = new Set(
      tenantSeedPlan(sourceType).flatMap((section) => section.categories.map((category) => category.key)),
    );
    const standardSectionByCategory = new Map(
      tenantSeedPlan(sourceType)
        .flatMap((section) => section.categories.map((category) => [category.key, section.key] as const)),
    );

    for (const section of sections) {
      const { id: oldSectionId, tenantId: _t, ...sectionRest } = section;
      let newSection = targetSections.find((candidate) => candidate.key === section.key);
      if (!newSection) {
        const [inserted] = await tx
          .insert(sectionsTable)
          .values({
            ...sectionRest,
            tenantId: created!.id,
            position: targetSections.length,
          })
          .returning();
        newSection = inserted!;
        targetSections.push(newSection);
      }
      const categories = await tx
        .select()
        .from(categoriesTable)
        .where(eq(categoriesTable.sectionId, oldSectionId))
        .orderBy(asc(categoriesTable.position));
      const targetCategories = await tx
        .select()
        .from(categoriesTable)
        .where(eq(categoriesTable.sectionId, newSection.id))
        .orderBy(asc(categoriesTable.position));
      for (const category of categories) {
        const { id: oldCategoryId, sectionId: _s, ...categoryRest } = category;
        const isOkolicaSection = section.key === "explore" || section.key === "services";
        const canonicalSection = category.key === null
          ? undefined
          : standardSectionByCategory.get(category.key);
        const isCanonicalHere = canonicalSection === section.key;
        const isCanonicalInWrongSection =
          canonicalSection !== undefined && !isCanonicalHere;
        const isVerifiedHostCustom =
          category.key !== null && category.key.startsWith("host-custom-");
        const omitDriftCategory =
          isCanonicalInWrongSection
          || (isOkolicaSection && !isCanonicalHere && !isVerifiedHostCustom);

        if (omitDriftCategory) {
          if (opts.copyContent) {
            const [directItem, attachment] = await Promise.all([
              tx
                .select({ id: itemsTable.id })
                .from(itemsTable)
                .where(eq(itemsTable.categoryId, oldCategoryId))
                .limit(1)
                .then((rows) => rows[0]),
              tx
                .select({ id: itemCategoryAttachmentsTable.id })
                .from(itemCategoryAttachmentsTable)
                .where(eq(itemCategoryAttachmentsTable.categoryId, oldCategoryId))
                .limit(1)
                .then((rows) => rows[0]),
            ]);
            if (directItem || attachment) {
              throw new TenantCopyContentError(section.key, category.key);
            }
          }
          continue;
        }

        let newCategory = category.key === null
          ? undefined
          : targetCategories.find((candidate) => candidate.key === category.key);
        if (!newCategory && (category.key === null || !standardCategoryKeys.has(category.key))) {
          const [inserted] = await tx
            .insert(categoriesTable)
            .values({
              ...categoryRest,
              sectionId: newSection.id,
              position: targetCategories.length,
            })
            .returning();
          newCategory = inserted!;
          targetCategories.push(newCategory);
        }
        if (!newCategory || !opts.copyContent) continue;
        const items = await tx
          .select()
          .from(itemsTable)
          .where(eq(itemsTable.categoryId, oldCategoryId))
          .orderBy(asc(itemsTable.position));
        const oldItemIds = items.map((i) => i.id);
        const media = oldItemIds.length
          ? await tx
              .select()
              .from(mediaTable)
              .where(inArray(mediaTable.itemId, oldItemIds))
          : [];
        for (const item of items) {
          const { id: oldItemId, categoryId: _c, ...itemRest } = item;
          const [newItem] = await tx
            .insert(itemsTable)
            .values({ ...itemRest, categoryId: newCategory.id })
            .returning();
          const itemMedia = media.filter((m) => m.itemId === oldItemId);
          if (itemMedia.length) {
            await tx.insert(mediaTable).values(
              itemMedia.map(({ id: _m, itemId: _i, ...mediaRest }) => ({
                ...mediaRest,
                itemId: newItem!.id,
              })),
            );
          }
        }
      }
    }
    return created!;
  });
}

export default router;
