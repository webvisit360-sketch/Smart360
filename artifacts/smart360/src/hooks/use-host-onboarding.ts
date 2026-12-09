import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { MediaRoutes } from "@/components/admin/item-media-editor";
import type { GpxApi } from "@/components/admin/gpx-route-editor";
import type { GpxRoute } from "@/lib/gpx-route";
import type {
  HostOnboardingCanonicalItem,
  HostOnboardingDataHero,
} from "@workspace/api-client-react";
import {
  getGetTenantQueryKey,
  getGetTranslationOverviewQueryKey,
  getListTenantTranslationsQueryKey,
  retryHostOnboardingRecommendations,
  type HostOnboardingRecommendationProcessing,
} from "@workspace/api-client-react";

export interface HostOnboardingData {
  accommodationName?: string;
  address?: string;
  guestPhone?: string;
  guestEmail?: string;
  website?: string;
  checkInFrom?: string;
  checkOutUntil?: string;
  contacts?: Array<{ id: string; name: string; phone: string }>;
  wifiName?: string;
  wifiPassword?: string;
  houseRulesParking?: string;
  offers?: Array<{ id: string; categoryId?: string; name: string; price: string }>;
  recommendations?: Array<{ id: string; categoryId: string; name: string }>;
  customCategories?: Array<{
    id: string;
    name: string;
    entries: Array<{ id: string; name: string }>;
  }>;
  events?: Array<{ id: string; name: string; date: string; time: string }>;
  /**
   * Canonical tenant media. Omit this property to preserve all media; when it
   * is supplied, every existing row and stable ID must be retained.
   */
  media?: HostOnboardingMedia[];
  /** Canonical row deletion is explicit; collection omission never deletes. */
  deleteContactIds?: string[];
  deleteOfferIds?: string[];
  deleteEventIds?: string[];
  deleteMediaIds?: string[];
  /** Lossless canonical item projection; only changed stable-ID rows are sent. */
  canonicalItems?: HostOnboardingCanonicalItem[];
  /** Current tenant hero is previewed, but never dropped by an omitted patch. */
  hero?: HostOnboardingDataHero | null;
}

export interface HostOnboardingMedia {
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
}

export interface HostOnboardingCategory {
  id: string;
  name: string;
  order: number;
}

export interface HostOnboardingPhoto {
  id: string;
  fileName: string;
  contentType: string;
  size: number;
  status: "uploading" | "ready" | "submitted";
  previewUrl?: string;
  /** Stable canonical media ID once the upload is attached to the draft. */
  mediaId?: string;
}

export interface HostOnboardingContentSection {
  id: string;
  key: "stay" | "offer";
  title: string;
  order: number;
  categories: Array<{
    id: string;
    key: string;
    label: string;
    order: number;
  }>;
}

export interface HostOnboardingResponse {
  id: string;
  tenantId: string;
  round: number;
  status: "draft" | "submitted";
  data: HostOnboardingData;
  categories: HostOnboardingCategory[];
  contentSections?: HostOnboardingContentSection[];
  photos: HostOnboardingPhoto[];
  updatedAt: string;
  submittedAt: string | null;
  revision: number;
  canonicalRevision: string;
  recommendationProcessing?: HostOnboardingRecommendationProcessing | null;
}

export type RecommendationProcessingPresentation = {
  tone: "pending" | "failed" | "succeeded";
  message: string;
  canRetry: boolean;
};

export function recommendationProcessingPresentation(
  processing: HostOnboardingRecommendationProcessing | null | undefined,
): RecommendationProcessingPresentation | null {
  if (!processing) return null;
  if (processing.status === "pending") {
    return {
      tone: "pending",
      message: "Priporočila so shranjena in čakajo na obdelavo.",
      canRetry: true,
    };
  }
  if (processing.status === "failed") {
    return {
      tone: "failed",
      message: "Priporočila so shranjena; obdelava ni uspela.",
      canRetry: true,
    };
  }
  return {
    tone: "succeeded",
    message: "Priporočila so obdelana.",
    canRetry: false,
  };
}

export function automaticRecommendationRetryDelay(attempt: number): number | null {
  return [1_500, 5_000][attempt] ?? null;
}

