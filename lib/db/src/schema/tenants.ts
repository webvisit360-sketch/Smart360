import {
  pgTable,
  text,
  boolean,
  jsonb,
  bigint,
  doublePrecision,
  timestamp,
  uuid,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { GUIDE_LANGUAGES } from "@workspace/guide-languages";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * The five Living Guide navigation keys in their canonical order.
 * "home" must always come first; the other four can be any combination.
 */
export const LIVING_GUIDE_NAV_KEYS = [
  "home",
  "stay",
  "offer",
  "explore",
  "program",
  "messages",
] as const;
export type LivingGuideNavKey = (typeof LIVING_GUIDE_NAV_KEYS)[number];

/**
 * Validate a livingGuideNav array:
 * - exactly five entries
 * - first entry is "home"
 * - all values are from the allowed set
 * - all values are unique
 */
export function validateLivingGuideNav(
  nav: unknown,
): { ok: true } | { ok: false; error: string } {
  if (!Array.isArray(nav)) return { ok: false, error: "livingGuideNav must be an array" };
  if (nav.length !== 5) return { ok: false, error: "livingGuideNav must contain exactly 5 keys" };
  if (nav[0] !== "home") return { ok: false, error: "livingGuideNav must start with 'home'" };
  const allowed = new Set<string>(LIVING_GUIDE_NAV_KEYS);
  for (const k of nav) {
    if (typeof k !== "string" || !allowed.has(k)) {
      return {
        ok: false,
        error: `livingGuideNav contains invalid key '${k}'. Allowed: ${LIVING_GUIDE_NAV_KEYS.join(", ")}`,
      };
    }
  }
  if (new Set(nav).size !== nav.length) {
    return { ok: false, error: "livingGuideNav keys must be unique" };
  }
  return { ok: true };
}

/**
 * Permanent 301 redirects for renamed tenant slugs. Every slug a tenant has
 * ever had stays here forever, so old QR codes keep working.
 */
export const tenantAliasesTable = pgTable("tenant_aliases", {
  slug: text("slug").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** One durable, unique namespace for both current and historical tenant URLs.
 * No FK: deleting a tenant must never free a printed URL for another tenant.
 */
export const tenantSlugReservationsTable = pgTable("tenant_slug_reservations", {
  slug: text("slug").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const tenantsTable = pgTable("tenants", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  // After first publish only: proposed URL stays private until a confirmed
  // publication atomically moves it to slug and reserves the former URL.
  draftSlug: text("draft_slug"),
  // Host access policy. Concierge tenants are maintained exclusively by the
  // Smart360 operator and cannot authenticate to the host portal.
  managementMode: text("management_mode").notNull().default("self_service"),
  customDomain: text("custom_domain").unique(),
  name: text("name").notNull(),
  subtitle: text("subtitle"),
  rating: text("rating"),
  reviewsCount: text("reviews_count"),
  // Two derivatives of ONE logo upload. logoUrl is the source of truth:
  // transparent PNG trimmed to the artwork (first-screen logo on a photo).
  // logoSquareUrl is derived on save: 384x384 on white, artwork at 72 %
  // (round host avatar and tip thumbnail — circles crop nothing).
  logoUrl: text("logo_url"),
  logoSquareUrl: text("logo_square_url"),
  heroUrl: text("hero_url"),
  livingGuideHeroUrl: text("living_guide_hero_url"),
  tourUrl: text("tour_url"),
  // Living Guide cover choice. NULL keeps the historic behaviour (tour when
  // set, otherwise the hero photo). Media live in managed storage only.
  coverMode: text("cover_mode"),
  coverVideoUrl: text("cover_video_url"),
  coverVideoPosterUrl: text("cover_video_poster_url"),
  coverPhotos: jsonb("cover_photos").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  // Operator-owned guest feature. Only a confirmed publication exposes changes.
  tourRecordingEnabled: boolean("tour_recording_enabled").notNull().default(false),
  phone: text("phone"),
  whatsapp: text("whatsapp"),
  viber: text("viber"),
  instagram: text("instagram"),
  // E-pošta med kontakti (izrez-wifi-eposta.md §3): pisno vprašanje s pisnim
  // odgovorom je tudi dokaz dogovora. Prazno = brez vrstice.
  email: text("email"),
  // New-order email is only a notification bell; the admin inbox remains the
  // primary workflow. Hosts may disable email without disabling ordering.
  orderNotifyEmail: boolean("order_notify_email").notNull().default(true),
  // Guest-message email is only a notification bell; never controls feature
  // availability. When enabled and tenant email exists, sends a PII-safe
  // Resend notice that a message awaits. Never includes body, name, unit,
  // raw token, or IP.
  messageNotifyEmail: boolean("message_notify_email").notNull().default(true),
  // Exactly one host-notification transport is selected. Existing tenants
  // remain on email through the additive default.
  notificationChannel: text("notification_channel").notNull().default("email"),
  // Dedicated WhatsApp notification recipient (international E.164).
  // Blank PATCH values are ignored by the API and never erase this value.
  notificationWhatsappPhone: text("notification_whatsapp_phone"),
  // Optional host-managed order gate. It is intentionally independent from
  // wifiPass and is never copied from Wi-Fi settings.
  orderPassword: text("order_password"),
  address: text("address"),
  mapQuery: text("map_query"),
  // Canonical property location. An explicit Maps URL wins over coordinates;
  // mapQuery/address remain legacy fallbacks only.
  mapUrl: text("map_url"),
  latitude: doublePrecision("latitude"),
  longitude: doublePrecision("longitude"),
  wifiSsid: text("wifi_ssid"),
  wifiPass: text("wifi_pass"),
  // WiFi encryption for the join-by-scan QR: "WPA" | "WEP" | "nopass".
  // NULL = WPA (the sensible default; almost every router is WPA2/WPA3).
  wifiEnc: text("wifi_enc"),
  // One page background colour for the WHOLE guest app (wifi-in-barva-ozadja.md).
  // NULL = theme default white. Dark text/line tokens are DERIVED from its
  // luminance client-side — never stored separately.
  bgColor: text("bg_color"),
  guestDesign: text("guest_design"),
  simplePalette: text("simple_palette"),
  simpleDynamicBackground: boolean("simple_dynamic_background").notNull().default(false),
  systemTileVisibility: jsonb("system_tile_visibility").$type<Record<string, boolean>>().notNull().default({ notices: true, weather: true, sos: true, contact: true, install: true, about: true }),
  simpleBaseColor: text("simple_base_color"),
  theme: text("theme").notNull().default("mediterran"),
  // Guest-facing UI mode. New tenants always use the Living Guide shell.
  // "legacy" remains readable only while the owner inventories old tenants.
  guestUiMode: text("guest_ui_mode").notNull().default("living-guide"),
  coverTitle: text("cover_title"),
  coverSubtitle: text("cover_subtitle"),
  // Cover editor overrides: NULL = inherit the active theme's default (see ui/urejevalnik-naslovnice.md)
  coverTitleSize: doublePrecision("cover_title_size"),
  coverTitleOpacity: doublePrecision("cover_title_opacity"),
  coverTextColor: text("cover_text_color"),
  landingTextMode: text("landing_text_mode").notNull().default("auto"),
  coverSubSize: doublePrecision("cover_sub_size"),
  coverSubOpacity: doublePrecision("cover_sub_opacity"),
  coverMetaSize: doublePrecision("cover_meta_size"),
  coverMetaOpacity: doublePrecision("cover_meta_opacity"),
  coverVeil: doublePrecision("cover_veil"),
  tileVeil: doublePrecision("tile_veil"),
  // Small-text controls (ui paket 13): multiplier %, curated font key, colour.
  // NULL = theme default (scale 140 %, app typeface, original grey hierarchy).
  textScale: doublePrecision("text_scale"),
  textFont: text("text_font"),
  textColor: text("text_color"),
  coverAlign: text("cover_align"),
  coverShowRating: boolean("cover_show_rating"),
  // Swipe theme bottom icon row colours (see ui/tema-poteg.css .tabdock)
  // Cover/nav fields: NULL means "use the theme default" (html[data-theme=...]
  // block in CSS). Never write defaults into the DB — empty is the signal that
  // the owner has not overridden the value, so theme switches inherit cleanly.
  // First-screen tenant logo placement (logotip-stranke-naslovnica.md).
  // Percentages of the cover/hero image box, so one saved position holds on
  // every phone width. NULL = theme default (CSS var() fallback).
  logoX: doublePrecision("logo_x"),
  logoY: doublePrecision("logo_y"),
  logoW: doublePrecision("logo_w"),
  logoOpacity: doublePrecision("logo_opacity"),
  navColorCover: text("nav_color_cover"),
  navColor: text("nav_color"),
  navColorOn: text("nav_color_on"),
  // Living Guide navigation bar: exactly five unique keys from the allowed
  // set, with "home" always first. NULL = not yet configured; the frontend
  // resolves the approved default. DB stores as a TEXT ARRAY.
  livingGuideNav: text("living_guide_nav").array(),
  languages: text("languages")
    .array()
    .notNull()
    .default(GUIDE_LANGUAGES),
  // Soft per-tenant media quota (bytes). Uploads are refused at 100 %;
  // nothing is ever deleted automatically. Default 2 GB.
  mediaQuotaBytes: bigint("media_quota_bytes", { mode: "number" })
    .notNull()
    .default(2_000_000_000),
  isTemplate: boolean("is_template").notNull().default(false),
  isPublished: boolean("is_published").notNull().default(false),
  // Server-owned draft/publish gap. Guest-visible writes set the flag; only
  // a successful publish clears it and advances lastPublishedAt.
  hasUnpublishedChanges: boolean("has_unpublished_changes").notNull().default(false),
  // Server-owned provenance: a host cannot publish an operator-authored draft.
  // Sticky until a successful owner publication, even after subsequent host edits.
  operatorDraftPending: boolean("operator_draft_pending").notNull().default(false),
  lastPublishedAt: timestamp("last_published_at", { withTimezone: true }),
  // Set exactly once, on the FIRST transition to published. Drives two rules
  // (Instruction #28 CP2b): the first published URL acquires permanent
  // history on subsequent publish; guide-published email sends only once.
  // later unpublish/republish toggles.
  firstPublishedAt: timestamp("first_published_at", { withTimezone: true }),
  // Cockpit provenance: which tenant this one was duplicated from. The owner
  // once edited the wrong tenant, so copies must be unmistakably marked in
  // the admin header. Plain UUID (no FK) — the source may be deleted later.
  copiedFromTenantId: uuid("copied_from_tenant_id"),
  copyState: text("copy_state").notNull().default("ready"),
  // Creation type chosen in the cockpit (kamp / hotel / apartmaji); decides
  // the seeded default sections and categories. NULL for tenants created
  // before types existed or via template copy.
  tenantType: text("tenant_type"),
  // Creator drafts are created only by the owner-only Step 1 transaction.
  // This prevents C1 from running against arbitrary unpublished tenants.
  creatorDraft: boolean("creator_draft").notNull().default(false),
  // Machine-resolved Nominatim evidence used by the server-owned C1 prompt.
  // It is intentionally separate from the operator-editable postal address.
  creatorOriginRegion: text("creator_origin_region"),
  // Operator-entered municipality used to select the curated Creator source
  // list. It is never inferred from Nominatim or the postal address.
  municipality: text("municipality"),
  // Yearly maintenance (datum-in-obnova-narocnine.md). createdAt is shown as
  // "Vzpostavljeno" on the tenant card; existing rows get the migration date.
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  // "Obnova" — a REAL editable date, not computed. Set to createdAt + 1 year
  // on create; the operator may move it (late payer, free months).
  renewsAt: timestamp("renews_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
}, (t) => [
  check("tenants_copy_state_check", sql`${t.copyState} IN ('ready', 'copying')`),
  check("tenants_copying_unpublished_check", sql`${t.copyState} <> 'copying' OR ${t.isPublished} = false`),
  check(
    "tenants_management_mode_check",
    sql`${t.managementMode} IN ('self_service','concierge')`,
  ),
  // DB-level guard: only the two approved UI modes are stored.
  check("tenants_guest_ui_mode_enum", sql`${t.guestUiMode} IN ('legacy','living-guide')`),
  check(
    "tenants_tenant_type_enum_v1",
    sql`${t.tenantType} IS NULL OR ${t.tenantType} IN ('kamp','hotel','apartmaji')`,
  ),
  check(
    "tenants_location_coordinates_v1",
    sql`(${t.latitude} IS NULL AND ${t.longitude} IS NULL) OR (${t.latitude} BETWEEN -90 AND 90 AND ${t.longitude} BETWEEN -180 AND 180)`,
  ),
  check(
    "tenants_notification_channel_enum_v1",
    sql`${t.notificationChannel} IN ('email','whatsapp')`,
  ),
  check(
    "tenants_cover_mode_valid",
    sql`${t.coverMode} IS NULL OR ${t.coverMode} IN ('tour', 'video', 'photos')`,
  ),
  check("tenants_landing_text_mode_check", sql`${t.landingTextMode} IN ('auto', 'light', 'dark')`),
]);

/**
 * Renewal history — proof of WHEN a renewal was recorded. Three columns and
 * nothing more: no invoicing module (spec section 4, "WHAT THIS IS NOT").
 */
export const tenantRenewalsTable = pgTable("tenant_renewals", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull(),
  prevDate: timestamp("prev_date", { withTimezone: true }),
  newDate: timestamp("new_date", { withTimezone: true }).notNull(),
  // Operator username (single-operator system); kept for the audit line.
  actor: text("actor"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const insertTenantSchema = createInsertSchema(tenantsTable).omit({
  id: true,
  updatedAt: true,
});
export type InsertTenant = z.infer<typeof insertTenantSchema>;
export type Tenant = typeof tenantsTable.$inferSelect;
