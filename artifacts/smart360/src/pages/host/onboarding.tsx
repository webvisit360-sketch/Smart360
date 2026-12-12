import { Fragment, useContext, useEffect, useLayoutEffect, useRef, useState, useCallback } from "react";
import { GpxRouteEditor } from "@/components/admin/gpx-route-editor";
import type { GpxRoute } from "@/lib/gpx-route";
import { useLocation } from "wouter";
import { AlertTriangle, ArrowLeft, Loader2, Trash2, CheckCircle2, UploadCloud, X, LogOut, MapPin, Plus } from "lucide-react";
import { ScrollToTop } from "@/components/host/scroll-to-top";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetHostOnboarding,
  useCreateHostOnboardingCategory,
  usePatchHostOnboarding,
  useSaveHostOnboarding,
  useSubmitHostOnboarding,
  HostOnboardingData,
  useUploadPhotoUrl,
  useCompletePhoto,
  useDeletePhoto,
  canHydrateCanonicalDraft,
  changedHostOnboardingFields,
  preserveCanonicalMediaForWrite,
  omitLegacyRichAliasForCanonicalItems,
  persistedHostOnboardingSubmitPayload,
  updateCanonicalItemText,
  canonicalHostRowIds,
  useRetryHostOnboardingRecommendations,
  recommendationProcessingPresentation,
  automaticRecommendationRetryDelay,
  hostOnboardingSnapshot,
  HostFormTenantContext,
  getHostOnboardingQueryKey,
  useHostFormApi,
  useHostFormBase,
} from "@/hooks/use-host-onboarding";
import { useHostSession } from "@/hooks/use-host-session";
import { RichTextEditor } from "@/components/admin/rich-text-editor";
import { EmptyCategoryRow } from "@/components/admin/empty-category-row";
import {
  ItemMediaEditor,
  type ItemMediaEditorHandle,
} from "@/components/admin/item-media-editor";
import { entryNamePlaceholder } from "@/lib/entry-name-placeholder";
import {
  rebaseHostOnboardingDraft,
  recoveryStorageKey,
  resolveDraftConflict,
  restoreHostDraftRecovery,
  safeRecoveryData,
  hostDraftRetryDelay,
  type DraftConflict,
  type HostDraftRecovery,
  autosaveRenderFrame,
  acknowledgeHostDraftWrite,
} from "@/lib/host-onboarding-draft-rebase";

const generateId = () => crypto.randomUUID();
type SaveState = "saved" | "dirty" | "saving" | "error" | "conflict";
type TransientRecommendation = { id: string; name: string };
type TransientOffer = { id: string; name: string; price: string };
type CanonicalItem = NonNullable<HostOnboardingData["canonicalItems"]>[number];
type NormalizedHostOnboardingData = HostOnboardingData & Required<Pick<
  HostOnboardingData,
  "contacts" | "offers" | "recommendations" | "customCategories" | "events"
>>;

function usePendingInputFocus() {
  const pendingKey = useRef<string | null>(null);
  const inputs = useRef(new Map<string, HTMLInputElement>());

  const registerInput = useCallback((key: string, input: HTMLInputElement | null) => {
    if (!input) {
      inputs.current.delete(key);
      return;
    }
    inputs.current.set(key, input);
    if (pendingKey.current === key) {
      input.focus();
      pendingKey.current = null;
    }
  }, []);

  const focusInput = useCallback((key: string) => {
    pendingKey.current = key;
    const input = inputs.current.get(key);
    if (input) {
      input.focus();
      pendingKey.current = null;
    }
  }, []);

  useLayoutEffect(() => {
    if (!pendingKey.current) return;
    const input = inputs.current.get(pendingKey.current);
    if (input) {
      input.focus();
      pendingKey.current = null;
    }
  });

  return { registerInput, focusInput };
}

export function normalizeCanonicalSaveBaseline(
  data: HostOnboardingData,
): NormalizedHostOnboardingData {
  return {
    ...data,
    contacts: data.contacts?.filter((row) => row.name.trim() || row.phone.trim()) || [],
    offers: data.offers?.filter((row) => row.name.trim() || row.price.trim()) || [],
    recommendations: data.recommendations?.filter((row) => row.name.trim()) || [],
    customCategories: (data.customCategories || []).map((category) => ({
      ...category,
      entries: (category.entries || []).filter((entry) => entry.name.trim()),
    })),
    events: data.events?.filter((row) =>
      row.name.trim() || row.date.trim() || row.time.trim() || row.description?.trim()
    ) || [],
    canonicalItems: data.canonicalItems?.filter((row) =>
      !row.id.startsWith("new-") ||
      row.title.trim().length > 0 ||
      hasMeaningfulRichText(row.body)
    ),
  };
}

export function shouldReuseQueuedHostSave(
  snapshot: string,
  queuedSnapshot: string,
  explicit: boolean,
): boolean {
  // Autosave deduplicates identical work while it is queued. A user-directed
  // retry must not inherit a rejected activeOperation merely because its
  // snapshot is still present until the failed promise's finally callback.
  return !explicit && snapshot === queuedSnapshot;
}

export function hostDraftFailureMessage(reason: unknown): string {
  const details = hostFailureDetails(reason);
  const status = details.status;
  const mapped: Partial<Record<HostFailureReasonCode, string>> = {
    validation_failed: "Osnutka ni mogoče shraniti, ker nekateri podatki niso veljavni.",
    stale_revision: "Osnutek se je medtem spremenil. Osvežili smo podatke; preverite označena polja.",
    session_unavailable: "Seja je potekla. Znova se prijavite in poskusite še enkrat.",
    database_permission_denied: "Strežnik nima dovoljenja za shranjevanje osnutka. Podpora lahko napako preveri z referenco.",
    save_failed: "Strežnik osnutka trenutno ne more shraniti. Poskusite znova čez nekaj trenutkov.",
    submit_failed: "Osnutka trenutno ni mogoče shraniti. Poskusite znova.",
  };
  if (details.reasonCode && mapped[details.reasonCode]) {
    return withSafeRequestReference(mapped[details.reasonCode]!, details.requestId);
  }
  if (status === 401 || status === 403) {
    return withSafeRequestReference(
      "Seja je potekla. Znova se prijavite in poskusite še enkrat.",
      details.requestId,
    );
  }
  if (status === 409) {
    return withSafeRequestReference(
      "Osnutek se je medtem spremenil. Osvežili smo podatke; preverite označena polja.",
      details.requestId,
    );
  }
  if (typeof status === "number" && status >= 500) {
    return withSafeRequestReference(
      "Strežnik osnutka trenutno ne more shraniti. Poskusite znova čez nekaj trenutkov.",
      details.requestId,
    );
  }
  return withSafeRequestReference(
    "Osnutka ni bilo mogoče shraniti. Preverite povezavo in poskusite znova.",
    details.requestId,
  );
}

export function hostSubmitFailureMessage(reason: unknown): string {
  const details = hostFailureDetails(reason);
  const status = details.status;
  const mapped: Partial<Record<HostFailureReasonCode, string>> = {
    validation_failed: "Osnutek je shranjen, vendar nekateri podatki za oddajo niso veljavni.",
    stale_revision: "Osnutek je shranjen, vendar se je medtem spremenil. Pred ponovno oddajo ga bomo osvežili.",
    session_unavailable: "Osnutek je shranjen, seja pa je potekla. Znova se prijavite pred oddajo.",
    database_permission_denied: "Osnutek je shranjen, strežnik pa nima dovoljenja za oddajo. Podpora lahko napako preveri z referenco.",
    save_failed: "Osnutka pred oddajo ni bilo mogoče potrditi. Poskusite znova.",
    submit_failed: "Osnutek je shranjen, oddaja pa trenutno ni uspela. Poskusite znova.",
  };
  if (details.reasonCode === "validation_failed" && details.fieldLabels.length) {
    return withSafeRequestReference(
      `Osnutek je shranjen. Za oddajo izpolnite oziroma popravite: ${details.fieldLabels.join(", ")}.`,
      details.requestId,
    );
  }
  if (details.reasonCode && mapped[details.reasonCode]) {
    return withSafeRequestReference(mapped[details.reasonCode]!, details.requestId);
  }
  if (status === 400) {
    return withSafeRequestReference(
      "Osnutek je shranjen, vendar oddaja ni bila sprejeta. Preverite podatke in poskusite znova.",
      details.requestId,
    );
  }
  if (status === 401 || status === 403) {
    return withSafeRequestReference(
      "Osnutek je shranjen, seja pa je potekla. Znova se prijavite pred oddajo.",
      details.requestId,
    );
  }
  return withSafeRequestReference(
    "Osnutek je shranjen, oddaja pa ni uspela. Poskusite znova.",
    details.requestId,
  );
}

type HostFailureReasonCode =
  | "validation_failed"
  | "stale_revision"
  | "session_unavailable"
  | "database_permission_denied"
  | "save_failed"
  | "submit_failed";

const HOST_FAILURE_REASON_CODES = new Set<HostFailureReasonCode>([
  "validation_failed",
  "stale_revision",
  "session_unavailable",
  "database_permission_denied",
  "save_failed",
  "submit_failed",
]);

/** Form labels for the server's invalid-field paths (whitelist; unknown paths are never shown). */
const HOST_FIELD_LABELS: Record<string, string> = {
  "data.accommodationName": "Ime nastanitve",
  "data.address": "Naslov",
  "data.guestPhone": "Telefon za goste",
  "data.guestEmail": "E-pošta za goste",
  "data.website": "Spletna stran",
  "data.checkInFrom": "Prijava od",
  "data.checkOutUntil": "Odjava do",
  "data.contacts": "Kontakt z imenom in telefonom",
};

function hostFailureDetails(reason: unknown): {
  status?: number;
  reasonCode?: HostFailureReasonCode;
  requestId?: string;
  fieldLabels: string[];
} {
  if (typeof reason !== "object" || reason === null) return { fieldLabels: [] };
  const candidate = reason as {
    status?: unknown;
    reasonCode?: unknown;
    requestId?: unknown;
    invalidFields?: unknown;
  };
  const fields = Array.isArray(candidate.invalidFields) ? candidate.invalidFields : [];
  return {
    fieldLabels: [...new Set(fields.flatMap((field) =>
      typeof field === "string" && HOST_FIELD_LABELS[field] ? [HOST_FIELD_LABELS[field]] : []))],
    status: typeof candidate.status === "number" ? candidate.status : undefined,
    reasonCode: typeof candidate.reasonCode === "string"
      && HOST_FAILURE_REASON_CODES.has(candidate.reasonCode as HostFailureReasonCode)
      ? candidate.reasonCode as HostFailureReasonCode
      : undefined,
    requestId: typeof candidate.requestId === "string"
      && /^[A-Za-z0-9_-]{1,64}$/.test(candidate.requestId)
      ? candidate.requestId
      : undefined,
  };
}

function withSafeRequestReference(message: string, requestId?: string): string {
  return requestId ? `${message} Referenca: ${requestId}` : message;
}

export function hostFailureRecoveryAction(input: {
  hasUnsavedDraftFailure: boolean;
  hasSubmitFailure: boolean;
}): "save" | "submit" | "none" {
  if (input.hasUnsavedDraftFailure) return "save";
  if (input.hasSubmitFailure) return "submit";
  return "none";
}