/**
 * Deterministic semantic snapshot for draft comparisons. JSON object member
 * order is not data: API responses and three-way merges can construct the same
 * canonical row in different insertion orders.
 */
export function hostOnboardingSnapshot(value: unknown): string {
  return JSON.stringify(value, (_key, current: unknown) => {
    if (
      current === null ||
      typeof current !== "object" ||
      Array.isArray(current)
    ) {
      return current;
    }
    return Object.fromEntries(
      Object.entries(current as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right)),
    );
  });
}

export function canHydrateCanonicalDraft(input: {
  initialized: boolean;
  localSnapshot: string;
  lastSavedSnapshot: string;
  queuedSnapshot: string;
  saveState: "saved" | "dirty" | "saving" | "error" | "conflict";
}): boolean {
  if (!input.initialized) return true;
  return input.localSnapshot === input.lastSavedSnapshot
    && input.queuedSnapshot === ""
    && input.saveState !== "dirty"
    && input.saveState !== "saving"
    && input.saveState !== "conflict";
}

export function preserveCanonicalMediaForWrite(
  data: HostOnboardingData,
  currentServerMedia: HostOnboardingMedia[],
  mediaChanged: boolean,
  removedMediaIds: ReadonlySet<string> = new Set(),
): HostOnboardingData {
  const next = { ...data };
  if (!mediaChanged) {
    delete next.media;
    return next;
  }
  const localMedia = data.media || [];
  const localIds = new Set(localMedia.map((media) => media.id));
  next.media = [
    ...localMedia,
    ...currentServerMedia.filter((media) =>
      !localIds.has(media.id) && !removedMediaIds.has(media.id)
    ),
  ];
  return next;
}

export function updateCanonicalItemText(
  data: HostOnboardingData,
  itemId: string,
  change: { title?: string; body?: string },
): HostOnboardingData {
  const current = (data.canonicalItems || []).find((item) => item.id === itemId);
  if (
    !current ||
    (change.title === undefined || change.title === current.title) &&
    (change.body === undefined || change.body === current.body)
  ) {
    return data;
  }
  return {
    ...data,
    canonicalItems: (data.canonicalItems || []).map((item) =>
      item.id === itemId ? { ...item, ...change } : item
    ),
  };
}

export function canonicalHostRowIds(data: HostOnboardingData) {
  return {
    contacts: new Set(data.contacts?.map((row) => row.id) || []),
    offers: new Set(data.offers?.map((row) => row.id) || []),
    events: new Set(data.events?.map((row) => row.id) || []),
  };
}

export function omitLegacyRichAliasForCanonicalItems(
  data: HostOnboardingData,
): HostOnboardingData {
  const next = { ...data };
  const hasCanonicalHouseItems = next.canonicalItems?.some(
    (item) => item.sectionKey === "stay" && item.categoryKey === "house",
  );
  if (hasCanonicalHouseItems) delete next.houseRulesParking;
  return next;
}

export function persistedHostOnboardingSubmitPayload(
  round: number,
  revision: number,
  canonicalRevision: string,
) {
  return { round, revision, canonicalRevision };
}

export function changedHostOnboardingFields(
  current: HostOnboardingData,
  baseline: HostOnboardingData,
): Partial<HostOnboardingData> {
  const patch: Partial<HostOnboardingData> = {};
  for (const key of Object.keys(current) as Array<keyof HostOnboardingData>) {
    if (key === "canonicalItems") {
      const baselineRows = new Map(
        (baseline.canonicalItems || []).map((row) => [row.id, row]),
      );
      const changedRows = (current.canonicalItems || []).filter(
        (row) => hostOnboardingSnapshot(row) !== hostOnboardingSnapshot(baselineRows.get(row.id)),
      );
      if (changedRows.length) patch.canonicalItems = changedRows;
      continue;
    }
    if (hostOnboardingSnapshot(current[key]) !== hostOnboardingSnapshot(baseline[key])) {
      (patch as Record<string, unknown>)[key] = current[key];
    }
  }
  return patch;
}

export type HostOnboardingFailureReason =
  | "validation_failed"
  | "stale_revision"
  | "session_unavailable"
  | "database_permission_denied"
  | "save_failed"
  | "submit_failed";

