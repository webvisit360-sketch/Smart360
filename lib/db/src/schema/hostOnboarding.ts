import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { hostUsersTable } from "./hosts";
import { tenantsTable } from "./tenants";
import type { GpxRoute } from "./gpx";

export type HostOnboardingContact = { id: string; name: string; phone: string };
export type HostOnboardingOffer = {
  id: string;
  name: string;
  price: string;
  /** Canonical offer-category attachment. Legacy saved rounds may omit it. */
  categoryId?: string;
};
export type HostOnboardingRecommendation = {
  id: string;
  categoryId: string;
  name: string;
};
export type HostOnboardingMedia = {
  id: string;
  itemId: string | null;
  kind: "image" | "video";
  isPanorama?: boolean;
  url: string;
  alt: string;
  position: number;
  posterUrl: string | null;
  durationSec: number | null;
  width?: number | null;
  height?: number | null;
  focusX?: number | null;
  focusY?: number | null;
};
export type HostOnboardingCanonicalItem = {
  id: string;
  gpxRoute?: GpxRoute | null;
  categoryId: string;
  categoryKey: string | null;
  sectionKey: string;
  title: string;
  body: string;
  price: string;
  priceUnit: string;
  phone: string;
  website: string;
  mapQuery: string;
  difficulty: string;
  duration: string;
  distance: string;
  noteType: string;
  noteText: string;
  bullets: string[];
  tint: string;
  frame: string;
  isVisible: boolean;
  orderEnabled: boolean;
  soldOut: boolean;
  producerName: string;
  producerNote: string;
};
export type HostOnboardingCustomCategory = {
  id: string;
  name: string;
  entries: Array<{ id: string; name: string }>;
};
export type HostOnboardingEvent = {
  id: string;
  name: string;
  date: string;
  time: string;
  /** Plain-text details: further dates, end time, contacts. Becomes the entry body. */
  description?: string;
};
export type HostOnboardingData = {
  accommodationName: string;
  address: string;
  guestPhone: string;
  guestEmail: string;
  website: string;
  checkInFrom: string;
  checkOutUntil: string;
  contacts: HostOnboardingContact[];
  wifiName: string;
  wifiPassword: string;
  houseRulesParking: string;
  offers: HostOnboardingOffer[];
  recommendations: HostOnboardingRecommendation[];
  customCategories: HostOnboardingCustomCategory[];
  events: HostOnboardingEvent[];
  /** Canonical tenant draft media. Legacy rounds may omit this workflow view. */
  media?: HostOnboardingMedia[];
  /** Deletions are always explicit; omission from a collection never deletes. */
  deleteContactIds?: string[];
  deleteOfferIds?: string[];
  deleteEventIds?: string[];
  deleteMediaIds?: string[];
  /** Lossless canonical item projection for rich/opaque editor fields. */
  canonicalItems?: HostOnboardingCanonicalItem[];
  hero?: { url: string; alt: string; mediaId: string | null } | null;
  /**
   * Server-only review package bookkeeping. Present on rounds whose form
   * content is held apart from the guide until the operator transfers it.
   * Never sent to the host and never accepted from a request body.
   */
  staging?: HostOnboardingStaging;
};
export type HostOnboardingStagedCategory = {
  id: string;
  /** explore/services only from an accepted import-agent category proposal. */
  sectionKey: "stay" | "offer" | "explore" | "services";
  sourceId: string;
  key: string;
  label: string;
  /** Living Guide group, inherited from the neighbouring category (explore/services). */
  exploreGroup?: string;
};
export type HostOnboardingStaging = {
  version: 1;
  /** The guide content the host started from (read when the package began). */
  baseline: Omit<HostOnboardingData, "staging">;
  /** Categories and entries created in the form; ids are pre-allocated. */
  createdCategories: HostOnboardingStagedCategory[];
  createdItemIds: string[];
  /** Entry media uploaded into the package (files stored, no media row yet). */
  stagedMediaIds: string[];
  /** Explicit deletions of rows that exist in the guide. */
  deleted: {
    contacts: string[];
    offers: string[];
    events: string[];
    media: string[];
    /** Okolica/services places (guide items) to move to the trash on transfer. */
    recommendations?: string[];
    /** Stay entries to move to the trash on transfer (set by the operator reset). */
    items?: string[];
  };
  /** GPX routes set (or cleared with null) per entry in the package. */
  gpx: Record<string, GpxRoute | null>;
  /** Earlier untransferred rounds whose package and photos this round carries. */
  inheritedRoundIds: string[];
};
export type HostOnboardingTargetReview = {
  target: string;
  hostValue: unknown;
  operatorValue: unknown;
  resolution: "filled_blank" | "suggestion" | "unchanged";
  suggestionVisible: boolean;
};
export type HostOnboardingRecommendationReview = {
  categoryKey: string;
  name: string;
  proposalId: string | null;
  itemId?: string;
  materializationStatus?: "created" | "created_without_coordinates" | "matched_existing";
  existingArchived?: boolean;
  hostCreated?: boolean;
  provenance?: string;
  customCategoryId?: string;
  customEntryId?: string;
  categoryId?: string;
};