export function hasMeaningfulRichText(value: string): boolean {
  return value
    .replace(/<br\s*\/?>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;|&#160;/gi, " ")
    .trim().length > 0;
}

export function shouldAppendStayEntry(item: Pick<CanonicalItem, "title" | "body">): boolean {
  return item.title.trim().length > 0 || hasMeaningfulRichText(item.body);
}

function newStayItem(
  category: { id: string; key: string },
  id = `new-${crypto.randomUUID()}`,
): CanonicalItem {
  return {
    id,
    categoryId: category.id,
    categoryKey: category.key,
    sectionKey: "stay",
    title: "",
    body: "",
    price: "",
    priceUnit: "",
    phone: "",
    website: "",
    mapQuery: "",
    difficulty: "",
    duration: "",
    distance: "",
    noteType: "",
    noteText: "",
    bullets: [],
    tint: "",
    frame: "",
    isVisible: true,
    orderEnabled: false,
    soldOut: false,
    producerName: "",
    producerNote: "",
  };
}

export function reconcileCreatedCanonicalRows(input: {
  local: HostOnboardingData;
  canonical: HostOnboardingData;
  baseline: HostOnboardingData;
  submitted: Partial<HostOnboardingData>;
}): HostOnboardingData {
  const canonicalItems = [...(input.local.canonicalItems || [])];
  const offers = [...(input.local.offers || [])];
  const baselineCanonicalIds = new Set((input.baseline.canonicalItems || []).map((row) => row.id));
  const baselineOfferIds = new Set((input.baseline.offers || []).map((row) => row.id));
  const claimedCanonicalIds = new Set<string>();

  for (const submitted of input.submitted.canonicalItems || []) {
    if (!submitted.id.startsWith("new-")) continue;
    const created = input.canonical.canonicalItems?.find((row) =>
      !baselineCanonicalIds.has(row.id) &&
      !claimedCanonicalIds.has(row.id) &&
      row.categoryId === submitted.categoryId &&
      (!submitted.title || row.title === submitted.title) &&
      row.body === submitted.body
    );
    if (!created) continue;
    claimedCanonicalIds.add(created.id);
    const localIndex = canonicalItems.findIndex((row) => row.id === submitted.id);
    if (localIndex >= 0) {
      canonicalItems[localIndex] = {
        ...created,
        ...canonicalItems[localIndex]!,
        id: created.id,
        categoryId: created.categoryId,
        categoryKey: created.categoryKey,
        sectionKey: created.sectionKey,
        title: canonicalItems[localIndex]!.title || created.title,
      };
    }
  }

  for (const submitted of input.submitted.offers || []) {
    if (baselineOfferIds.has(submitted.id)) continue;
    const created = input.canonical.offers?.find((row) =>
      !baselineOfferIds.has(row.id) &&
      row.categoryId === submitted.categoryId &&
      row.name === submitted.name &&
      row.price === submitted.price
    );
    if (!created) continue;
    const localIndex = offers.findIndex((row) => row.id === submitted.id);
    if (localIndex >= 0) {
      offers[localIndex] = { ...created, ...offers[localIndex]!, id: created.id };
    }
  }

  return { ...input.local, canonicalItems, offers };
}

function RecommendationProcessingNotice({
  processing,
  retrying,
  retryError,
  onRetry,
}: {
  processing: import("@workspace/api-client-react").HostOnboardingRecommendationProcessing | null | undefined;
  retrying: boolean;
  retryError: boolean;
  onRetry: () => void;
}) {
  const presentation = recommendationProcessingPresentation(processing);
  if (!presentation) return null;
  const isWarning = presentation.tone !== "succeeded";

  return (
    <div
      role={isWarning ? "status" : undefined}
      aria-live="polite"
      data-testid="recommendation-processing-status"
      data-recommendation-status={presentation.tone}
      className={`w-full rounded-[12px] border p-4 text-left ${
        isWarning
          ? "border-[#E8C477] bg-[#FFF8E8] text-[#6B4A0B]"
          : "border-[#BBD8C7] bg-[#F0F8F3] text-[#157347]"
      }`}
    >
      <div className="flex items-start gap-3">
        {isWarning
          ? <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          : <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />}
        <div className="min-w-0 flex-1">
          <p className="font-bold">{presentation.message}</p>
          {retryError ? (
            <p data-testid="recommendation-retry-network-error" className="mt-1 text-sm">
              Ponovni poskus trenutno ni uspel. Vneseni podatki niso bili spremenjeni.
            </p>
          ) : null}
          {presentation.canRetry ? (
            <button
              type="button"
              data-testid="recommendation-retry-button"
              className="mt-2 inline-flex min-h-10 items-center gap-2 rounded-full border border-current px-4 py-2 text-sm font-bold disabled:opacity-60"
              disabled={retrying}
              onClick={onRetry}
            >
              {retrying ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {retrying ? "Poskušamo znova..." : "Ponovno obdelaj priporočila"}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export default function HostOnboarding() {
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  // Operator mode: the owner edits this tenant's form from admin (no host
  // login). The server serves the same package under owner-only routes.
  const operatorTenantId = useContext(HostFormTenantContext);
  const formApi = useHostFormApi();
  const { data: hostSession, isLoading: hostSessionLoading } = useHostSession();
  const session = operatorTenantId
    ? { authenticated: true, onboardingRequired: true, tenantId: operatorTenantId }
    : hostSession;
  const sessionLoading = operatorTenantId ? false : hostSessionLoading;
  // Back returns one step: to the tenant's »Obrazec za gostitelja« tab, not its overview.
  const operatorTenantPath = operatorTenantId ? `/admin/tenants/${operatorTenantId}?tab=onboarding` : null;
  /** One real step back when the form was opened from the tab; otherwise replace, so Back never returns to the form. */
  const returnToAdmin = (path: string) => {
    if ((window.history.state as { adminReturn?: boolean } | null)?.adminReturn) window.history.back();
    else setLocation(path, { replace: true });
  };

  const { data: onboardingData, isLoading, error, refetch } = useGetHostOnboarding({
    enabled: session?.authenticated && session?.onboardingRequired,
  });

  const patchOnboarding = usePatchHostOnboarding();
  const saveOnboarding = useSaveHostOnboarding();
  const createCategory = useCreateHostOnboardingCategory();
  const submitOnboarding = useSubmitHostOnboarding();
  const retryRecommendations = useRetryHostOnboardingRecommendations();
  
  const [formData, setFormData] = useState<HostOnboardingData>({});
  const initialized = useRef(false);
  const hydratedSource = useRef("");
  const skipAutosaveOnce = useRef(false);
  const lastSaved = useRef<string>("");
  const lastSavedData = useRef<HostOnboardingData>({});
  const latestData = useRef<HostOnboardingData>({});
  const latestPayload = useRef<HostOnboardingData>({});
  const revision = useRef(0);
  const canonicalRevision = useRef("");
  const queue = useRef<Promise<void>>(Promise.resolve());
  const activeOperation = useRef<Promise<void>>(Promise.resolve());
  const conflictBlocked = useRef(false);
  const conflictRemote = useRef<HostOnboardingData | null>(null);
  const mediaDirty = useRef(false);
  const removedMediaIds = useRef(new Set<string>());
  const canonicalRowIds = useRef({
    contacts: new Set<string>(),
    offers: new Set<string>(),
    events: new Set<string>(),
  });
  const queuedSnapshot = useRef("");
  const patchTimeout = useRef<number | null>(null);
  const mounted = useRef(true);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [saveError, setSaveError] = useState("");
  const [manualRetrying, setManualRetrying] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [submitRetrying, setSubmitRetrying] = useState(false);
  const [firstFailureAt, setFirstFailureAt] = useState<string | null>(null);
  const [recoveryUnavailable, setRecoveryUnavailable] = useState(false);
  const [draftConflicts, setDraftConflicts] = useState<DraftConflict[]>([]);
  const retryTimeout = useRef<number | null>(null);
  const retryAttempt = useRef(0);
  const [uploadsBlocking, setUploadsBlocking] = useState(false);
  const [entryUploadsBlocking, setEntryUploadsBlocking] = useState(false);
  const [submittedMessage, setSubmittedMessage] = useState("");
  const [recommendationRetryError, setRecommendationRetryError] = useState(false);
  const recommendationRetryTimer = useRef<number | null>(null);
  const recommendationRetryRevision = useRef<number | null>(null);
  const recommendationRetryAttempt = useRef(0);
  const footerRef = useRef<HTMLDivElement>(null);
  const [footerHeight, setFooterHeight] = useState(160);

  const [transientRecs, setTransientRecs] = useState<Record<string, TransientRecommendation>>({});
  const [transientEvents, setTransientEvents] = useState({id: generateId(), name: "", date: "", time: ""});
  const [transientContact, setTransientContact] = useState({id: generateId(), name: "", phone: ""});
  const [transientOffers, setTransientOffers] = useState<Record<string, TransientOffer>>({});
  const transientOfferIds = useRef<Record<string, string>>({});
  const [transientSectionCategories, setTransientSectionCategories] = useState({
    stay: { id: generateId(), name: "" },
    offer: { id: generateId(), name: "" },
  });
  const [transientCustomCategory, setTransientCustomCategory] = useState({
    id: generateId(),
    name: "",
  });
  const [transientCustomEntries, setTransientCustomEntries] = useState<Record<string, { id: string; name: string }>>({});
  const [expandedCustomCategoryIds, setExpandedCustomCategoryIds] = useState<Set<string>>(new Set());
  const [loggingOut, setLoggingOut] = useState(false);
  const { registerInput, focusInput } = usePendingInputFocus();
  const entryMediaRefs = useRef(new Map<string, ItemMediaEditorHandle>());
  const entryRenderKeys = useRef(new Map<string, string>());
  const entryPendingCounts = useRef(new Map<string, number>());

  const recoveryKey = onboardingData && session?.tenantId
    ? recoveryStorageKey(operatorTenantId ? `operator:${session.tenantId}` : session.tenantId, onboardingData.round)
    : null;
  const reportRecoveryFailure = useCallback(() => {
    setRecoveryUnavailable(true);
    setFirstFailureAt((current) => current || new Date().toISOString());
    setSaveError("Lokalna obnovitev ni na voljo. Ne osvežite strani.");
  }, []);

  const retryRecommendationsNow = useCallback(async () => {
    setRecommendationRetryError(false);
    try {
      await retryRecommendations.mutateAsync();
    } catch {
      // Recommendation processing is deliberately independent of the ordinary
      // draft save state. A transport failure must never mark saved input dirty.
      if (mounted.current) setRecommendationRetryError(true);
    }
  }, [retryRecommendations.mutateAsync]);

  useEffect(() => {
    const processing = onboardingData?.recommendationProcessing;
    if (!processing || processing.status === "succeeded") {
      recommendationRetryRevision.current = null;
      recommendationRetryAttempt.current = 0;
      setRecommendationRetryError(false);
      return;
    }
    if (recommendationRetryRevision.current !== processing.revision) {
      recommendationRetryRevision.current = processing.revision;
      recommendationRetryAttempt.current = 0;
    }
    if (retryRecommendations.isPending) return;
    const delay = automaticRecommendationRetryDelay(recommendationRetryAttempt.current);
    if (delay === null) return;
    recommendationRetryTimer.current = window.setTimeout(() => {
      recommendationRetryTimer.current = null;
      recommendationRetryAttempt.current += 1;
      void retryRecommendationsNow();
    }, delay);
    return () => {
      if (recommendationRetryTimer.current !== null) {
        window.clearTimeout(recommendationRetryTimer.current);
        recommendationRetryTimer.current = null;
      }
    };
  }, [
    onboardingData?.recommendationProcessing?.revision,
    onboardingData?.recommendationProcessing?.status,
    retryRecommendations.isPending,
    retryRecommendationsNow,
  ]);

  const cleanData = useCallback((data: HostOnboardingData): HostOnboardingData => {
    const finalData = normalizeCanonicalSaveBaseline(data);
    
    // Upload completion owns image persistence. Ordinary form autosaves omit
    // media so a concurrent upload can never be removed by a stale payload.
    return preserveCanonicalMediaForWrite(
      omitLegacyRichAliasForCanonicalItems(finalData),
      onboardingData?.data.media || [],
      mediaDirty.current,
      removedMediaIds.current,
    );
  }, [
    onboardingData?.data.media,
  ]);

  // A fresh open always starts with the current canonical admin draft. Later
  // refetches may refresh a pristine form, but never clobber local or queued
  // edits. The revision remains the compare-and-swap guard for stale writes.
  useEffect(() => {
    if (!onboardingData || onboardingData.status !== "draft") return;
    const source = `${onboardingData.id}:${onboardingData.revision}:${onboardingData.canonicalRevision}`;
    if (source === hydratedSource.current) return;
    const localSnapshot = hostOnboardingSnapshot(latestPayload.current);
    if (!canHydrateCanonicalDraft({
      initialized: initialized.current,
      localSnapshot,
      lastSavedSnapshot: lastSaved.current,
      queuedSnapshot: queuedSnapshot.current,
      saveState,
    })) return;

    let canonical = onboardingData.data || {};
    let recoveredBase: HostOnboardingData | null = null;
    let recoveredConflicts: DraftConflict[] = [];
    if (!initialized.current && recoveryKey) {
      try {
        const raw = sessionStorage.getItem(recoveryKey);
        const recovery = raw ? JSON.parse(raw) as HostDraftRecovery : null;
        if (
          recovery &&
          recovery.tenantId === session?.tenantId &&
          recovery.round === onboardingData.round
        ) {
          const restored = restoreHostDraftRecovery(recovery, canonical);
          canonical = restored.data;
          recoveredBase = onboardingData.data || {};
          conflictRemote.current = recoveredBase;
          recoveredConflicts = restored.conflicts;
          setDraftConflicts(recoveredConflicts);
          conflictBlocked.current = recoveredConflicts.length > 0;
          setFirstFailureAt(recovery.firstFailureAt || null);
          const transient = recovery.transient || {};
          if (transient.recs) setTransientRecs(transient.recs as Record<string, TransientRecommendation>);
          if (transient.events) setTransientEvents(transient.events as typeof transientEvents);
          if (transient.contact) setTransientContact(transient.contact as typeof transientContact);
          if (transient.offers) setTransientOffers(transient.offers as Record<string, TransientOffer>);
          if (transient.sectionCategories) {
            setTransientSectionCategories(transient.sectionCategories as typeof transientSectionCategories);
          }
          if (transient.customCategory) {
            setTransientCustomCategory(transient.customCategory as typeof transientCustomCategory);
          }
          if (transient.customEntries) {
            setTransientCustomEntries(transient.customEntries as typeof transientCustomEntries);
          }
        }
      } catch {
        reportRecoveryFailure();
      }
    }
    mediaDirty.current = false;
    removedMediaIds.current.clear();
    canonicalRowIds.current = canonicalHostRowIds(canonical);
    const canonicalPayload = preserveCanonicalMediaForWrite(
      omitLegacyRichAliasForCanonicalItems(canonical),
      canonical.media || [],
      false,
    );
    setFormData(canonical);
    latestData.current = canonical;
    latestPayload.current = canonicalPayload;
    lastSavedData.current = recoveredBase || canonical;
    lastSaved.current = hostOnboardingSnapshot(cleanData(recoveredBase || canonical));
    revision.current = onboardingData.revision;
    canonicalRevision.current = onboardingData.canonicalRevision;
    if (!recoveredConflicts.length) conflictBlocked.current = false;
    hydratedSource.current = source;
    initialized.current = true;
    // All effects from this commit still see the pre-hydration formData
    // render. Consume that stale autosave frame for both fresh and recovered
    // hydration; the setFormData render immediately following this one owns
    // the first real dirty comparison.
    skipAutosaveOnce.current = true;
    setSaveError("");
    setSaveState(recoveredBase ? (recoveredConflicts.length ? "conflict" : "dirty") : "saved");
  }, [onboardingData, saveState, recoveryKey, reportRecoveryFailure]);

  const enqueueSave = useCallback((data: Partial<HostOnboardingData>, explicit = false) => {
    const snapshot = hostOnboardingSnapshot(data);
    if (conflictBlocked.current) return Promise.reject(new Error("Razrešite označena polja v sporu."));
    if (Object.keys(data).length === 0) return queue.current;
    if (shouldReuseQueuedHostSave(snapshot, queuedSnapshot.current, explicit)) {
      return activeOperation.current;
    }
    queuedSnapshot.current = snapshot;
    setSaveState("saving");
    setSaveError("");
    const operation = queue.current.then(async () => {
      // A queued patch is only a wake-up signal. Re-derive its actual payload
      // at execution time, after all preceding writes/rebases have updated the
      // canonical baseline. This prevents a stale full row captured before a
      // 409 rebase from restoring an unrelated remote field.
      let sentLocal = cleanData(latestData.current);
      let submitted = changedHostOnboardingFields(
        sentLocal,
        lastSavedData.current,
      );
      if (Object.keys(submitted).length === 0) {
        queuedSnapshot.current = "";
        if (mounted.current) {
          setSaveState("saved");
          setFirstFailureAt(null);
          retryAttempt.current = 0;
          if (recoveryKey) {
            try {
              sessionStorage.removeItem(recoveryKey);
            } catch {
              // The draft is fully acknowledged, so failed cleanup is not a
              // data-loss risk and must not replace the truthful saved state.
            }
          }
        }
        return;
      }
      let result;
      try {
        result = explicit
          ? await saveOnboarding.mutateAsync({
              data: submitted,
              revision: revision.current,
              canonicalRevision: canonicalRevision.current,
            })
          : await patchOnboarding.mutateAsync({
              data: submitted,
              revision: revision.current,
              canonicalRevision: canonicalRevision.current,
            });
      } catch (reason) {
        const error = reason as Error & { status?: number };
        if (error.status !== 409) throw error;
        const current = await formApi.snapshot();
        const rebased = rebaseHostOnboardingDraft(
          lastSavedData.current,
          latestData.current,
          current.data,
        );
        revision.current = current.revision;
        canonicalRevision.current = current.canonicalRevision;
        hydratedSource.current = `${current.id}:${current.revision}:${current.canonicalRevision}`;
        queryClient.setQueryData(getHostOnboardingQueryKey(formApi.base), current);
        latestData.current = rebased.data;
        latestPayload.current = cleanData(rebased.data);
        sentLocal = latestPayload.current;
        setFormData(rebased.data);
        conflictRemote.current = current.data;
        if (rebased.conflicts.length) {
          setDraftConflicts(rebased.conflicts);
          conflictBlocked.current = true;
          const conflictError = new Error("Ista polja so bila spremenjena tudi drugje.") as Error & { status?: number };
          conflictError.status = 409;
          throw conflictError;
        }
        lastSavedData.current = current.data;
        submitted = changedHostOnboardingFields(latestPayload.current, current.data);
        if (Object.keys(submitted).length === 0) {
          result = {
            ok: true as const,
            revision: current.revision,
            canonicalRevision: current.canonicalRevision,
            updatedAt: current.updatedAt,
            data: current.data,
          };
        } else {
          result = explicit
            ? await saveOnboarding.mutateAsync({
                data: submitted,
                revision: current.revision,
                canonicalRevision: current.canonicalRevision,
              })
            : await patchOnboarding.mutateAsync({
                data: submitted,
                revision: current.revision,
                canonicalRevision: current.canonicalRevision,
              });
        }
      }
      revision.current = result.revision;
      canonicalRevision.current = result.canonicalRevision;
      const canonical = result.data ?? { ...lastSavedData.current, ...submitted };
      if (result.data) {
        const reconciledSent = reconcileCreatedCanonicalRows({
          local: sentLocal,
          canonical,
          baseline: lastSavedData.current,
          submitted,
        });
        let reconciled = reconcileCreatedCanonicalRows({
          local: latestData.current,
          canonical,
          baseline: lastSavedData.current,
          submitted,
        });
        for (const submittedRow of submitted.canonicalItems || []) {
          if (!submittedRow.id.startsWith("new-")) continue;
          const localIndex = latestData.current.canonicalItems?.findIndex((row) => row.id === submittedRow.id) ?? -1;
          const created = localIndex >= 0 ? reconciled.canonicalItems?.[localIndex] : undefined;
          const editor = entryMediaRefs.current.get(submittedRow.id);
          if (created && !created.id.startsWith("new-")) {
            entryRenderKeys.current.set(created.id, submittedRow.id);
          }
          if (created && !created.id.startsWith("new-") && editor?.hasPending()) {
            await editor.uploadAllTo(created.id);
          }
        }
        // Upload processing can take seconds. Re-run ID reconciliation against
        // the newest local projection so typing done in flight is never
        // replaced by the snapshot captured before the upload began.
        reconciled = reconcileCreatedCanonicalRows({
          local: latestData.current,
          canonical,
          baseline: lastSavedData.current,
          submitted,
        });
        const acknowledged = acknowledgeHostDraftWrite(
          reconciledSent,
          reconciled,
          canonical,
        );
        latestData.current = acknowledged;
        latestPayload.current = cleanData(acknowledged);
        setFormData(acknowledged);
      }
      // The accepted canonical response, not the sparse submitted patch, is
      // authoritative for which stable rows require explicit delete markers.
      canonicalRowIds.current = canonicalHostRowIds(canonical);
      lastSavedData.current = canonical;
      const savedPayload = preserveCanonicalMediaForWrite(
        omitLegacyRichAliasForCanonicalItems(normalizeCanonicalSaveBaseline(canonical)),
        onboardingData?.data.media || [],
        mediaDirty.current,
        removedMediaIds.current,
      );
      lastSaved.current = hostOnboardingSnapshot(savedPayload);
      if (mounted.current) {
        const fullySaved = hostOnboardingSnapshot(latestPayload.current) === lastSaved.current;
        setSaveState(fullySaved ? "saved" : "dirty");
        if (fullySaved) {
          setFirstFailureAt(null);
          retryAttempt.current = 0;
          if (retryTimeout.current !== null) window.clearTimeout(retryTimeout.current);
          if (recoveryKey) {
            try {
              sessionStorage.removeItem(recoveryKey);
            } catch {
              // Fully saved; stale session recovery is ignored by revision on
              // the next open and this cleanup failure cannot lose input.
            }
          }
        }
      }
    }).catch((reason: Error & { status?: number }) => {
      if (mounted.current) {
        setSaveError(hostDraftFailureMessage(reason));
        setSaveState(reason.status === 409 ? "conflict" : "error");
      }
      setFirstFailureAt((current) => current || new Date().toISOString());
      throw reason;
    }).finally(() => {
      if (queuedSnapshot.current === snapshot) queuedSnapshot.current = "";
    });
    queue.current = operation.catch(() => undefined);
    activeOperation.current = operation;
    return operation;
  }, [cleanData, onboardingData?.data.media, patchOnboarding, saveOnboarding, queryClient, recoveryKey, draftConflicts.length]);
  const enqueueSaveRef = useRef(enqueueSave);
  enqueueSaveRef.current = enqueueSave;

  const flush = useCallback(async (explicit = false) => {
    if (patchTimeout.current !== null) window.clearTimeout(patchTimeout.current);
    patchTimeout.current = null;
    const data = cleanData(latestData.current);
    await enqueueSave(changedHostOnboardingFields(data, lastSavedData.current), explicit);
    await queue.current;
  }, [cleanData, enqueueSave]);

  const serializeEntryMediaWrite = useCallback(async <T,>(write: () => Promise<T>): Promise<T> => {
    // Persist text first, then append the complete media request + canonical
    // revision refresh to the same queue used by autosave. Any edit arriving
    // during media processing is queued behind the refreshed revision.
    await flush(true);
    const operation = queue.current.then(write);
    queue.current = operation.then(() => undefined, () => undefined);
    return operation;
  }, [flush]);

  const refreshAfterEntryMediaWrite = useCallback(async (failureMessage = "Mediji so shranjeni, osnutka pa ni bilo mogoče osvežiti.") => {
    const response = await fetch(formApi.base, { credentials: "include" });
    if (!response.ok) {
      setSaveError(failureMessage);
      setFirstFailureAt((current) => current || new Date().toISOString());
      setSaveState("error");
      return;
    }
    const current = await response.json() as import("@/hooks/use-host-onboarding").HostOnboardingResponse;
    revision.current = current.revision;
    canonicalRevision.current = current.canonicalRevision;
    hydratedSource.current = `${current.id}:${current.revision}:${current.canonicalRevision}`;
    queryClient.setQueryData(getHostOnboardingQueryKey(formApi.base), current);
    const media = current.data.media || [];
    const next = { ...latestData.current, media };
    latestData.current = next;
    setFormData(next);
    lastSavedData.current = { ...lastSavedData.current, media };
  }, [queryClient, formApi.base]);

  const gpxRefreshFailure = "GPX sled je shranjena, osnutka pa ni bilo mogoče osvežiti. Osvežite stran.";
  // Compact per-entry GPX attachment for rows edited by name only
  // (recommendations, offers, events, custom entries, house texts). Only an
  // entry that already exists as a canonical item can carry a route; unsaved
  // names stay disabled and are never materialized by this control.
  // Reflect a persisted GPX change in local draft state without touching text
  // fields; also patch the saved baseline so autosave never resends it.
  const patchCanonicalGpx = useCallback((itemId: string, route: GpxRoute | null) => {
    const patch = (data: HostOnboardingData): HostOnboardingData => data.canonicalItems
      ? { ...data, canonicalItems: data.canonicalItems.map((item) => item.id === itemId ? { ...item, gpxRoute: route } : item) }
      : data;
    latestData.current = patch(latestData.current);
    lastSavedData.current = patch(lastSavedData.current);
    setFormData((current) => patch(current));
  }, []);
  const afterGpxWrite = useCallback(async (itemId: string, route: GpxRoute | null) => {
    patchCanonicalGpx(itemId, route);
    await refreshAfterEntryMediaWrite(gpxRefreshFailure);
  }, [patchCanonicalGpx, refreshAfterEntryMediaWrite]);
  // Ids already rendered with a GPX control by a dedicated editor row.
  const gpxCoveredIds = new Set<string>();
  const renderEntryGpx = (rowId: string) => {
    const canonical = (formData.canonicalItems || []).find((item) => item.id === rowId);
    gpxCoveredIds.add(rowId);
    return (
      <details className="group -mt-1 mb-1 rounded-[10px] border border-[#E8EBE6] bg-white px-3 py-2 open:pb-3" data-testid={`gpx-entry-${rowId}`}>
        <summary className="cursor-pointer select-none text-[12px] font-[700] uppercase text-[#66716A]">
          GPX sled{canonical?.gpxRoute ? ` · ${canonical.gpxRoute.filename}` : canonical ? "" : " · na voljo po shranitvi vnosa"}
        </summary>
        <div className="mt-2">
          <GpxRouteEditor
            itemId={canonical ? canonical.id : null}
            initialRoute={canonical?.gpxRoute ?? null}
            serializeWrite={serializeEntryMediaWrite}
            onAfterWrite={(route) => canonical ? afterGpxWrite(canonical.id, route) : undefined}
            api={formApi.gpxApi}
          />
        </div>
      </details>
    );
  };

  const setEntryPending = useCallback((itemId: string, count: number) => {
    if (count > 0) entryPendingCounts.current.set(itemId, count);
    else entryPendingCounts.current.delete(itemId);
    setEntryUploadsBlocking(entryPendingCounts.current.size > 0);
  }, []);

  // Update form data and trigger autosave
  const updateData = (updater: (prev: HostOnboardingData) => HostOnboardingData) => {
    // The ref is the save authority. Update it synchronously so an explicit
    // save clicked in the same React batch as the final keystroke cannot see
    // the previous render and incorrectly conclude that there is no patch.
    const next = updater(latestData.current);
    latestData.current = next;
    setFormData(next);
  };

  useEffect(() => {
    if (!initialized.current) return;
    const frame = autosaveRenderFrame(
      latestData.current,
      formData,
      skipAutosaveOnce.current,
    );
    skipAutosaveOnce.current = frame.skipNext;
    if (!frame.shouldProcess) return;
    latestData.current = frame.latest;
    latestPayload.current = cleanData(formData);
    const snapshot = hostOnboardingSnapshot(latestPayload.current);
    if (snapshot === lastSaved.current) {
      setSaveState((state) => state === "dirty" ? "saved" : state);
      return;
    }
    setSaveState((state) => state === "conflict" ? state : "dirty");
    if (patchTimeout.current !== null) window.clearTimeout(patchTimeout.current);
    patchTimeout.current = window.setTimeout(() => {
      const current = cleanData(latestData.current);
      void enqueueSave(changedHostOnboardingFields(current, lastSavedData.current)).catch(() => undefined);
    }, 900);
    return () => {
      if (patchTimeout.current !== null) window.clearTimeout(patchTimeout.current);
    };
  }, [formData, cleanData, enqueueSave]);

  useEffect(() => {
    if (!initialized.current || !recoveryKey) return;
    const local = safeRecoveryData(latestData.current);
    const patch = changedHostOnboardingFields(local, safeRecoveryData(lastSavedData.current));
    const hasTransient = Boolean(
      transientContact.name || transientContact.phone ||
      transientEvents.name || transientEvents.date || transientEvents.time ||
      Object.values(transientOffers).some((row) => row.name || row.price) ||
      Object.values(transientRecs).some((row) => row.name) ||
      transientSectionCategories.stay.name || transientSectionCategories.offer.name ||
      transientCustomCategory.name ||
      Object.values(transientCustomEntries).some((row) => row.name)
    );
    if (Object.keys(patch).length === 0 && !hasTransient && !firstFailureAt) {
      try {
        sessionStorage.removeItem(recoveryKey);
        setRecoveryUnavailable(false);
      } catch {
        reportRecoveryFailure();
      }
      return;
    }
    const recovery: HostDraftRecovery = {
      tenantId: session!.tenantId!,
      round: onboardingData!.round,
      base: safeRecoveryData(lastSavedData.current),
      local,
      firstFailureAt: firstFailureAt || undefined,
      transient: {
        recs: transientRecs,
        events: transientEvents,
        contact: transientContact,
        offers: transientOffers,
        sectionCategories: transientSectionCategories,
        customCategory: transientCustomCategory,
        customEntries: transientCustomEntries,
      },
    };
    try {
      sessionStorage.setItem(recoveryKey, JSON.stringify(recovery));
      setRecoveryUnavailable(false);
    } catch {
      reportRecoveryFailure();
    }
  }, [
    formData, firstFailureAt, recoveryKey, session, onboardingData,
    transientRecs, transientEvents, transientContact, transientOffers,
    transientSectionCategories, transientCustomCategory, transientCustomEntries,
    reportRecoveryFailure,
  ]);

  useEffect(() => {
    if (!recoveryUnavailable) return;
    const protectUnsavedDraft = (event: BeforeUnloadEvent) => {
      if (hostOnboardingSnapshot(latestPayload.current) === lastSaved.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", protectUnsavedDraft);
    return () => window.removeEventListener("beforeunload", protectUnsavedDraft);
  }, [recoveryUnavailable]);

  useEffect(() => {
    if (!firstFailureAt || conflictBlocked.current || saveState === "saving") return;
    if (retryTimeout.current !== null) window.clearTimeout(retryTimeout.current);
    const delay = hostDraftRetryDelay(retryAttempt.current);
    retryTimeout.current = window.setTimeout(() => {
      retryAttempt.current += 1;
      void flush().catch(() => undefined);
    }, delay);
    return () => {
      if (retryTimeout.current !== null) window.clearTimeout(retryTimeout.current);
    };
  }, [firstFailureAt, saveState, flush]);

  useEffect(() => {
    const resume = () => {
      if (firstFailureAt && !conflictBlocked.current) void flush().catch(() => undefined);
    };
    window.addEventListener("online", resume);
    return () => window.removeEventListener("online", resume);
  }, [firstFailureAt, flush]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (patchTimeout.current !== null) window.clearTimeout(patchTimeout.current);
      if (initialized.current && hostOnboardingSnapshot(latestPayload.current) !== lastSaved.current) {
        const patch = changedHostOnboardingFields(latestPayload.current, lastSavedData.current);
        void enqueueSaveRef.current(patch).catch(() => undefined);
      }
    };
  }, []);

  useEffect(() => {
    const footer = footerRef.current;
    if (!footer) return;
    const updateHeight = () => setFooterHeight(Math.ceil(footer.getBoundingClientRect().height));
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(footer);
    return () => observer.disconnect();
  }, [isLoading, sessionLoading, error, submittedMessage]);

  const retryFailedSave = async () => {
    setManualRetrying(true);
    setSaveError("");
    setSaveState("saving");
    try {
      // A manual retry first obtains a current CAS baseline. Rebase the
      // protected local draft onto it rather than repeatedly sending a stale
      // revision. Genuine same-field conflicts still require an explicit host
      // choice; the refresh never chooses either side on the host's behalf.
      const current = await formApi.snapshot();
      const rebased = rebaseHostOnboardingDraft(
        lastSavedData.current,
        latestData.current,
        current.data,
      );
      revision.current = current.revision;
      canonicalRevision.current = current.canonicalRevision;
      hydratedSource.current = `${current.id}:${current.revision}:${current.canonicalRevision}`;
      queryClient.setQueryData(getHostOnboardingQueryKey(formApi.base), current);
      latestData.current = rebased.data;
      latestPayload.current = cleanData(rebased.data);
      setFormData(rebased.data);
      conflictRemote.current = current.data;
      if (rebased.conflicts.length) {
        setDraftConflicts(rebased.conflicts);
        conflictBlocked.current = true;
        setSaveError("Ista polja so bila spremenjena tudi drugje.");
        setSaveState("conflict");
        return;
      }
      conflictBlocked.current = false;
      lastSavedData.current = current.data;
      const pending = changedHostOnboardingFields(
        cleanData(rebased.data),
        current.data,
      );
      if (Object.keys(pending).length === 0) {
        // This includes the production-observed legacy state where PATCH was
        // acknowledged and a later submit 400 incorrectly set the old shared
        // failure flag. GET is the proof that no draft data remains unsaved.
        lastSaved.current = hostOnboardingSnapshot(cleanData(rebased.data));
        setSaveState("saved");
        setFirstFailureAt(null);
        retryAttempt.current = 0;
        if (recoveryKey) {
          try {
            sessionStorage.removeItem(recoveryKey);
          } catch {
            // The server-verified draft is saved; stale recovery cleanup is
            // not allowed to reclassify it as unsaved.
          }
        }
        return;
      }
      await flush(true);
    } catch (reason) {
      setSaveError(hostDraftFailureMessage(reason));
      setSaveState("error");
      setFirstFailureAt((current) => current || new Date().toISOString());
    } finally {
      if (mounted.current) setManualRetrying(false);
    }
  };

  const handleSave = async () => {
    if (manualRetrying) return;
    if (firstFailureAt && draftConflicts.length === 0) {
      await retryFailedSave();
      return;
    }
    try {
      await flush(true);
    } catch {
      // enqueueSave owns the persistent, user-visible error state.
    }
  };

  const handleConflictChoice = (conflict: DraftConflict, choice: "local" | "remote") => {
    const next = resolveDraftConflict(latestData.current, conflict, choice);
    latestData.current = next;
    latestPayload.current = cleanData(next);
    setFormData(next);
    setDraftConflicts((current) => {
      const remaining = current.filter((item) => item.path !== conflict.path);
      if (remaining.length === 0) {
        conflictBlocked.current = false;
        if (conflictRemote.current) lastSavedData.current = conflictRemote.current;
        setSaveState("dirty");
        window.setTimeout(() => void flush().catch(() => undefined), 0);
      }
      return remaining;
    });
  };

  const handleCreateSectionCategory = async (
    sectionKey: "stay" | "offer",
    retried = false,
  ) => {
    const draft = transientSectionCategories[sectionKey];
    if (!draft.name.trim()) {
      focusInput(`section-category:${sectionKey}`);
      return;
    }
    try {
      await flush(true);
      const operation = queue.current.then(async () => {
        const result = await createCategory.mutateAsync({
          sourceId: draft.id,
          sectionKey,
          name: draft.name.trim(),
          revision: revision.current,
          canonicalRevision: canonicalRevision.current,
        });
        // Category creation participates in the same serialized revision
        // authority as autosave and media writes. Do not replace formData
        // here: typing that happened while the request was in flight belongs
        // to the next queued autosave, while the fresh query result exposes
        // the newly-created category immediately.
        revision.current = result.revision;
        canonicalRevision.current = result.canonicalRevision;
        hydratedSource.current = `${result.id}:${result.revision}:${result.canonicalRevision}`;
      });
      queue.current = operation.then(() => undefined, () => undefined);
      activeOperation.current = operation;
      await operation;
      setTransientSectionCategories((current) => ({
        ...current,
        [sectionKey]: { id: generateId(), name: "" },
      }));
      focusInput(`section-category:${sectionKey}`);
    } catch (reason) {
      const error = reason as Error & { status?: number };
      if (error.status === 409 && !retried) {
        try {
          const current = await formApi.snapshot();
          const rebased = rebaseHostOnboardingDraft(
            lastSavedData.current,
            latestData.current,
            current.data,
          );
          revision.current = current.revision;
          canonicalRevision.current = current.canonicalRevision;
          latestData.current = rebased.data;
          latestPayload.current = cleanData(rebased.data);
          setFormData(rebased.data);
          lastSavedData.current = current.data;
          conflictRemote.current = current.data;
          if (!rebased.conflicts.length) {
            await handleCreateSectionCategory(sectionKey, true);
            return;
          }
          setDraftConflicts(rebased.conflicts);
          conflictBlocked.current = true;
        } catch (refreshError) {
          setSaveError(refreshError instanceof Error ? refreshError.message : error.message);
          setSaveState("error");
          setFirstFailureAt((currentFailure) => currentFailure || new Date().toISOString());
          return;
        }
      }
      setSaveError(error.message);
      setSaveState(error.status === 409 ? "conflict" : "error");
      setFirstFailureAt((current) => current || new Date().toISOString());
    }
  };

  const handleSubmit = async (retried = false) => {
    if (uploadsBlocking || entryUploadsBlocking) return;
    const verifyCurrent = Boolean(submitError) && !retried;
    setSubmitError("");
    if (verifyCurrent) {
      setSubmitRetrying(true);
      try {
        // A failed submit is not a failed draft save. Verify the acknowledged
        // draft with GET, preserving/rebasing local input, before retrying the
        // submit endpoint with the current revisions.
        const current = await formApi.snapshot();
        const rebased = rebaseHostOnboardingDraft(
          lastSavedData.current,
          latestData.current,
          current.data,
        );
        revision.current = current.revision;
        canonicalRevision.current = current.canonicalRevision;
        hydratedSource.current = `${current.id}:${current.revision}:${current.canonicalRevision}`;
        queryClient.setQueryData(getHostOnboardingQueryKey(formApi.base), current);
        latestData.current = rebased.data;
        latestPayload.current = cleanData(rebased.data);
        setFormData(rebased.data);
        conflictRemote.current = current.data;
        if (rebased.conflicts.length) {
          setDraftConflicts(rebased.conflicts);
          conflictBlocked.current = true;
          setSaveError("Ista polja so bila spremenjena tudi drugje.");
          setSaveState("conflict");
          if (mounted.current) setSubmitRetrying(false);
          return;
        }
        conflictBlocked.current = false;
        lastSavedData.current = current.data;
      } catch (reason) {
        setSubmitError(hostSubmitFailureMessage(reason));
        if (mounted.current) setSubmitRetrying(false);
        return;
      }
    }

    try {
      await flush();
    } catch {
      // The draft queue owns save/recovery state. Do not mislabel a failed
      // flush as a submission failure.
      if (mounted.current) setSubmitRetrying(false);
      return;
    }

    try {
      const result = await submitOnboarding.mutateAsync(
          persistedHostOnboardingSubmitPayload(
            onboardingData?.round || 1,
            revision.current,
            canonicalRevision.current,
          ),
      );
      setSubmittedMessage(result.message);
    } catch (reason) {
      const submitError = reason as Error & { status?: number };
      if (submitError.status !== 409 || retried) {
        setSubmitError(hostSubmitFailureMessage(submitError));
        return;
      }
      try {
        const current = await formApi.snapshot();
        const rebased = rebaseHostOnboardingDraft(
          lastSavedData.current,
          latestData.current,
          current.data,
        );
        revision.current = current.revision;
        canonicalRevision.current = current.canonicalRevision;
        latestData.current = rebased.data;
        latestPayload.current = cleanData(rebased.data);
        setFormData(rebased.data);
        conflictRemote.current = current.data;
        lastSavedData.current = current.data;
        if (rebased.conflicts.length) {
          setDraftConflicts(rebased.conflicts);
          conflictBlocked.current = true;
          setSaveState("conflict");
          setFirstFailureAt((value) => value || new Date().toISOString());
          return;
        }
        await flush(true);
        await handleSubmit(true);
      } catch (refreshError) {
        setSubmitError(hostSubmitFailureMessage(refreshError));
      }
    } finally {
      if (mounted.current) setSubmitRetrying(false);
    }
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    if (operatorTenantPath) {
      // Operator leaves only after pending edits are saved to the package.
      try {
        await flush(true);
        returnToAdmin(operatorTenantPath);
      } catch (reason) {
        setSaveError(reason instanceof Error ? reason.message : "Shranjevanje ni uspelo.");
        setSaveState("error");
        setLoggingOut(false);
      }
      return;
    }
    try {
      await flush(true);
      const response = await fetch("/api/admin/host/logout", { method: "POST", credentials: "include" });
      if (!response.ok) throw new Error("Odjava ni uspela.");
      if (recoveryKey) {
        try {
          sessionStorage.removeItem(recoveryKey);
        } catch {
          // Logout has succeeded and the in-memory draft is no longer active.
        }
      }
      queryClient.removeQueries({ queryKey: ["host-onboarding"] });
      setLocation("/admin/login");
    } catch (reason) {
      setSaveError(reason instanceof Error ? reason.message : "Odjava ni uspela.");
      setSaveState("error");
      setLoggingOut(false);
    }
  };

  // Redirect logic (host only; operator access is checked by the admin route)
  useEffect(() => {
    if (operatorTenantId) return;
    if (!sessionLoading) {
      if (!session?.authenticated) {
        setLocation("/admin/login");
      } else if (!session.onboardingRequired) {
        setLocation(`/admin/tenants/${session.tenantId}`);
      }
    }
  }, [operatorTenantId, session, sessionLoading, setLocation]);

  if (error) {
    return (
      <div className="min-h-[100dvh] flex flex-col items-center justify-center bg-[#F4F6F2] p-6 text-center">
        <p className="text-[#121A14] font-semibold mb-2">Podatkov obrazca ni bilo mogoče naložiti.</p>
        <p className="text-[#66716A] mb-5 max-w-md">{error.message}</p>
        <button
          type="button"
          onClick={() => void refetch()}
          className="min-h-12 bg-[#157347] text-white px-6 py-3 rounded-full font-bold shadow-sm"
        >
          Poskusi znova
        </button>
      </div>
    );
  }

  if (sessionLoading || (session?.authenticated && session.onboardingRequired && isLoading)) {
    return (
      <div className="min-h-[100dvh] flex items-center justify-center bg-[#F4F6F2]">
        <Loader2 className="h-8 w-8 animate-spin text-[#157347]" />
      </div>
    );
  }

  if (onboardingData?.status === "submitted" || submitOnboarding.isSuccess) {
    return (
      <div className="min-h-[100dvh] flex flex-col items-center justify-center bg-white p-6 text-center" style={{ fontFamily: 'Archivo, sans-serif' }}>
        <CheckCircle2 className="w-16 h-16 text-[#157347] mb-6" />
        <h1 className="text-2xl md:text-3xl font-bold text-[#121A14] mb-4">Hvala!</h1>
        <p className="text-[#3A443C] max-w-md text-lg leading-relaxed">
          {operatorTenantPath
            ? "Obrazec je oddan. Pregledate in prenesete ga v zavihku »Obrazec za gostitelja«; za nove popravke ga tam ponovno odprite."
            : submittedMessage || "Vaš vodnik pripravljamo — obvestili vas bomo, ko bo pripravljen za pregled."}
        </p>
        <div className="mt-6 w-full max-w-md">
          <RecommendationProcessingNotice
            processing={onboardingData?.recommendationProcessing}
            retrying={retryRecommendations.isPending}
            retryError={recommendationRetryError}
            onRetry={() => void retryRecommendationsNow()}
          />
        </div>
        <div className="mt-10">
          <button 
            onClick={() => operatorTenantPath ? returnToAdmin(operatorTenantPath) : window.location.href = "/admin"}
            className="bg-[#F4F6F2] text-[#121A14] border border-[#E8EBE6] px-8 py-4 rounded-full font-bold text-lg"
          >
            Nadaljuj v administracijo
          </button>
        </div>
      </div>
    );
  }

  const isSaving = saveState === "saving";
  const staySection = onboardingData?.contentSections?.find((s) => s.key === "stay");
  const offerSection = onboardingData?.contentSections?.find((s) => s.key === "offer");
  const stayCategories = staySection?.categories || [];
  const offerCategories = offerSection?.categories || [];

  const houseCategory = stayCategories.find(c => c.key === "house");
  const editableRichItems = houseCategory 
    ? (formData.canonicalItems || []).filter((item) => item.categoryId === houseCategory.id)
    : [];

  return (
    <div data-admin-preserve className="host-onboarding-form min-h-[100dvh] bg-white text-[#121A14]" style={{ fontFamily: 'Archivo, sans-serif' }}>
      <header className="px-4 md:px-10 pt-6 pb-6">
        <div className="flex justify-end max-w-[720px] mx-auto mb-4">
          <button 
            onClick={handleLogout}
            disabled={loggingOut || isSaving}
            className="flex items-center gap-2 text-sm font-semibold text-[#66716A] hover:text-[#121A14] transition-colors"
          >
            {loggingOut ? <Loader2 className="w-4 h-4 animate-spin" /> : operatorTenantPath ? <ArrowLeft className="w-4 h-4" /> : <LogOut className="w-4 h-4" />}
            {operatorTenantPath ? "Nazaj v administracijo" : "Odjava"}
          </button>
        </div>
        {operatorTenantPath && (
          <div data-testid="operator-form-notice" className="max-w-[720px] mx-auto mb-6 rounded-[10px] border border-[#E8EBE6] bg-[#F4F6F2] px-4 py-3 text-[14px] leading-relaxed text-[#121A14]">
            <b>Urejate kot Smart360.</b> Vnosi se shranijo v gostiteljev obrazec, ne v vodnik. V vodnik jih prenesete v zavihku »Obrazec za gostitelja«.
          </div>
        )}
        <div className="flex flex-col items-start max-w-[720px] mx-auto">
          <div data-testid="host-onboarding-brand" className="mb-[48px] flex items-center gap-[12px]">
            <img src={`${import.meta.env.BASE_URL}brand/smart360-znak-40.png?v=faceted-1`} alt="" className="h-[46px] w-[46px] object-contain" />
            <span className="font-[800] text-[24px] text-[#121A14] tracking-[0.02em]">SMART360</span>
          </div>
          <h1 className="text-[30px] font-[800] text-[#121A14] leading-tight">
            Dobrodošli, {onboardingData?.data.accommodationName || "gostitelj"}
          </h1>
          <p className="mt-4 text-[#66716A] text-[16px] max-w-xl leading-relaxed">
            Vpišite podatke o svoji nastanitvi — vse ostalo uredimo mi. Vnos lahko kadar koli prekinete, osnutek se shrani sam.
          </p>
        </div>
      </header>

      <main
        className="px-4 md:px-8 max-w-[784px] mx-auto space-y-8"
        style={{ paddingBottom: `calc(${footerHeight}px + 1.5rem)` }}
      >
        <RecommendationProcessingNotice
          processing={onboardingData?.recommendationProcessing}
          retrying={retryRecommendations.isPending}
          retryError={recommendationRetryError}
          onRetry={() => void retryRecommendationsNow()}
        />
        
        {/* SECTION 1 */}
        <section className="bg-[#F4F6F2] border border-[#E8EBE6] rounded-[16px] p-5 md:p-8 shadow-sm">
          <div className="flex items-center gap-4 mb-6">
            <div className="w-10 h-10 rounded-full bg-[#157347] text-white flex items-center justify-center font-bold text-lg shrink-0">1</div>
            <h2 className="text-xl font-bold">Osnovni podatki</h2>
          </div>
          
          <div className="space-y-5">
            <div>
              <label htmlFor="accommodationName" className="block text-[13px] font-[700] text-[#66716A] uppercase mb-1.5">Naziv nastanitve (kot naj ga vidijo gostje)</label>
              <input 
                id="accommodationName"
                type="text" 
                value={formData.accommodationName || ""}
                onChange={(e) => updateData(d => ({ ...d, accommodationName: e.target.value }))}
                className="w-full bg-white border border-[#E8EBE6] rounded-[10px] px-4 py-3 text-[16px] outline-none focus:border-[#157347] focus:ring-1 focus:ring-[#157347] transition-all"
              />
            </div>
            
            <div>
              <label htmlFor="address" className="block text-[13px] font-[700] text-[#66716A] uppercase mb-1.5">Naslov nastanitve</label>
              <input 
                id="address"
                type="text" 
                value={formData.address || ""}
                onChange={(e) => updateData(d => ({ ...d, address: e.target.value }))}
                className="w-full bg-white border border-[#E8EBE6] rounded-[10px] px-4 py-3 text-[16px] outline-none focus:border-[#157347] transition-all"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <label htmlFor="guestPhone" className="block text-[13px] font-[700] text-[#66716A] uppercase mb-1.5">Telefon za goste</label>
                <input 
                  id="guestPhone"
                  type="text" 
                  value={formData.guestPhone || ""}
                  onChange={(e) => updateData(d => ({ ...d, guestPhone: e.target.value }))}
                  className="w-full bg-white border border-[#E8EBE6] rounded-[10px] px-4 py-3 text-[16px] outline-none focus:border-[#157347] transition-all"
                />
              </div>
              <div>
                <label htmlFor="guestEmail" className="block text-[13px] font-[700] text-[#66716A] uppercase mb-1.5">E-pošta za goste</label>
                <input 
                  id="guestEmail"
                  type="email" 
                  value={formData.guestEmail || ""}
                  onChange={(e) => updateData(d => ({ ...d, guestEmail: e.target.value }))}
                  className="w-full bg-white border border-[#E8EBE6] rounded-[10px] px-4 py-3 text-[16px] outline-none focus:border-[#157347] transition-all"
                />
              </div>
            </div>

            <div>
              <label htmlFor="website" className="block text-[13px] font-[700] text-[#66716A] uppercase mb-1.5">Spletna stran (neobvezno)</label>
              <input 
                id="website"
                type="url" 
                value={formData.website || ""}
                onChange={(e) => updateData(d => ({ ...d, website: e.target.value }))}
                className="w-full bg-white border border-[#E8EBE6] rounded-[10px] px-4 py-3 text-[16px] outline-none focus:border-[#157347] transition-all"
                placeholder="https://"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div>
                <label htmlFor="checkInFrom" className="block text-[13px] font-[700] text-[#66716A] uppercase mb-1.5">Prijava od</label>
                <input 
                  id="checkInFrom"
                  type="time" 
                  value={formData.checkInFrom || ""}
                  onChange={(e) => updateData(d => ({ ...d, checkInFrom: e.target.value }))}
                  className="w-full bg-white border border-[#E8EBE6] rounded-[10px] px-4 py-3 text-[16px] outline-none focus:border-[#157347] transition-all"
                />
              </div>
              <div>
                <label htmlFor="checkOutUntil" className="block text-[13px] font-[700] text-[#66716A] uppercase mb-1.5">Odjava do</label>
                <input 
                  id="checkOutUntil"
                  type="time" 
                  value={formData.checkOutUntil || ""}
                  onChange={(e) => updateData(d => ({ ...d, checkOutUntil: e.target.value }))}
                  className="w-full bg-white border border-[#E8EBE6] rounded-[10px] px-4 py-3 text-[16px] outline-none focus:border-[#157347] transition-all"
                />
              </div>
            </div>

            <div className="pt-4 border-t border-[#E8EBE6]">
              <h3 className="text-[16px] font-bold mb-4">Kontaktne osebe za goste</h3>
              <div className="space-y-3">
                {(formData.contacts || []).map((contact, i) => (
                  <div key={contact.id} className="flex flex-col md:flex-row gap-3">
                    <input 
                      aria-label={`Ime kontaktne osebe ${i + 1}`}
                      type="text" 
                      placeholder="Ime in priimek"
                      value={contact.name}
                      onChange={(e) => updateData(d => {
                        const newContacts = [...(d.contacts || [])];
                        newContacts[i] = { ...contact, name: e.target.value };
                        return { ...d, contacts: newContacts };
                      })}
                      className="min-w-0 flex-1 bg-white border border-[#E8EBE6] rounded-[10px] px-4 py-3 text-[16px] outline-none focus:border-[#157347] transition-all"
                    />
                    <div className="flex min-w-0 gap-2">
                      <input 
                        aria-label={`Telefon kontaktne osebe ${i + 1}`}
                        type="text" 
                        placeholder="Telefon"
                        value={contact.phone}
                        onChange={(e) => updateData(d => {
                          const newContacts = [...(d.contacts || [])];
                          newContacts[i] = { ...contact, phone: e.target.value };
                          return { ...d, contacts: newContacts };
                        })}
                        className="min-w-0 flex-1 md:w-48 bg-white border border-[#E8EBE6] rounded-[10px] px-4 py-3 text-[16px] outline-none focus:border-[#157347] transition-all"
                      />
                      <button 
                        onClick={() => updateData(d => ({
                          ...d,
                          contacts: d.contacts?.filter(c => c.id !== contact.id),
                          deleteContactIds: canonicalRowIds.current.contacts.has(contact.id)
                            ? [...new Set([...(d.deleteContactIds || []), contact.id])]
                            : d.deleteContactIds,
                        }))}
                        className="w-12 flex items-center justify-center text-[#9AA39D] hover:text-[#DD9A2B] active:text-[#DD9A2B] transition-colors"
                        aria-label="Odstrani"
                      >
                        <X className="w-[18px] h-[18px]" strokeWidth={2.5} />
                      </button>
                    </div>
                  </div>
                ))}
                <div className="flex flex-col md:flex-row gap-3">
                  <input 
                    ref={(input) => registerInput("contact", input)}
                    aria-label="Ime nove kontaktne osebe"
                    type="text" 
                    placeholder="Ime in priimek"
                    value={transientContact.name}
                    onChange={(e) => setTransientContact(prev => ({ ...prev, name: e.target.value }))}
                    className="min-w-0 flex-1 bg-white border border-[#E8EBE6] rounded-[10px] px-4 py-3 text-[16px] outline-none focus:border-[#157347] transition-all"
                  />
                  <div className="flex min-w-0 gap-2">
                    <input 
                      aria-label="Telefon nove kontaktne osebe"
                      type="text" 
                      placeholder="Telefon"
                      value={transientContact.phone}
                      onChange={(e) => setTransientContact(prev => ({ ...prev, phone: e.target.value }))}
                      className="min-w-0 flex-1 md:w-48 bg-white border border-[#E8EBE6] rounded-[10px] px-4 py-3 text-[16px] outline-none focus:border-[#157347] transition-all"
                    />
                    <div className="w-12"></div>
                  </div>
                </div>
              </div>
              <button 
                type="button"
                aria-label="Dodaj kontaktno osebo"
                onClick={() => {
                  if (transientContact.name.trim() || transientContact.phone.trim()) {
                     updateData(d => ({ ...d, contacts: [...(d.contacts || []), { id: transientContact.id, name: transientContact.name, phone: transientContact.phone }] }));
                     setTransientContact({ id: generateId(), name: "", phone: "" });
                  }
                  focusInput("contact");
                }}
                className="mt-4 flex items-center gap-2 text-[#157347] font-bold py-2 px-1 hover:opacity-80 transition-opacity"
              >
                <span aria-hidden="true">+ Dodaj …</span>
              </button>
            </div>
          </div>
        </section>


        {/* SECTION 2 */}
        <section className="bg-[#F4F6F2] border border-[#E8EBE6] rounded-[16px] p-5 md:p-8 shadow-sm">
          <div className="flex items-center gap-4 mb-6">
            <div className="w-10 h-10 rounded-full bg-[#157347] text-white flex items-center justify-center font-bold text-lg shrink-0">2</div>
            <h2 className="text-xl font-bold">Wi-Fi</h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label htmlFor="wifiName" className="block text-[13px] font-[700] text-[#66716A] uppercase mb-1.5">Ime omrežja</label>
              <input 
                id="wifiName"
                type="text" 
                value={formData.wifiName || ""}
                onChange={(e) => updateData(d => ({ ...d, wifiName: e.target.value }))}
                className="w-full bg-white border border-[#E8EBE6] rounded-[10px] px-4 py-3 text-[16px] outline-none focus:border-[#157347] transition-all"
              />
            </div>
            <div>
              <label htmlFor="wifiPassword" className="block text-[13px] font-[700] text-[#66716A] uppercase mb-1.5">Geslo</label>
              <input 
                id="wifiPassword"
                type="text" 
                value={formData.wifiPassword || ""}
                onChange={(e) => updateData(d => ({ ...d, wifiPassword: e.target.value }))}
                className="w-full bg-white border border-[#E8EBE6] rounded-[10px] px-4 py-3 text-[16px] outline-none focus:border-[#157347] transition-all"
              />
            </div>
          </div>
        </section>


        {/* SECTION 3 */}
        <section className="bg-[#F4F6F2] border border-[#E8EBE6] rounded-[16px] p-5 md:p-8 shadow-sm">
          <div className="flex items-center gap-4 mb-6">
            <div className="w-10 h-10 rounded-full bg-[#157347] text-white flex items-center justify-center font-bold text-lg shrink-0">3</div>
            <h2 className="text-xl font-bold">Hišni red, parkiranje, posebnosti</h2>
          </div>
          <div>
            <p className="text-sm text-[#66716A] mb-3">Napišite po domače — mi uredimo obliko.</p>
            {editableRichItems.length ? (
              <div className="space-y-5">
                {editableRichItems.map((item, index) => (
                  <div key={"house-" + index} className="rounded-[10px] border border-[#E8EBE6] bg-white p-4">
                    <label
                      htmlFor={`rich-item-title-${item.id}`}
                      className="mb-1.5 block text-[13px] font-[700] text-[#66716A] uppercase"
                    >
                      {item.title || `Besedilo ${index + 1}`}
                    </label>
                    <input
                      id={`rich-item-title-${item.id}`}
                      aria-label={`Naziv besedila ${index + 1}`}
                      type="text"
                      placeholder={entryNamePlaceholder(houseCategory, "stay")}
                      value={item.title}
                      onChange={(event) => updateData((data) =>
                        updateCanonicalItemText(data, item.id, { title: event.target.value })
                      )}
                      className="mb-3 w-full rounded-[10px] border border-[#E8EBE6] bg-white px-4 py-3 text-[16px] outline-none focus:border-[#157347]"
                    />
                    <div aria-label={index === 0
                      ? "Hišni red, parkiranje in posebnosti"
                      : `Vsebina besedila ${index + 1}`}
                    >
                      <RichTextEditor
                        value={item.body}
                        onChange={(value) => updateData((data) =>
                          updateCanonicalItemText(data, item.id, { body: value })
                        )}
                        placeholder="Besedilo"
                      />
                    </div>
                    {renderEntryGpx(item.id)}
                  </div>
                ))}
              </div>
            ) : (
              <div aria-label="Hišni red, parkiranje in posebnosti">
                <RichTextEditor
                  value={formData.houseRulesParking || ""}
                  onChange={(value) => updateData(d => ({ ...d, houseRulesParking: value }))}
                  placeholder="Hišni red, parkiranje in posebnosti"
                />
              </div>
            )}
          </div>
        </section>



        {/* SECTION 4 - Vaša destinacija (Dynamic) */}
        <section className="bg-[#F4F6F2] border border-[#E8EBE6] rounded-[16px] p-5 md:p-8 shadow-sm">
          <div className="flex items-center gap-4 mb-6">
            <div className="w-10 h-10 rounded-full bg-[#157347] text-white flex items-center justify-center font-bold text-lg shrink-0">4</div>
            <h2 className="text-xl font-bold">{staySection?.title || "Vaša destinacija"}</h2>
          </div>
          
          <div className="space-y-8">
            {stayCategories.filter(c => c.key !== "wifi" && c.key !== "house").map((cat) => {
              const items = (formData.canonicalItems || []).filter(item => item.categoryId === cat.id);
              const displayItems = items.length > 0 ? items : [newStayItem(cat, `new-${cat.id}`)];
              
              return (
                <div key={cat.id} className="space-y-4">
                  <h3 style={{ letterSpacing: "0.08em" }} className="text-[14px] font-[800] tracking-[0.08em] text-[#157347] uppercase">
                    {cat.label}
                  </h3>
                  
                  {displayItems.map((item, index) => {
                    const itemMedia = (formData.media || []).filter((media) => media.itemId === item.id);
                    const renderKey = entryRenderKeys.current.get(item.id) || item.id;
                    const materialize = (change: { title?: string; body?: string }) => {
                      updateData((data) => {
                        const exists = data.canonicalItems?.some((row) => row.id === item.id);
                        return exists
                          ? updateCanonicalItemText(data, item.id, change)
                          : {
                              ...data,
                              canonicalItems: [...(data.canonicalItems || []), { ...item, ...change }],
                            };
                      });
                    };
                    return (
                    <div key={renderKey} className="rounded-[10px] border border-[#E8EBE6] bg-white p-4">
                      <div>
                        <label
                          htmlFor={`stay-item-title-${item.id}`}
                          className="mb-1.5 block text-[13px] font-[700] uppercase text-[#66716A]"
                        >
                          Naziv
                        </label>
                        <input
                          id={`stay-item-title-${item.id}`}
                          ref={(input) => registerInput(`stay:${item.id}`, input)}
                          data-testid={`input-stay-entry-name-${item.id}`}
                          aria-label={`Naziv vnosa ${cat.label} ${index + 1}`}
                          type="text"
                          value={item.title || ""}
                          placeholder={entryNamePlaceholder(cat, "stay")}
                          onChange={(event) => materialize({ title: event.target.value })}
                          className="mb-3 w-full rounded-[10px] border border-[#E8EBE6] bg-white px-4 py-3 text-[16px] outline-none focus:border-[#157347]"
                        />
                      </div>
                      <div>
                        <RichTextEditor
                          value={item.body || ""}
                          onChange={(value) => {
                            if (!hasMeaningfulRichText(value) && !(formData.canonicalItems || []).some((row) => row.id === item.id)) return;
                            materialize({ body: value });
                          }}
                          placeholder={`Vnesite ${cat.label.toLowerCase()}...`}
                        />
                      </div>
                      <div className="mt-4 border-t border-[#E8EBE6] pt-3">
                        <p className="text-[13px] font-[700] uppercase text-[#66716A]">Fotografije in video</p>
                        <ItemMediaEditor
                          ref={(handle) => {
                            if (handle) entryMediaRefs.current.set(item.id, handle);
                            else entryMediaRefs.current.delete(item.id);
                          }}
                          itemId={item.id.startsWith("new-") ? null : item.id}
                          tenantId={session?.tenantId || ""}
                          media={itemMedia}
                          hostMode
                          routes={formApi.mediaRoutes}
                          onBeforeWrite={() => flush(true)}
                          serializeWrite={serializeEntryMediaWrite}
                          onAfterWrite={refreshAfterEntryMediaWrite}
                          onPendingChange={(count) => setEntryPending(renderKey, count)}
                        />
                      </div>
                      <div className="mt-4 border-t border-[#E8EBE6] pt-3">
                        {gpxCoveredIds.add(item.id) && null}
                        <GpxRouteEditor
                          itemId={item.id.startsWith("new-") ? null : item.id}
                          initialRoute={item.gpxRoute ?? null}
                          serializeWrite={serializeEntryMediaWrite}
                          onAfterWrite={(route) => item.id.startsWith("new-") ? undefined : afterGpxWrite(item.id, route)}
                          api={formApi.gpxApi}
                        />
                      </div>
                    </div>
                  )})}
                  <button
                    type="button"
                    data-testid={`button-add-stay-entry-${cat.id}`}
                    aria-label={`Dodaj vnos v kategorijo ${cat.label}`}
                    onClick={() => {
                      const trailing = displayItems[displayItems.length - 1]!;
                      if (!shouldAppendStayEntry(trailing)) {
                        focusInput(`stay:${trailing.id}`);
                        return;
                      }
                      const next = newStayItem(cat);
                      updateData((data) => ({
                        ...data,
                        canonicalItems: [...(data.canonicalItems || []), next],
                      }));
                      focusInput(`stay:${next.id}`);
                    }}
                    className="flex items-center gap-2 px-1 py-2 font-bold text-[#157347] hover:opacity-80"
                  >
                    <span aria-hidden="true">+ Dodaj …</span>
                  </button>
                </div>
              );
            })}
            <div className="border-t border-[#D8DED9] pt-6">
              <h3 className="font-bold text-[18px] text-[#121A14]">Svoja kategorija</h3>
              <p className="mt-1 text-sm text-[#66716A]">
                Dodajte svojo kategorijo destinacije in nato vanjo vnesite vsebino ter fotografije.
              </p>
              <input
                ref={(input) => registerInput("section-category:stay", input)}
                type="text"
                aria-label="Ime nove kategorije destinacije"
                placeholder="Ime kategorije"
                value={transientSectionCategories.stay.name}
                disabled={createCategory.isPending}
                onChange={(event) => setTransientSectionCategories((current) => ({
                  ...current,
                  stay: { ...current.stay, name: event.target.value },
                }))}
                className="mt-4 w-full rounded-[10px] border border-[#E8EBE6] bg-white px-4 py-3 text-[16px] outline-none focus:border-[#157347]"
              />
              <button
                type="button"
                aria-label="Dodaj svojo kategorijo destinacije"
                disabled={createCategory.isPending}
                onClick={() => void handleCreateSectionCategory("stay")}
                className="mt-3 px-1 py-2 font-bold text-[#157347] hover:opacity-80 disabled:opacity-50"
              >
                + Dodaj …
              </button>
            </div>
          </div>
        </section>


        {/* SECTION 5 - Vaša ponudba */}
        <section style={{ borderColor: "#157347" }} className="bg-[#F4F6F2] border-[2px] border-[#157347] rounded-[16px] p-5 md:p-8 shadow-sm">
          <div className="flex items-center gap-4 mb-6">
            <div className="w-10 h-10 rounded-full bg-[#157347] text-white flex items-center justify-center font-bold text-lg shrink-0">5</div>
            <h2 className="text-xl font-bold">{offerSection?.title || "Vaša ponudba"}</h2>
          </div>
          
          <div className="space-y-8">
            {offerCategories.map((cat) => {
              const catOffers = (formData.offers || []).filter(o => o.categoryId === cat.id);
              const offerKey = cat.key || cat.id;
              transientOfferIds.current[offerKey] ||= generateId();
              const tOffer = transientOffers[offerKey] || {
                id: transientOfferIds.current[offerKey],
                name: "",
                price: "",
              };
              
              return (
                <div key={cat.id} className="space-y-3">
                  <h3 style={{ letterSpacing: "0.08em" }} className="text-[14px] font-[800] tracking-[0.08em] text-[#157347] uppercase mb-2">
                    {cat.label}
                  </h3>
                  
                  {catOffers.map((offer, i) => (
                    <Fragment key={offer.id}><div className="flex flex-col md:flex-row gap-3">
                      <input 
                        aria-label={`Naziv ponudbe ${i + 1}`}
                        type="text" 
                        placeholder={entryNamePlaceholder(cat, "offer")}
                        value={offer.name}
                        onChange={(e) => updateData(d => {
                          const newOffers = [...(d.offers || [])];
                          const idx = newOffers.findIndex(o => o.id === offer.id);
                          if (idx >= 0) newOffers[idx] = { ...offer, name: e.target.value };
                          return { ...d, offers: newOffers };
                        })}
                        className="min-w-0 flex-1 bg-white border border-[#E8EBE6] rounded-[10px] px-4 py-3 text-[16px] outline-none focus:border-[#157347] transition-all"
                      />
                      <div className="flex min-w-0 gap-2">
                        <input 
                          aria-label={`Cena ponudbe ${i + 1}`}
                          type="text" 
                          placeholder="Cena (npr. 10 €)"
                          value={offer.price}
                          onChange={(e) => updateData(d => {
                            const newOffers = [...(d.offers || [])];
                            const idx = newOffers.findIndex(o => o.id === offer.id);
                            if (idx >= 0) newOffers[idx] = { ...offer, price: e.target.value };
                            return { ...d, offers: newOffers };
                          })}
                          className="min-w-0 flex-1 md:w-32 bg-white border border-[#E8EBE6] rounded-[10px] px-4 py-3 text-[16px] outline-none focus:border-[#157347] transition-all"
                        />
                        <button 
                          onClick={() => updateData(d => ({
                            ...d,
                            offers: d.offers?.filter(o => o.id !== offer.id),
                            deleteOfferIds: canonicalRowIds.current.offers.has(offer.id)
                              ? [...new Set([...(d.deleteOfferIds || []), offer.id])]
                              : d.deleteOfferIds,
                          }))}
                          aria-label="Odstrani ponudbo"
                          className="flex w-10 items-center justify-center text-[#9AA39D] hover:text-[#DD9A2B] active:text-[#DD9A2B] transition-colors"
                        >
                          <X className="w-[18px] h-[18px]" strokeWidth={2.5} />
                        </button>
                      </div>
                    </div>{renderEntryGpx(offer.id)}</Fragment>
                  ))}
                  
                  <div className="flex flex-col md:flex-row gap-3">
                    <input 
                      ref={(input) => registerInput(`offer:${offerKey}`, input)}
                      aria-label="Naziv nove ponudbe"
                      type="text" 
                      placeholder={entryNamePlaceholder(cat, "offer")}
                      value={tOffer.name}
                      onChange={(e) => setTransientOffers(prev => ({
                        ...prev,
                        [offerKey]: { ...tOffer, name: e.target.value }
                      }))}
                      className="min-w-0 flex-1 bg-white border border-dashed border-[#9AA39D] rounded-[10px] px-4 py-3 text-[16px] outline-none focus:border-[#157347] transition-all"
                    />
                    <div className="flex min-w-0 gap-2">
                      <input 
                        aria-label="Cena nove ponudbe"
                        type="text" 
                        placeholder="Cena"
                        value={tOffer.price}
                        onChange={(e) => setTransientOffers(prev => ({
                          ...prev,
                          [offerKey]: { ...tOffer, price: e.target.value }
                        }))}
                        className="min-w-0 flex-1 md:w-32 bg-white border border-dashed border-[#9AA39D] rounded-[10px] px-4 py-3 text-[16px] outline-none focus:border-[#157347] transition-all"
                      />
                      <div className="w-10"></div>
                    </div>
                  </div>
                  
                  <button 
                    type="button"
                    aria-label="Dodaj ponudbo"
                    onClick={() => {
                      if (tOffer.name.trim() || tOffer.price.trim()) {
                         updateData(d => ({ ...d, offers: [...(d.offers || []), { id: tOffer.id, categoryId: cat.id, name: tOffer.name, price: tOffer.price }] }));
                         transientOfferIds.current[offerKey] = generateId();
                         setTransientOffers(prev => {
                           const next = { ...prev };
                           delete next[offerKey];
                           return next;
                         });
                      }
                       focusInput(`offer:${offerKey}`);
                    }}
                    className="mt-1 flex items-center gap-2 text-[#157347] font-bold py-2 px-1 hover:opacity-80 transition-opacity"
                  >
                    <span aria-hidden="true">+ Dodaj ponudbo</span>
                  </button>
                </div>
              );
            })}
            <div className="border-t border-[#D8DED9] pt-6">
              <h3 className="font-bold text-[18px] text-[#121A14]">Svoja kategorija</h3>
              <p className="mt-1 text-sm text-[#66716A]">
                Dodajte svojo kategorijo ponudbe in nato vnesite naziv ter ceno.
              </p>
              <input
                ref={(input) => registerInput("section-category:offer", input)}
                type="text"
                aria-label="Ime nove kategorije ponudbe"
                placeholder="Ime kategorije"
                value={transientSectionCategories.offer.name}
                disabled={createCategory.isPending}
                onChange={(event) => setTransientSectionCategories((current) => ({
                  ...current,
                  offer: { ...current.offer, name: event.target.value },
                }))}
                className="mt-4 w-full rounded-[10px] border border-[#E8EBE6] bg-white px-4 py-3 text-[16px] outline-none focus:border-[#157347]"
              />
              <button
                type="button"
                aria-label="Dodaj svojo kategorijo ponudbe"
                disabled={createCategory.isPending}
                onClick={() => void handleCreateSectionCategory("offer")}
                className="mt-3 px-1 py-2 font-bold text-[#157347] hover:opacity-80 disabled:opacity-50"
              >
                + Dodaj …
              </button>
            </div>
          </div>
        </section>

        {/* SECTION 6 - Okolica (Emphasized) */}
        <section data-testid="host-onboarding-explore" className="bg-[#F4F6F2] border rounded-[16px] p-5 md:p-8 shadow-sm" >
          <div className="flex items-center gap-4 mb-6">
            <div className="w-10 h-10 rounded-full bg-[#157347] text-white flex items-center justify-center font-bold text-lg shrink-0">6</div>
            <div>
              <h2 className="text-xl font-bold">Kaj priporočate v okolici</h2>
              <p className="text-sm text-[#66716A] mt-1">Vpišite samo ime kraja ali doživetja. Zemljevid, razdaljo, opis in fotografije dodamo mi. Kjer nimate priporočila, pustite prazno.</p>
            </div>
          </div>
          
          <div className="space-y-3">
            {onboardingData?.categories.map((cat) => {
              const catRecs = (formData.recommendations || []).filter(r => r.categoryId === cat.id);
              // Categories created from an accepted import-agent proposal hold
              // only the entries moved into them; new names go to standard ones.
              const proposalCategory = cat.id.startsWith("host-custom-");
              const transientRec = proposalCategory ? undefined : transientRecs[cat.id];
               const openNewRecommendation = () => {
                 focusInput(`recommendation:${cat.id}`);
                 setTransientRecs(prev => ({
                   ...prev,
                   [cat.id]: prev[cat.id] || { id: generateId(), name: "" },
                 }));
               };
              const commitNewRecommendation = () => {
                 if (transientRec?.name.trim()) {
                   updateData(d => ({
                     ...d,
                     recommendations: [...(d.recommendations || []), {
                       id: transientRec.id,
                       categoryId: cat.id,
                       name: transientRec.name,
                     }],
                   }));
                   setTransientRecs(prev => ({
                     ...prev,
                     [cat.id]: { id: generateId(), name: "" },
                   }));
                 }
                 focusInput(`recommendation:${cat.id}`);
              };
              
              if (catRecs.length === 0 && !transientRec) {
                if (proposalCategory) return null;
                return (
                  <EmptyCategoryRow
                    key={cat.id}
                    id={`onboarding-${cat.id}`}
                    icon={<MapPin className="h-3.5 w-3.5" />}
                    name={cat.name}
                    addLabel="Dodaj kraj"
                    onAdd={openNewRecommendation}
                  />
                );
              }

              return (
                <div key={cat.id} data-testid={`category-onboarding-${cat.id}`} className="pt-1">
                  <h3 style={{ letterSpacing: "0.08em" }} className="mb-3 flex items-center gap-2 px-1 text-[14px] font-[800] tracking-[0.08em] text-[#157347] uppercase">
                    
                    {cat.name}
                    <span className="font-normal text-[#9AA39D]">· {catRecs.length} krajev</span>
                  </h3>
                  <div className="space-y-1.5">
                    {catRecs.map((rec) => (
                      <Fragment key={rec.id}><div className="flex min-h-[46px] items-start min-w-0 gap-2 rounded-[10px] border border-[#E8EBE6] bg-white p-1">
                        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" className="shrink-0 ml-3 mt-3"><path d="M13.3333 4L6 11.3333L2.66667 8" stroke="#157347" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"/></svg>
                        <input 
                          aria-label={`${cat.name}, priporočilo`}
                          type="text"
                          placeholder={entryNamePlaceholder(cat, "explore")}
                          value={rec.name}
                          onChange={(e) => updateData(d => {
                            const newRecs = [...(d.recommendations || [])];
                            const idx = newRecs.findIndex(r => r.id === rec.id);
                            if (idx >= 0) newRecs[idx] = { ...rec, name: e.target.value };
                            return { ...d, recommendations: newRecs };
                          })}
                          className="min-w-0 flex-1 rounded-lg bg-white px-3 text-[16px] outline-none focus:ring-1 focus:ring-[#157347]"
                        />
                        <button 
                          onClick={() => updateData(d => ({
                            ...d, 
                            recommendations: d.recommendations?.filter(r => r.id !== rec.id)
                          }))}
                          aria-label={`Odstrani priporočilo ${rec.name}`}
                          className="flex w-10 items-center justify-center text-[#9AA39D] hover:text-[#DD9A2B] active:text-[#DD9A2B] transition-colors"
                        >
                          <X className="w-[18px] h-[18px]" strokeWidth={2.5} />
                        </button>
                      </div>{renderEntryGpx(rec.id)}</Fragment>
                    ))}
                    {transientRec && <div style={{ borderColor: "#9AA39D" }} className="flex min-h-[46px] items-start min-w-0 gap-2 rounded-[10px] border border-dashed bg-white p-1">
                      <input 
                         ref={(input) => registerInput(`recommendation:${cat.id}`, input)}
                        aria-label={`${cat.name}, novo priporočilo`}
                        type="text"
                        placeholder={entryNamePlaceholder(cat, "explore")}
                         value={transientRec.name}
                         onChange={(e) => setTransientRecs(prev => ({
                           ...prev,
                           [cat.id]: { id: prev[cat.id]?.id || generateId(), name: e.target.value },
                         }))}
                         className="min-w-0 flex-1 rounded-lg bg-white px-3 text-[16px] outline-none focus:ring-1 focus:ring-[#157347]"
                      />
                      <div className="w-10"></div>
                    </div>}
                    {!proposalCategory && <button
                      type="button"
                      aria-label={`Dodaj kraj v kategorijo ${cat.name}`}
                      onClick={transientRec ? commitNewRecommendation : openNewRecommendation}
                      className="flex h-[46px] w-full items-center justify-center gap-2 rounded-[10px] border border-dashed border-[#C9D2CB] py-2 text-[14px] font-bold text-[#157347] transition-colors hover:bg-white"
                    >
                      <Plus className="h-4 w-4" />
                      Dodaj kraj
                    </button>}
                  </div>
                </div>
              );
            })}

            {/* Special Dogodki block */}
            <div className="border-t border-[#E8EBE6]/60 pt-8 mt-8">
               <h3 className="font-bold text-[18px] mb-2 text-[#121A14]">Dogodki</h3>
               <p className="text-sm text-[#66716A] mb-4">Ponavljajoči se in enkratni dogodki v okolici, ki bi jih gost ne smel zamuditi.</p>
               
               <div className="space-y-4">
                  {(formData.events || []).map((event, i) => (
                     <Fragment key={event.id}><div className="min-w-0 bg-white border border-[#E8EBE6] rounded-[10px] p-4 md:p-3 flex flex-col gap-3"><div className="min-w-0 flex flex-col md:flex-row gap-3">
                      <input 
                        aria-label={`Naziv dogodka ${i + 1}`}
                        type="text" 
                        placeholder={entryNamePlaceholder({ key: "events" }, "explore")}
                        value={event.name}
                        onChange={(e) => updateData(d => {
                          const newEvents = [...(d.events || [])];
                          newEvents[i] = { ...event, name: e.target.value };
                          return { ...d, events: newEvents };
                        })}
                         className="min-w-0 flex-1 bg-white border border-[#E8EBE6] rounded-[10px] px-4 py-2.5 text-[16px] outline-none focus:border-[#157347]"
                      />
                       <div className="grid grid-cols-2 sm:grid-cols-[minmax(0,9rem)_minmax(0,7rem)_3rem] gap-2 w-full min-w-0 md:w-auto">
                        <input 
                          aria-label={`Datum dogodka ${i + 1}`}
                          type="date"
                          value={event.date}
                          onChange={(e) => updateData(d => {
                            const newEvents = [...(d.events || [])];
                            newEvents[i] = { ...event, date: e.target.value };
                            return { ...d, events: newEvents };
                          })}
                           className="min-w-0 w-full bg-white border border-[#E8EBE6] rounded-[10px] px-2 sm:px-3 py-2.5 text-[15px] outline-none focus:border-[#157347]"
                        />
                        <input 
                          aria-label={`Ura dogodka ${i + 1}`}
                          type="time"
                          value={event.time}
                          onChange={(e) => updateData(d => {
                            const newEvents = [...(d.events || [])];
                            newEvents[i] = { ...event, time: e.target.value };
                            return { ...d, events: newEvents };
                          })}
                           className="min-w-0 w-full bg-white border border-[#E8EBE6] rounded-[10px] px-2 sm:px-3 py-2.5 text-[15px] outline-none focus:border-[#157347]"
                        />
                        <button 
                          onClick={() => updateData(d => ({
                            ...d,
                            events: d.events?.filter(ev => ev.id !== event.id),
                            deleteEventIds: canonicalRowIds.current.events.has(event.id)
                              ? [...new Set([...(d.deleteEventIds || []), event.id])]
                              : d.deleteEventIds,
                          }))}
                           aria-label={`Odstrani dogodek ${i + 1}`}
                           className="col-span-2 sm:col-span-1 w-full sm:w-12 min-h-11 flex items-center justify-center text-[#9AA39D] hover:text-[#DD9A2B] active:text-[#DD9A2B] transition-colors"
                        >
                          <X className="w-[18px] h-[18px]" strokeWidth={2.5} />
                        </button>
                      </div>
                    </div>
                      <textarea
                        aria-label={`Podrobnosti dogodka ${i + 1}`}
                        data-testid={`input-event-description-${i}`}
                        placeholder="Podrobnosti (neobvezno): dodatni termini, do kdaj traja, nastopajoči, kontakt …"
                        value={event.description ?? ""}
                        maxLength={4000}
                        rows={(event.description ?? "").trim() ? 4 : 2}
                        onChange={(e) => updateData(d => {
                          const newEvents = [...(d.events || [])];
                          newEvents[i] = { ...event, description: e.target.value };
                          return { ...d, events: newEvents };
                        })}
                        className="min-w-0 w-full bg-white border border-[#E8EBE6] rounded-[10px] px-4 py-2.5 text-[15px] leading-relaxed outline-none focus:border-[#157347] resize-y"
                      />
                    </div>{renderEntryGpx(event.id)}</Fragment>
                  ))}
                   <div className="min-w-0 bg-white border border-[#E8EBE6] rounded-[10px] p-4 md:p-3 flex flex-col md:flex-row gap-3">
                    <input 
                      ref={(input) => registerInput("event", input)}
                      aria-label="Naziv novega dogodka"
                      type="text" 
                      placeholder={entryNamePlaceholder({ key: "events" }, "explore")}
                      value={transientEvents.name}
                      onChange={(e) => setTransientEvents(prev => ({ ...prev, name: e.target.value }))}
                       className="min-w-0 flex-1 bg-white border border-[#E8EBE6] rounded-[10px] px-4 py-2.5 text-[16px] outline-none focus:border-[#157347]"
                    />
                     <div className="grid grid-cols-2 gap-2 w-full min-w-0 sm:grid-cols-[minmax(0,9rem)_minmax(0,7rem)] md:w-auto">
                      <input 
                        aria-label="Datum novega dogodka"
                        type="date"
                        value={transientEvents.date}
                        onChange={(e) => setTransientEvents(prev => ({ ...prev, date: e.target.value }))}
                         className="min-w-0 w-full bg-white border border-[#E8EBE6] rounded-[10px] px-2 sm:px-3 py-2.5 text-[15px] outline-none focus:border-[#157347]"
                      />
                      <input 
                        aria-label="Ura novega dogodka"
                        type="time"
                        value={transientEvents.time}
                        onChange={(e) => setTransientEvents(prev => ({ ...prev, time: e.target.value }))}
                         className="min-w-0 w-full bg-white border border-[#E8EBE6] rounded-[10px] px-2 sm:px-3 py-2.5 text-[15px] outline-none focus:border-[#157347]"
                      />
                    </div>
                  </div>
               </div>
               <button
                 type="button"
                 aria-label="Dodaj dogodek"
                onClick={() => {
                  if (transientEvents.name.trim() || transientEvents.date.trim() || transientEvents.time.trim()) {
                     updateData(d => ({ ...d, events: [...(d.events || []), { id: transientEvents.id, name: transientEvents.name, date: transientEvents.date, time: transientEvents.time }] }));
                     setTransientEvents({ id: generateId(), name: "", date: "", time: "" });
                  }
                   focusInput("event");
                }}
                className="mt-4 flex items-center gap-2 text-[#157347] font-bold py-2 px-1 hover:opacity-80 transition-opacity"
              >
                <span aria-hidden="true">+ Dodaj …</span>
              </button>
            </div>

            <div className="border-t border-[#E8EBE6]/60 pt-8">
              <div className="mb-4">
                <h3 className="font-bold text-[18px] text-[#121A14]">Svoja kategorija</h3>
                <p className="text-sm text-[#66716A] mt-1">
                  Če med ponujenimi kategorijami ne najdete ustrezne, dodajte svojo in vanjo vpišite priporočila.
                </p>
              </div>

              <div className="space-y-3">
                {(formData.customCategories || []).map((category, categoryIndex) => {
                  const transientEntry = transientCustomEntries[category.id];
                  const openCustomEntry = () => {
                     focusInput(`custom-entry:${category.id}`);
                    setExpandedCustomCategoryIds(current => new Set(current).add(category.id));
                    setTransientCustomEntries(current => ({
                      ...current,
                      [category.id]: current[category.id] || { id: generateId(), name: "" },
                    }));
                  };
                  const commitCustomEntry = () => {
                     if (transientEntry?.name.trim()) {
                       updateData((data) => ({
                         ...data,
                         customCategories: (data.customCategories || []).map((item) =>
                           item.id === category.id
                             ? { ...item, entries: [...item.entries, { id: transientEntry.id, name: transientEntry.name }] }
                             : item,
                         ),
                       }));
                       setTransientCustomEntries((current) => ({
                         ...current,
                         [category.id]: { id: generateId(), name: "" },
                       }));
                     }
                     focusInput(`custom-entry:${category.id}`);
                  };

                  if (category.entries.length === 0 && !expandedCustomCategoryIds.has(category.id) && !transientEntry) {
                    return (
                      <EmptyCategoryRow
                        key={category.id}
                        id={`onboarding-custom-${category.id}`}
                        icon={<MapPin className="h-3.5 w-3.5" />}
                        name={category.name}
                        extraLabel={<span className="shrink-0 text-[10px] font-medium text-[#9AA39D]">gostiteljeva</span>}
                        addLabel="Dodaj kraj"
                         onEdit={() => {
                           focusInput(`custom-category:${category.id}`);
                           setExpandedCustomCategoryIds(current => new Set(current).add(category.id));
                         }}
                        onAdd={openCustomEntry}
                      />
                    );
                  }

                  return (
                    <div key={category.id} className="rounded-[10px] border border-[#D8DED9] bg-white p-4">
                      <div className="flex min-w-0 gap-2">
                        <input
                           ref={(input) => registerInput(`custom-category:${category.id}`, input)}
                          type="text"
                          aria-label={`Ime gostiteljeve kategorije ${categoryIndex + 1}`}
                          placeholder="Ime kategorije"
                          value={category.name}
                          onChange={(event) => updateData((data) => ({
                            ...data,
                            customCategories: (data.customCategories || []).map((item) =>
                              item.id === category.id ? { ...item, name: event.target.value } : item,
                            ),
                          }))}
                          className="min-w-0 flex-1 rounded-[10px] border border-[#E8EBE6] bg-white px-4 py-3 text-[16px] outline-none focus:border-[#157347]"
                        />
                        <button
                          type="button"
                          aria-label={`Odstrani gostiteljevo kategorijo ${categoryIndex + 1}`}
                          onClick={() => {
                            updateData((data) => ({
                              ...data,
                              customCategories: (data.customCategories || []).filter((item) => item.id !== category.id),
                            }));
                            setTransientCustomEntries((current) => {
                              const next = { ...current };
                              delete next[category.id];
                              return next;
                            });
                          }}
                          className="w-12 shrink-0 text-[#9AA39D] hover:text-[#DD9A2B] active:text-[#DD9A2B] transition-colors"
                        >
                          <X className="w-[18px] h-[18px]" strokeWidth={2.5} />
                        </button>
                      </div>

                      <div className="mt-4 space-y-1.5">
                        {(category.entries || []).map((entry, entryIndex) => (
                          <Fragment key={entry.id}><div className="flex min-w-0 gap-2">
                            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" className="shrink-0 ml-3 mt-3"><path d="M13.3333 4L6 11.3333L2.66667 8" stroke="#157347" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"/></svg>
                              <input
                              type="text"
                              aria-label={`${category.name || "Gostiteljeva kategorija"}, priporočilo ${entryIndex + 1}`}
                              placeholder={entryNamePlaceholder(undefined, "explore")}
                              value={entry.name}
                              onChange={(event) => updateData((data) => ({
                                ...data,
                                customCategories: (data.customCategories || []).map((item) =>
                                  item.id === category.id
                                    ? {
                                        ...item,
                                        entries: item.entries.map((currentEntry) =>
                                          currentEntry.id === entry.id
                                            ? { ...currentEntry, name: event.target.value }
                                            : currentEntry,
                                        ),
                                      }
                                    : item,
                                ),
                              }))}
                              className="min-w-0 flex-1 rounded-[10px] border border-[#E8EBE6] bg-white px-4 py-3 text-[16px] outline-none focus:border-[#157347]"
                            />
                            <button
                              type="button"
                              aria-label={`Odstrani priporočilo ${entryIndex + 1} iz kategorije ${category.name}`}
                              onClick={() => updateData((data) => ({
                                ...data,
                                customCategories: (data.customCategories || []).map((item) =>
                                  item.id === category.id
                                    ? { ...item, entries: item.entries.filter((currentEntry) => currentEntry.id !== entry.id) }
                                    : item,
                                ),
                              }))}
                              className="w-12 shrink-0 text-[#9AA39D] hover:text-[#DD9A2B] active:text-[#DD9A2B] transition-colors"
                            >
                              <X className="w-[18px] h-[18px]" strokeWidth={2.5} />
                            </button>
                          </div>{renderEntryGpx(entry.id)}</Fragment>
                        ))}

                        {transientEntry && <div className="flex min-w-0 gap-2">
                          <input
                             ref={(input) => registerInput(`custom-entry:${category.id}`, input)}
                            type="text"
                            aria-label={`Novo priporočilo za kategorijo ${category.name}`}
                            placeholder={entryNamePlaceholder(undefined, "explore")}
                            value={transientEntry.name}
                            onChange={(event) => setTransientCustomEntries((current) => ({
                              ...current,
                              [category.id]: {
                                id: current[category.id]?.id || generateId(),
                                name: event.target.value,
                              },
                            }))}
                            className="min-w-0 flex-1 rounded-[10px] border border-[#E8EBE6] bg-white px-4 py-3 text-[16px] outline-none focus:border-[#157347]"
                          />
                          <div className="w-12 shrink-0" />
                        </div>}
                        <button
                          type="button"
                          aria-label={`Dodaj kraj v gostiteljevo kategorijo ${category.name}`}
                          onClick={transientEntry ? commitCustomEntry : openCustomEntry}
                          className="flex h-[46px] w-full items-center justify-center gap-2 rounded-[10px] border border-dashed border-[#C9D2CB] py-2 text-[14px] font-bold text-[#157347] transition-colors hover:bg-[#F4F6F2]"
                        >
                          <Plus className="h-4 w-4" />
                          Dodaj kraj
                        </button>
                      </div>
                    </div>
                  );
                })}

                <div>
                  <div className="flex min-w-0 gap-2">
                    <input
                       ref={(input) => registerInput("custom-category:new", input)}
                      type="text"
                      aria-label="Ime nove gostiteljeve kategorije"
                      placeholder="Ime kategorije"
                      value={transientCustomCategory.name}
                      onChange={(event) => setTransientCustomCategory((current) => ({
                        ...current,
                        name: event.target.value,
                      }))}
                      className="min-w-0 flex-1 rounded-[10px] border border-[#E8EBE6] bg-white px-4 py-3 text-[16px] outline-none focus:border-[#157347]"
                    />
                    <div className="w-12 shrink-0" />
                  </div>
                  <button
                    type="button"
                    aria-label="Dodaj gostiteljevo kategorijo"
                    onClick={() => {
                       if (transientCustomCategory.name.trim()) {
                         updateData((data) => ({
                           ...data,
                           customCategories: [
                             ...(data.customCategories || []),
                             { id: transientCustomCategory.id, name: transientCustomCategory.name, entries: [] },
                           ],
                         }));
                         setTransientCustomCategory({ id: generateId(), name: "" });
                       }
                       focusInput("custom-category:new");
                    }}
                     className="mt-3 py-2 px-1 font-bold text-[#157347] hover:opacity-80"
                  >
                    <span aria-hidden="true">+ Dodaj …</span>
                  </button>
                </div>
              </div>
            </div>

          </div>
        </section>


        {(() => {
          // Persisted entries without a dedicated editor row (e.g. Wi-Fi,
          // contacts, check-in or other special items) still get one compact
          // GPX control. Evaluated after all rows above, so no duplicates.
          const remaining = (formData.canonicalItems || []).filter((item) => !gpxCoveredIds.has(item.id));
          if (!remaining.length) return null;
          return (
            <section className="bg-[#F4F6F2] border border-[#E8EBE6] rounded-[16px] p-5 md:p-8 shadow-sm" data-testid="gpx-other-entries">
              <h2 className="text-xl font-bold">GPX sledi ostalih vnosov</h2>
              <p className="mt-1 mb-4 text-sm text-[#66716A]">Obstoječi vnosi, ki zgoraj nimajo svojega polja.</p>
              <div className="space-y-3">
                {remaining.map((item) => (
                  <div key={item.id} className="rounded-[10px] border border-[#E8EBE6] bg-white p-3">
                    <p className="mb-2 break-words text-sm font-bold text-[#121A14]">{item.title?.replace(/<[^>]*>/g, "") || "Vnos brez naziva"}</p>
                    {renderEntryGpx(item.id)}
                  </div>
                ))}
              </div>
            </section>
          );
        })()}

        {/* SECTION 7 */}
        <section className="bg-[#F4F6F2] border border-[#E8EBE6] rounded-[16px] p-5 md:p-8 shadow-sm">
          <div className="flex items-center gap-4 mb-6">
            <div className="w-10 h-10 rounded-full bg-[#157347] text-white flex items-center justify-center font-bold text-lg shrink-0">7</div>
            <div>
              <h2 className="text-xl font-bold">Splošne fotografije</h2>
              <p className="text-sm text-[#66716A] mt-1">
                Fotografije posameznega apartmaja ali prostora dodajte kar pri njem zgoraj. Sem odložite splošne posnetke (okolica, zunanjost).
              </p>
            </div>
          </div>

          {formData.hero?.url ? (
            <figure className="mb-7 overflow-hidden rounded-[10px] border border-[#E8EBE6] bg-white">
              <img
                src={formData.hero.url}
                alt={formData.hero.alt || "Naslovna fotografija nastanitve"}
                className="aspect-[16/7] w-full object-cover"
              />
              <figcaption className="px-4 py-3 text-sm text-[#66716A]">
                Trenutna naslovna fotografija v osnutku
              </figcaption>
            </figure>
          ) : null}

          {(formData.media || []).some((media) => media.itemId === null && media.kind === "video") ? (
            <div className="mb-7 border-b border-[#E8EBE6] pb-7">
              <h3 className="mb-1 text-[16px] font-bold">Videi</h3>
              <p className="mb-4 text-sm text-[#66716A]">
                Obstoječe videe urejate v istem osnutku kot operater.
              </p>
              <div className="space-y-3">
                {(formData.media || []).filter((media) => media.itemId === null && media.kind === "video").map((video, index) => (
                  <div key={video.id} className="grid gap-3 rounded-[10px] border border-[#E8EBE6] bg-white p-4 md:grid-cols-2">
                    <div>
                      <label htmlFor={`video-alt-${video.id}`} className="mb-1.5 block text-[13px] font-[700] text-[#66716A] uppercase">
                        Naziv videa {index + 1}
                      </label>
                      <input
                        id={`video-alt-${video.id}`}
                        type="text"
                        value={video.alt}
                        onChange={(event) => {
                          mediaDirty.current = true;
                          updateData((data) => ({
                            ...data,
                            media: (data.media || []).map((current) =>
                              current.id === video.id ? { ...current, alt: event.target.value } : current,
                            ),
                          }));
                        }}
                        className="w-full rounded-[10px] border border-[#E8EBE6] bg-white px-4 py-3 text-[16px] outline-none focus:border-[#157347]"
                      />
                    </div>
                    <div>
                      <label htmlFor={`video-url-${video.id}`} className="mb-1.5 block text-[13px] font-[700] text-[#66716A] uppercase">
                        Povezava do videa
                      </label>
                      <input
                        id={`video-url-${video.id}`}
                        type="url"
                        value={video.url}
                        onChange={(event) => {
                          mediaDirty.current = true;
                          updateData((data) => ({
                            ...data,
                            media: (data.media || []).map((current) =>
                              current.id === video.id ? { ...current, url: event.target.value } : current,
                            ),
                          }));
                        }}
                        className="w-full rounded-[10px] border border-[#E8EBE6] bg-white px-4 py-3 text-[16px] outline-none focus:border-[#157347]"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <PhotoUploader
            photos={[
              ...(formData.media || [])
                .filter((media) => media.itemId === null && media.kind === "image")
                .map((media) => ({
                  id: `media-${media.id}`,
                  mediaId: media.id,
                  fileName: media.alt || "Fotografija",
                  contentType: "image/*",
                  size: 0,
                  status: "ready" as const,
                  previewUrl: media.url,
                })),
              ...(onboardingData?.photos || []).filter((photo) => photo.status === "uploading"),
            ]}
            onRemoveCanonical={(mediaId) => {
              mediaDirty.current = true;
              removedMediaIds.current.add(mediaId);
              updateData((data) => ({
                ...data,
                media: (data.media || []).filter((media) => media.id !== mediaId),
                deleteMediaIds: [...new Set([...(data.deleteMediaIds || []), mediaId])],
              }));
            }}
            onBlockingChange={setUploadsBlocking}
          />

        </section>

      </main>

      <ScrollToTop bottomOffset={footerHeight} />

      {/* Floating Action Bar */}
      <div
        ref={footerRef}
        className="fixed bottom-0 left-0 right-0 bg-white border-t border-[#E8EBE6] px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] md:p-5 shadow-[0_-4px_24px_rgba(0,0,0,0.04)] z-50"
      >
        <div className="max-w-3xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="relative z-[1] pointer-events-auto text-sm font-semibold flex items-center gap-2 w-full sm:w-auto justify-center sm:justify-start">
            {firstFailureAt ? (
              <span className="flex flex-col items-start gap-1" style={{ color: "#DD9A2B" }}>
                <span>
                  Spremembe od {new Intl.DateTimeFormat("sl-SI", {
                    hour: "2-digit",
                    minute: "2-digit",
                  }).format(new Date(firstFailureAt))} niso shranjene
                </span>
                {saveError ? (
                  <span className="font-normal">{saveError}</span>
                ) : null}
                {recoveryUnavailable && !saveError ? (
                  <span className="font-normal">Lokalna obnovitev ni na voljo. Ne osvežite strani.</span>
                ) : null}
                {draftConflicts.length > 0 ? (
                  <span className="flex flex-col gap-2 font-normal">
                    <span>Ista polja so bila spremenjena tudi drugje. Vaš vnos je ohranjen:</span>
                    {draftConflicts.map((conflict) => (
                      <span key={conflict.path} className="flex flex-wrap items-center gap-2">
                        <strong className="font-semibold">{conflict.label}</strong>
                        <button
                          type="button"
                          className="underline py-1 font-semibold"
                          onClick={() => handleConflictChoice(conflict, "local")}
                        >
                          Obdrži moj vnos
                        </button>
                        <button
                          type="button"
                          className="underline py-1"
                          onClick={() => handleConflictChoice(conflict, "remote")}
                        >
                          Uporabi spremembo od drugod
                        </button>
                      </span>
                    ))}
                  </span>
                ) : (
                  <button
                    type="button"
                    className="relative z-[1] inline-flex min-h-10 items-center gap-2 underline py-1 self-start pointer-events-auto"
                    aria-busy={manualRetrying}
                    onClick={() => void handleSave()}
                  >
                    {manualRetrying ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    {manualRetrying ? "Poskušamo znova..." : "Poskusi znova"}
                  </button>
                )}
              </span>
            ) : isSaving ? (
              <span className="text-[#66716A] flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Shranjevanje...
              </span>
            ) : saveState === "dirty" ? (
              <span className="text-amber-700">Neshranjene spremembe</span>
            ) : submitError ? (
              <span className="flex flex-col items-start" style={{ color: "#DD9A2B" }}>
                <span>{submitError}</span>
                <button
                  type="button"
                  className="relative z-[1] inline-flex min-h-10 items-center gap-2 underline py-1 pointer-events-auto"
                  aria-busy={submitRetrying || submitOnboarding.isPending}
                  onClick={() => void handleSubmit()}
                >
                  {submitRetrying || submitOnboarding.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  {submitRetrying || submitOnboarding.isPending ? "Preverjamo in oddajamo..." : "Poskusi znova oddati"}
                </button>
              </span>
            ) : saveState === "error" || saveState === "conflict" ? (
              <span className="flex flex-col items-start" style={{ color: "#DD9A2B" }}>
                <span>{saveError}</span>
                <button
                  type="button"
                  className="relative z-[1] inline-flex min-h-10 items-center gap-2 underline py-1 pointer-events-auto"
                  aria-busy={manualRetrying}
                  onClick={() => void handleSave()}
                >
                  {manualRetrying ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  {manualRetrying ? "Poskušamo znova..." : "Poskusi znova"}
                </button>
              </span>
            ) : (
              <span className="text-[#157347] flex items-center gap-2 opacity-80">
                <CheckCircle2 className="w-4 h-4" /> Osnutek shranjen
              </span>
            )}
          </div>
          
          <div className="flex gap-3 w-full sm:w-auto">
            <button 
              onClick={handleSave}
              disabled={isSaving || manualRetrying || submitRetrying || submitOnboarding.isPending || draftConflicts.length > 0}
              className="flex-1 sm:flex-none bg-[#F4F6F2] text-[#121A14] border border-[#E8EBE6] px-5 py-3 rounded-full font-bold text-[15px] hover:bg-[#E8EBE6] transition-colors whitespace-nowrap"
            >
              Shrani osnutek
            </button>
            <button 
              onClick={() => void handleSubmit()}
              disabled={submitOnboarding.isPending || submitRetrying || isSaving || manualRetrying || uploadsBlocking || entryUploadsBlocking || draftConflicts.length > 0}
              className="flex-1 sm:flex-none bg-[#157347] text-white px-7 py-3 rounded-full font-bold text-[15px] hover:bg-[#0f5835] transition-colors whitespace-nowrap shadow-md flex items-center justify-center gap-2"
            >
              {(submitOnboarding.isPending || submitRetrying) && <Loader2 className="w-4 h-4 animate-spin" />}
              {uploadsBlocking || entryUploadsBlocking ? "Počakajte na fotografije" : "Potrdi in oddaj"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function PhotoUploader({
  photos,
  onRemoveCanonical,
  onBlockingChange,
}: {
  photos: import("@/hooks/use-host-onboarding").HostOnboardingPhoto[];
  onRemoveCanonical: (mediaId: string) => void;
  onBlockingChange: (blocking: boolean) => void;
}) {
  const formBase = useHostFormBase();
  const uploadPhotoUrl = useUploadPhotoUrl();
  const completePhoto = useCompletePhoto();
  const deletePhoto = useDeletePhoto();
  type UploadEntry = { id: string; file: File; status: "uploading" | "failed"; error?: string; photoId?: string };
  const [uploadingFiles, setUploadingFiles] = useState<UploadEntry[]>([]);

  useEffect(() => {
    onBlockingChange(
      uploadingFiles.length > 0 ||
      photos.some((photo) => photo.status === "uploading"),
    );
  }, [onBlockingChange, photos, uploadingFiles]);

  const upload = async (entry: UploadEntry) => {
    setUploadingFiles((current) => current.map((item) =>
      item.id === entry.id ? { ...item, status: "uploading", error: undefined } : item,
    ));
    try {
      if (entry.photoId) {
        await deletePhoto.mutateAsync(entry.photoId).catch(() => undefined);
      }
      const { uploadUrl, photoId } = await uploadPhotoUrl.mutateAsync({
        fileName: entry.file.name,
        contentType: entry.file.type,
        size: entry.file.size,
      });
      setUploadingFiles((current) => current.map((item) => item.id === entry.id ? { ...item, photoId } : item));
      const response = await fetch(uploadUrl, {
        method: "PUT",
        body: entry.file,
        headers: { "Content-Type": entry.file.type },
      });
      if (!response.ok) throw new Error("Prenos fotografije ni uspel.");
      await completePhoto.mutateAsync(photoId);
      setUploadingFiles((current) => current.filter((item) => item.id !== entry.id));
    } catch (reason) {
      setUploadingFiles((current) => current.map((item) =>
        item.id === entry.id
          ? { ...item, status: "failed", error: reason instanceof Error ? reason.message : "Nalaganje ni uspelo." }
          : item,
      ));
    }
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files) return;
    
    // limit check
    if (photos.length + uploadingFiles.length + files.length > 20) {
      alert("Dodate lahko največ 20 fotografij.");
      return;
    }

    Array.from(files).forEach((file) => {
      if (!file.type.startsWith("image/")) return;
      const entry: UploadEntry = { id: generateId(), file, status: "uploading" };
      setUploadingFiles((current) => [...current, entry]);
      void upload(entry);
    });
  };

  return (
    <div>
      <div 
        className="border-2 border-dashed border-[#157347]/30 rounded-2xl p-8 text-center bg-white cursor-pointer hover:bg-[#F4F6F2] transition-colors flex flex-col items-center justify-center group"
        onClick={() => document.getElementById("photo-upload")?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          handleFiles(e.dataTransfer.files);
        }}
      >
        <div className="w-14 h-14 rounded-full bg-[#F4F6F2] text-[#157347] flex items-center justify-center mb-4 group-hover:bg-[#E8EBE6]">
          <UploadCloud className="w-6 h-6" />
        </div>
        <p className="font-bold text-[#121A14] text-lg">Kliknite ali povlecite slike sem</p>
        <p className="text-sm text-[#66716A] mt-2">JPG, PNG ali WebP (do 10MB posamezno)</p>
        <input 
          id="photo-upload"
          type="file" 
          multiple 
          accept="image/*" 
          className="hidden"
          onChange={(e) => handleFiles(e.target.files)}
        />
      </div>

      {(photos.length > 0 || uploadingFiles.length > 0) && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4 mt-6">
          {photos.map(p => (
            <div key={p.id} className="relative aspect-square rounded-[10px] bg-gray-200 overflow-hidden group">
              {p.status === "ready" || p.status === "submitted" ? (
                <img 
                   src={p.previewUrl || `${formBase}/photos/${p.id}`}
                  alt={p.fileName}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center bg-gray-100 text-gray-500 text-xs p-2 text-center">
                  <Loader2 className="w-6 h-6 animate-spin mb-2" />
                  Obdelava...
                </div>
              )}
              {p.status !== "submitted" && (
                <button 
                  onClick={() => p.mediaId ? onRemoveCanonical(p.mediaId) : deletePhoto.mutate(p.id)}
                   aria-label={`Odstrani fotografijo ${p.fileName}`}
                   className="absolute top-2 right-2 w-10 h-10 bg-white/90 text-[#66716A] hover:text-[#121A14] rounded-full flex items-center justify-center opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity shadow-sm"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          ))}
           {uploadingFiles.map((entry) => (
             <div key={entry.id} className="min-h-36 rounded-[10px] border border-[#E8EBE6] bg-white flex flex-col items-center justify-center p-3 text-center">
                {entry.status === "uploading" ? <Loader2 className="w-6 h-6 animate-spin text-[#157347] mb-2" /> : <X className="w-6 h-6 text-amber-600 mb-2" />}
                <span className="text-xs text-[#66716A] break-all px-2">{entry.file.name}</span>
                {entry.error && <span className="text-xs text-amber-600 mt-1">{entry.error}</span>}
                {entry.status === "failed" && (
                  <div className="flex gap-2 mt-2">
                    <button type="button" onClick={() => void upload(entry)} className="min-h-10 px-3 rounded-lg bg-[#157347] text-white text-xs font-bold">Poskusi znova</button>
                    <button
                      type="button"
                      onClick={async () => {
                        if (entry.photoId) await deletePhoto.mutateAsync(entry.photoId).catch(() => undefined);
                        setUploadingFiles((current) => current.filter((item) => item.id !== entry.id));
                      }}
                      className="min-h-10 px-3 rounded-lg border text-xs font-bold"
                    >
                      Odstrani
                    </button>
                  </div>
                )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