export type HostOnboardingRequestError = Error & {
  status?: number;
  currentRevision?: number;
  reasonCode?: string;
  requestId?: string;
};

const customFetch = async (url: string, options?: RequestInit) => {
  const res = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...options?.headers,
    },
    credentials: "include",
  });
  if (!res.ok) {
    let currentRevision: number | undefined;
    let reasonCode: string | undefined;
    let requestId: string | undefined;
    try {
      const errData = await res.json();
      if (typeof errData.currentRevision === "number") currentRevision = errData.currentRevision;
      if (typeof errData.reasonCode === "string") reasonCode = errData.reasonCode;
      if (typeof errData.requestId === "string") requestId = errData.requestId;
    } catch {}
    // Server messages can contain implementation details and are never
    // rendered. Callers map the stable reasonCode whitelist to safe copy.
    const error = new Error("Napaka pri zahtevi") as HostOnboardingRequestError;
    error.status = res.status;
    error.currentRevision = currentRevision;
    error.reasonCode = reasonCode;
    error.requestId = requestId;
    throw error;
  }
  if (res.status === 204) return undefined;
  return res.json();
};

/**
 * Entry media and GPX in the host form write the review package, never the
 * guide. The operator's »Prenesi v vodnik« applies them after review.
 */
export const HOST_PACKAGE_MEDIA_ROUTES: MediaRoutes = {
  upload: (itemId) => `/api/admin/host/onboarding/items/${itemId}/media/upload`,
  media: (mediaId) => `/api/admin/host/onboarding/media/${mediaId}`,
  reorder: "/api/admin/host/onboarding/media/reorder",
};

async function packageGpxRequest(url: string, init: RequestInit) {
  const res = await fetch(url, { ...init, credentials: "include" });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw Object.assign(new Error("Napaka pri zahtevi"), { status: res.status, data });
  }
  return res.status === 204 ? undefined : res.json();
}

export const HOST_PACKAGE_GPX_API: GpxApi = {
  upload: (itemId, { file, activity }) => {
    const body = new FormData();
    body.append("file", file);
    body.append("activity", activity);
    return packageGpxRequest(`/api/admin/host/onboarding/items/${itemId}/gpx`, {
      method: "POST",
      body,
    }) as Promise<GpxRoute>;
  },
  remove: (itemId) =>
    packageGpxRequest(`/api/admin/host/onboarding/items/${itemId}/gpx`, { method: "DELETE" }),
};

export function fetchHostOnboardingSnapshot(): Promise<HostOnboardingResponse> {
  return customFetch("/api/admin/host/onboarding");
}

// Host endpoints

export const getHostOnboardingQueryKey = () => ["host-onboarding"];

export function useGetHostOnboarding(options?: { enabled?: boolean }) {
  return useQuery<HostOnboardingResponse>({
    queryKey: getHostOnboardingQueryKey(),
    queryFn: () => customFetch("/api/admin/host/onboarding"),
    enabled: options?.enabled,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });
}

type HostOnboardingWriteResult = {
  ok: true;
  revision: number;
  updatedAt: string;
  canonicalRevision: string;
  /** Canonical server projection, when returned by the direct-draft endpoint. */
  data?: HostOnboardingData;
  photos?: HostOnboardingPhoto[];
  categories?: HostOnboardingCategory[];
  contentSections?: HostOnboardingContentSection[];
  recommendationProcessing?: HostOnboardingRecommendationProcessing | null;
};

function applyWriteResult(
  current: HostOnboardingResponse | undefined,
  result: HostOnboardingWriteResult,
  submitted: Partial<HostOnboardingData>,
): HostOnboardingResponse | undefined {
  if (!current) return current;
  return {
    ...current,
    data: result.data ?? { ...current.data, ...submitted },
    photos: result.photos ?? current.photos,
    categories: result.categories ?? current.categories,
    contentSections: result.contentSections ?? current.contentSections,
    revision: result.revision,
    canonicalRevision: result.canonicalRevision,
    updatedAt: result.updatedAt,
    recommendationProcessing: "recommendationProcessing" in result
      ? result.recommendationProcessing
      : current.recommendationProcessing,
  };
}

