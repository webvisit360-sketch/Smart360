import { EventDatesAgent } from "@/components/admin/event-dates-agent";
import { AdminCoverMedia } from "@/components/admin/admin-cover-media";
import { useGetPublicTenant, useGetTenant, useUpdateTenant, useRenewTenant, useListTenantRenewals, useListTenantChangelog, useListTenantOverview, useGetTenantNotificationConfiguration, usePreviewTenantPublication, getPreviewTenantPublicationQueryKey, getGetTenantQueryKey, getListTenantsQueryKey, getListTenantRenewalsQueryKey, getGetAdminOverviewQueryKey, getListTenantChangelogQueryKey, getListTenantOverviewQueryKey, getGetTenantNotificationConfigurationQueryKey } from "@workspace/api-client-react";
import { useRoute, useLocation } from "wouter";
import { Loader2, RefreshCcw, Upload, ImageIcon, UserRoundCog } from "lucide-react";
import { actorLabel } from "@/pages/admin/dashboard";
import { AdminBadge as Badge } from "@/components/ui/badge";
import { AdminButton as Button } from "@/components/ui/button";
import { AdminCard as Card, AdminCardContent as CardContent, AdminCardHeader as CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useQueryClient } from "@tanstack/react-query";
import { AdminTenantOverview } from "@/components/admin/admin-tenant-overview";
import { AdminTenantOrders } from "@/components/admin/admin-tenant-orders";
import { AdminTenantMessages } from "@/components/admin/admin-tenant-messages";
import { AdminTenantAnnouncements } from "@/components/admin/admin-tenant-announcements";
import { ContentEditor } from "@/components/admin/content-editor";
import { TranslationsEditor } from "@/components/admin/translations-editor";
import { KreatorOriginConfirmation } from "@/components/admin/kreator-origin-confirmation";
import { KreatorSourceList } from "@/components/admin/kreator-source-list";
import { KreatorPhotoProposals } from "@/components/admin/kreator-photo-proposals";
import { AdminLivingGuideSettings } from "@/components/admin/admin-living-guide-settings";
import { CoverEditor, THEME_DEFAULTS, PRESET_COLORS } from "@/components/admin/cover-editor";
import { SlugField } from "@/components/admin/slug-field";
import { SystemTileVisibilitySettings } from "@/components/admin/system-tile-visibility-settings";
import { normalizeSystemTileVisibility } from "@/pages/living-guide/system-tile-visibility";
import { useToast } from "@/hooks/use-toast";
import { useEffect, useMemo, useRef, useState } from "react";
import { parseVirtualTourInput, virtualTourEmbedUrl } from "@/lib/virtual-tour";
import { DistanceReview } from "@/components/admin/distance-review";
import { isLikelyUrl } from "@/lib/maps-href";
import { HostInvitePanel } from "@/components/admin/host-invite-panel";
import {
  ManagementModeSetting,
  type ManagementMode,
} from "@/components/admin/management-mode-setting";
import { useHostSession } from "@/hooks/use-host-session";
import { useTenantPermissions } from "@/hooks/use-tenant-permissions";
import { SmartxstayImport } from "@/components/admin/smartxstay-import";
import { collapseConsecutiveChangelog } from "@/lib/changelog-collapse";
import {
  AdminSidebarIcon as SidebarNavIcon,
  AdminSidebarLockup,
} from "@/components/admin/admin-sidebar-brand";
import {
  NOTIFICATION_PHONE_ERROR,
  notificationWhatsappPhoneForSave,
  selectNotificationChannel,
} from "@/lib/notification-channel";
import {
  PublishConfirmationDialog,
  type PublicationPreview,
} from "@/components/admin/publish-confirmation-dialog";
import {
  publicationDraftChanged,
  publicationNeedsConfirmation,
  savedTenantDraft,
  tenantSavePayload,
} from "@/lib/tenant-publication-flow";
import { HostOnboardingReviewTrigger, HostOnboardingReviewPanel } from "@/components/admin/host-onboarding-review";
import { GuideEditorAgent } from "@/components/admin/guide-editor-agent";
import { adminPlaceTargetTab } from "@/lib/manual-pin-feedback";
import { SkeletonAlignmentAction, DistanceBackfillAction } from "@/components/admin/skeleton-alignment-action";
import { EmergencyContactsEditor } from "@/components/admin/emergency-contacts-editor";
import { GuestDesignSetting } from "@/components/admin/guest-design-setting";
import { PreviewEditToggle } from "@/components/admin/preview-edit-toggle";
import { usePreviewEditBridge, usePreviewAnnouncements } from "@/components/admin/preview-edit-bridge";
import { usePreviewNavigation } from "@/components/admin/preview-navigation";
import { PreviewEditProvider } from "@/components/admin/preview-edit-context";
import {
  buildContentIndex,
  resolvePreviewTarget,
  tooltipText,
  type PreviewNode,
  type PreviewResolution,
  type PreviewTarget,
} from "@/lib/preview-edit-resolver";
import { useGetTenantAnnouncements, getGetTenantAnnouncementsQueryKey } from "@workspace/api-client-react";

const NAV_DEFAULTS = {
  navColorCover: "#FFFFFF",
  navColor: "#14201F",
  navColorOn: "#3B78DC",
} as const;

function relLuminance(hex: string): number | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const chan = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * chan((n >> 16) & 255) + 0.7152 * chan((n >> 8) & 255) + 0.0722 * chan(n & 255);
}

function contrastRatio(hexA: string, lumB: number): number | null {
  const a = relLuminance(hexA);
  if (a === null) return null;
  const [hi, lo] = a > lumB ? [a, lumB] : [lumB, a];
  return (hi + 0.05) / (lo + 0.05);
}

function formatPublishTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("sl-SI", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function publicationErrorMessage(error: unknown): string {
  const value = error as {
    data?: { error?: string; message?: string };
    message?: string;
  } | null;
  return value?.data?.error
    || value?.data?.message
    || value?.message
    || "Pregleda sprememb ni bilo mogoče pripraviti.";
}

type ThemeKey = keyof typeof THEME_DEFAULTS;

/** »Korak nazaj« (owner, Dec 2026): the operator form returns to the tab it was opened from. */
const RETURN_TABS = new Set(["onboarding", "events"]);
function returnTab(search: string): string | null {
  const tab = new URLSearchParams(search).get("tab");
  return tab && RETURN_TABS.has(tab) ? tab : null;
}

export default function AdminTenantEdit() {
  const [, params] = useRoute("/admin/tenants/:id");
  const [, setLocation] = useLocation();
  const id = params?.id || "";
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: hostSession } = useHostSession();
  const permissions = useTenantPermissions(id);
  const isOwner = permissions.isOperator;

  const operatorEntryCalled = useRef(false);
  useEffect(() => {
    if (isOwner && id && !operatorEntryCalled.current) {
      operatorEntryCalled.current = true;
      fetch(`/api/admin/tenants/${id}/operator-entry`, {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      }).catch(() => undefined);
    }
  }, [isOwner, id]);

  const { data: tenant, isLoading } = useGetTenant(id, {
    query: { enabled: !!id, queryKey: getGetTenantQueryKey(id) },
    request: { cache: "no-store" },
  });
  const { data: tenantOverviews } = useListTenantOverview({
    query: { queryKey: getListTenantOverviewQueryKey(), enabled: isOwner },
  });
  const tenantOverview = isOwner ? tenantOverviews?.find((row) => row.tenantId === id) : undefined;
  const { data: notificationStatus } = useGetTenantNotificationConfiguration(id, { query: { enabled: !!id, queryKey: getGetTenantNotificationConfigurationQueryKey(id) } });
  const whatsappConfigured = notificationStatus?.configured ?? false;

  const { data: previewTenant } = useGetPublicTenant(
    tenant?.slug || "",
    { preview: true },
    {
      query: {
        enabled: Boolean(tenant?.slug),
        queryKey: ["portalPreviewTenant", tenant?.slug],
      },
    },
  );
  const updateMutation = useUpdateTenant({
    mutation: {
      onSuccess: (data, variables) => {
        queryClient.setQueryData(getGetTenantQueryKey(id), (old: any) => old ? { ...old, ...data } : old);
        queryClient.invalidateQueries({ queryKey: getListTenantsQueryKey() });
        if (!data.firstPublishedAt && data.slug) setOriginalSlug(data.slug);
        setFormData((prev) => {
          if (variables.data.tourUrl === undefined || prev.tourUrl !== variables.data.tourUrl ||
              prev.tourUrl === (data.tourUrl || "")) return prev;
          return { ...prev, tourUrl: data.tourUrl || "" };
        });
      },
      onError: (err: any) => {
        if (err?.status === 409) {
          toast({ title: "Naslov je zaseden", description: "Ta naslov je že zaseden. Izberite drugega.", variant: "destructive" });
        } else if (err?.status === 400 && err?.data?.errors) {
          let msgs = err.data.errors.map((e: any) => e.message).join(", ");
          if (msgs.includes("E.164") || msgs.includes("whatsapp") || msgs.includes("phone")) {
            msgs = "WhatsApp številka mora biti v veljavnem mednarodnem E.164 formatu (npr. +38641234567).";
          }
          toast({ title: "Neveljavni podatki", description: msgs, variant: "destructive" });
        } else {
          toast({ title: "Napaka", description: err?.data?.error || err?.data?.message || err?.message || "Shranjevanje ni uspelo.", variant: "destructive" });
        }
      },
    }
  });
  const publishMutation = useUpdateTenant();
  const publicationPreviewQuery = usePreviewTenantPublication(id, {
    query: {
      enabled: false,
      retry: false,
      queryKey: getPreviewTenantPublicationQueryKey(id),
    },
    request: { cache: "no-store" },
  });

  const [formData, setFormData] = useState({
    name: "",
    slug: "",
    customDomain: "",
    subtitle: "",
    theme: "mediterran" as ThemeKey,
    isPublished: false,
    phone: "",
    whatsapp: "",
    viber: "",
    instagram: "",
    email: "",
    notificationChannel: "email" as "email" | "whatsapp",
    notificationWhatsappPhone: "",
    orderNotifyEmail: true,
    messageNotifyEmail: true,
    mapQuery: "",
    address: "",
    mapUrl: "",
    latitude: "",
    longitude: "",
    tourUrl: "",
    coverMode: null as "tour" | "video" | "photos" | null,
    tourRecordingEnabled: false,
    systemTileVisibility: normalizeSystemTileVisibility(null) as Record<string, boolean>,
    heroUrl: "",
    logoUrl: "",

    coverTitle: null as string | null,
    coverSubtitle: null as string | null,
    coverTitleSize: null as number | null,
    coverTitleOpacity: null as number | null,
    coverTextColor: null as string | null,
    landingTextMode: "auto" as "auto" | "light" | "dark",
    coverSubSize: null as number | null,
    coverSubOpacity: null as number | null,
    coverMetaSize: null as number | null,
    coverMetaOpacity: null as number | null,
    coverVeil: null as number | null,
    tileVeil: null as number | null,
    textScale: null as number | null,
    textFont: null as string | null,
    textColor: null as string | null,
    coverAlign: null as string | null,
    coverShowRating: null as boolean | null,

    logoX: null as number | null,
    logoY: null as number | null,
    logoW: null as number | null,
    logoOpacity: null as number | null,

    navColorCover: null as string | null,
    navColor: null as string | null,
    navColorOn: null as string | null,

    wifiSsid: "",
    wifiPass: "",
    wifiEnc: null as string | null, // null = WPA (privzeto)
    bgColor: null as string | null, // null = belo (privzeto)
    guestUiMode: "living-guide" as "legacy" | "living-guide",
    // NULL design = Trend, NULL palette = bordo (never materialized on open).
    guestDesign: null as "trend" | "simple" | null,
    simplePalette: null as "bordo" | "modra" | "custom" | null,
    simpleDynamicBackground: false,
    simpleBaseColor: null as string | null,
  });
  const [notificationPhoneError, setNotificationPhoneError] = useState<string | null>(null);

  // Media quota edited in GB, stored in bytes (kept out of formData so the
  // GB↔bytes conversion happens exactly once, on save).
  const [mediaQuotaGb, setMediaQuotaGb] = useState("2");
  const [orderPasswordDraft, setOrderPasswordDraft] = useState("");
  const [orderPasswordSaved, setOrderPasswordSaved] = useState(false);
  const [orderPasswordConfigured, setOrderPasswordConfigured] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publicationDialogOpen, setPublicationDialogOpen] = useState(false);
  const [publicationPreview, setPublicationPreview] = useState<PublicationPreview | null>(null);
  const [publicationLoading, setPublicationLoading] = useState(false);
  const [publicationError, setPublicationError] = useState<string | null>(null);

  // Renewal ("Obnova"): a real editable date, edited directly (not via
  // formData — saving it immediately keeps the history trail on the server).
  const { data: renewals } = useListTenantRenewals(id, {
    query: {
      enabled: isOwner && Boolean(id),
      queryKey: getListTenantRenewalsQueryKey(id),
    },
  });
  const renewMutation = useRenewTenant({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getGetTenantQueryKey(id) });
        queryClient.invalidateQueries({ queryKey: getListTenantsQueryKey() });
        queryClient.invalidateQueries({ queryKey: getListTenantRenewalsQueryKey(id) });
        queryClient.invalidateQueries({ queryKey: getGetAdminOverviewQueryKey() });
        toast({ title: "Obnovljeno", description: "Datum obnove je zamaknjen za eno leto." });
      },
    },
  });

  const initRef = useRef<string | null>(null);
  const [originalSlug, setOriginalSlug] = useState("");
  const heroFileRef = useRef<HTMLInputElement>(null);
  const logoFileRef = useRef<HTMLInputElement>(null);
  const [uploadBusy, setUploadBusy] = useState<"hero" | "logo" | null>(null);

  const [activeTab, setActiveTabRaw] = useState(() => adminPlaceTargetTab(window.location.search) ?? returnTab(window.location.search) ?? "pregled");
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  // Unsaved-work guard for editors opened from the preview (inline pencil
  // form, announcement form). Each reports dirtiness here; every exit that
  // would unmount them (tab switch, new selection, clear, Escape) asks once.
  const previewDirtyRef = useRef({ inline: false, announcement: false });
  const confirmPreviewLeave = (scope: "all" | "inline" = "all") => {
    const dirty = previewDirtyRef.current.inline || (scope === "all" && previewDirtyRef.current.announcement);
    if (!dirty) return true;
    if (!window.confirm("Imate neshranjene spremembe. Zaprem brez shranjevanja?")) return false;
    previewDirtyRef.current = { inline: false, announcement: scope === "all" ? false : previewDirtyRef.current.announcement };
    return true;
  };
  const setActiveTab = (tab: string) => {
    if (tab === activeTabRef.current) return;
    if (!confirmPreviewLeave()) return;
    setPreviewSelectionRef.current?.(null);
    setActiveTabRaw(tab);
  };
  const setPreviewSelectionRef = useRef<((value: null) => void) | null>(null);
  // Keep a return tab in the URL so the browser's Back from the form lands on it.
  useEffect(() => {
    const url = new URL(window.location.href);
    const current = url.searchParams.get("tab");
    const wanted = RETURN_TABS.has(activeTab) ? activeTab : null;
    if (current === wanted || (current && !RETURN_TABS.has(current))) return;
    if (wanted) url.searchParams.set("tab", wanted);
    else url.searchParams.delete("tab");
    window.history.replaceState(window.history.state, "", url);
  }, [activeTab]);
  useEffect(() => {
    if ((!permissions.canUseCreator && activeTab === "kreator") ||
        (!permissions.canReviewOnboarding && activeTab === "onboarding") ||
        (!permissions.canEditAppearance && ["appearance", "guide"].includes(activeTab))) {
      setActiveTabRaw("general");
    }
    if (!permissions.canPublish) {
      setPublicationDialogOpen(false);
      setPublicationPreview(null);
    }
  }, [activeTab, permissions.canUseCreator, permissions.canReviewOnboarding, permissions.canEditAppearance, permissions.canPublish]);
  const sidebarRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const sidebar = sidebarRef.current;
    if (!sidebar) return;
    const revealSelected = () => {
      if (window.innerWidth >= 900) return;
      const selected = sidebar.querySelector<HTMLElement>('.admin-tenant-sidebar__item[data-active="true"]');
      if (!selected) return;
      const sidebarRect = sidebar.getBoundingClientRect();
      const selectedRect = selected.getBoundingClientRect();
      if (selectedRect.left < sidebarRect.left || selectedRect.right > sidebarRect.right) {
        sidebar.scrollTo({
          left: sidebar.scrollLeft + selectedRect.left - sidebarRect.left -
            (sidebarRect.width - selectedRect.width) / 2,
          behavior: "instant",
        });
      }
    };
    const observer = new ResizeObserver(revealSelected);
    observer.observe(sidebar);
    revealSelected();
    return () => observer.disconnect();
  }, [activeTab, isOwner, isLoading]);
  useEffect(() => {
    const navigate = (event: Event) => {
      const tab = (event as CustomEvent<{ tab: string }>).detail?.tab;
      if (tab === "content" || tab === "kreator" || tab === "general") setActiveTab(tab);
    };
    window.addEventListener("admin-place-navigate", navigate);
    return () => window.removeEventListener("admin-place-navigate", navigate);
  }, []);
  const isSettings = ["general", "onboarding", "appearance", "contacts", "translations", "guide", "changelog"].includes(activeTab);
  const isWideLayout = [
    "kreator",
    "orders",
    "messages",
    "obvestila",
    "events",
    "ponudba",
    "distances",
    "content",
    "translations",
    "changelog",
  ].includes(activeTab);
  const [previewScreen, setPreviewScreen] = useState<"home" | "category">("home");
  const [showStructure, setShowStructure] = useState(false);

  // Reload the real guest iframe only after a draft mutation succeeds. Text
  // editors already debounce their writes; this avoids a request per keystroke
  // and means the reloaded iframe always receives persisted preview data.
  const [previewKey, setPreviewKey] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let previousData = JSON.stringify(queryClient.getQueryData(getGetTenantQueryKey(id)));
    const unsubscribeMutations = queryClient.getMutationCache().subscribe((event: any) => {
      if (event?.type !== "updated" || event?.action?.type !== "success") return;
      if (event.mutation?.options?.mutationKey?.[0] === "admin-announcements") return;
      void queryClient.invalidateQueries({ queryKey: getGetTenantQueryKey(id) });
    });
    // Media writes use fetch/XHR rather than MutationCache. Both paths refresh
    // this tenant query; wait for its network result, not optimistic cache edits.
    const unsubscribeQueries = queryClient.getQueryCache().subscribe((event: any) => {
      if (event?.type !== "updated" || event.action?.type !== "success" || event.action?.manual) return;
      if (JSON.stringify(event.query.queryKey) !== JSON.stringify(getGetTenantQueryKey(id))) return;
      const nextData = JSON.stringify(event.query.state.data);
      if (nextData === previousData) return;
      previousData = nextData;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setPreviewKey((key) => key + 1), 40);
    });
    return () => {
      unsubscribeMutations();
      unsubscribeQueries();
      if (timer) clearTimeout(timer);
    };
  }, [id, queryClient]);

  // Click-to-edit from the live preview (admin-only overlay in the iframe).
  const [previewEditMode, setPreviewEditMode] = useState(false);
  const previewEditModeRef = useRef(previewEditMode);
  previewEditModeRef.current = previewEditMode;
  const [previewSelection, setPreviewSelection] = useState<{ target: PreviewTarget; token: number; label: string } | null>(null);
  setPreviewSelectionRef.current = setPreviewSelection;
  const previewSelectionRef = useRef(previewSelection);
  previewSelectionRef.current = previewSelection;
  const [previewFrame, setPreviewFrame] = useState<HTMLIFrameElement | null>(null);
  const [previewLoadTick, setPreviewLoadTick] = useState(0);
  const [previewRecoveryKey, setPreviewRecoveryKey] = useState(0);
  const previewUnavailable = usePreviewNavigation(previewFrame, previewLoadTick, previewEditMode);
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);

  useEffect(() => {
    // In click-to-edit mode the guest screen must stay where the host clicked.
    if (previewEditModeRef.current) return;
    setPreviewScreen(["content", "distances", "guide"].includes(activeTab) ? "category" : "home");
  }, [activeTab]);

  // Auto-save logic
  const lastSaved = useRef(formData);
  const lastSavedMediaQuotaGb = useRef(mediaQuotaGb);
  const autoSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoSavePromise = useRef<Promise<unknown> | null>(null);
  const formDataRef = useRef(formData);
  const mediaQuotaGbRef = useRef(mediaQuotaGb);
  formDataRef.current = formData;
  mediaQuotaGbRef.current = mediaQuotaGb;
  useEffect(() => {
    if (initRef.current !== id) return;
    const currentStr = JSON.stringify(formData);
    const lastStr = JSON.stringify(lastSaved.current);
    if (currentStr !== lastStr || mediaQuotaGb !== lastSavedMediaQuotaGb.current) {
      const snapshot = formData;
      const quotaSnapshot = mediaQuotaGb;
      const t = setTimeout(() => {
        autoSaveTimer.current = null;
        const payload = tenantSavePayload(snapshot, quotaSnapshot, isOwner, permissions.canManageContent);
        const request = updateMutation.mutateAsync({
          id,
          data: payload,
        });
        autoSavePromise.current = request;
        void request
          .then(() => {
            lastSaved.current = savedTenantDraft(lastSaved.current, snapshot, payload);
            if (isOwner) lastSavedMediaQuotaGb.current = quotaSnapshot;
          })
          .catch(() => undefined)
          .finally(() => {
            if (autoSavePromise.current === request) autoSavePromise.current = null;
          });
      }, 500);
      autoSaveTimer.current = t;
      return () => {
        clearTimeout(t);
        if (autoSaveTimer.current === t) autoSaveTimer.current = null;
      };
    }
    return undefined;
  }, [formData, id, isOwner, permissions.canManageContent, mediaQuotaGb]);

  // Average luminance of the cover photo — for the contrast warning on the cover icons.
  const [coverLum, setCoverLum] = useState<number | null>(null);
  useEffect(() => {
    if (!formData.heroUrl) { setCoverLum(null); return; }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = 16; c.height = 16;
        const ctx = c.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, 16, 16);
        const d = ctx.getImageData(0, 0, 16, 16).data;
        let sum = 0;
        const chan = (v: number) => {
          const x = v / 255;
          return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
        };
        for (let i = 0; i < d.length; i += 4) {
          sum += 0.2126 * chan(d[i]) + 0.7152 * chan(d[i + 1]) + 0.0722 * chan(d[i + 2]);
        }
        if (!cancelled) setCoverLum(sum / (d.length / 4));
      } catch { /* tainted canvas or similar — skip the warning */ }
    };
    img.src = formData.heroUrl;
    return () => { cancelled = true; };
  }, [formData.heroUrl]);

  useEffect(() => {
    if (tenant && initRef.current !== tenant.id) {
      initRef.current = tenant.id;
      setOriginalSlug(tenant.slug || "");
      setOrderPasswordConfigured(Boolean(tenant.orderPasswordConfigured));
      setOrderPasswordDraft("");
      setMediaQuotaGb(((tenant.mediaQuotaBytes ?? 2_000_000_000) / 1_000_000_000).toFixed(1).replace(/\.0$/, ""));
      const initialForm = {
        name: tenant.name || "",
        slug: (tenant as typeof tenant & { draftSlug?: string | null }).draftSlug || tenant.slug || "",
        customDomain: tenant.customDomain || "",
        subtitle: tenant.subtitle || "",
        theme: (tenant.theme as ThemeKey) || "mediterran",
        isPublished: tenant.isPublished || false,
        phone: tenant.phone || "",
        whatsapp: tenant.whatsapp || "",
        viber: tenant.viber || "",
        instagram: tenant.instagram || "",
        email: tenant.email || "",
        notificationChannel: (tenant.notificationChannel as "email" | "whatsapp") || "email",
        notificationWhatsappPhone: tenant.notificationWhatsappPhone || "",
        orderNotifyEmail: tenant.orderNotifyEmail,
        messageNotifyEmail: tenant.messageNotifyEmail ?? true,
        mapQuery: tenant.mapQuery || "",
        address: tenant.address || "",
        mapUrl: tenant.mapUrl || "",
        latitude: tenant.latitude?.toString() ?? "",
        longitude: tenant.longitude?.toString() ?? "",
        tourUrl: tenant.tourUrl || "",
        coverMode: (tenant.coverMode as "tour" | "video" | "photos" | null | undefined) ?? null,
        tourRecordingEnabled: tenant.tourRecordingEnabled ?? false,
        systemTileVisibility: normalizeSystemTileVisibility(tenant.systemTileVisibility),
        heroUrl: tenant.heroUrl || "",
        logoUrl: tenant.logoUrl || "",

        coverTitle: tenant.coverTitle ?? null,
        coverSubtitle: tenant.coverSubtitle ?? null,
        coverTitleSize: tenant.coverTitleSize ?? null,
        coverTitleOpacity: tenant.coverTitleOpacity ?? null,
        coverTextColor: tenant.coverTextColor ?? null,
        landingTextMode: tenant.landingTextMode ?? "auto",
        coverSubSize: tenant.coverSubSize ?? null,
        coverSubOpacity: tenant.coverSubOpacity ?? null,
        coverMetaSize: tenant.coverMetaSize ?? null,
        coverMetaOpacity: tenant.coverMetaOpacity ?? null,
        coverVeil: tenant.coverVeil ?? null,
        tileVeil: tenant.tileVeil ?? null,
        textScale: tenant.textScale ?? null,
        textFont: tenant.textFont ?? null,
        textColor: tenant.textColor ?? null,
        coverAlign: tenant.coverAlign ?? null,
        coverShowRating: tenant.coverShowRating ?? null,

        logoX: tenant.logoX ?? null,
        logoY: tenant.logoY ?? null,
        logoW: tenant.logoW ?? null,
        logoOpacity: tenant.logoOpacity ?? null,

        // NULL = "use theme default" — never turn an inherited default into
        // a stored value just by opening and saving this page.
        navColorCover: tenant.navColorCover ?? null,
        navColor: tenant.navColor ?? null,
        navColorOn: tenant.navColorOn ?? null,

        wifiSsid: tenant.wifiSsid ?? "",
        wifiPass: tenant.wifiPass ?? "",
        wifiEnc: tenant.wifiEnc ?? null,
        bgColor: tenant.bgColor ?? null,
        guestUiMode: (tenant.guestUiMode === "living-guide" ? "living-guide" : "legacy") as "legacy" | "living-guide",
        guestDesign: tenant.guestDesign ?? null,
        simplePalette: tenant.simplePalette ?? null,
        simpleDynamicBackground: tenant.simpleDynamicBackground ?? false,
        simpleBaseColor: tenant.simpleBaseColor ?? null,
      };
      lastSaved.current = initialForm;
      lastSavedMediaQuotaGb.current = ((tenant.mediaQuotaBytes ?? 2_000_000_000) / 1_000_000_000).toFixed(1).replace(/\.0$/, "");
      setFormData(initialForm);
    }
  }, [tenant]);

  const previewSections = (previewTenant as { sections?: unknown } | undefined)?.sections ?? (tenant as { sections?: unknown } | undefined)?.sections;
  const previewIndex = useMemo(() => buildContentIndex(previewSections), [previewSections]);
  const announcementsAvailable = tenant?.guestUiMode === "living-guide";
  usePreviewAnnouncements(previewFrame, previewLoadTick, id, tenant?.slug ?? "", announcementsAvailable && (isOwner || permissions.canManageContent));
  const { data: previewAnnouncements } = useGetTenantAnnouncements(id, {
    query: {
      queryKey: getGetTenantAnnouncementsQueryKey(id),
      enabled: Boolean(id) && announcementsAvailable && previewEditMode && (isOwner || permissions.canManageContent),
    },
    request: { credentials: "include", cache: "no-store" },
  });
  const announcementIds = useMemo(
    () => new Set((previewAnnouncements?.announcements ?? []).map((row) => row.id)),
    [previewAnnouncements],
  );
  const resolvePreview = (nodes: PreviewNode[], pathname: string) => resolvePreviewTarget(nodes, {
    index: previewIndex,
    contacts: { phone: tenant?.phone },
    announcementIds,
    pathname,
    slug: tenant?.slug ?? "",
    permissions: {
      isOperator: permissions.isOperator,
      canManageContent: permissions.canManageContent,
      canEditIdentity: permissions.canEditIdentity,
      canEditAppearance: permissions.canEditAppearance,
    },
    announcementsAvailable,
  });
  const selectFromPreview = (resolution: PreviewResolution | null) => {
    if (!resolution || !resolution.allowed) {
      setPreviewNotice(tooltipText(resolution));
      return;
    }
    const target = resolution.target;
    const current = previewSelectionRef.current?.target ?? null;
    // Same record (e.g. another field of the same entry) keeps the mounted
    // form and its draft; announcement → announcement is guarded by that
    // editor's own prompt, so we don't ask twice.
    const sameRecord = current !== null && current.kind === target.kind &&
      (("id" in current && "id" in target && current.id === target.id) || (!("id" in current) && !("id" in target)));
    const announcementSwap = current?.kind === "announcement" && target.kind === "announcement";
    if (!sameRecord && !confirmPreviewLeave(announcementSwap ? "inline" : "all")) return;
    setPreviewNotice(resolution.explicit ? null : tooltipText(resolution));
    setPreviewSelection((previous) => ({ target: resolution.target, label: resolution.label, token: (previous?.token ?? 0) + 1 }));
    setActiveTabRaw(
      target.kind === "item" || target.kind === "category" || target.kind === "section" ? "content"
        : target.kind === "announcement" ? "obvestila"
        : target.kind === "wifi" ? "general"
        : target.kind === "appearance" ? "appearance"
        : "contacts",
    );
  };
  usePreviewEditBridge({
    iframe: previewFrame,
    loadTick: previewLoadTick,
    enabled: previewEditMode,
    resolve: resolvePreview,
    onSelect: selectFromPreview,
    selected: previewSelection?.target ?? null,
  });
  /** Toolbar clear / Escape: guarded. */
  const closePreviewSelection = () => {
    if (!confirmPreviewLeave()) return;
    setPreviewSelection(null);
  };
  /** The inline form already confirmed its own close — no second prompt. */
  const releasePreviewSelection = () => {
    previewDirtyRef.current.inline = false;
    setPreviewSelection(null);
  };
  const previewFieldKey = previewSelection?.target.kind === "contact"
    ? previewSelection.target.field
    : previewSelection?.target.kind === "weather" ? "address"
    : previewSelection?.target.kind === "wifi" ? "wifi"
    : previewSelection?.target.kind === "appearance" ? previewSelection.target.part
    : null;
  // Settings-type targets: scroll to and focus the exact existing field.
  useEffect(() => {
    if (!previewFieldKey) return;
    const timer = window.setTimeout(() => {
      let field = document.querySelector<HTMLElement>(`main [data-preview-field="${previewFieldKey}"]`);
      // Hidden anchor (e.g. legacy-only logo control) → its visible settings card.
      if (field && field.offsetParent === null) field = document.querySelector<HTMLElement>('main [data-preview-field="appearance"]');
      field?.scrollIntoView({ block: "center", behavior: "smooth" });
      field?.querySelector<HTMLElement>("input:not([readonly]), textarea")?.focus({ preventScroll: true });
    }, 160);
    return () => window.clearTimeout(timer);
  }, [previewFieldKey, previewSelection?.token, activeTab]);
  useEffect(() => {
    if (!previewSelection) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.querySelector("[role=dialog]")) closePreviewSelection();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [previewSelection]);
  const previewFieldClass = (key: string) =>
    previewFieldKey === key || (previewFieldKey === "address" && key === "address-query")
      ? " scroll-mt-24 rounded-[10px] outline outline-2 outline-offset-4 outline-[#157347]"
      : "";

  const handleImageUpload = async (file: File, kind: "hero" | "logo") => {
    setUploadBusy(kind);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(`/api/admin/tenants/${id}/${kind}/upload`, {
        method: "POST",
        body: fd,
        credentials: "include",
      });
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json() as {
        heroUrl?: string | null;
        logoUrl?: string | null;
        logoSquareUrl?: string | null;
        warning?: string;
      };
      if (kind === "hero" && data.heroUrl) setFormData(prev => ({ ...prev, heroUrl: data.heroUrl! }));
      if (kind === "logo" && data.logoUrl) setFormData(prev => ({ ...prev, logoUrl: data.logoUrl! }));
      // Opaque upload: warn once — a white box around the artwork on a photo
      // reads as a rendering fault (logotip-stranke-naslovnica.md §4).
      if (data.warning) alert(data.warning);
    } catch {
      alert(kind === "hero" ? "Nalaganje naslovnice ni uspelo." : "Nalaganje logotipa ni uspelo.");
    } finally {
      setUploadBusy(null);
    }
  };

  if (isLoading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!tenant) {
    return <div className="p-8">Namestitev ni najdena.</div>;
  }

  const firstPreviewCategoryId =
    ((previewTenant as any)?.sections || [])
      .filter((section: any) => section?.isVisible !== false)
      .flatMap((section: any) => section.categories || [])
      .find((category: any) => category?.isVisible !== false && typeof category?.id === "string" &&
        (category.items || []).some((item: any) => item?.isVisible !== false))?.id ?? null;
  const previewBase = (import.meta.env.BASE_URL || "/").replace(/\/$/, "");
  const previewPath =
    previewScreen === "category" && firstPreviewCategoryId
      ? `/${tenant.slug}/c/${encodeURIComponent(firstPreviewCategoryId)}`
      : `/${tenant.slug}`;
  const previewUrl = `${previewBase}${previewPath}?preview=1${showStructure ? "&fullStructure=1" : ""}`;
  const hasUnpublishedChanges =
    !tenant.isPublished || tenant.hasUnpublishedChanges;
  const managementMode: ManagementMode =
    tenant.managementMode === "concierge"
      ? "concierge"
      : "self_service";
  const lastPublishLabel = formatPublishTime(
    tenant.lastPublishedAt ?? tenant.firstPublishedAt,
  );

  const tenantSaveDataFor = (
    formSnapshot: typeof formData,
    quotaSnapshot: string,
  ) => tenantSavePayload(formSnapshot, quotaSnapshot, isOwner, permissions.canManageContent);

  const isLocalDraftDirty = (
    formSnapshot: typeof formData,
    quotaSnapshot: string,
  ) => publicationDraftChanged(
    formSnapshot,
    lastSaved.current,
    quotaSnapshot,
    lastSavedMediaQuotaGb.current,
  );

  const fetchPublicationPreview = async () => {
    const previewResult = await publicationPreviewQuery.refetch();
    if (previewResult.error) throw previewResult.error;
    if (!previewResult.data) {
      throw new Error("Strežnik ni vrnil pregleda sprememb.");
    }
    return previewResult.data;
  };

  const finishPublication = async (preview: PublicationPreview) => {
    setPublishing(true);
    setPublicationError(null);
    try {
      const data = await publishMutation.mutateAsync({
        id,
        data: {
          isPublished: true,
          publishNow: true,
          publishToken: preview.token,
        },
      });
      queryClient.setQueryData(
        getGetTenantQueryKey(id),
        (old: any) => old ? { ...old, ...data } : old,
      );
      setOriginalSlug(data.slug);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getListTenantsQueryKey() }),
        queryClient.invalidateQueries({ queryKey: getListTenantOverviewQueryKey() }),
      ]);
      lastSaved.current = { ...lastSaved.current, slug: data.slug, isPublished: true };
      setFormData((previous) => ({ ...previous, slug: data.slug, isPublished: true }));
      setPublicationDialogOpen(false);
      setPublicationPreview(null);
      toast({ title: "Objavljeno", description: "Spremembe so vidne gostom." });
    } catch (error: any) {
      if (error?.status === 409) {
        setPublicationDialogOpen(true);
        toast({
          title: "Pregled sprememb je zastarel",
          description: "Osnutek se je spremenil. Pregled je bil osvežen; pred objavo ga ponovno potrdite.",
          variant: "destructive",
        });
        await preparePublication(false);
      } else {
        const message = publicationErrorMessage(error);
        setPublicationDialogOpen(true);
        setPublicationError(message);
        toast({ title: "Objava ni uspela", description: message, variant: "destructive" });
      }
    } finally {
      setPublishing(false);
    }
  };

  const preparePublication = async (autoPublishCleanPreview: boolean) => {
    if (!permissions.canPublish) return;
    const formSnapshot = formDataRef.current;
    const quotaSnapshot = mediaQuotaGbRef.current;
    const localDirtyAtClick = isLocalDraftDirty(formSnapshot, quotaSnapshot);
    const shouldShowLoadingDialog =
      hasUnpublishedChanges || localDirtyAtClick || !autoPublishCleanPreview;

    if (shouldShowLoadingDialog) setPublicationDialogOpen(true);
    setPublicationLoading(true);
    setPublicationError(null);
    setPublicationPreview(null);
    try {
      if (autoSaveTimer.current) {
        clearTimeout(autoSaveTimer.current);
        autoSaveTimer.current = null;
      }
      if (autoSavePromise.current) {
        await autoSavePromise.current.catch(() => undefined);
      }

      const mustSaveClickSnapshot = isLocalDraftDirty(formSnapshot, quotaSnapshot);
      if (mustSaveClickSnapshot) {
        const payload = tenantSaveDataFor(formSnapshot, quotaSnapshot);
        await updateMutation.mutateAsync({
          id,
          data: payload,
        });
        lastSaved.current = savedTenantDraft(lastSaved.current, formSnapshot, payload);
        if (isOwner) lastSavedMediaQuotaGb.current = quotaSnapshot;
      }

      const preview = await fetchPublicationPreview();
      setPublicationPreview(preview);
      const needsConfirmation = publicationNeedsConfirmation({
        cachedDirty: hasUnpublishedChanges,
        localDirty: localDirtyAtClick,
        previewTotal: preview.total,
        allowCleanAutoPublish: autoPublishCleanPreview,
      });
      if (mustSaveClickSnapshot || preview.total > 0) {
        queryClient.setQueryData(
          getGetTenantQueryKey(id),
          (old: any) => old ? { ...old, hasUnpublishedChanges: true } : old,
        );
      }

      if (needsConfirmation) {
        setPublicationDialogOpen(true);
      } else {
        await finishPublication(preview);
      }
    } catch (error) {
      setPublicationDialogOpen(true);
      setPublicationError(publicationErrorMessage(error));
    } finally {
      setPublicationLoading(false);
    }
  };

  const handlePublish = () => {
    void preparePublication(true);
  };

  const confirmPublication = async () => {
    if (!permissions.canPublish || !publicationPreview) return;
    await finishPublication(publicationPreview);
  };

  const handleResetCover = () => {
    setFormData(prev => ({
      ...prev,
      coverTitle: null,
      coverSubtitle: null,
      coverTitleSize: null,
      coverTitleOpacity: null,
      coverTextColor: null,
      coverSubSize: null,
      coverSubOpacity: null,
      coverMetaSize: null,
      coverMetaOpacity: null,
      coverVeil: null,
      tileVeil: null,
      textScale: null,
      textFont: null,
      textColor: null,
      coverAlign: null,
      coverShowRating: null,
      logoX: null,
      logoY: null,
      logoW: null,
      logoOpacity: null,
    }));
  };

  return (
    <div
      className={`admin-tenant-console ${isWideLayout ? "admin-tenant-console--wide" : "admin-tenant-console--form"} flex flex-col md:flex-row h-[100dvh] overflow-hidden font-sans`}
      data-surface="admin"
    >

      {/* SIDEBAR */}
      <aside ref={sidebarRef} className="admin-sidebar admin-tenant-sidebar w-full md:w-[264px] border-b md:border-b-0 flex flex-row md:flex-col shrink-0 overflow-x-auto md:overflow-x-visible md:overflow-y-auto">
        <AdminSidebarLockup className="admin-tenant-sidebar__lockup hidden md:block shrink-0" />
        <div className="admin-tenant-sidebar__nav flex flex-row md:flex-col shrink-0">
          <button data-active={activeTab === 'pregled'} onClick={() => setActiveTab('pregled')} className={`admin-tenant-sidebar__item h-[42px] md:h-[47px] rounded-[14px] text-[14px] md:text-[16px] font-[650] flex items-center whitespace-nowrap transition-colors ${activeTab === 'pregled' ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}><SidebarNavIcon name="overview" /><span>Pregled</span></button>
          <button data-active={activeTab === 'orders'} onClick={() => setActiveTab('orders')} className={`admin-tenant-sidebar__item h-[42px] md:h-[47px] rounded-[14px] text-[14px] md:text-[16px] font-[650] flex items-center justify-between whitespace-nowrap transition-colors ${activeTab === 'orders' ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}>
            <span className="flex items-center gap-[11px]"><SidebarNavIcon name="orders" /><span>Naročila</span></span>
            {(tenantOverview?.pendingOrders ?? 0) > 0 && (
              <span className="bg-destructive text-destructive-foreground text-[13px] font-[800] h-[24px] px-2 rounded-full flex items-center justify-center">{tenantOverview?.pendingOrders}</span>
            )}
          </button>
          <button data-active={activeTab === 'messages'} onClick={() => setActiveTab('messages')} className={`admin-tenant-sidebar__item h-[42px] md:h-[47px] rounded-[14px] text-[14px] md:text-[16px] font-[650] flex items-center justify-between whitespace-nowrap transition-colors ${activeTab === 'messages' ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}>
            <span className="flex items-center gap-[11px]"><SidebarNavIcon name="messages" /><span>Sporočila</span></span>
            {(tenantOverview?.pendingMessages ?? 0) > 0 && (
              <span className="bg-destructive text-destructive-foreground text-[13px] font-[800] h-[24px] px-2 rounded-full flex items-center justify-center">{tenantOverview?.pendingMessages}</span>
            )}
          </button>
        </div>

        <div className="hidden md:block mb-2 px-4 text-xs font-[800] text-muted-foreground uppercase tracking-widest">Vsak dan</div>
        <div className="admin-tenant-sidebar__nav flex flex-row md:flex-col mb-0 md:mb-8 shrink-0">
          {tenant.guestUiMode === "living-guide" && <button data-testid="button-open-announcements" data-active={activeTab === 'obvestila'} onClick={() => setActiveTab('obvestila')} className={`admin-tenant-sidebar__item h-[42px] md:h-[47px] rounded-[14px] text-[14px] md:text-[16px] font-[650] flex items-center whitespace-nowrap transition-colors ${activeTab === 'obvestila' ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}><SidebarNavIcon name="notices" /><span>Obvestila</span></button>}
          <button data-active={activeTab === 'events'} onClick={() => setActiveTab('events')} className={`admin-tenant-sidebar__item h-[42px] md:h-[47px] rounded-[14px] text-[14px] md:text-[16px] font-[650] flex items-center whitespace-nowrap transition-colors ${activeTab === 'events' ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}><SidebarNavIcon name="events" /><span>Dogodki</span></button>
          <button data-active={activeTab === 'ponudba'} onClick={() => setActiveTab('ponudba')} className={`admin-tenant-sidebar__item h-[42px] md:h-[47px] rounded-[14px] text-[14px] md:text-[16px] font-[650] flex items-center whitespace-nowrap transition-colors ${activeTab === 'ponudba' ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}><SidebarNavIcon name="offers" /><span>Ponudba in cene</span></button>
        </div>

        <div className="hidden md:block mb-2 px-4 text-xs font-[800] text-muted-foreground uppercase tracking-widest">Vsebina</div>
        <div className="admin-tenant-sidebar__nav flex flex-row md:flex-col md:mb-auto shrink-0">
          <button data-active={activeTab === 'distances'} onClick={() => setActiveTab('distances')} className={`admin-tenant-sidebar__item h-[42px] md:h-[47px] rounded-[14px] text-[14px] md:text-[16px] font-[650] flex items-center whitespace-nowrap transition-colors ${activeTab === 'distances' ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}><SidebarNavIcon name="area" /><span>Okolica</span></button>
          <button data-testid="open-section-management" data-active={activeTab === 'content'} onClick={() => setActiveTab('content')} className={`admin-tenant-sidebar__item h-[42px] md:h-[47px] rounded-[14px] text-[14px] md:text-[16px] font-[650] flex items-center whitespace-nowrap transition-colors ${activeTab === 'content' ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}><SidebarNavIcon name="accommodation" /><span>Sekcije in vnosi</span></button>
          <button data-active={isSettings} onClick={() => setActiveTab('general')} className={`admin-tenant-sidebar__item h-[42px] md:h-[47px] rounded-[14px] text-[14px] md:text-[16px] font-[650] flex items-center whitespace-nowrap transition-colors ${isSettings ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}><SidebarNavIcon name="settings" /><span>Nastavitve</span></button>
        </div>

        {permissions.canUseCreator && <div className="admin-tenant-sidebar__nav flex flex-row md:flex-col shrink-0">
          <button data-active={activeTab === 'kreator'} onClick={() => setActiveTab('kreator')} className={`admin-tenant-sidebar__item h-[42px] md:h-[47px] rounded-[14px] text-[14px] md:text-[16px] font-[650] flex items-center whitespace-nowrap transition-colors ${activeTab === 'kreator' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`}><SidebarNavIcon name="creator" /><span>Kreator vodnika</span></button>
        </div>}

        <div className="hidden md:flex mt-8 pt-4 border-t border-black/5 px-4 flex-col gap-1">
          <p className="text-sm font-semibold truncate">
            {isOwner ? "Smart360 operater" : hostSession?.email || "Gostitelj"}
          </p>
          {isOwner ? (
            <button
              onClick={() => setLocation("/admin")}
              className="text-sm text-muted-foreground hover:text-foreground text-left"
            >
              Nazaj na namestitve
            </button>
          ) : (
            <>
              <button
                onClick={() => setLocation("/admin/account")}
                className="text-sm text-muted-foreground hover:text-foreground text-left"
                data-testid="button-open-account"
              >
                Moj račun
              </button>
              <button
                onClick={async () => {
                  const response = await fetch("/api/admin/host/logout", {
                    method: "POST",
                    credentials: "include",
                  }).catch(() => null);
                  if (!response?.ok) {
                    toast({ title: "Odjava ni uspela", variant: "destructive" });
                    return;
                  }
                  queryClient.clear();
                  setLocation("/admin/login");
                }}
                className="text-sm text-muted-foreground hover:text-foreground text-left"
              >
                Odjava
              </button>
            </>
          )}
          <div data-admin-help-slot className="mt-3 flex flex-col" />
        </div>
      </aside>

      {/* MAIN CONTENT AREA */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden relative">

        {/* HEADER */}
        <header className="min-h-[68px] md:h-[80px] px-4 md:px-[30px] py-3 md:py-0 bg-white/95 backdrop-blur border-b border-black/5 sticky top-0 z-20 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0 flex items-center gap-3">
            <h1 className="text-[18px] md:text-[26px] font-[800] tracking-tight truncate">{tenant.name}</h1>
            {tenant.isPublished ? (
              <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100 border-none shrink-0">Objavljeno</Badge>
            ) : (
              <Badge variant="secondary" className="bg-amber-100 text-amber-800 hover:bg-amber-100 border-none shrink-0">Osnutek</Badge>
            )}
            {isOwner && (
              <div className="ml-2 flex items-center gap-1.5 text-sm font-semibold text-emerald-700 bg-emerald-50 px-2 py-1 rounded-md shrink-0 border border-emerald-200">
                <UserRoundCog className="h-4 w-4" />
                Smart360 operater
              </div>
            )}
            {tenant.copiedFromTenantId && (
              <Badge className="bg-amber-500 text-white hover:bg-amber-500 border-none shrink-0">KOPIJA</Badge>
            )}
          </div>

          <div className="flex shrink-0 items-start gap-2">
          {permissions.canReviewOnboarding && <div className="shrink-0" data-testid="guide-editor-agent">
            <GuideEditorAgent tenantId={tenant.id} onReview={() => setActiveTab("onboarding")} />
          </div>}
          {activeTab !== "obvestila" && <div className="flex shrink-0 flex-col items-end gap-1">
            {permissions.canPublish && <Button
              data-testid="button-publish-changes"
              onClick={handlePublish}
              disabled={updateMutation.isPending || publicationLoading || publishing}
              className={[
                "rounded-[12px] md:rounded-[14px] px-3 md:px-[20px] py-2 md:py-[12px] text-[14px] md:text-[16px] font-[700] h-auto shrink-0 text-white",
                publishing
                  ? "!bg-[#C88720] hover:!bg-[#C88720]"
                  : hasUnpublishedChanges
                    ? "!bg-[#DD9A2B] hover:!bg-[#C88720] publish-dirty-pulse"
                    : "!bg-emerald-700 hover:!bg-emerald-800",
              ].join(" ")}
            >
              {publishing ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
              {publishing
                ? "Objavljam …"
                : hasUnpublishedChanges
                  ? "Objavi spremembe"
                  : "Objavljeno"}
            </Button>}
            {!permissions.canPublish ? (
              <p className="max-w-[360px] text-right text-xs text-muted-foreground">Objavo vodnika opravi Smart360 — sporočite nam, ko so spremembe pripravljene.</p>
            ) : hasUnpublishedChanges && (
              <p className="max-w-[210px] text-right text-[10px] font-medium leading-tight text-[#9A6818] sm:max-w-[360px] sm:text-[11px]">
                Neobjavljene spremembe — kliknite Objavi.{" "}
                {lastPublishLabel
                  ? `Zadnja objava: ${lastPublishLabel}.`
                  : "Vodnik še ni bil objavljen."}
              </p>
            )}
          </div>}
          </div>
        </header>

        {/* SCROLLABLE VIEW */}
        <div className="admin-tenant-scroll flex-1 overflow-auto p-4 md:p-[30px]">
          <Tabs value={activeTab} onValueChange={setActiveTab}>
            {isSettings && (
              <TabsList className="mb-6 bg-white border border-black/5 rounded-[14px] p-1">
                <TabsTrigger value="general" className="rounded-[10px]">Splošno</TabsTrigger>
                <HostOnboardingReviewTrigger permissions={permissions} />
                {permissions.canEditAppearance && <TabsTrigger value="appearance" className="rounded-[10px]" data-testid="tab-appearance">Videz</TabsTrigger>}
                <TabsTrigger value="contacts" className="rounded-[10px]">Stiki & Lokacija</TabsTrigger>
                <TabsTrigger value="translations" className="rounded-[10px]">Prevodi</TabsTrigger>
                {permissions.canEditAppearance && <TabsTrigger value="guide" className="rounded-[10px]" data-testid="tab-living-guide">Living Guide</TabsTrigger>}
                <TabsTrigger value="changelog" className="rounded-[10px]">Zgodovina sprememb</TabsTrigger>
              </TabsList>
            )}

            <TabsContent value="pregled">
              <AdminTenantOverview tenantId={id} onTabChange={setActiveTab} isOwner={isOwner} />
            </TabsContent>
            {permissions.canUseCreator && <TabsContent value="kreator">
              <KreatorOriginConfirmation
                tenant={tenant}
                onConfirmed={() => {
                  void queryClient.invalidateQueries({ queryKey: getGetTenantQueryKey(id) });
                  void queryClient.invalidateQueries({ queryKey: getListTenantOverviewQueryKey() });
                  void queryClient.invalidateQueries({ queryKey: getListTenantChangelogQueryKey(id) });
                }}
              />
              <KreatorSourceList
                tenantId={tenant.id}
                tenantName={tenant.name}
                origin={typeof tenant.latitude === 'number' && typeof tenant.longitude === 'number' ? { latitude: tenant.latitude, longitude: tenant.longitude } : undefined}
              />
              <KreatorPhotoProposals tenantId={tenant.id} tenantSlug={tenant.slug} content={previewTenant} />
            </TabsContent>}
            <TabsContent value="events">
              <p className="mb-4 text-sm text-muted-foreground">Dogodki so prikazani v gostujočem Programu.</p>
              {isOwner && <EventDatesAgent tenantId={tenant.id} />}
              <ContentEditor sections={tenant.sections as any[] ?? []} tenantId={tenant.id} operatorPlaceCreation={permissions.canManageContent} scope="events" />
            </TabsContent>
            <TabsContent value="ponudba">
              <ContentEditor sections={tenant.sections as any[] ?? []} tenantId={tenant.id} operatorPlaceCreation={permissions.canManageContent} scope="offer" />
            </TabsContent>
            <TabsContent value="orders"><AdminTenantOrders tenantId={id} /></TabsContent>
            <TabsContent value="messages"><AdminTenantMessages tenantId={id} /></TabsContent>
            {tenant.guestUiMode === "living-guide" && <TabsContent value="obvestila"><AdminTenantAnnouncements key={id} tenantId={id} focus={previewSelection?.target.kind === "announcement" ? { id: previewSelection.target.id, token: previewSelection.token } : null} onDirtyChange={(dirty) => { previewDirtyRef.current.announcement = dirty; }} /></TabsContent>}
        <TabsContent value="general" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Osnovni podatki</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                {permissions.canEditIdentity && <div className="space-y-2">
                  <Label>Ime namestitve</Label>
                  <Input data-testid="input-tenant-name" value={formData.name} onChange={e => setFormData({ ...formData, name: e.target.value })} />
                </div>}
                {isOwner && <div className="col-span-2">
                  <SlugField
                    tenantId={id}
                    name={formData.name}
                    slug={formData.slug}
                    originalSlug={originalSlug}
                    onChange={(slug) => setFormData({ ...formData, slug })}
                  />
                </div>}
                {permissions.canEditIdentity && <div className="space-y-2">
                  <Label>Lastna domena (neobvezno)</Label>
                  <Input placeholder="npr. gostje.mojapartma.si" value={formData.customDomain} onChange={e => setFormData({ ...formData, customDomain: e.target.value })} />
                </div>}
                {permissions.canEditIdentity && <div className="space-y-2">
                  <Label>Podnaslov</Label>
                  <Input value={formData.subtitle} onChange={e => setFormData({ ...formData, subtitle: e.target.value })} />
                </div>}
                {permissions.canEditAppearance && <div className="space-y-2">
                  <Label>URL naslovnične (Hero) fotografije</Label>
                  <Input value={formData.heroUrl} onChange={e => setFormData({ ...formData, heroUrl: e.target.value })} />
                </div>}
                {permissions.canManageContent && <AdminCoverMedia
                  tenant={tenant}
                  id={id}
                  mode={formData.coverMode}
                  onModeChange={(coverMode) => setFormData((previous) => ({ ...previous, coverMode }))}
                  tourField={
                <div className="space-y-2">
                  <Label>Virtualni sprehod</Label>
                  <Textarea
                    className="min-h-[96px]"
                    placeholder="Prilepite kodo (iframe/script) ali URL ponudnika..."
                    value={formData.tourUrl}
                    onChange={e => setFormData({ ...formData, tourUrl: e.target.value })}
                  />
                  {(() => {
                    const parsed = parseVirtualTourInput(formData.tourUrl);
                    const embedUrl = virtualTourEmbedUrl(formData.tourUrl);
                    if (parsed.error && formData.tourUrl.trim()) {
                      return <p className="text-sm text-destructive">{parsed.error}</p>;
                    }
                    if (embedUrl) {
                      return (
                        <div className="mt-2">
                          <p className="text-xs text-muted-foreground mb-2">Predogled prikaza za goste:</p>
                          <div className="relative w-full overflow-hidden rounded-xl border bg-muted" style={{ aspectRatio: "16/9" }}>
                            <iframe
                              src={embedUrl}
                              className="absolute inset-0 w-full h-full border-0"
                              scrolling="no"
                              title="Predogled virtualnega sprehoda"
                            />
                          </div>
                        </div>
                      );
                    }
                    return null;
                  })()}
                </div>
                  }
                />}
                {permissions.canManageContent && <div className="col-span-2 flex items-center justify-between gap-4 rounded-xl border p-4">
                  <div>
                    <Label htmlFor="tour-recording-enabled">SNEMANJE TUR</Label>
                    <p className="text-xs text-muted-foreground">Gostje lahko v vodniku posnamejo svojo kolesarsko, pohodniško ali tekaško turo. Vidno po objavi sprememb.</p>
                    <p className="text-xs font-semibold text-[#121A14] mt-1" data-testid="text-tour-recording-paused">Snemanje tur je začasno ustavljeno za vse vodnike; gostje ga ne vidijo ne glede na to stikalo.</p>
                  </div>
                  <Switch id="tour-recording-enabled" data-testid="switch-tour-recording" checked={formData.tourRecordingEnabled}
                    onCheckedChange={(checked) => setFormData((previous) => ({ ...previous, tourRecordingEnabled: checked }))} />
                </div>}
                {permissions.canManageContent && <SystemTileVisibilitySettings value={formData.systemTileVisibility}
                  onChange={(next) => setFormData((previous) => ({ ...previous, systemTileVisibility: next }))} />}
                {isOwner && <div className="space-y-2">
                  <Label>Kvota za medije (GB)</Label>
                  <Input type="number" min={0.1} step={0.5} value={mediaQuotaGb} onChange={e => setMediaQuotaGb(e.target.value)} />
                  <p className="text-xs text-muted-foreground">Pri 100 % so nova nalaganja zavrnjena; obstoječa vsebina se nikoli ne briše.</p>
                </div>}
              </div>

              <div className="grid grid-cols-2 gap-4 pt-4 border-t mt-4">
                <div className={"space-y-2" + previewFieldClass("wifi")} data-preview-field="wifi">
                  <Label>WiFi omrežje (SSID)</Label>
                  <Input value={formData.wifiSsid} onChange={e => setFormData({ ...formData, wifiSsid: e.target.value })} />
                </div>
                <div className="space-y-2">
                  <Label>WiFi geslo</Label>
                  <Input value={formData.wifiPass} onChange={e => setFormData({ ...formData, wifiPass: e.target.value })} />
                </div>
                <div className="space-y-2">
                  <Label>Šifriranje</Label>
                  <select
                    className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                    value={formData.wifiEnc ?? "WPA"}
                    onChange={e => setFormData({ ...formData, wifiEnc: e.target.value === "WPA" ? null : e.target.value })}
                  >
                    <option value="WPA">WPA / WPA2 / WPA3 (običajno)</option>
                    <option value="WEP">WEP (star usmerjevalnik)</option>
                    <option value="nopass">Brez gesla</option>
                  </select>
                  <p className="text-xs text-muted-foreground">Gostje na WiFi strani dobijo QR za samodejno povezavo.</p>
                </div>
              </div>

              {isOwner && <div className="flex items-center gap-2 pt-4">
                <button data-help="Preklopi, ali je vodnik objavljen (viden gostom). Velja, ko shranite nastavitve."
                  type="button"
                  className={`w-12 h-6 rounded-full transition-colors relative ${formData.isPublished ? 'bg-primary' : 'bg-muted-foreground/30'}`}
                  onClick={() => setFormData({ ...formData, isPublished: !formData.isPublished })}
                >
                  <div className={`w-4 h-4 rounded-full bg-white absolute top-1 transition-all ${formData.isPublished ? 'left-7' : 'left-1'}`} />
                </button>
                <Label>Objavljeno (vidno gostom)</Label>
              </div>}

              <div className="border-t pt-4">
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold">Obvestila gostitelju</h3>
                  <p className="text-xs text-muted-foreground">
                    Izberite en kanal za obvestila te nastanitve.
                  </p>
                </div>
                <div
                  className="mt-3 grid max-w-[420px] grid-cols-2 rounded-xl border bg-muted/50 p-1"
                  role="radiogroup"
                  aria-label="Kanal za obvestila gostitelju"
                >
                  {(["email", "whatsapp"] as const).map((channel) => {
                    const selected = formData.notificationChannel === channel;
                    const locked = channel === "whatsapp" && !whatsappConfigured;
                    const label =
                      channel === "email"
                        ? "E-pošta"
                        : locked
                          ? "WhatsApp še ni nastavljen"
                          : "WhatsApp";
                    return (
                      <button
                        key={channel}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={locked}
                        className={`min-h-10 rounded-lg px-3 text-sm font-semibold transition ${
                          selected
                            ? "bg-background text-foreground shadow-sm"
                            : locked
                              ? "cursor-not-allowed text-muted-foreground/65"
                              : "text-muted-foreground hover:bg-background/70 hover:text-foreground"
                        }`}
                        onClick={() => {
                          const next = selectNotificationChannel(
                            formData.notificationChannel,
                            channel,
                            whatsappConfigured,
                            formData.notificationWhatsappPhone,
                          );
                          setNotificationPhoneError(next.error);
                          if (next.channel !== formData.notificationChannel) {
                            setFormData((current) => ({
                              ...current,
                              notificationChannel: next.channel,
                            }));
                          }
                        }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-4 max-w-[420px] space-y-1.5">
                  <Label htmlFor="notif-whatsapp" className="text-sm">
                    WhatsApp številka za obvestila
                  </Label>
                  <Input
                    id="notif-whatsapp"
                    value={formData.notificationWhatsappPhone}
                    onChange={(event) => {
                      const value = event.target.value;
                      setFormData((current) => ({
                        ...current,
                        notificationWhatsappPhone: value,
                      }));
                      setNotificationPhoneError(
                        value.trim() && !notificationWhatsappPhoneForSave(value)
                          ? NOTIFICATION_PHONE_ERROR
                          : null,
                      );
                    }}
                    placeholder="+386..."
                    disabled={!whatsappConfigured}
                    aria-invalid={Boolean(notificationPhoneError)}
                    aria-describedby="notif-whatsapp-help"
                  />
                  <p
                    id="notif-whatsapp-help"
                    className={`text-xs ${
                      notificationPhoneError ? "text-destructive" : "text-muted-foreground"
                    }`}
                  >
                    {notificationPhoneError ??
                      (whatsappConfigured
                        ? "Mednarodni format E.164, na primer +38641234567."
                        : "Polje bo na voljo, ko bo WhatsApp nastavljen.")}
                  </p>
                </div>
              </div>
              <div className="flex items-start justify-between gap-4 border-t pt-4 mt-4">
                <div className="space-y-1">
                  <Label htmlFor="order-notify-email">Obvestilo ob novem naročilu</Label>
                  <p className="text-xs text-muted-foreground">
                    Če je izklopljeno, naročilo še vedno takoj prispe v zavihek Naročila.
                  </p>
                </div>
                <Switch
                  id="order-notify-email"
                  checked={formData.orderNotifyEmail}
                  onCheckedChange={(checked) =>
                    setFormData((current) => ({ ...current, orderNotifyEmail: checked }))
                  }
                  aria-label="Obvestilo ob novem naročilu"
                  data-testid="switch-order-notify-email"
                />
              </div>
              <div className="flex items-start justify-between gap-4 border-t pt-4 mt-4">
                <div className="space-y-1">
                  <Label htmlFor="message-notify-email">Obvestilo ob sporočilu gosta</Label>
                  <p className="text-xs text-muted-foreground">
                    Če je izklopljeno, sporočilo še vedno takoj prispe v zavihek Sporočila.
                  </p>
                </div>
                <Switch
                  id="message-notify-email"
                  checked={formData.messageNotifyEmail}
                  onCheckedChange={(checked) =>
                    setFormData((current) => ({ ...current, messageNotifyEmail: checked }))
                  }
                  aria-label="Obvestilo ob sporočilu gosta"
                  data-testid="switch-message-notify-email"
                />
              </div>
            </CardContent>
          </Card>
          {isOwner && (
            <ManagementModeSetting
              tenantId={id}
              value={managementMode}
              onSaved={(nextMode) => {
                queryClient.setQueryData(
                  getGetTenantQueryKey(id),
                  (old: unknown) => old && typeof old === "object"
                    ? { ...old, managementMode: nextMode }
                    : old,
                );
              }}
            />
          )}
          {isOwner && <Card data-testid="card-guest-ui-mode">
            <CardHeader>
              <CardTitle>Vmesnik za goste</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                Vse nove namestitve uporabljajo enotni vmesnik Living Guide.
              </p>
              <div className="mt-4 rounded-xl border border-primary/35 bg-primary/5 p-4">
                <h4 className="font-semibold">Living Guide</h4>
                <p className="mt-1 text-sm text-muted-foreground">
                  Enotna naslovnica, domači zaslon in spodnja navigacija.
                </p>
              </div>
            </CardContent>
          </Card>}
          {isOwner && <Card>
            <CardHeader>
              <CardTitle>Naročnina</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Vzpostavljeno</Label>
                  <p className="text-sm py-2">{tenant.createdAt ? new Date(tenant.createdAt).toLocaleDateString("sl-SI") : "—"}</p>
                </div>
                <div className="space-y-2">
                  <Label>Obnova</Label>
                  <Input
                    type="date"
                    value={tenant.renewsAt ? new Date(tenant.renewsAt).toISOString().slice(0, 10) : ""}
                    onChange={e => {
                      const v = e.target.value;
                      updateMutation.mutate({ id, data: { renewsAt: v ? new Date(v + "T12:00:00Z").toISOString() : null } });
                    }}
                  />
                  {tenant.renewsAt && (() => {
                    const days = Math.ceil((new Date(tenant.renewsAt).getTime() - Date.now()) / 86400000);
                    const cls = days < 0 ? "text-destructive" : days <= 30 ? "text-amber-600" : "text-muted-foreground";
                    return <p className={`text-xs ${cls}`}>{days < 0 ? `Zapadlo pred ${-days} dnevi` : `Čez ${days} dni`}</p>;
                  })()}
                </div>
              </div>
              <Button
                variant="outline"
                disabled={renewMutation.isPending}
                onClick={() => renewMutation.mutate({ id })}
              >
                {renewMutation.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <RefreshCcw className="w-4 h-4 mr-2" />}
                Obnovljeno za eno leto
              </Button>
              <p className="text-xs text-muted-foreground">
                Datum se zamakne točno eno leto od trenutnega datuma obnove (ne od danes). Potekla namestitev za goste deluje naprej.
              </p>
              {(renewals?.length ?? 0) > 0 && (
                <div className="border rounded-md divide-y">
                  {renewals!.map(r => (
                    <div key={r.id} className="flex items-center justify-between px-3 py-2 text-sm">
                      <span className="text-muted-foreground">{new Date(r.createdAt).toLocaleDateString("sl-SI")}</span>
                      <span>
                        {r.prevDate ? new Date(r.prevDate).toLocaleDateString("sl-SI") : "—"}
                        {" → "}
                        {new Date(r.newDate).toLocaleDateString("sl-SI")}
                      </span>
                      <span className="text-muted-foreground">{r.actor ?? ""}</span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>}
          {isOwner && <HostInvitePanel tenantId={id} managementMode={managementMode} />}
        </TabsContent>

        <HostOnboardingReviewPanel tenantId={id} permissions={permissions} />

        {permissions.canEditAppearance && <TabsContent value="appearance" className="space-y-6">
          {/* Hidden file inputs for hero/logo upload */}
          <input
            ref={heroFileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={e => { const f = e.target.files?.[0]; if (f) handleImageUpload(f, "hero"); e.target.value = ""; }}
          />
          <input
            ref={logoFileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={e => { const f = e.target.files?.[0]; if (f) handleImageUpload(f, "logo"); e.target.value = ""; }}
          />

          <GuestDesignSetting
            value={{ guestDesign: formData.guestDesign, simplePalette: formData.simplePalette, simpleBaseColor: formData.simpleBaseColor, simpleDynamicBackground: formData.simpleDynamicBackground }}
            onChange={(next) => setFormData((prev) => ({ ...prev, ...next }))}
          />

          <Card data-preview-field="appearance" className={previewFieldKey === "cover" || (previewFieldKey === "logo" && formData.guestUiMode === "living-guide") ? "outline outline-2 outline-offset-4 outline-[#157347]" : undefined}>
            <CardHeader>
              <CardTitle>Fotografije gostitelja</CardTitle>
            </CardHeader>
            <CardContent>
              <div className={`grid grid-cols-1 gap-6 ${formData.guestUiMode === "legacy" ? "md:grid-cols-2" : ""}`}>
                {/* Hero image */}
                <div className={"space-y-3" + previewFieldClass("hero")} data-preview-field="hero">
                  <Label className="font-semibold">Naslovnica (Hero)</Label>
                  <div
                    className="relative rounded-xl overflow-hidden border-2 border-dashed border-muted-foreground/25 bg-muted flex items-center justify-center"
                    style={{ aspectRatio: "16/9" }}
                  >
                    {formData.heroUrl ? (
                      <img
                        src={`${formData.heroUrl}?w=620`}
                        alt="Naslovnica"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-2 text-muted-foreground py-8">
                        <ImageIcon className="w-10 h-10 opacity-40" />
                        <span className="text-sm">Ni naslovnice</span>
                      </div>
                    )}
                  </div>
                  <Button
                    variant="outline"
                    className="w-full"
                    disabled={uploadBusy !== null}
                    onClick={() => heroFileRef.current?.click()}
                  >
                    {uploadBusy === "hero" ? (
                      <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Nalaganje…</>
                    ) : (
                      <><Upload className="w-4 h-4 mr-2" /> Zamenjaj naslovnico</>
                    )}
                  </Button>
                </div>

                {/* Logo image */}
                <div className={formData.guestUiMode === "living-guide" ? "hidden" : "space-y-3" + previewFieldClass("logo")} data-preview-field="logo">
                  <Label className="font-semibold">Logotip gostitelja</Label>
                  <div
                    className="relative rounded-xl overflow-hidden border-2 border-dashed border-muted-foreground/25 bg-muted flex items-center justify-center"
                    style={{ aspectRatio: "16/9" }}
                  >
                    {formData.logoUrl ? (
                      <img
                        src={`${formData.logoUrl}?w=620`}
                        alt="Logotip"
                        className="w-full h-full object-contain p-4"
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-2 text-muted-foreground py-8">
                        <ImageIcon className="w-10 h-10 opacity-40" />
                        <span className="text-sm">Ni logotipa</span>
                      </div>
                    )}
                  </div>
                  <Button
                    variant="outline"
                    className="w-full"
                    disabled={uploadBusy !== null}
                    onClick={() => logoFileRef.current?.click()}
                  >
                    {uploadBusy === "logo" ? (
                      <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Nalaganje…</>
                    ) : (
                      <><Upload className="w-4 h-4 mr-2" /> Zamenjaj logotip</>
                    )}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className={formData.guestUiMode === "living-guide" ? "hidden" : undefined}>
            <CardHeader>
              <CardTitle>Tema vmesnika</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div
                  className={`border rounded-xl p-4 cursor-pointer transition-all ${formData.theme === 'mediterran' ? 'border-primary ring-1 ring-primary bg-primary/5' : 'hover:bg-muted'}`}
                  onClick={() => setFormData({...formData, theme: 'mediterran'})}
                >
                  <div className="flex justify-between items-start mb-2">
                    <h4 className="font-semibold">Sredozemska</h4>
                    <div className={`w-5 h-5 rounded-full border flex items-center justify-center ${formData.theme === 'mediterran' ? 'border-primary' : 'border-muted-foreground/30'}`}>
                      {formData.theme === 'mediterran' && <div className="w-2.5 h-2.5 bg-primary rounded-full" />}
                    </div>
                  </div>
                  <p className="text-sm text-muted-foreground">Navpično drsenje, spodnja navigacija</p>
                </div>

                <div
                  className={`border rounded-xl p-4 cursor-pointer transition-all ${formData.theme === 'swipe' ? 'border-primary ring-1 ring-primary bg-primary/5' : 'hover:bg-muted'}`}
                  onClick={() => setFormData({...formData, theme: 'swipe'})}
                >
                  <div className="flex justify-between items-start mb-2">
                    <h4 className="font-semibold">Poteg</h4>
                    <div className={`w-5 h-5 rounded-full border flex items-center justify-center ${formData.theme === 'swipe' ? 'border-primary' : 'border-muted-foreground/30'}`}>
                      {formData.theme === 'swipe' && <div className="w-2.5 h-2.5 bg-primary rounded-full" />}
                    </div>
                  </div>
                  <p className="text-sm text-muted-foreground">Vodoravni zasloni, brez spodnje navigacije</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-6 space-y-2">
              <Label htmlFor="landing-text-mode">Besedilo na naslovnici</Label>
              <select id="landing-text-mode" className="w-full rounded-md border bg-background p-2"
                value={formData.landingTextMode}
                onChange={e => setFormData({ ...formData, landingTextMode: e.target.value as "auto" | "light" | "dark" })}>
                <option value="auto">Samodejno</option>
                <option value="light">Svetlo</option>
                <option value="dark">Temno</option>
              </select>
              <p className="text-sm text-muted-foreground">Velja za ime in naslov nad fotografijo ali 360 predstavitvijo v obeh dizajnih. Samodejno pri zunanji 360 predstavitvi uporabi svetlo besedilo. Gumb in zastave ostanejo nespremenjeni.</p>
            </CardContent>
          </Card>
          <div
            data-admin-preserve="cover-editor"
            className={formData.guestUiMode === "living-guide" ? "hidden" : undefined}
          >
            <CoverEditor
              form={{
              name: formData.name,
              subtitle: formData.subtitle,
              heroUrl: formData.heroUrl,
              theme: formData.theme,
              coverTitle: formData.coverTitle,
              coverSubtitle: formData.coverSubtitle,
              coverTitleSize: formData.coverTitleSize,
              coverTitleOpacity: formData.coverTitleOpacity,
              coverTextColor: formData.coverTextColor,
              coverSubSize: formData.coverSubSize,
              coverSubOpacity: formData.coverSubOpacity,
              coverMetaSize: formData.coverMetaSize,
              coverMetaOpacity: formData.coverMetaOpacity,
              coverVeil: formData.coverVeil,
              tileVeil: formData.tileVeil,
              textScale: formData.textScale,
              textFont: formData.textFont,
              textColor: formData.textColor,
              coverAlign: formData.coverAlign,
              coverShowRating: formData.coverShowRating,
              rating: tenant?.rating ?? null,
              reviewsCount: tenant?.reviewsCount ?? null,
              logoUrl: formData.logoUrl,
              logoX: formData.logoX,
              logoY: formData.logoY,
              logoW: formData.logoW,
              logoOpacity: formData.logoOpacity,
              }}
              onChange={(patch) => setFormData(prev => ({ ...prev, ...patch }))}
              onReset={handleResetCover}
            />
          </div>

          {formData.guestUiMode === "living-guide" && (
            <Card>
              <CardHeader>
                <CardTitle>Besedilo naslovnice</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="space-y-2">
                    <Label>Naslov</Label>
                    <Input
                      placeholder={formData.name || "Ime namestitve"}
                      value={formData.coverTitle || ""}
                      onChange={(e) => setFormData(prev => ({ ...prev, coverTitle: e.target.value || null }))}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Podnaslov</Label>
                    <Input
                      placeholder={formData.subtitle || "Podnaslov nastanitve"}
                      value={formData.coverSubtitle || ""}
                      onChange={(e) => setFormData(prev => ({ ...prev, coverSubtitle: e.target.value || null }))}
                    />
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {formData.guestUiMode === "legacy" && formData.theme === 'swipe' && (
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle>Ikone spodaj</CardTitle>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8"
                  onClick={() => setFormData(prev => ({ ...prev, navColorCover: null, navColor: null, navColorOn: null }))}
                >
                  <RefreshCcw className="w-3.5 h-3.5 mr-2" />
                  Ponastavi
                </Button>
              </CardHeader>
              <CardContent className="space-y-6">
                {([
                  { key: 'navColorCover', label: 'Barva na naslovnici', lum: coverLum },
                  { key: 'navColor', label: 'Barva na podstraneh', lum: relLuminance('#FFFFFF') },
                  { key: 'navColorOn', label: 'Barva izbrane ikone', lum: relLuminance('#FFFFFF') },
                ] as const).map(({ key, label, lum }) => {
                  // NULL = inherited theme default; show the default in the picker.
                  const value = formData[key] ?? NAV_DEFAULTS[key];
                  const ratio = lum !== null ? contrastRatio(value, lum) : null;
                  return (
                    <div key={key}>
                      <div className="flex items-center justify-between mb-2">
                        <Label className="text-xs text-muted-foreground">{label}</Label>
                        <span className="text-xs font-mono font-medium">{value.toUpperCase()}</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <Input
                          type="color"
                          value={value}
                          onChange={e => setFormData({ ...formData, [key]: e.target.value })}
                          className="w-10 h-10 p-1 cursor-pointer"
                        />
                        <div className="flex items-center gap-2">
                          {PRESET_COLORS.map(color => (
                            <button data-help="Izbere to barvo."
                              key={color}
                              type="button"
                              className={`w-8 h-8 rounded-full border shadow-sm transition-transform ${value.toUpperCase() === color ? 'scale-110 ring-2 ring-primary ring-offset-1' : 'hover:scale-110'}`}
                              style={{ backgroundColor: color }}
                              onClick={() => setFormData({ ...formData, [key]: color })}
                              title={color}
                            />
                          ))}
                        </div>
                      </div>
                      {ratio !== null && ratio < 3 && (
                        <p className="text-xs text-amber-600 mt-1.5">Ta barva je slabo vidna.</p>
                      )}
                      {key === 'navColorCover' && ratio === null && (
                        <p className="text-xs text-muted-foreground mt-1.5">Kontrasta z naslovnico ni mogoče preveriti (ni fotografije ali pa je naslovnica 360° ogled).</p>
                      )}
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          )}
        </TabsContent>}

        <TabsContent value="contacts" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Kontaktni podatki in lokacija</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className={"space-y-2" + previewFieldClass("phone")} data-preview-field="phone">
                  <Label>Telefon</Label>
                  <Input value={formData.phone} onChange={e => setFormData({ ...formData, phone: e.target.value })} />
                </div>
                <div className={"space-y-2" + previewFieldClass("whatsapp")} data-preview-field="whatsapp">
                  <Label>WhatsApp</Label>
                  <Input value={formData.whatsapp} onChange={e => setFormData({ ...formData, whatsapp: e.target.value })} />
                </div>
                <div className={"space-y-2" + previewFieldClass("viber")} data-preview-field="viber">
                  <Label>Viber</Label>
                  <Input value={formData.viber} onChange={e => setFormData({ ...formData, viber: e.target.value })} />
                </div>
                <div className={"space-y-2" + previewFieldClass("instagram")} data-preview-field="instagram">
                  <Label>Instagram uporabniško ime</Label>
                  <Input value={formData.instagram} onChange={e => setFormData({ ...formData, instagram: e.target.value })} />
                </div>
                <div className={"space-y-2" + previewFieldClass("email")} data-preview-field="email">
                  <Label>E-pošta</Label>
                  <Input type="email" value={formData.email} onChange={e => setFormData({ ...formData, email: e.target.value })} placeholder="info@primer.si" />
                </div>
                {permissions.canEditIdentity && <div className={"space-y-2 col-span-2" + previewFieldClass("address")} data-preview-field="address">
                  <Label>Naslov nastanitve (vsi jeziki)</Label>
                  <Input
                    value={formData.address}
                    onChange={e => setFormData({ ...formData, address: e.target.value })}
                    placeholder="Ulica, hišna številka, poštna številka in kraj"
                  />
                  <p className="text-xs text-muted-foreground">Prikazan na naslovnici v vseh sedmih jezikih. Gostje spremembo vidijo po objavi.</p>
                  <Label>Google Maps povezava</Label>
                  <Input
                    type="url"
                    value={formData.mapUrl}
                    onChange={e => setFormData({ ...formData, mapUrl: e.target.value })}
                    placeholder="https://www.google.com/maps/place/..."
                  />
                  <p className="text-xs text-muted-foreground">
                    Če je vpisana, ima prednost pred koordinatami in naslovom.
                  </p>
                </div>}
                {permissions.canEditIdentity && <div className="space-y-2">
                  <Label>Latitude (zemljepisna širina) <span className="text-muted-foreground">samodejno iz povezave</span></Label>
                  <Input
                    value={formData.latitude}
                    readOnly
                    placeholder="—"
                  />
                </div>}
                {permissions.canEditIdentity && <div className="space-y-2">
                  <Label>Longitude (zemljepisna dolžina) <span className="text-muted-foreground">samodejno iz povezave</span></Label>
                  <Input
                    value={formData.longitude}
                    readOnly
                    placeholder="—"
                  />
                  <Button type="button" variant="link" className="px-0" data-testid="button-edit-coordinates" onClick={() => {
                    const latitude = prompt("Latitude"); const longitude = prompt("Longitude");
                    if (latitude === null || longitude === null) return;
                    if (!latitude.trim() || !longitude.trim() || !Number.isFinite(Number(latitude)) ||
                        !Number.isFinite(Number(longitude)) || Math.abs(Number(latitude)) > 90 || Math.abs(Number(longitude)) > 180) {
                      toast({ title: "Neveljavne koordinate", description: "Vnesite širino od −90 do 90 in dolžino od −180 do 180.", variant: "destructive" });
                      return;
                    }
                    updateMutation.mutate({ id, data: { latitude: Number(latitude), longitude: Number(longitude), ...(isOwner ? { coordinateOverride: true } : {}) } }, {
                      onSuccess: (data) => {
                        const coordinates = { latitude: data.latitude?.toString() ?? "", longitude: data.longitude?.toString() ?? "" };
                        lastSaved.current = { ...lastSaved.current, ...coordinates };
                        setFormData((current) => ({ ...current, ...coordinates }));
                      },
                    });
                  }}>Popravi koordinate</Button>
                </div>}
                {permissions.canEditIdentity && <div className={"space-y-2 col-span-2" + previewFieldClass("address-query")} data-preview-field="address-query">
                  <Label>Nadomestna poizvedba za zemljevid (Map Query)</Label>
                  <Input value={formData.mapQuery} onChange={e => setFormData({ ...formData, mapQuery: e.target.value })} placeholder="npr. Malija 143b, Izola" />
                  {isLikelyUrl(formData.mapQuery) && <p className="text-xs text-amber-700">To je povezava — uporabljena bo kot cilj. Za samodejne razdalje jo prilepite v polje »Google Maps povezava«.</p>}
                </div>}
              </div>
            </CardContent>
          </Card>
          {permissions.canManageContent && <Card>
            <CardHeader>
              <CardTitle>Pomoč in nujni primeri</CardTitle>
            </CardHeader>
            <CardContent>
              <EmergencyContactsEditor tenantId={id} />
            </CardContent>
          </Card>}
        </TabsContent>
        <TabsContent value="distances"><Card><CardHeader><CardTitle>Razdalje</CardTitle></CardHeader><CardContent><DistanceReview tenantId={id} /></CardContent></Card></TabsContent>

        <TabsContent value="content">
          {isOwner && <div className="mb-4"><SmartxstayImport tenantId={id} /></div>}
          <section className="bg-white" data-testid="section-management">
            <h2 className="mb-2 text-lg font-extrabold">Sekcije in vnosi</h2>
            {permissions.canManageContent && <p className="mb-4 text-sm text-muted-foreground">
              Sekcije lahko premaknete v koš in jih obnovite pod seznamom vsebine. Objavljeni vodnik ostane nespremenjen do naslednje objave.
            </p>}
            {isOwner && <>
              <SkeletonAlignmentAction tenantId={tenant.id} />
              <DistanceBackfillAction tenantId={tenant.id} />
            </>}
            <PreviewEditProvider value={{
              target: previewSelection && ["item", "category", "section"].includes(previewSelection.target.kind) ? previewSelection.target : null,
              token: previewSelection?.token ?? 0,
              close: releasePreviewSelection,
              reportDirty: (dirty: boolean) => { previewDirtyRef.current.inline = dirty; },
            }}>
              <ContentEditor sections={tenant.sections as any[] ?? []} tenantId={tenant.id} operatorPlaceCreation={permissions.canManageContent} />
            </PreviewEditProvider>
          </section>
        </TabsContent>

        <TabsContent value="translations">
          <Card>
            <CardHeader>
              <CardTitle>Prevodi vsebine</CardTitle>
            </CardHeader>
            <CardContent>
              <TranslationsEditor tenantId={tenant.id} />
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="orders" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Geslo za naročila</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1">
                <p className="text-sm font-medium">
                  {orderPasswordConfigured ? "Geslo je nastavljeno." : "Geslo ni nastavljeno."}
                </p>
                <p className="text-xs text-muted-foreground">
                  Če geslo ni nastavljeno, gostje oddajo naročilo brez gesla.
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="order-password-admin">
                  {orderPasswordConfigured ? "Novo geslo" : "Geslo"}
                </Label>
                <Input
                  id="order-password-admin"
                  type="password"
                  maxLength={200}
                  autoComplete="new-password"
                  value={orderPasswordDraft}
                  onChange={(event) => setOrderPasswordDraft(event.target.value)}
                  placeholder={orderPasswordConfigured ? "Vnesite novo geslo za zamenjavo" : "Vnesite geslo za naročila"}
                  data-testid="admin-order-password"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  disabled={!orderPasswordDraft.trim() || updateMutation.isPending}
                  onClick={() =>
                    updateMutation.mutate({
                      id,
                      data: { orderPassword: orderPasswordDraft.trim() },
                    }, {
                      onSuccess: (data) => {
                        setOrderPasswordConfigured(Boolean(data.orderPasswordConfigured));
                        setOrderPasswordDraft("");
                        setOrderPasswordSaved(true);
                      },
                    })
                  }
                  done={orderPasswordSaved && !orderPasswordDraft}
                  data-testid="save-order-password"
                >
                  {orderPasswordSaved && !orderPasswordDraft ? "Geslo shranjeno" : "Shrani geslo"}
                </Button>
                {orderPasswordConfigured && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={updateMutation.isPending}
                    onClick={() =>
                      updateMutation.mutate({
                        id,
                        data: { orderPassword: null },
                      }, {
                        onSuccess: (data) => {
                          setOrderPasswordConfigured(Boolean(data.orderPasswordConfigured));
                          setOrderPasswordDraft("");
                        },
                      })
                    }
                    data-testid="clear-order-password"
                  >
                    Odstrani geslo
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
          <AdminTenantOrders tenantId={id} />
        </TabsContent>
        {permissions.canEditAppearance && <TabsContent value="guide" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Living Guide</CardTitle>
            </CardHeader>
            <CardContent>
              <AdminLivingGuideSettings tenant={tenant} id={tenant.id} />
            </CardContent>
          </Card>
        </TabsContent>}

        <TabsContent value="changelog">
          <TenantChangelogCard tenantId={tenant.id} />
        </TabsContent>
      </Tabs>

      </div>
      </main>

      {/* PREVIEW RAIL */}
      <aside className="admin-tenant-preview w-full bg-[#F5F5F7] border-l border-black/5 shrink-0 hidden flex-col items-center py-[30px]">
        <PreviewEditToggle
          editMode={previewEditMode}
          onChange={(next) => { setPreviewEditMode(next); setPreviewNotice(null); }}
          selectionLabel={previewSelection?.label ?? null}
          notice={previewNotice}
          onClearSelection={closePreviewSelection}
        />
        {permissions.canManageContent && (
          <div className="flex items-center gap-2 mb-4">
            <Switch
              id="structure-view-toggle"
              checked={showStructure}
              onCheckedChange={setShowStructure}
            />
            <Label htmlFor="structure-view-toggle" className="text-sm font-semibold cursor-pointer">
              Pokaži celotno strukturo
            </Label>
          </div>
        )}
        <div className={`w-[289px] h-[629px] rounded-[32px] border-[7px] bg-black overflow-hidden shadow-xl mb-4 relative shrink-0 transition-colors ${previewEditMode ? "border-[#157347]" : "border-black"}`}>
          <iframe
            key={`${previewKey}-${showStructure}-${previewRecoveryKey}`}
            ref={setPreviewFrame}
            onLoad={() => setPreviewLoadTick((tick) => tick + 1)}
            data-testid="iframe-admin-preview"
            src={previewUrl}
            className="w-[402px] h-[874px] origin-top-left border-0 bg-white"
            style={{ transform: 'scale(0.684)' }}
            title="Predogled"
          />
          {previewUnavailable && (
            <div role="status" className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-white p-5 text-center text-[#14201F]" data-testid="preview-unavailable">
              <p>Predogled je odprl zunanjo stran. Urejevalnik ostaja na voljo.</p>
              <Button onClick={() => setPreviewRecoveryKey((key) => key + 1)}>Ponovno naloži predogled</Button>
            </div>
          )}
        </div>
        <p className="text-[14px] font-[650] text-[#14201F] mb-2">iPhone 17 Pro · 402 × 874</p>
        {!showStructure && (
          <div className="flex gap-2 mb-4">
            <Button
              variant="outline"
              size="sm"
              className="rounded-full text-xs h-7 px-4"
              onClick={() => setPreviewScreen("home")}
            >
              Domov
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="rounded-full text-xs h-7 px-4"
              onClick={() => setPreviewScreen("category")}
            >
              Kategorija
            </Button>
          </div>
        )}
        <p className="text-[12px] text-muted-foreground text-center px-4 leading-relaxed mt-auto">
          Predogled se osveži ob vsaki spremembi.
          <br/>
          Gostje vidijo šele objavljeno različico.
        </p>
      </aside>
      <PublishConfirmationDialog
        open={permissions.canPublish && publicationDialogOpen}
        preview={publicationPreview}
        loading={publicationLoading}
        publishing={publishing}
        error={publicationError}
        onOpenChange={(open) => {
          setPublicationDialogOpen(open);
          if (!open) {
            setPublicationPreview(null);
            setPublicationError(null);
          }
        }}
        onConfirm={() => void confirmPublication()}
        onRetry={() => void preparePublication(false)}
      />
    </div>
  );
}

/** Per-tenant changelog with central actor attribution */
function TenantChangelogCard({ tenantId }: { tenantId: string }) {
  const { data: entries, isLoading } = useListTenantChangelog(tenantId, {
    query: { enabled: !!tenantId, queryKey: getListTenantChangelogQueryKey(tenantId) },
  });
  const collapsedEntries = useMemo(
    () => collapseConsecutiveChangelog(entries ?? []),
    [entries],
  );
  return (
    <div className="space-y-4" data-testid="section-changelog">
      <div className="bg-muted p-4 rounded-lg text-sm text-muted-foreground border">
        Ob vsaki spremembi v administraciji zabeležimo IP-naslov — zaradi varnosti in sledljivosti. IP-naslov hranimo 12 mesecev in ga nato izbrišemo; zapis o spremembi ostane.
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Zgodovina sprememb</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex justify-center py-6">
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
            </div>
          ) : !entries || entries.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center" data-testid="empty-changelog">
              <p className="text-lg font-medium">Ni zabeleženih sprememb</p>
              <p className="text-sm text-muted-foreground">Za to namestitev še ni zgodovine.</p>
            </div>
          ) : (
            <div className="space-y-4">
               {collapsedEntries.map((entry) => {
                const e = entry as typeof entry & { summary?: string; requestIp?: string };
                return (
                <div key={e.id} className="flex items-start justify-between gap-4 border-b last:border-b-0 pb-4 last:pb-0" data-testid={`row-changelog-${e.id}`}>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 text-sm font-medium text-foreground">
                      <span>{e.summary}</span>
                      {e.repeatCount > 1 && (
                        <span
                          className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground"
                          aria-label={`${e.repeatCount} enaki zaporedni dogodki`}
                        >
                          ×{e.repeatCount}
                        </span>
                      )}
                    </p>
                    <div className="flex items-center gap-2 mt-1 text-xs text-muted-foreground">
                      <span className="font-semibold text-foreground/80">{actorLabel(e)}</span>
                      {e.requestIp && (
                        <>
                          <span className="opacity-50">•</span>
                          <span className="font-mono bg-muted px-1.5 rounded">{e.requestIp}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <span className="text-xs font-medium text-muted-foreground/80 whitespace-nowrap shrink-0 bg-muted/50 px-2 py-1 rounded">
                    {new Date(e.createdAt).toLocaleString("sl-SI")}
                  </span>
                </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