export const hostOnboardingRoundsTable = pgTable(
  "host_onboarding_rounds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenantsTable.id, { onDelete: "cascade" }),
    // Null while the operator prepares the form before a host account exists
    // (owner-approved, Dec 2026); account creation attaches the rounds.
    hostUserId: uuid("host_user_id")
      .references(() => hostUsersTable.id, { onDelete: "cascade" }),
    round: integer("round").notNull(),
    status: text("status").notNull().default("draft"),
    revision: integer("revision").notNull().default(1),
    draftData: jsonb("draft_data").notNull().$type<HostOnboardingData>(),
    targetReview: jsonb("target_review")
      .notNull()
      .default([])
      .$type<HostOnboardingTargetReview[]>(),
    recommendationReview: jsonb("recommendation_review")
      .notNull()
      .default([])
      .$type<HostOnboardingRecommendationReview[]>(),
    notificationStatus: text("notification_status").notNull().default("not_admitted"),
    notificationRecipient: text("notification_recipient"),
    notificationProviderMessageId: text("notification_provider_message_id"),
    notificationError: text("notification_error"),
    notificationAttemptedAt: timestamp("notification_attempted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("host_onboarding_rounds_tenant_round_uq").on(t.tenantId, t.round),
    uniqueIndex("host_onboarding_rounds_one_draft_uq")
      .on(t.tenantId)
      .where(sql`${t.status} = 'draft'`),
    index("host_onboarding_rounds_host_status_idx").on(t.hostUserId, t.status),
    check("host_onboarding_rounds_round_check", sql`${t.round} > 0`),
    check("host_onboarding_rounds_revision_check", sql`${t.revision} > 0`),
    check(
      "host_onboarding_rounds_status_check",
      sql`${t.status} IN ('draft','submitted')`,
    ),
    check(
      "host_onboarding_rounds_submission_check",
      sql`(${t.status} = 'submitted') = (${t.submittedAt} IS NOT NULL)`,
    ),
    check(
      "host_onboarding_rounds_notification_check",
      sql`${t.notificationStatus} IN ('not_admitted','pending','sending','sent','failed')`,
    ),
  ],
);

export const hostOnboardingPhotosTable = pgTable(
  "host_onboarding_photos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    onboardingId: uuid("onboarding_id")
      .notNull()
      .references(() => hostOnboardingRoundsTable.id, { onDelete: "cascade" }),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenantsTable.id, { onDelete: "cascade" }),
    objectPath: text("object_path").notNull().unique(),
    fileName: text("file_name").notNull(),
    // Runtime upload allowlist plus Sharp decode enforce real image content.
    // This is deliberately not a DB MIME constraint.
    contentType: text("content_type").notNull(),
    expectedSize: integer("expected_size").notNull(),
    actualSize: integer("actual_size"),
    width: integer("width"),
    height: integer("height"),
    status: text("status").notNull().default("uploading"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
  },
  (t) => [
    index("host_onboarding_photos_round_status_idx").on(t.onboardingId, t.status),
    index("host_onboarding_photos_tenant_idx").on(t.tenantId),
    check(
      "host_onboarding_photos_status_check",
      sql`${t.status} IN ('uploading','ready','submitted')`,
    ),
    check(
      "host_onboarding_photos_size_check",
      sql`${t.expectedSize} > 0 AND ${t.expectedSize} <= 20971520 AND (${t.actualSize} IS NULL OR ${t.actualSize} > 0)`,
    ),
  ],
);

export const hostOnboardingEventSuggestionsTable = pgTable(
  "host_onboarding_event_suggestions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    onboardingId: uuid("onboarding_id")
      .notNull()
      .references(() => hostOnboardingRoundsTable.id, { onDelete: "cascade" }),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenantsTable.id, { onDelete: "cascade" }),
    sourceRowId: text("source_row_id").notNull(),
    name: text("name").notNull(),
    eventDate: text("event_date").notNull(),
    eventTime: text("event_time").notNull(),
    status: text("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("host_onboarding_events_round_source_uq").on(
      t.onboardingId,
      t.sourceRowId,
    ),
    index("host_onboarding_events_tenant_status_idx").on(t.tenantId, t.status),
    check(
      "host_onboarding_events_status_check",
      sql`${t.status} IN ('pending','reviewed','rejected')`,
    ),
    check(
      "host_onboarding_events_date_check",
      sql`${t.eventDate} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`,
    ),
    check(
      "host_onboarding_events_time_check",
      sql`${t.eventTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`,
    ),
  ],
);

export type HostOnboardingRound = typeof hostOnboardingRoundsTable.$inferSelect;
export type HostOnboardingPhoto = typeof hostOnboardingPhotosTable.$inferSelect;
export type HostOnboardingEventSuggestion =
  typeof hostOnboardingEventSuggestionsTable.$inferSelect;
/**
 * One row per staged host-onboarding round that an operator transferred into
 * the tenant draft. The unique round reference makes the transfer one-shot.
 */
export const hostOnboardingTransfersTable = pgTable(
  "host_onboarding_transfers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    onboardingId: uuid("onboarding_id")
      .notNull()
      .unique()
      .references(() => hostOnboardingRoundsTable.id, { onDelete: "cascade" }),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenantsTable.id, { onDelete: "cascade" }),
    appliedAt: timestamp("applied_at", { withTimezone: true }).notNull().defaultNow(),
    appliedBy: text("applied_by").notNull(),
    result: jsonb("result").notNull().default({}).$type<Record<string, unknown>>(),
  },
  (t) => [index("host_onboarding_transfers_tenant_idx").on(t.tenantId)],
);