export function usePatchHostOnboarding() {
  const queryClient = useQueryClient();
  return useMutation<HostOnboardingWriteResult, Error, {
    data: Partial<HostOnboardingData>;
    revision: number;
    canonicalRevision: string;
  }>({
    mutationFn: (payload) =>
      customFetch("/api/admin/host/onboarding", {
        method: "PATCH",
        body: JSON.stringify(payload),
      }),
    onSuccess: (result, variables) => {
      queryClient.setQueryData<HostOnboardingResponse>(getHostOnboardingQueryKey(), (current) =>
        applyWriteResult(current, result, variables.data),
      );
    },
  });
}

export function useSaveHostOnboarding() {
  const queryClient = useQueryClient();
  return useMutation<HostOnboardingWriteResult, Error, {
    data: Partial<HostOnboardingData>;
    revision: number;
    canonicalRevision: string;
  }>({
    mutationFn: (payload) =>
      customFetch("/api/admin/host/onboarding/save", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: (result, variables) => {
      queryClient.setQueryData<HostOnboardingResponse>(getHostOnboardingQueryKey(), (current) =>
        applyWriteResult(current, result, variables.data),
      );
    },
  });
}

export function useCreateHostOnboardingCategory() {
  const queryClient = useQueryClient();
  return useMutation<HostOnboardingResponse, Error, {
    sourceId: string;
    sectionKey: "stay" | "offer";
    name: string;
    revision: number;
    canonicalRevision: string;
  }>({
    mutationFn: (payload) =>
      customFetch("/api/admin/host/onboarding/categories", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: (result) => {
      queryClient.setQueryData<HostOnboardingResponse>(getHostOnboardingQueryKey(), result);
      // The canonical category is shared with the admin content and
      // translation views. Mark those reads stale without hydrating the host
      // form from them; dirty host fields remain protected by the onboarding
      // hydration gate.
      void queryClient.invalidateQueries({
        queryKey: getGetTenantQueryKey(result.tenantId),
        exact: true,
      });
      void queryClient.invalidateQueries({
        queryKey: getListTenantTranslationsQueryKey(result.tenantId),
      });
      void queryClient.invalidateQueries({
        queryKey: getGetTranslationOverviewQueryKey(result.tenantId),
        exact: true,
      });
    },
  });
}

export function useSubmitHostOnboarding() {
  const queryClient = useQueryClient();
  return useMutation<{
    ok: true;
    alreadySubmitted: boolean;
    message: string;
    recommendationProcessing?: HostOnboardingRecommendationProcessing | null;
  }, Error, {
    round: number;
    data?: HostOnboardingData;
    revision: number;
    canonicalRevision: string;
  }>({
    mutationFn: (payload) =>
      customFetch("/api/admin/host/onboarding/submit", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: (result, variables) => {
      queryClient.setQueryData<HostOnboardingResponse>(getHostOnboardingQueryKey(), (current) =>
        current ? {
          ...current,
          data: variables.data ?? current.data,
          status: "submitted",
          submittedAt: new Date().toISOString(),
          recommendationProcessing: "recommendationProcessing" in result
            ? result.recommendationProcessing
            : current.recommendationProcessing,
        } : current,
      );
    },
  });
}

export function useRetryHostOnboardingRecommendations() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => retryHostOnboardingRecommendations(),
    onSuccess: (result) => {
      queryClient.setQueryData<HostOnboardingResponse>(
        getHostOnboardingQueryKey(),
        (current) => current ? {
          ...current,
          recommendationProcessing: result.recommendationProcessing,
        } : current,
      );
    },
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: getHostOnboardingQueryKey(),
        exact: true,
      });
    },
  });
}

export function useUploadPhotoUrl() {
  return useMutation({
    mutationFn: (payload: { fileName: string; contentType: string; size: number }) =>
      customFetch("/api/admin/host/onboarding/photos/upload-url", {
        method: "POST",
        body: JSON.stringify(payload),
      }) as Promise<{ uploadUrl: string; objectPath: string; photoId: string }>,
  });
}

export function useCompletePhoto() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (photoId: string) =>
      customFetch(`/api/admin/host/onboarding/photos/${photoId}/complete`, { method: "POST" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: getHostOnboardingQueryKey() });
    },
  });
}

export function useDeletePhoto() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (photoId: string) =>
      customFetch(`/api/admin/host/onboarding/photos/${photoId}`, { method: "DELETE" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: getHostOnboardingQueryKey() });
    },
  });
}

// Owner endpoints

export const getOwnerOnboardingQueryKey = (tenantId: string) => ["owner-onboarding", tenantId];

export interface OwnerTargetReview {
  target: string;
  hostValue: unknown;
  operatorValue: unknown;
  resolution: "filled_blank" | "suggestion" | "unchanged";
  suggestionVisible: boolean;
}
export type OwnerPackageChange = {
  area: "field" | "contacts" | "offers" | "events" | "entry" | "media" | "gpx" | "category" | "photos";
  label: string;
  guide: unknown;
  package: unknown;
  guideChangedMeanwhile: boolean;
};
export type OwnerOnboardingPackage = {
  transfer: { appliedAt: string; result: Record<string, unknown> } | null;
  superseded: boolean;
  changes: OwnerPackageChange[];
};
export interface OwnerOnboardingRound extends Omit<HostOnboardingResponse, "tenantId" | "categories"> {
  /** null: submitted before review packages existed (already in the guide). */
  package: OwnerOnboardingPackage | null;
  targetReview: OwnerTargetReview[];
  recommendations: Array<{ categoryKey: string; name: string; itemId: string | null; existingArchived?: boolean; materializationStatus: "created" | "created_without_coordinates" | "matched_existing" | null }>;
  customCategories: Array<{
    id: string;
    name: string;
    hostCreated: true;
    provenance: string;
    categoryId: string | null;
    entries: Array<{ id: string; name: string; itemId: string | null; existingArchived?: boolean; materializationStatus: "created" | "created_without_coordinates" | "matched_existing" | null }>;
  }>;
  events: Array<{ id: string; name: string; date: string; time: string; status: "pending" }>;
  notification: {
    status: "pending" | "sending" | "sent" | "failed";
    recipient: string;
    providerMessageId: string | null;
    error: string | null;
    attemptedAt: string | null;
  };
  createdAt: string;
}
export function useGetOwnerOnboarding(tenantId: string, options?: { enabled?: boolean }) {
  return useQuery<{ tenantId: string; tenantName: string; rounds: OwnerOnboardingRound[] }>({
    queryKey: getOwnerOnboardingQueryKey(tenantId),
    queryFn: () => customFetch(`/api/admin/tenants/${tenantId}/host/onboarding`),
    enabled: options?.enabled,
  });
}

export function useOpenOnboarding(tenantId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      customFetch(`/api/admin/tenants/${tenantId}/host/onboarding/open`, { method: "POST", body: "{}" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: getOwnerOnboardingQueryKey(tenantId) });
    },
  });
}

export function useReopenOnboarding(tenantId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (idempotencyKey: string) =>
      customFetch(`/api/admin/tenants/${tenantId}/host/onboarding/reopen`, {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
        body: "{}"
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: getOwnerOnboardingQueryKey(tenantId) });
    },
  });
}

export type TransferOnboardingError = Error & { missing?: string[] };

/** Operator-only: applies a submitted host package to the guide draft. */
export function useTransferOnboarding(tenantId: string) {
  const queryClient = useQueryClient();
  return useMutation<unknown, TransferOnboardingError, string>({
    mutationFn: async (roundId) => {
      const res = await fetch(`/api/admin/tenants/${tenantId}/host/onboarding/${roundId}/transfer`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = await res.json().catch(() => null) as { message?: string; missing?: string[] } | null;
      if (!res.ok) {
        // Operator-facing copy is server-authored Slovenian without internals.
        throw Object.assign(new Error(data?.message || "Prenos v vodnik ni uspel."), {
          missing: Array.isArray(data?.missing) ? data!.missing : undefined,
        });
      }
      return data;
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: getOwnerOnboardingQueryKey(tenantId) });
      queryClient.invalidateQueries({ queryKey: getGetTenantQueryKey(tenantId) });
    },
  });
}
