import React, { useState, useEffect, useRef, useCallback, createContext, useContext, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { SectionVisibility } from "./section-visibility";
import {
  createSection,
  updateSection,
  trashSection,
  restoreSection,
  createCategory,
  updateCategory,
  useGetTenant,
  deleteCategory,
  createItem,
  updateItem,
  deleteItem,
  useGetTrash,
  restoreCategory,
  restoreItem,
  purgeCategory,
  purgeItem,
  getGetTrashQueryKey,
  useSearchAdminPlaces,
  useCreateAdminPlace,
  getSearchAdminPlacesQueryKey,
  getGetItemCreatorStatusQueryKey,
  useGetItemCreatorStatus,
  useRecomputeItemDistance,
  useListTranslations,
  useTranslateMissingItemFields,
  upsertTranslation,
  getListTranslationsQueryKey,
  getListTenantTranslationsQueryKey,
  getGetTranslationOverviewQueryKey,
  type ItemTranslationLanguageDraft,
} from "@workspace/api-client-react";
import { Loader2, Plus, Pencil, Trash2, ChevronDown, ChevronRight, ChevronUp, GripVertical, EyeOff, RotateCcw, XCircle, MapPin, Search, CheckCircle2 } from "lucide-react";
import { useTenantPermissions } from "@/hooks/use-tenant-permissions";
import { IconSprite } from "@/pages/guest/IconSprite";
import { AdminButton as Button } from "@/components/ui/button";
import type { ItemMediaEditorHandle } from "@/components/admin/item-media-editor";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AdminBadge as Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { entryNamePlaceholder } from "@/lib/entry-name-placeholder";
import { ItemMediaEditor } from "@/components/admin/item-media-editor";
import { GpxRouteEditor } from "@/components/admin/gpx-route-editor";
import { RichTextEditor } from "@/components/admin/rich-text-editor";
import { formatDistanceMeters } from "@/pages/living-guide/living-guide-formatters";
import {
  EXPLORE_GROUPS,
} from "@/pages/living-guide/living-guide-explore";
import { sectionGroupDefs, orderedSectionGroupDefs } from "@/pages/living-guide/living-guide-groups";
import type { CategoryInputExploreGroup } from "@workspace/api-client-react";
import { PinPlacementMap } from "@/components/admin/kreator-proposal-queue";
import {
  buildItemLanguageDrafts,
  changedItemTranslationWrites,
  hasMeaningfulItemDraftText,
  draftsForItemTranslationRefresh,
  itemTranslationRefreshFields,
  mergeItemTranslationRefresh,
  type ItemTranslationRefreshField,
} from "@/lib/item-translation-drafts";
import { refreshTenantAfterAdminWrite } from "@/lib/tenant-publication-state";
import { adminPlaceTargetTab, mutationErrorMessage, validateManualPlace, type ManualPlaceErrors, type ManualPlaceField } from "@/lib/manual-pin-feedback";
import { EmptyCategoryRow } from "@/components/admin/empty-category-row";
import { getHostOnboardingQueryKey, getOwnerOnboardingQueryKey } from "@/hooks/use-host-onboarding";
import { suggestCategoryIcon } from "@workspace/category-icons";
import { CategoryIcon } from "@/components/category-icon";
import { CategoryIconPicker } from "@/components/admin/category-icon-picker";
import { usePreviewEdit, useRevealPreviewTarget } from "@/components/admin/preview-edit-context";
import { EventScheduleEditor, isEventScheduleItem, scheduleDraft, scheduleFromDraft, validateSchedule, type EventSchedule } from "@/components/admin/event-schedule-editor";

// ---------- Types ----------

type MediaEntry = { id: string; url: string; alt?: string | null; position: number };

type Item = {
  id: string;
  title?: string | null;
  body?: string | null;
  eventStart?: string | null;
  eventSchedule?: EventSchedule | null;
  price?: string | null;
  priceUnit?: string | null;
  phone?: string | null;
  bullets?: string[] | null;
  distanceMeters?: number | null;
  tint?: string | null;
  frame?: string | null;
  isVisible: boolean;
  position: number;
  media: MediaEntry[];
  orderEnabled?: boolean;
  soldOut?: boolean;
  producerName?: string | null;
  producerNote?: string | null;
  gpxRoute?: import("@/lib/gpx-route").GpxRoute | null;
};

type Category = {
  id: string;
  key?: string;
  label: string;
  icon: string;
  layout: string;
  exploreGroup: string;
  isVisible: boolean;
  position: number;
  items?: Item[];
};

type Section = {
  id: string;
  key: string;
  title: string;
  subtitle?: string | null;
  icon: string;
  isVisible: boolean;
  position: number;
  groupOrder?: string[] | null;
  categories?: Category[];
};

// ---------- Layout options ----------

const LAYOUT_OPTIONS = [
  { value: "text", label: "Besedilo (text)" },
  { value: "poi", label: "Točke interesa (poi)" },
  { value: "routes", label: "Poti (routes)" },
  { value: "products", label: "Izdelki / ponudba (products)" },
  { value: "svcs", label: "Storitve (svcs)" },
  { value: "tabs", label: "Zavihki (tabs)" },
  { value: "rules", label: "Pravila (rules)" },
  { value: "wifi", label: "WiFi (wifi)" },
];

// ---------- Helper ----------

type SearchCandidateWithRouting = {
  osmType: "node" | "way" | "relation";
  osmId: number;
  name: string;
  address: string;
  osmCategory?: string;
  osmFeatureType?: string;
  osmAddressType?: string;
  duplicate?: boolean;
  duplicateMatch?: PlaceDuplicateMatch | null;
  straightLineDistanceM: number;
  roadDistanceM?: number | null;
  travelDurationS?: number | null;
  routeStatus?: "available" | "unavailable";
};

type PlaceDuplicateMatch = {
  kind: "item" | "pending" | "archived";
  id: string;
  categoryId: string | null;
  category: string | null;
  name: string;
  hidden: boolean;
};

function openDuplicateMatch(match: PlaceDuplicateMatch) {
  const url = new URL(window.location.href);
  url.searchParams.delete("placeItem");
  url.searchParams.delete("placeProposal");
  url.searchParams.delete("placeArchived");
  url.searchParams.set(
    match.kind === "archived" ? "placeArchived" : "placeItem",
    match.id,
  );
  window.history.replaceState(window.history.state, "", url);
  window.dispatchEvent(new CustomEvent("admin-place-navigate", {
    detail: { tab: adminPlaceTargetTab(url.search) },
  }));
}

function DuplicatePlaceNotice({ match, onOpen }: { match: PlaceDuplicateMatch; onOpen: () => void }) {
  return (
    <div role="alert" className="rounded-[10px] border border-[#DD9A2B] bg-[#DD9A2B]/10 p-3 text-sm text-[#68460A]">
      <span>
        {`Ta kraj je že v vodniku: ${match.category ?? "Brez kategorije"} → ${match.name}${match.hidden ? " (skrit)" : ""}${match.kind === "archived" ? " (v arhivu)" : ""}`}
      </span>{" "}
      <button type="button" onClick={onOpen} className="font-bold underline underline-offset-2">
        {match.kind === "archived" ? "Odpri arhiv" : "Odpri vnos"}
      </button>
    </div>
  );
}

export const OKOLICA_SKELETON_KEYS = [
  "breakfast",
  "culinary",
  "night",
  "pizza",
  "act",
  "hike",
  "bike",
  "beach",
  "culture",
  "nature",
  "trips",
  "events",
  "shops",
  "bakery",
  "gas",
  "atm",
  "pharm",
  "hosp"
];

export function getSkeletonIndex(category: Category) {
  const key = (category as any).key as string | undefined;
  if (!key) return 999;
  const index = OKOLICA_SKELETON_KEYS.indexOf(key);
  return index === -1 ? 999 : index;
}

export function layoutToLabel(layout: string) {
  switch (layout) {
    case "text": return "Besedilo";
    case "poi": return "Kartice";
    case "cards": return "Kartice";
    case "routes": return "Poti";
    case "products": return "Izdelek";
    case "svcs": return "Storitve";
    case "tabs": return "Zavihki";
    case "rules": return "Pravila";
    case "wifi": return "WiFi";
    case "apartments": return "Apartmaji";
    case "events": return "Dogodki";
    case "contacts": return "Kontakti";
    case "help": return "Pomoč";
    default: return "";
  }
}

function getLayoutIcon(layout: string) {
  switch (layout) {
    case "text": return "i-book";
    case "poi": return "i-pin";
    case "routes": return "i-map";
    case "products": return "i-bag";
    case "svcs": return "i-sparkle";
    case "tabs": return "i-copy";
    case "rules": return "i-rules";
    case "wifi": return "i-wifi";
    default: return "i-chev";
  }
}

function IconRenderer({ icon, className }: { icon?: string | null; className?: string }) {
  return <CategoryIcon icon={icon} className={className} />;
}

function formatTravelTime(s: number | null) {
  if (s == null) return "";
  const min = Math.round(s / 60);
  return `${min} min`;
}

function formatKm(m: number | null) {
  if (m == null) return "";
  return `${(m / 1000).toFixed(1)} km`;
}

function slugify(str: string): string {
  return str
    .toLowerCase()
    .replace(/[čć]/g, "c")
    .replace(/[šś]/g, "s")
    .replace(/[žź]/g, "z")
    .replace(/[đ]/g, "d")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

// Razčleni vneseno razdaljo v metrih. Vrne:
//   number  — veljavna nenegativna razdalja za shranjevanje,
//   null    — prazno polje (počisti razdaljo prek ItemUpdate),
//   NaN     — neveljaven vnos (ne shrani).
function parseDistanceMeters(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const meters = Number(trimmed.replace(",", "."));
  if (!Number.isFinite(meters) || meters < 0) return Number.NaN;
  return meters;
}

// ---------- Character budgets (warn only, never block) ----------

const BUDGET = {
  categoryLabel: 28,
  categorySublabel: 42,
  itemTitle: 48,
};

const TRUNCATE_HINT = "Daljše besedilo se lahko na telefonu odreže.";

function CharCounter({ value, max }: { value: string; max: number }) {
  const len = value.length;
  const over = len > max;
  return (
    <p className={`text-xs ${over ? "text-destructive font-medium" : len > max * 0.85 ? "text-amber-600" : "text-muted-foreground"}`}>
      {len}/{max}
      {over && <span className="ml-1">— {TRUNCATE_HINT}</span>}
    </p>
  );
}

// ---------- Autosave drafts ----------

function draftKey(entityType: string, id: string): string {
  return `s360:draft:${entityType}:${id}`;
}

/**
 * Persists form state to localStorage (debounced) while a dialog is open.
 * Returns a restored draft (if any & differs from stored values) and helpers.
 */
function useDraft<T extends Record<string, unknown>>(
  entityType: string,
  id: string,
  current: T,
  baseline: T,
) {
  const key = draftKey(entityType, id);
  const [restored, setRestored] = useState<T | null>(null);
  const [checked, setChecked] = useState(false);

  // On mount, check for an existing draft that differs from the baseline.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as T;
        if (JSON.stringify(parsed) !== JSON.stringify(baseline)) {
          setRestored(parsed);
        }
      }
    } catch {
      // ignore malformed drafts
    }
    setChecked(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // Debounced save of current form state. A pending write is flushed on
  // unmount (e.g. the preview selection moved on) so the last keystrokes
  // survive as a restorable draft; clear() cancels it for save/cancel.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<{ current: string; baseline: string } | null>(null);
  const writeDraft = useCallback((snapshot: { current: string; baseline: string }) => {
    try {
      if (snapshot.current === snapshot.baseline) localStorage.removeItem(key);
      else localStorage.setItem(key, snapshot.current);
    } catch {
      // ignore quota errors
    }
  }, [key]);
  useEffect(() => {
    if (!checked) return;
    if (timer.current) clearTimeout(timer.current);
    pending.current = { current: JSON.stringify(current), baseline: JSON.stringify(baseline) };
    timer.current = setTimeout(() => {
      if (pending.current) writeDraft(pending.current);
      pending.current = null;
    }, 500);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [current, baseline, key, checked, writeDraft]);
  useEffect(() => () => {
    if (pending.current) writeDraft(pending.current);
    pending.current = null;
  }, [writeDraft]);

  const clear = useCallback(() => {
    pending.current = null;
    if (timer.current) clearTimeout(timer.current);
    try {
      localStorage.removeItem(key);
    } catch {
      // ignore
    }
    setRestored(null);
  }, [key]);

  const discardRestored = useCallback(() => {
    pending.current = null;
    setRestored(null);
    try {
      localStorage.removeItem(key);
    } catch {
      // ignore
    }
  }, [key]);

  return { restored, clear, discardRestored };
}

function DraftNotice({ onDiscard }: { onDiscard: () => void }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
      <span>Obnovljen neshranjen osnutek</span>
      <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-amber-800 hover:text-amber-900" onClick={onDiscard}>
        Zavrzi
      </Button>
    </div>
  );
}

// ==========================================
// Section Dialog
// ==========================================

type SectionDialogProps =
  | { mode: "create"; tenantId: string; section?: undefined; scope?: "events" | "offer"; onDone: () => void }
  | { mode: "edit"; tenantId: string; section: Section; scope?: undefined; onDone: () => void };

export function SectionDialog({ mode, tenantId, section, scope, onDone }: SectionDialogProps) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);

  const initialTitle = section?.title ?? (scope === "events" ? "Dogodki" : scope === "offer" ? "Ponudba" : "");
  const [title, setTitle] = useState(initialTitle);
  const [icon, setIcon] = useState(section?.icon ?? suggestCategoryIcon(initialTitle));
  const iconManuallyChosen = useRef(mode === "edit");
  const [subtitle, setSubtitle] = useState(section?.subtitle ?? "");
  const [key, setKey] = useState(section?.key ?? scope ?? "");
  const [isVisible, setIsVisible] = useState(section?.isVisible ?? true);
  const groupDefs = mode === "edit" ? sectionGroupDefs(section.key) : null;
  const [groupOrder, setGroupOrder] = useState<string[]>(
    () => orderedSectionGroupDefs(groupDefs ?? [], section?.groupOrder).map((def) => def.key),
  );
  const draggedGroup = useRef<string | null>(null);
  const moveGroup = (from: number, to: number) => {
    if (from < 0 || to < 0 || from >= groupOrder.length || to >= groupOrder.length || from === to) return;
    setGroupOrder((order) => {
      const next = [...order];
      next.splice(to, 0, next.splice(from, 1)[0]!);
      return next;
    });
  };

  const baseline = {
    title: initialTitle,
    icon: section?.icon ?? suggestCategoryIcon(initialTitle),
    subtitle: section?.subtitle ?? "",
    key: section?.key ?? scope ?? "",
    isVisible: section?.isVisible ?? true,
    groupOrder: groupDefs ? orderedSectionGroupDefs(groupDefs, section?.groupOrder).map((def) => def.key) : [],
  };
  const current = { title, icon, subtitle, key, isVisible, groupOrder };
  const { restored, clear, discardRestored } = useDraft(
    "section",
    mode === "edit" ? section.id : scope ? `new-${scope}` : "new",
    current,
    baseline,
  );

  useEffect(() => {
    if (restored) {
      setTitle(restored.title);
      setIcon(restored.icon || suggestCategoryIcon(restored.title));
      iconManuallyChosen.current = true;
      setSubtitle(restored.subtitle);
      setKey(restored.key);
      setIsVisible(restored.isVisible);
      if (Array.isArray(restored.groupOrder) && groupDefs) {
        setGroupOrder(orderedSectionGroupDefs(groupDefs, restored.groupOrder).map((def) => def.key));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restored]);

  const refresh = () => refreshTenantAfterAdminWrite(queryClient, tenantId);

  const handleSave = async () => {
    const trimmedTitle = title.trim();
    const trimmedKey = scope ?? (key.trim() || slugify(trimmedTitle));
    if (!trimmedTitle || !trimmedKey || !icon.trim()) {
      alert("Naslov, ključ in ikona so obvezni.");
      return;
    }
    setBusy(true);
    try {
      if (mode === "create") {
        await createSection(tenantId, {
          title: trimmedTitle,
          key: trimmedKey,
          icon: icon.trim(),
          subtitle: subtitle.trim() || undefined,
        });
      } else {
        await updateSection(section.id, {
          title: trimmedTitle,
          key: trimmedKey,
          icon: icon.trim(),
          subtitle: subtitle.trim() || null,
          isVisible,
          ...(groupDefs && trimmedKey === section.key ? { groupOrder } : {}),
        });
      }
      clear();
      await refresh();
      onDone();
    } catch (error) {
      alert(mutationErrorMessage(error) ?? "Shranjevanje ni uspelo.");
      if (mode === "create" && scope === "offer" &&
          error && typeof error === "object" && "status" in error && error.status === 409) {
        try {
          await refresh();
        } catch (refreshError) {
          alert(mutationErrorMessage(refreshError) ?? "Ponudbe ni bilo mogoče osvežiti.");
        }
        clear();
        onDone();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = () => {
    clear();
    onDone();
  };

  useReportDirty(JSON.stringify(current) !== JSON.stringify(baseline));

  const handleDelete = async () => {
    if (!section) return;
    if (!confirm(`Premaknem sekcijo "${section.title}" v koš? Kategorije in vnosi ostanejo shranjeni.`)) return;
    setBusy(true);
    try {
      await trashSection(section.id);
      clear();
      await Promise.all([
        refresh(),
        queryClient.invalidateQueries({ queryKey: getGetTrashQueryKey(tenantId), exact: true }),
      ]);
      onDone();
    } catch {
      alert("Brisanje ni uspelo.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <DialogScrollBody>
      {restored && <DraftNotice onDiscard={discardRestored} />}
      <div className="space-y-1">
        <Label>Naslov *</Label>
        <Input
          value={title}
          onChange={(e) => {
            const nextTitle = e.target.value;
            setTitle(nextTitle);
            if (mode === "create") {
              if (!scope) setKey(slugify(nextTitle));
              if (!iconManuallyChosen.current) setIcon(suggestCategoryIcon(nextTitle));
            }
          }}
          placeholder="npr. Informacije"
          disabled={busy}
        />
      </div>
      <div className="space-y-1">
        <Label>Ikona *</Label>
        <CategoryIconPicker
          value={icon}
          name={title}
          disabled={busy}
          onChange={(nextIcon) => {
            iconManuallyChosen.current = true;
            setIcon(nextIcon);
          }}
        />
      </div>
      <div className="space-y-1">
        <Label>Ključ (slug)</Label>
        <Input
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="informacije"
          disabled={busy || Boolean(scope)}
        />
        <p className="text-xs text-muted-foreground">Enolični identifikator za sekcijo (male črke, brez presledkov).</p>
      </div>
      <div className="space-y-1">
        <Label>Podnaslov</Label>
        <Input
          value={subtitle}
          onChange={(e) => setSubtitle(e.target.value)}
          placeholder="Neobvezni podnaslov"
          disabled={busy}
        />
        <CharCounter value={subtitle} max={BUDGET.categorySublabel} />
      </div>
      {mode === "edit" && (
        <div className="flex items-center gap-2">
          <Switch
            id="section-visible"
            checked={isVisible}
            onCheckedChange={setIsVisible}
            disabled={busy}
          />
          <Label htmlFor="section-visible">Vidna gostom</Label>
        </div>
      )}
      {groupDefs && (
        <div className="space-y-2 border-t pt-4">
          <Label>VRSTNI RED ZAVIHKOV</Label>
          <p className="text-xs text-muted-foreground">Povlecite zavihek ali uporabite puščici. Prazni zavihki ostanejo na seznamu.</p>
          <div className="space-y-2">
            {groupOrder.map((groupKey, index) => (
              <div
                key={groupKey}
                onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; }}
                onDrop={(event) => {
                  event.preventDefault();
                  moveGroup(groupOrder.indexOf(draggedGroup.current ?? ""), index);
                  draggedGroup.current = null;
                }}
                className="flex items-center gap-2 rounded-lg border bg-white px-3 py-2"
              >
                <span
                  draggable={!busy}
                  aria-label={`Povlecite ${groupDefs.find((def) => def.key === groupKey)?.adminLabel}`}
                  onDragStart={(event) => {
                    draggedGroup.current = groupKey;
                    event.dataTransfer.effectAllowed = "move";
                  }}
                  onDragEnd={() => { draggedGroup.current = null; }}
                  className="cursor-grab"
                >
                  <GripVertical className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                </span>
                <span className="flex-1 text-sm font-medium">{groupDefs.find((def) => def.key === groupKey)?.adminLabel}</span>
                <button type="button" aria-label={`Premakni ${groupDefs.find((def) => def.key === groupKey)?.adminLabel} gor`} disabled={busy || index === 0} onClick={() => moveGroup(index, index - 1)} className="p-1 disabled:opacity-30"><ChevronUp className="h-4 w-4" /></button>
                <button type="button" aria-label={`Premakni ${groupDefs.find((def) => def.key === groupKey)?.adminLabel} dol`} disabled={busy || index === groupOrder.length - 1} onClick={() => moveGroup(index, index + 1)} className="p-1 disabled:opacity-30"><ChevronDown className="h-4 w-4" /></button>
              </div>
            ))}
          </div>
        </div>
      )}
      </DialogScrollBody>
      <DialogFooter className="gap-2 flex-wrap shrink-0 border-t pt-3">
        {mode === "edit" && (
          <Button variant="destructive" size="sm" onClick={handleDelete} disabled={busy} className="mr-auto">
            {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
            Izbriši sekcijo
          </Button>
        )}
        <Button variant="outline" onClick={handleCancel} disabled={busy}>
          Prekliči
        </Button>
        <Button onClick={handleSave} disabled={busy}>
          {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
          {mode === "create" ? "Ustvari" : "Shrani"}
        </Button>
      </DialogFooter>
    </div>
  );
}

// ==========================================
// EditDialog — shared shell for all content edit dialogs.
// Centred in the viewport (never anchored to the row), capped at
// min(86vh, 900px) with the BODY scrolling internally; on narrow windows it
// becomes a full-height sheet. Header (title + X) and footer stay fixed —
// the form dialogs render their fields inside <DialogScrollBody> and their
// buttons in a shrink-0 DialogFooter, so Save is always reachable.
// Escape / backdrop close it; with unsaved changes we ask first (the form
// reports dirtiness through DirtyCtx).
// ==========================================

const DirtyCtx = createContext<(dirty: boolean) => void>(() => {});

/** Form dialogs call this every render with their current dirty state. */
function useReportDirty(dirty: boolean) {
  const report = useContext(DirtyCtx);
  useEffect(() => {
    report(dirty);
    return () => report(false);
  }, [dirty, report]);
}

/** Scrollable middle part of an EditDialog. */
function DialogScrollBody({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto space-y-4 -mx-2 px-2 pb-1">
      {children}
    </div>
  );
}

export function EditDialog({
  open,
  onOpenChange,
  title,
  children,
  inline = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: React.ReactNode;
  /** Render the same form in the left panel instead of a modal (preview click-to-edit). */
  inline?: boolean;
}) {
  const dirtyRef = useRef(false);
  const preview = usePreviewEdit();
  const reportPreviewDirty = useRef(preview.reportDirty);
  reportPreviewDirty.current = preview.reportDirty;
  const inlineRef = useRef(inline);
  inlineRef.current = inline;
  const setDirty = useCallback((d: boolean) => {
    dirtyRef.current = d;
    if (inlineRef.current) reportPreviewDirty.current(d);
  }, []);
  useEffect(() => {
    if (!inline || !open) return;
    reportPreviewDirty.current(dirtyRef.current);
    return () => reportPreviewDirty.current(false);
  }, [inline, open]);
  if (inline) {
    if (!open) return null;
    const requestClose = () => {
      if (dirtyRef.current && !confirm("Imate neshranjene spremembe. Zaprem brez shranjevanja?")) return;
      onOpenChange(false);
    };
    return (
      <div
        data-preview-inline-editor
        data-testid="panel-preview-inline-editor"
        role="region"
        aria-label={title}
        onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); requestClose(); } }}
        className="mt-2 mb-3 flex min-w-0 max-h-[min(82vh,900px)] flex-col gap-3 overflow-hidden rounded-[14px] border-2 border-[#157347] bg-white p-4 shadow-[0_8px_24px_-12px_rgba(21,115,71,0.45)]"
      >
        <div className="flex shrink-0 items-center justify-between gap-2">
          <p className="text-[15px] font-extrabold text-[#14201F]">{title}</p>
          <button type="button" onClick={requestClose} data-testid="button-preview-inline-close" aria-label="Zapri urejanje" className="rounded-md p-1 text-[#66716A] hover:bg-[#F4F6F2] hover:text-[#14201F]">
            <XCircle className="h-4 w-4" />
          </button>
        </div>
        <DirtyCtx.Provider value={setDirty}>{children}</DirtyCtx.Provider>
      </div>
    );
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v && dirtyRef.current && !confirm("Imate neshranjene spremembe. Zaprem brez shranjevanja?")) {
          return; // keep it open
        }
        onOpenChange(v);
      }}
    >
      <DialogContent className="overflow-hidden max-sm:h-dvh max-sm:max-h-dvh max-sm:rounded-none">
        <DialogHeader className="shrink-0">
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DirtyCtx.Provider value={setDirty}>{children}</DirtyCtx.Provider>
      </DialogContent>
    </Dialog>
  );
}

// ==========================================
// Category Dialog
// ==========================================

type CategoryDialogProps =
  | { mode: "create"; tenantId: string; sectionId: string; sectionKey?: string; category?: undefined; onDone: () => void }
  | { mode: "edit"; tenantId: string; sectionId: string; sectionKey?: string; category: Category; onDone: () => void };

export function CategoryDialog({ mode, tenantId, sectionId, sectionKey, category, onDone }: CategoryDialogProps) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const { data: tenantContent } = useGetTenant(tenantId);
  const originalSectionId = mode === "edit"
    ? tenantContent?.sections?.find(section => section.categories?.some(entry => entry.id === category.id))?.id ?? ""
    : sectionId;
  const [chosenSectionId, setTargetSectionId] = useState("");
  const targetSectionId = chosenSectionId || originalSectionId;

  // Ponudba/Nastanitev use their own group sets; everything else keeps the
  // Okolica groups. A stored value outside the section's set (e.g. the column
  // default) is displayed — and saved — as the section's first group, exactly
  // matching the guest-side fallback.
  const groupDefs = sectionGroupDefs(sectionKey) ?? EXPLORE_GROUPS;
  // Edit mode keeps the RAW stored value — a value outside the section's set
  // (legacy data) renders the select empty and is preserved on save unless the
  // host explicitly picks a group. The guest side already shows such
  // categories under the section's first group without rewriting data.
  const initialGroup = category
    ? (category.exploreGroup ?? "")
    : groupDefs[0]!.key;
  const groupFieldLabel =
    sectionKey === "offer"
      ? "Skupina v Ponudbi *"
      : sectionKey === "stay"
        ? "Skupina v Nastanitvi *"
        : "Skupina v Okolici *";
  const groupFieldHint =
    sectionKey === "offer"
      ? "Določa zavihek, pod katerim gost vidi to kategorijo na zaslonu Ponudba."
      : sectionKey === "stay"
        ? "Določa zavihek, pod katerim gost vidi to kategorijo na zaslonu Nastanitev."
        : "Določa zavihek, pod katerim gost vidi to kategorijo na zaslonu Okolica.";

  const [label, setLabel] = useState(category?.label ?? "");
  const [icon, setIcon] = useState(category?.icon ?? "catalog:auto");
  const iconManuallyChosen = useRef(mode === "edit");
  const [layout, setLayout] = useState(category?.layout ?? "text");
  const [exploreGroup, setExploreGroup] = useState<string>(initialGroup);
  const [isVisible, setIsVisible] = useState(category?.isVisible ?? true);

  const baseline = {
    targetSectionId: originalSectionId,
    label: category?.label ?? "",
    icon: category?.icon ?? "catalog:auto",
    layout: category?.layout ?? "text",
    exploreGroup: initialGroup,
    isVisible: category?.isVisible ?? true,
  };
  const current = { label, icon, layout, exploreGroup, isVisible, targetSectionId };
  const { restored, clear, discardRestored } = useDraft(
    "category",
    mode === "edit" ? category.id : `new-${sectionId}`,
    current,
    baseline,
  );

  useEffect(() => {
    if (restored) {
      setTargetSectionId(restored.targetSectionId ?? "");
      setLabel(restored.label);
      setIcon(restored.icon);
      iconManuallyChosen.current = true;
      setLayout(restored.layout);
      setExploreGroup(restored.exploreGroup ?? groupDefs[0]!.key);
      setIsVisible(restored.isVisible);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restored]);

  const refresh = async () => {
    await Promise.all([
      refreshTenantAfterAdminWrite(queryClient, tenantId),
      // Host onboarding reads the same canonical category tree. Invalidating
      // this cache exposes the admin-created row on the next/active host read;
      // its dirty-draft hydration guard preserves concurrent local typing.
      queryClient.invalidateQueries({ queryKey: ["host-onboarding"] }),
      queryClient.invalidateQueries({
        queryKey: getListTenantTranslationsQueryKey(tenantId),
      }),
      queryClient.invalidateQueries({
        queryKey: getGetTranslationOverviewQueryKey(tenantId),
        exact: true,
      }),
    ]);
  };

  const handleSave = async () => {
    if (!label.trim() || !icon.trim() || !layout) {
      alert("Ime, ikona in razporeditev so obvezni.");
      return;
    }
    setBusy(true);
    try {
      if (mode === "create") {
        await createCategory(sectionId, {
          label: label.trim(),
          icon: icon.trim(),
          layout,
          exploreGroup: exploreGroup as CategoryInputExploreGroup,
        });
      } else {
        await updateCategory(category.id, {
          ...(targetSectionId && targetSectionId !== originalSectionId ? { sectionId: targetSectionId } : {}),
          label: label.trim(),
          icon: icon.trim(),
          layout,
          // Only persist a group the host actually changed — an untouched
          // legacy value stays exactly as stored.
          ...(exploreGroup !== initialGroup
            ? { exploreGroup: exploreGroup as CategoryInputExploreGroup }
            : {}),
          isVisible,
        });
      }
      clear();
      await refresh();
      onDone();
    } catch {
      alert("Shranjevanje ni uspelo.");
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = () => {
    clear();
    onDone();
  };

  useReportDirty(JSON.stringify(current) !== JSON.stringify(baseline));

  const handleDelete = async () => {
    if (!category) return;
    if (!confirm(`Izbrišem kategorijo "${category.label}"? Premaknjena bo v "Nedavno izbrisano" in jo lahko obnovite še 30 dni (skupaj z vnosi v njej).`)) return;
    setBusy(true);
    try {
      await deleteCategory(category.id);
      clear();
      await Promise.all([
        refresh(),
        queryClient.invalidateQueries({ queryKey: getGetTrashQueryKey(tenantId), exact: true }),
      ]);
      onDone();
    } catch {
      alert("Brisanje ni uspelo.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <DialogScrollBody>
      {restored && <DraftNotice onDiscard={discardRestored} />}
      {mode === "edit" && <div className="space-y-1">
        <Label>Sekcija</Label>
        <Select value={targetSectionId} onValueChange={setTargetSectionId} disabled={busy}>
          <SelectTrigger data-help="Izberite sekcijo, v katero premaknete to kategorijo z vsemi vnosi." aria-label="Sekcija"><SelectValue /></SelectTrigger>
          <SelectContent>
            {tenantContent?.sections?.map(section => <SelectItem key={section.id} value={section.id}>
              {section.title}{section.isVisible === false ? " — Skrito za goste" : ""}
            </SelectItem>)}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">Kategorija z vsemi vnosi bo na koncu izbrane sekcije. Sprememba velja za goste po ponovni objavi.</p>
      </div>}
      <div className="space-y-1">
        <Label>Ime kategorije *</Label>
        <Input
          value={label}
          onChange={(e) => {
            const nextLabel = e.target.value;
            setLabel(nextLabel);
          }}
          placeholder="npr. Restavracije"
          disabled={busy}
        />
        <CharCounter value={label} max={BUDGET.categoryLabel} />
      </div>
      <div className="space-y-1">
        <Label>Ikona *</Label>
        <CategoryIconPicker
          value={icon}
          name={label}
          catalog
          disabled={busy}
          onChange={(nextIcon) => {
            iconManuallyChosen.current = true;
            setIcon(nextIcon);
          }}
        />
      </div>
      <div className="space-y-1">
        <Label>Razporeditev *</Label>
        <Select value={layout} onValueChange={setLayout} disabled={busy}>
          <SelectTrigger data-help="Izberite, kako so vnosi te kategorije prikazani gostom (npr. kartice ali seznam).">
            <SelectValue placeholder="Izberite razporeditev" />
          </SelectTrigger>
          <SelectContent>
            {LAYOUT_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <Label>{groupFieldLabel}</Label>
        <Select
          value={exploreGroup}
          onValueChange={(value) => setExploreGroup(value)}
          disabled={busy}
        >
          <SelectTrigger data-help="Izberite skupino (zavihek) v vodniku, v kateri je ta kategorija.">
            <SelectValue placeholder="Izberite skupino" />
          </SelectTrigger>
          <SelectContent>
            {groupDefs.map((group) => (
              <SelectItem key={group.key} value={group.key}>
                {group.adminLabel}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">{groupFieldHint}</p>
      </div>
      {mode === "edit" && (
        <div className="flex items-center gap-2">
          <Switch
            id="cat-visible"
            checked={isVisible}
            onCheckedChange={setIsVisible}
            disabled={busy}
          />
          <Label htmlFor="cat-visible">Aktivna za to namestitev</Label>
        </div>
      )}
      </DialogScrollBody>
      <DialogFooter className="gap-2 flex-wrap shrink-0 border-t pt-3">
        {mode === "edit" && (
          <Button variant="destructive" size="sm" onClick={handleDelete} disabled={busy} className="mr-auto">
            {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
            Izbriši kategorijo
          </Button>
        )}
        <Button variant="outline" onClick={handleCancel} disabled={busy}>
          Prekliči
        </Button>
        <Button onClick={handleSave} disabled={busy}>
          {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
          {mode === "create" ? "Ustvari" : "Shrani"}
        </Button>
      </DialogFooter>
    </div>
  );
}

// ==========================================
// Item Dialog
// ==========================================

// Štiri preizkušene barve — iste za vse stranke, da izdelek ostane ena
// družina; poljubna barva je dovoljena (barvne-ploscice.md).
const TINT_SUGGESTIONS = [
  { hex: "#3B78DC", name: "Modra — povezljivost, informacije" },
  { hex: "#2F6F62", name: "Zelenomodra — navodila, kako stvari delujejo" },
  { hex: "#14201F", name: "Skoraj črna — ure, prihod in odhod" },
  { hex: "#C4552E", name: "Terakota — pravila in opozorila" },
];

function toDateTimeLocal(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function toEventStartIso(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

type ItemDialogProps =
  | { mode: "create"; tenantId: string; categoryId: string; sectionKey?: string; category?: Category; sectionCategories?: Category[]; allCategories?: Category[]; operatorPlaceCreation?: boolean; item?: undefined; onDone: () => void }
  | { mode: "edit"; tenantId: string; categoryId: string; sectionKey?: string; category?: Category; sectionCategories?: Category[]; allCategories?: Category[]; operatorPlaceCreation?: boolean; item: Item; onDone: () => void };

export function bulletsToText(bullets: string[] | null | undefined): string {
  return Array.isArray(bullets) ? bullets.filter((b) => typeof b === "string").join("\n") : "";
}

export function textToBullets(text: string): string[] {
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

export function ContentDraftAccess({ allowed, children }: { allowed: boolean; children: React.ReactNode }) {
  // Layout-transparent permission boundary: the form must remain a flex item
  // of EditDialog so its min-h-0 body shrinks, not its footer spilling into
  // subsequent rows. Keep native fieldset disabling when access is revoked.
  return (
    <>
      {!allowed && <p role="status" data-testid="status-content-draft-restricted" className="shrink-0 rounded-xl border bg-muted p-3 text-sm">
        Način upravljanja se je spremenil. Osnutek ostaja odprt; urejanje in shranjevanje te vsebine zdaj opravi Smart360.
      </p>}
      <fieldset disabled={!allowed} className="contents">{children}</fieldset>
    </>
  );
}

export function ItemDialog(props: ItemDialogProps) {
  const { mode, operatorPlaceCreation, sectionKey, tenantId, categoryId, sectionCategories, allCategories, onDone } = props;
  // Choose once per opened dialog: changing management mode must neither change
  // hook order nor replace a user's in-progress place form with a blank item form.
  const [placeCreation] = useState(() => mode === "create" && operatorPlaceCreation && (sectionKey === "explore" || sectionKey === "services"));
  if (placeCreation) {
    return <ContentDraftAccess allowed={Boolean(operatorPlaceCreation)}>
      <OkolicaPlaceCreate tenantId={tenantId} categoryId={categoryId} sectionCategories={sectionCategories} allCategories={allCategories} onDone={onDone} />
    </ContentDraftAccess>;
  }
  return <OrdinaryItemDialog {...props} />;
}

function OrdinaryItemDialog({ mode, tenantId, categoryId, sectionKey, category: rowCategory, sectionCategories, allCategories, item, onDone }: ItemDialogProps) {
  const queryClient = useQueryClient();
  const permissions = useTenantPermissions(tenantId);
  const category = (rowCategory?.id === categoryId ? rowCategory : undefined)
    || sectionCategories?.find((candidate) => candidate.id === categoryId)
    || allCategories?.find((candidate) => candidate.id === categoryId);
  // Event categories always carry a Termin; any other entry (activity, tour,
  // offer…) may opt into one (owner, Dec 2026) and then appears in Program.
  const eventCategoryItem = isEventScheduleItem(sectionKey, category);
  const initialScheduleOn = isEventScheduleItem(sectionKey, category, item);
  const [scheduleOn, setScheduleOn] = useState(initialScheduleOn);
  const editingSchedule = eventCategoryItem || scheduleOn;
  const [busy, setBusy] = useState(false);
  const itemId = mode === "edit" ? item.id : "";
  const itemEditorIdRef = useRef(itemId);
  useEffect(() => {
    itemEditorIdRef.current = itemId;
    return () => {
      itemEditorIdRef.current = "";
    };
  }, [itemId]);
  const creatorStatus = useGetItemCreatorStatus(itemId, {
    query: {
      enabled: mode === "edit",
      queryKey: getGetItemCreatorStatusQueryKey(itemId),
      refetchOnMount: "always",
      refetchOnWindowFocus: true,
    },
  });

  // Deferred media (new item): the grid queues files locally; Shrani creates
  // the item, then uploads them to it. If the dialog stays open after a
  // failed upload, the item already exists — remember its id so a second
  // Shrani updates it instead of creating a duplicate.
  const mediaRef = useRef<ItemMediaEditorHandle>(null);
  const createdIdRef = useRef<string | null>(null);
  const [pendingCount, setPendingCount] = useState(0);

  const [title, setTitle] = useState(item?.title ?? "");
  const [body, setBody] = useState(item?.body ?? "");
  const [eventStart, setEventStart] = useState(toDateTimeLocal(item?.eventStart));
  const [eventScheduleDraft, setEventScheduleDraft] = useState(() => scheduleDraft(item?.eventSchedule, item?.eventStart));
  const [scheduleError, setScheduleError] = useState("");
  const [price, setPrice] = useState(item?.price ?? "");
  const [priceUnit, setPriceUnit] = useState(item?.priceUnit ?? "");
  const [phone, setPhone] = useState(item?.phone ?? "");
  const [bulletsText, setBulletsText] = useState(bulletsToText(item?.bullets));
  // Razdalja v metrih (neobvezno): prazno = brez razdalje. Hranimo kot niz,
  // da lahko polje eksplicitno počistimo (pošljemo null prek ItemUpdate).
  const [distanceMeters, setDistanceMeters] = useState(
    item?.distanceMeters != null ? String(item.distanceMeters) : "",
  );
  const [pinLatitude, setPinLatitude] = useState("");
  const [pinLongitude, setPinLongitude] = useState("");
  const [pinLocation, setPinLocation] = useState("");
  const [pinSaving, setPinSaving] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinDuplicate, setPinDuplicate] = useState<PlaceDuplicateMatch | null>(null);
  const [isVisible, setIsVisible] = useState(item?.isVisible ?? true);
  // Barvna ploščica: prazno = fotografija, kot doslej (barvne-ploscice.md).
  const [tint, setTint] = useState(item?.tint ?? "");
  // Oblika okvirja fotografij: prazno = ležeče 5:3 (izrez-wifi-eposta.md §1b).
  const [frame, setFrame] = useState(item?.frame ?? "");
  const [orderEnabled, setOrderEnabled] = useState(item?.orderEnabled ?? false);
  const [soldOut, setSoldOut] = useState(item?.soldOut ?? false);
  const [producerName, setProducerName] = useState(item?.producerName ?? "");
  const [producerNote, setProducerNote] = useState(item?.producerNote ?? "");
  const translationsQuery = useListTranslations(
    { model: "item", recordId: itemId },
    {
      query: {
        enabled: mode === "edit",
        queryKey: getListTranslationsQueryKey({ model: "item", recordId: itemId }),
      },
    },
  );
  const [translationDrafts, setTranslationDrafts] = useState<ItemTranslationLanguageDraft[]>([]);
  const [translationBaseline, setTranslationBaseline] = useState<ItemTranslationLanguageDraft[]>([]);
  const [generatedTranslation, setGeneratedTranslation] = useState<{
    source: string;
    fields: ItemTranslationRefreshField[];
  } | null>(null);
  const translationsInitializedRef = useRef(false);
  const [translationError, setTranslationError] = useState("");
  const translationDraftsRef = useRef<ItemTranslationLanguageDraft[]>([]);
  translationDraftsRef.current = translationDrafts;
  useEffect(() => {
    if (mode !== "edit" || !translationsQuery.data || translationsInitializedRef.current) return;
    const drafts = buildItemLanguageDrafts(
      { title: item.title ?? "", description: item.body ?? "" },
      translationsQuery.data,
    );
    translationsInitializedRef.current = true;
    setTranslationDrafts(drafts.filter((draft) => draft.language !== "sl"));
    setTranslationBaseline(drafts.filter((draft) => draft.language !== "sl"));
  }, [item, mode, translationsQuery.data]);
  const allLanguageDrafts = buildItemLanguageDrafts(
    { title, description: body },
    [],
  ).map((draft) =>
    draft.language === "sl"
      ? draft
      : translationDrafts.find((candidate) => candidate.language === draft.language) ?? draft
  );
  const translationRefresh = itemTranslationRefreshFields(
    { title: item?.title ?? "", description: item?.body ?? "" },
    allLanguageDrafts,
    translationsQuery.data ?? [],
  );
  const hasMissingTranslation = translationRefresh.some((entry) => entry.missing);
  const sourceDraftRef = useRef("");
  sourceDraftRef.current = JSON.stringify({ title, body });
  const translateMissing = useTranslateMissingItemFields();
  const recomputeDistance = useRecomputeItemDistance({
    mutation: {
      onSuccess: async (status) => {
        setDistanceMeters(status.distanceMeters != null ? String(status.distanceMeters) : "");
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: getGetItemCreatorStatusQueryKey(itemId) }),
          refreshTenantAfterAdminWrite(queryClient, tenantId),
        ]);
      },
    },
  });

  const baseline = {
    title: item?.title ?? "",
    body: item?.body ?? "",
    eventStart: toDateTimeLocal(item?.eventStart),
    scheduleOn: initialScheduleOn,
    eventScheduleDraft: scheduleDraft(item?.eventSchedule, item?.eventStart),
    price: item?.price ?? "",
    priceUnit: item?.priceUnit ?? "",
    phone: item?.phone ?? "",
    bullets: bulletsToText(item?.bullets),
    distanceMeters: item?.distanceMeters != null ? String(item.distanceMeters) : "",
    isVisible: item?.isVisible ?? true,
    tint: item?.tint ?? "",
    frame: item?.frame ?? "",
    orderEnabled: item?.orderEnabled ?? false,
    soldOut: item?.soldOut ?? false,
    producerName: item?.producerName ?? "",
    producerNote: item?.producerNote ?? "",
  };
  const current = {
    title,
    body,
    eventStart,
    scheduleOn,
    eventScheduleDraft,
    price,
    priceUnit,
    phone,
    bullets: bulletsText,
    distanceMeters: creatorStatus.data?.activeMaterialization
      ? baseline.distanceMeters
      : distanceMeters,
    isVisible,
    tint,
    frame,
    orderEnabled,
    soldOut,
    producerName,
    producerNote,
  };
  const { restored, clear, discardRestored } = useDraft(
    "item",
    mode === "edit" ? item.id : `new-${categoryId}`,
    current,
    baseline,
  );

  useEffect(() => {
    if (restored) {
      setTitle(restored.title);
      setBody(restored.body);
      setEventStart(restored.eventStart ?? "");
      setScheduleOn(restored.scheduleOn ?? initialScheduleOn);
      setEventScheduleDraft(restored.eventScheduleDraft ?? scheduleDraft(item?.eventSchedule, item?.eventStart));
      setPrice(restored.price);
      setPriceUnit(restored.priceUnit);
      setPhone(restored.phone);
      setBulletsText(typeof restored.bullets === "string" ? restored.bullets : bulletsToText(item?.bullets));
      setDistanceMeters(restored.distanceMeters ?? "");
      setIsVisible(restored.isVisible);
      setTint(restored.tint ?? "");
      setFrame(restored.frame ?? "");
      setOrderEnabled(restored.orderEnabled ?? false);
      setSoldOut(restored.soldOut ?? false);
      setProducerName(restored.producerName ?? "");
      setProducerNote(restored.producerNote ?? "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restored]);

  useEffect(() => {
    if (creatorStatus.data?.activeMaterialization) {
      setDistanceMeters(
        creatorStatus.data.distanceMeters != null ? String(creatorStatus.data.distanceMeters) : "",
      );
    }
  }, [creatorStatus.data]);

  const refresh = () => refreshTenantAfterAdminWrite(queryClient, tenantId);
  const creatorStatusReady = mode !== "edit" ||
    (!creatorStatus.isLoading && !creatorStatus.isError && creatorStatus.data !== undefined);

  const clearsDescription = mode === "edit" && hasMeaningfulItemDraftText(item.body ?? "") && !hasMeaningfulItemDraftText(body);
  const handleSave = async () => {
    if (editingSchedule) {
      const error = validateSchedule(eventScheduleDraft);
      if (error) {
        setScheduleError(error);
        return;
      }
      setScheduleError("");
    }
    if (generatedTranslation && generatedTranslation.source !== sourceDraftRef.current) {
      alert("Slovenski izvirnik se je po prevajanju spremenil. Pred shranjevanjem prevode posodobite znova.");
      return;
    }
    if (mode === "edit" && !creatorStatusReady) {
      alert("Stanja koordinat ni bilo mogoče preveriti. Razdalje ni varno shraniti.");
      return;
    }
    const machineOwnedDistance = creatorStatus.data?.activeMaterialization === true;
    const distanceValue = machineOwnedDistance ? null : parseDistanceMeters(distanceMeters);
    if (Number.isNaN(distanceValue)) {
      alert("Razdalja mora biti nenegativno število metrov (ali prazno).");
      return;
    }
    if (clearsDescription && !window.confirm("Izbrisali boste slovenski opis in vse njegove prevode, tudi morebitne ročne popravke. Naslovi in fotografije ostanejo. Besedila ne gredo v koš. Shranim spremembe?")) return;
    setBusy(true);
    try {
      if (mode === "create") {
        let id = createdIdRef.current;
        if (!id) {
          const created = await createItem(categoryId, {
            title: title.trim() || undefined,
            body: body.trim() || undefined,
            ...(editingSchedule
              ? { eventSchedule: scheduleFromDraft(eventScheduleDraft) }
              : { eventStart: toEventStartIso(eventStart) ?? undefined }),
            price: price.trim() || undefined,
            priceUnit: priceUnit.trim() || undefined,
            phone: phone.trim() || undefined,
            ...(textToBullets(bulletsText).length ? { bullets: textToBullets(bulletsText) } : {}),
            distanceMeters: distanceValue ?? undefined,
            tint: tint || undefined,
            frame: (frame || undefined) as any,
            orderEnabled,
            soldOut,
            producerName: producerName.trim() || undefined,
            producerNote: producerNote.trim() || undefined,
          } as Parameters<typeof createItem>[1]);
          id = created.id;
          createdIdRef.current = id;
        } else {
          // Item was created on a previous Shrani whose uploads failed —
          // update it instead of creating a duplicate.
          await updateItem(id, {
            title: title.trim() || null,
            body: body.trim() || null,
            ...(editingSchedule
              ? { eventSchedule: scheduleFromDraft(eventScheduleDraft) }
              : { eventStart: toEventStartIso(eventStart) }),
            price: price.trim() || null,
            priceUnit: priceUnit.trim() || null,
            phone: phone.trim() || null,
            bullets: textToBullets(bulletsText),
            distanceMeters: distanceValue,
            isVisible,
            tint: tint || null,
          frame: (frame || null) as any,
          orderEnabled,
          soldOut,
          producerName: producerName.trim() || null,
          producerNote: producerNote.trim() || null,
          } as Parameters<typeof updateItem>[1]);
        }
        // Upload the queued media to the fresh item, one by one, with the
        // progress shown in the grid. On a failure the dialog stays open:
        // the item exists, the failed file is red, Shrani retries it.
        if (mediaRef.current) {
          const allOk = await mediaRef.current.uploadAllTo(id);
          if (!allOk) {
            await refresh();
            alert("Vnos je shranjen, a nekatere datoteke se niso naložile. Neuspele so označene rdeče — »Shrani« jih poskusi znova.");
            setBusy(false);
            return;
          }
        }
      } else {
        await updateItem(item.id, {
          title: title.trim() || null,
          body: body.trim() || null,
          ...(editingSchedule
            ? { eventSchedule: scheduleFromDraft(eventScheduleDraft) }
            : { eventStart: toEventStartIso(eventStart), ...(item?.eventSchedule ? { eventSchedule: null } : {}) }),
          price: price.trim() || null,
          priceUnit: priceUnit.trim() || null,
          phone: phone.trim() || null,
          // Only send bullets when edited, so untouched entries keep their stored array.
          ...(bulletsText !== baseline.bullets ? { bullets: textToBullets(bulletsText) } : {}),
          ...(!machineOwnedDistance ? { distanceMeters: distanceValue } : {}),
          isVisible,
          tint: tint || null,
          frame: (frame || null) as any,
          orderEnabled,
          soldOut,
          producerName: producerName.trim() || null,
          producerNote: producerNote.trim() || null,
        } as Parameters<typeof updateItem>[1]);
        const originalDrafts = buildItemLanguageDrafts(
          { title: item.title ?? "", description: item.body ?? "" },
          translationsQuery.data ?? [],
        );
        const writes = changedItemTranslationWrites(
          item.id,
          originalDrafts,
          allLanguageDrafts,
          translationsQuery.data ?? [],
          generatedTranslation?.fields ?? [],
        ).filter(write => !clearsDescription || write.field === "title");
        await Promise.all(writes.map((data) => upsertTranslation(data)));
        if (writes.length || clearsDescription) {
          await queryClient.invalidateQueries({
            predicate: (query) => String(query.queryKey[0] ?? "").includes("translations"),
          });
        }
      }
      clear();
      await refresh();
      onDone();
    } catch (error) {
      alert(`Shranjevanje ni uspelo: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = () => {
    itemEditorIdRef.current = "";
    mediaRef.current?.discardPending();
    clear();
    onDone();
  };

  useReportDirty(
    JSON.stringify(current) !== JSON.stringify(baseline) ||
    JSON.stringify(translationDrafts) !== JSON.stringify(translationBaseline) ||
    pendingCount > 0,
  );

  const handleDelete = async () => {
    if (!item) return;
    if (!confirm(`Izbrišem vnos "${item.title || "(Brez naslova)"}"? Premaknjen bo v "Nedavno izbrisano" in ga lahko obnovite še 30 dni.`)) return;
    setBusy(true);
    try {
      await deleteItem(item.id);
      clear();
      await Promise.all([
        refresh(),
        queryClient.invalidateQueries({ queryKey: getGetTrashQueryKey(tenantId), exact: true }),
      ]);
      onDone();
    } catch {
      alert("Brisanje ni uspelo.");
    } finally {
      setBusy(false);
    }
  };

  const savePin = async () => {
    const errors = validateManualPlace({
      manualName: item?.title ?? "",
      locationText: pinLocation,
      latitude: pinLatitude,
      longitude: pinLongitude,
    });
    if (errors.locationText || errors.latitude || errors.longitude) {
      setPinError(errors.locationText || errors.latitude || errors.longitude || null);
      return;
    }
    setPinSaving(true);
    setPinError(null);
    setPinDuplicate(null);
    try {
      const response = await fetch(`/api/admin/items/${encodeURIComponent(itemId)}/coordinates`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          latitude: Number(pinLatitude),
          longitude: Number(pinLongitude),
          locationText: pinLocation.trim(),
        }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({})) as { error?: string; duplicateMatch?: PlaceDuplicateMatch };
        if (body.duplicateMatch?.kind === "item" || body.duplicateMatch?.kind === "archived") setPinDuplicate(body.duplicateMatch);
        throw new Error(body.error || "Lokacije ni bilo mogoče shraniti.");
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getGetItemCreatorStatusQueryKey(itemId) }),
        refreshTenantAfterAdminWrite(queryClient, tenantId),
        queryClient.invalidateQueries({ queryKey: getOwnerOnboardingQueryKey(tenantId) }),
      ]);
      setPinLatitude("");
      setPinLongitude("");
      setPinLocation("");
    } catch (error) {
      setPinError(error instanceof Error ? error.message : "Lokacije ni bilo mogoče shraniti.");
    } finally {
      setPinSaving(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <DialogScrollBody>
      {restored && <DraftNotice onDiscard={discardRestored} />}
      <div className="space-y-1" data-preview-field="title">
        <Label>Naslov</Label>
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={entryNamePlaceholder(category, sectionKey)}
          disabled={busy}
        />
        <CharCounter value={title} max={BUDGET.itemTitle} />
      </div>
      {!eventCategoryItem && (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" disabled={busy} data-testid="item-schedule-toggle"
            data-help={scheduleOn ? "Odstrani termin s tega vnosa; po objavi ga gostje ne vidijo več v Programu." : "Doda vnosu termin (en dan, obdobje od–do ali tedensko, z uro ali brez); po objavi se prikaže v Programu."}
            onClick={() => { setScheduleOn(!scheduleOn); setScheduleError(""); }}>
            {scheduleOn ? "Odstrani termin" : "Dodaj termin"}
          </Button>
          {!scheduleOn && <span className="text-xs text-[#66716A]">Za aktivnosti in drugo, kar je vezano na datum ali obdobje.</span>}
        </div>
      )}
      {editingSchedule && (
        <EventScheduleEditor draft={eventScheduleDraft} onChange={setEventScheduleDraft} disabled={busy} error={scheduleError} />
      )}
      <div className="space-y-1" data-preview-field="body">
        <Label>Opis / besedilo</Label>
        <RichTextEditor
          value={body}
          onChange={setBody}
          placeholder="Kratko besedilo ali opis…"
          disabled={busy}
        />
      </div>
      {mode === "edit" && (
        <div className="space-y-3 rounded-md border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="font-semibold">Prevodi naslova in opisa</h4>
              <p className="text-xs text-muted-foreground">
                Slovenščina je v poljih zgoraj. Predlogi ostanejo osnutek do klika »Shrani«.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={
                busy ||
                translationsQuery.isLoading ||
                translationsQuery.isError ||
                translateMissing.isPending ||
                translationRefresh.length === 0
              }
              title={
                translationsQuery.isError
                  ? "Prevodov tega vnosa ni bilo mogoče naložiti"
                  : !translationsQuery.isLoading && !translateMissing.isPending && translationRefresh.length === 0
                    ? "Ni ničesar za prevesti: vsi jeziki so prevedeni ali pa je slovenski naslov in opis prazen"
                    : undefined
              }
              onClick={() => {
                const scopedItemId = item.id;
                const scopedSource = sourceDraftRef.current;
                const scopedRefresh = translationRefresh;
                const requestDrafts = allLanguageDrafts;
                const protectedFields = scopedRefresh.filter((entry) => {
                  const target = allLanguageDrafts.find((draft) => draft.language === entry.language);
                  return target && (entry.field === "title"
                    ? target.title.replace(/<[^>]*>/g, "").trim()
                    : target.description.replace(/<[^>]*>/g, "").replace(/&nbsp;|&#160;/gi, " ").trim());
                });
                if (protectedFields.length) {
                  const protectedLanguages = [...new Set(
                    protectedFields.map((entry) => entry.language.toUpperCase()),
                  )].join(", ");
                  if (!confirm(
                    `Obstoječi ročno urejeni prevodi (${protectedLanguages}) bodo posodobljeni iz trenutne slovenščine. Želite nadaljevati?`,
                  )) return;
                }
                setTranslationError("");
                translateMissing.mutate({
                  id: scopedItemId,
                  data: {
                    translations: draftsForItemTranslationRefresh(allLanguageDrafts, scopedRefresh),
                  },
                }, {
                  onSuccess: (result) => {
                    if (itemEditorIdRef.current !== scopedItemId) return;
                    if (sourceDraftRef.current !== scopedSource) {
                      setTranslationError(
                        "Slovenski izvirnik se je med prevajanjem spremenil. Rezultat ni bil uporabljen; prevedite znova.",
                      );
                      return;
                    }
                    const liveAll = buildItemLanguageDrafts(
                      {
                        title: requestDrafts.find((draft) => draft.language === "sl")!.title,
                        description: requestDrafts.find((draft) => draft.language === "sl")!.description,
                      },
                      [],
                    ).map((draft) =>
                      draft.language === "sl"
                        ? draft
                        : translationDraftsRef.current.find(
                          (candidate) => candidate.language === draft.language,
                        ) ?? draft
                    );
                    const unchangedFields = scopedRefresh.filter((entry) => {
                      const requested = requestDrafts.find(
                        (draft) => draft.language === entry.language,
                      );
                      const live = liveAll.find((draft) => draft.language === entry.language);
                      return requested?.[entry.field] === live?.[entry.field];
                    });
                    const skipped = scopedRefresh.length - unchangedFields.length;
                    setTranslationDrafts(
                      mergeItemTranslationRefresh(liveAll, result.translations, unchangedFields)
                        .filter((draft) => draft.language !== "sl"),
                    );
                    setGeneratedTranslation(
                      unchangedFields.length ? { source: scopedSource, fields: unchangedFields } : null,
                    );
                    if (skipped) {
                      setTranslationError(
                        `${skipped === 1 ? "En ročno spremenjen prevod ni bil prepisan" : `${skipped} ročno spremenjeni prevodi niso bili prepisani`}.`,
                      );
                    }
                  },
                  onError: (error) => {
                    if (itemEditorIdRef.current !== scopedItemId) return;
                    setTranslationError(
                      mutationErrorMessage(error) ?? "Prevodov ni bilo mogoče pripraviti.",
                    );
                  },
                });
              }}
            >
              {translateMissing.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {hasMissingTranslation ? "Prevedi manjkajoče jezike" : "Posodobi prevode"}
            </Button>
          </div>
          {translationsQuery.isLoading && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Nalaganje prevodov…
            </p>
          )}
          {translationsQuery.isError && (
            <p role="alert" className="text-sm text-destructive">Prevodi niso bili naloženi.</p>
          )}
          {translationError && (
            <p role="alert" data-testid={`item-translation-error-${item.id}`} className="text-sm text-destructive">
              {translationError}
            </p>
          )}
          {translationDrafts.map((draft, index) => (
            <div key={draft.language} className="space-y-2 border-t pt-3">
              <strong className="text-xs uppercase">{draft.language}</strong>
              <div className="space-y-1">
                <Label>Naslov ({draft.language.toUpperCase()})</Label>
                <Input
                  value={draft.title}
                  onChange={(event) => setTranslationDrafts((currentDrafts) =>
                    currentDrafts.map((currentDraft, currentIndex) =>
                      currentIndex === index ? { ...currentDraft, title: event.target.value } : currentDraft))}
                  disabled={busy || translateMissing.isPending}
                />
              </div>
              <div className="space-y-1">
                <Label>Opis ({draft.language.toUpperCase()})</Label>
                <RichTextEditor
                  value={draft.description}
                  onChange={(value) => setTranslationDrafts((currentDrafts) =>
                    currentDrafts.map((currentDraft, currentIndex) =>
                      currentIndex === index ? { ...currentDraft, description: value } : currentDraft))}
                  placeholder="Prevod opisa…"
                  disabled={busy || translateMissing.isPending}
                />
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="space-y-1" data-preview-field="media">
        <Label>Fotografije in video</Label>
        <ItemMediaEditor
          ref={mediaRef}
          itemId={mode === "edit" ? item.id : null}
          tenantId={tenantId}
          media={mode === "edit" ? item.media || [] : []}
          onPendingChange={setPendingCount}
          frameRatio={frame === "tall" ? "4 / 5" : frame === "square" ? "1 / 1" : "5 / 3"}
        />
      </div>
      <div className="space-y-1">
        <Label>GPX sled</Label>
        <GpxRouteEditor
          itemId={mode === "edit" ? item.id : null}
          initialRoute={mode === "edit" ? item.gpxRoute ?? null : null}
          onAfterWrite={() => refreshTenantAfterAdminWrite(queryClient, tenantId)}
        />
      </div>
      <div className="grid grid-cols-2 gap-3" data-preview-field="price">
        <div className="space-y-1">
          <Label>Cena</Label>
          <Input
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            placeholder="npr. 12,50"
            disabled={busy}
          />
        </div>
        <div className="space-y-1">
          <Label>Enota cene</Label>
          <Input
            value={priceUnit}
            onChange={(e) => setPriceUnit(e.target.value)}
            placeholder="€ / noč"
            disabled={busy}
          />
        </div>
      </div>
      <div className="space-y-1" data-preview-field="bullets">
        <Label htmlFor="item-bullets">Alineje</Label>
        <Textarea
          id="item-bullets"
          data-testid="input-item-bullets"
          value={bulletsText}
          onChange={(e) => setBulletsText(e.target.value)}
          placeholder={"Ena alineja v vsaki vrstici\nnpr. Brezplačno parkiranje"}
          rows={4}
          disabled={busy}
        />
        <p className="text-xs text-muted-foreground">Ena alineja na vrstico. Prazne vrstice se ne shranijo. Če je polje prazno, gost vidi alineje iz opisa (če je opis seznam).</p>
      </div>
      <div className="space-y-1" data-preview-field="phone">
        <Label>Telefon</Label>
        <Input
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="+386 …"
          disabled={busy}
        />
      </div>
      {!editingSchedule && <div className="space-y-1">
        <Label>Začetek dogodka</Label>
        <Input
          type="datetime-local"
          value={eventStart}
          onChange={(e) => setEventStart(e.target.value)}
          disabled={busy}
        />
        <p className="text-xs text-muted-foreground">
          Neobvezno. Uporablja se za datirane vnose v kategorijah dogodkov in za zavihek Program.
        </p>
      </div>}
      <div className="space-y-1">
        <Label>
          {!creatorStatusReady
            ? "Razdalja (preverjanje koordinat)"
            : creatorStatus.data?.activeMaterialization
            ? "Razdalja (strojno izračunana)"
            : "Razdalja (metri) — legacy / brez shranjenih koordinat"}
        </Label>
        <div className="flex items-center gap-2">
          <Input
            type="text"
            inputMode="decimal"
            value={distanceMeters}
            onChange={(e) => setDistanceMeters(e.target.value)}
            placeholder="npr. 850"
            readOnly={creatorStatus.data?.activeMaterialization === true}
            disabled={busy || !creatorStatusReady}
          />
          {creatorStatusReady && creatorStatus.data?.activeMaterialization ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => recomputeDistance.mutate({ id: itemId })}
              disabled={busy || recomputeDistance.isPending}
            >
              {recomputeDistance.isPending && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
              Preračunaj (OSRM)
            </Button>
          ) : creatorStatusReady && distanceMeters.trim() && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setDistanceMeters("")}
              disabled={busy}
            >
              Počisti
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          {!creatorStatusReady
            ? "Pred urejanjem ročne razdalje preverjamo, ali je vnos strojno upravljan."
            : creatorStatus.data?.activeMaterialization
            ? "Vrednost upravljajo koordinate aktivne materializacije in izhodišče namestitve; ob običajnem shranjevanju se ne pošilja."
            : "Ročni legacy vnos, ker ni aktivne materializacije s shranjenimi koordinatami. Prazno = brez razdalje."}
          {(() => {
            const preview = formatDistanceMeters(distanceMeters);
            return preview ? ` Gostom prikazano kot: ${preview}.` : "";
          })()}
        </p>
        {recomputeDistance.isError && (
          <p role="alert" className="text-xs text-destructive">Preračun razdalje ni uspel.</p>
        )}
      </div>
      {permissions.canConfirmHostPin && mode === "edit" && (sectionKey === "explore" || sectionKey === "services") && creatorStatusReady && creatorStatus.data?.latitude == null && creatorStatus.data?.longitude == null && (
        <div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50/40 p-4" data-testid="entry-editor-pin">
          <h4 className="font-semibold">Nastavi lokacijo kraja</h4>
          <p className="text-sm text-muted-foreground">Nastavite pin za vnos brez koordinat. Razdalja se izračuna po cesti; vnos se ne objavi samodejno.</p>
          <PinPlacementMap latitude={pinLatitude} longitude={pinLongitude} onPlace={(lat, lng) => {
            setPinLatitude(String(lat));
            setPinLongitude(String(lng));
            setPinError(null);
          }} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div><Label htmlFor="entry-pin-latitude">Geografska širina *</Label><Input id="entry-pin-latitude" value={pinLatitude} onChange={(event) => setPinLatitude(event.target.value)} inputMode="decimal" /></div>
            <div><Label htmlFor="entry-pin-longitude">Geografska dolžina *</Label><Input id="entry-pin-longitude" value={pinLongitude} onChange={(event) => setPinLongitude(event.target.value)} inputMode="decimal" /></div>
          </div>
          <div><Label htmlFor="entry-pin-location">Opis lokacije *</Label><Input id="entry-pin-location" value={pinLocation} onChange={(event) => setPinLocation(event.target.value)} placeholder="npr. Solčava, Slovenija" /></div>
          {pinError && <p role="alert" className="text-sm text-destructive">{pinError}</p>}
          {pinDuplicate && <DuplicatePlaceNotice match={pinDuplicate} onOpen={() => openDuplicateMatch(pinDuplicate)} />}
          <Button type="button" disabled={busy || pinSaving} onClick={() => void savePin()}>{pinSaving ? "Shranjujem …" : "Shrani pin in izračunaj razdaljo"}</Button>
        </div>
      )}
      <div className="space-y-1">
        <Label>Oblika fotografij</Label>
        <p className="text-xs text-muted-foreground">
          Vse fotografije tega vnosa delijo isto obliko okvirja; kaj je v okvirju vidno, določite s klikom na sličico zgoraj.
        </p>
        <div className="flex items-center gap-2 flex-wrap">
          {[{ v: "", n: "Ležeče (5:3)" }, { v: "tall", n: "Pokončno (4:5)" }, { v: "square", n: "Kvadrat (1:1)" }].map((o) => (
            <Button data-help="Izbere obliko fotografij tega vnosa pri gostih."
              key={o.v}
              type="button"
              size="sm"
              variant={(frame || "") === o.v ? "default" : "outline"}
              disabled={busy}
              onClick={() => setFrame(o.v)}
            >
              {o.n}
            </Button>
          ))}
        </div>
      </div>
      <div className="space-y-1">
        <Label>Barvna ploščica</Label>
        <p className="text-xs text-muted-foreground">
          Fotografija, kadar slika pokaže resnično stvar; barva, kadar je vnos navodilo ali podatek
          (WiFi, hišni red, prijava). Prazno = fotografija. Fotografije v detajlu ostanejo.
        </p>
        <div className="flex items-center gap-2 flex-wrap">
          {TINT_SUGGESTIONS.map((c) => (
            <button data-help="Izbere to barvo ozadja kartice. Ponoven klik barvo odstrani."
              key={c.hex}
              type="button"
              title={c.name}
              aria-label={c.name}
              disabled={busy}
              onClick={() => setTint(tint === c.hex ? "" : c.hex)}
              className={`h-8 w-8 rounded-md border-2 ${tint === c.hex ? "border-ring ring-2 ring-ring" : "border-transparent"}`}
              style={{ backgroundColor: c.hex }}
            />
          ))}
          <input
            type="color"
            value={/^#[0-9a-fA-F]{6}$/.test(tint) ? tint : "#3B78DC"}
            onChange={(e) => setTint(e.target.value)}
            disabled={busy}
            title="Poljubna barva"
            aria-label="Poljubna barva"
            className="h-8 w-8 cursor-pointer rounded-md border p-0.5"
          />
          {tint && (
            <Button type="button" variant="outline" size="sm" onClick={() => setTint("")} disabled={busy}>
              Brez barve (fotografija)
            </Button>
          )}
        </div>
      </div>
      {mode === "edit" && (
        <div className="flex items-center gap-2">
          <Switch
            id="item-visible"
            checked={isVisible}
            onCheckedChange={setIsVisible}
            disabled={busy}
          />
          <Label htmlFor="item-visible">Viden gostom</Label>
        </div>
      )}

      <div className="border-t pt-4 mt-2">
        <h4 className="font-semibold mb-3">Naročanje</h4>
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <Switch
              id="item-orderable"
              checked={orderEnabled}
              onCheckedChange={setOrderEnabled}
              disabled={busy}
            />
            <Label htmlFor="item-orderable">Omogoči naročanje</Label>
          </div>
          {orderEnabled && (
            <>
              <div className="flex items-center gap-2">
                <Switch
                  id="item-soldout"
                  checked={soldOut}
                  onCheckedChange={setSoldOut}
                  disabled={busy}
                />
                <Label htmlFor="item-soldout">Razprodano</Label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>Ime proizvajalca / ponudnika</Label>
                  <Input
                    value={producerName}
                    onChange={(e) => setProducerName(e.target.value)}
                    placeholder="npr. Kmetija Novak"
                    disabled={busy}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Opomba ponudnika</Label>
                  <Input
                    value={producerNote}
                    onChange={(e) => setProducerNote(e.target.value)}
                    placeholder="npr. 400 m od vas"
                    disabled={busy}
                  />
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      </DialogScrollBody>
      <DialogFooter className="gap-2 flex-wrap shrink-0 border-t pt-3">
        {mode === "edit" && (
          <Button variant="destructive" size="sm" onClick={handleDelete} disabled={busy} className="mr-auto">
            {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
            Izbriši
          </Button>
        )}
        <Button variant="outline" onClick={handleCancel} disabled={busy || translateMissing.isPending}>
          Prekliči
        </Button>
        <Button onClick={handleSave} disabled={busy || translateMissing.isPending || !creatorStatusReady}>
          {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
          {mode === "create" ? "Dodaj vnos" : "Shrani"}
        </Button>
      </DialogFooter>
    </div>
  );
}

function placeError(error: unknown): string {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return error.message;
  }
  return "Kraja ni bilo mogoče dodati.";
}

export function guessCategory(candidate: SearchCandidateWithRouting, categories: Category[]): string | null {
  const categoryKeys = {
    "restaurant": "culinary",
    "cafe": "culinary",
    "fast_food": "pizza",
    "pub": "night",
    "bar": "night",
    "supermarket": "shops",
    "convenience": "shops",
    "bakery": "bakery",
    "kiosk": "shops",
    "pharmacy": "pharm",
    "hospital": "hosp",
    "atm": "atm",
    "bank": "atm",
    "fuel": "gas",
    "peak": "hike",
    "beach": "beach",
    "viewpoint": "nature",
    "museum": "culture",
    "castle": "culture",
    "ruins": "culture",
    "attraction": "act",
    "artwork": "culture",
    "theme_park": "act",
    "city": "trips",
    "town": "trips",
    "village": "trips",
  };
  const feature = candidate.osmFeatureType?.toLowerCase() || "";
  const cat = candidate.osmCategory?.toLowerCase() || "";
  const targetKey = categoryKeys[feature as keyof typeof categoryKeys] || categoryKeys[cat as keyof typeof categoryKeys];
  
  if (targetKey) {
    const match = categories.find(c => (c as any).key === targetKey);
    if (match) return match.id;
  }
  return null;
}

const PLACE_ADDRESS_SEARCH_HINT = "Če imena ne najde, poiščite po naslovu (npr. Foršt 21, Ljubno) — naslovi so vedno v bazi.";

function OkolicaPlaceCreate({
  tenantId,
  categoryId,
  sectionCategories = [],
  allCategories = [],
  onDone,
}: {
  tenantId: string;
  categoryId: string;
  sectionCategories?: Category[];
  allCategories?: Category[];
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [selected, setSelected] = useState<{ osmType: "node" | "way" | "relation"; osmId: number } | null>(null);
  const [selectedCatId, setSelectedCatId] = useState(categoryId);
  const [manual, setManual] = useState(false);
  const [manualName, setManualName] = useState("");
  const [locationText, setLocationText] = useState("");
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [fieldErrors, setFieldErrors] = useState<ManualPlaceErrors>({});
  const [serviceError, setServiceError] = useState<string | null>(null);
  const [duplicateNotice, setDuplicateNotice] = useState<PlaceDuplicateMatch | null>(null);
  const manualNameRef = useRef<HTMLInputElement>(null);
  const locationTextRef = useRef<HTMLInputElement>(null);
  const latitudeRef = useRef<HTMLInputElement>(null);
  const longitudeRef = useRef<HTMLInputElement>(null);
  const [showAllCategories, setShowAllCategories] = useState(false);

  const search = useSearchAdminPlaces(selectedCatId, { q: submittedQuery }, {
    query: {
      queryKey: getSearchAdminPlacesQueryKey(selectedCatId, { q: submittedQuery }),
      enabled: submittedQuery.length >= 2,
      retry: false,
    },
  });

  const create = useCreateAdminPlace();
  const busy = create.isPending;
  const candidates = (search.data?.candidates ?? []) as SearchCandidateWithRouting[];
  const navigateDuplicate = (match: PlaceDuplicateMatch) => {
    onDone();
    window.setTimeout(() => openDuplicateMatch(match), 0);
  };
  const refresh = () => refreshTenantAfterAdminWrite(queryClient, tenantId);

  const updateManualField = (field: ManualPlaceField, value: string) => {
    const nextValues = { manualName, locationText, latitude, longitude, [field]: value };
    setFieldErrors((current) => current[field]
      ? { ...current, [field]: validateManualPlace(nextValues)[field] }
      : current);
    setServiceError(null);
    setDuplicateNotice(null);
    if (field === "manualName") setManualName(value);
    if (field === "locationText") setLocationText(value);
    if (field === "latitude") setLatitude(value);
    if (field === "longitude") setLongitude(value);
  };

  const save = async () => {
    setServiceError(null);
    setDuplicateNotice(null);
    try {
      if (manual) {
        const errors = validateManualPlace({ manualName, locationText, latitude, longitude });
        setFieldErrors(errors);
        const firstInvalid = (["manualName", "locationText", "latitude", "longitude"] as const).find((field) => errors[field]);
        if (firstInvalid) {
          ({ manualName: manualNameRef, locationText: locationTextRef, latitude: latitudeRef, longitude: longitudeRef })[firstInvalid].current?.focus();
          return;
        }
        await create.mutateAsync({
          id: selectedCatId,
          data: { mode: "manual", name: manualName.trim(), locationText: locationText.trim(), latitude: Number(latitude), longitude: Number(longitude) },
        });
      } else {
        if (!selected) return;
        await create.mutateAsync({ id: selectedCatId, data: { mode: "nominatim", ...selected } });
      }
      await refresh();
      onDone();
    } catch (error) {
      const data = error && typeof error === "object" && "data" in error ? error.data : null;
      const match = data && typeof data === "object" && "duplicateMatch" in data ? data.duplicateMatch : null;
      if (match && typeof match === "object" && "id" in match && "kind" in match && match.kind !== "pending") {
        setDuplicateNotice(match as PlaceDuplicateMatch);
      } else {
        setServiceError(mutationErrorMessage(error) || "Kraja ni bilo mogoče dodati. Poskusite znova.");
      }
    }
  };

  useReportDirty(Boolean(query || selected || manualName || locationText || latitude || longitude));

  const PRESET_LIMIT = 5;
  const validAll = allCategories.filter(c => (c as any).sectionKey === "explore" || (c as any).sectionKey === "services");
  const visibleCategories = showAllCategories ? validAll : sectionCategories.slice(0, PRESET_LIMIT);
  const isSelectedVisible = visibleCategories.some(c => c.id === selectedCatId);
  const fallbackCat = validAll.find(c => c.id === selectedCatId) || sectionCategories.find(c => c.id === selectedCatId);
  const chipsToRender = isSelectedVisible ? visibleCategories : [...visibleCategories, fallbackCat!].filter(Boolean);
  const selectedCategory = validAll.find(c => c.id === selectedCatId)
    || sectionCategories.find(c => c.id === selectedCatId);
  const selectedSectionKey = (selectedCategory as (Category & { sectionKey?: string }) | undefined)?.sectionKey
    || (sectionCategories.some(c => c.id === selectedCatId) ? "explore" : "services");
  const namePlaceholder = entryNamePlaceholder(selectedCategory, selectedSectionKey);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 font-['Archivo']">
      <DialogScrollBody>
        {!manual ? (
          <div className="space-y-6">
            <div>
              <Label className="text-[12px] font-bold text-[#9AA39D] mb-2 block uppercase tracking-wider">Ime kraja ali doživetja</Label>
              <div className="flex gap-2">
                <Input
                  value={query}
                  onChange={(event) => { setQuery(event.target.value); setDuplicateNotice(null); }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      setSelected(null);
                      setDuplicateNotice(null);
                      setSubmittedQuery(query.trim());
                    }
                  }}
                  placeholder={namePlaceholder}
                  disabled={busy}
                  className="h-11 rounded-[10px] border-[#E8EBE6] focus-visible:ring-[#157347] bg-white text-[15px]"
                />
                <Button
                  type="button"
                  onClick={() => { setSelected(null); setDuplicateNotice(null); setSubmittedQuery(query.trim()); }}
                  disabled={busy || query.trim().length < 2}
                  className="bg-[#157347] text-white font-bold h-11 px-6 rounded-[10px] hover:bg-[#0f5935]"
                >
                  <Search className="h-4 w-4 mr-2" /> Poišči
                </Button>
              </div>
              <p className="text-xs text-[#9AA39D] mt-2">Vpišite ime — kraj poiščemo na zemljevidu, razdaljo izračunamo sami.</p>
              <p className="text-[13px] text-[#9AA39D] mt-2">{PLACE_ADDRESS_SEARCH_HINT}</p>
            </div>
            {duplicateNotice && !manual && <DuplicatePlaceNotice match={duplicateNotice} onOpen={() => navigateDuplicate(duplicateNotice)} />}
            
            {search.isLoading && (
              <p className="flex items-center gap-2 text-sm text-[#66716A]">
                <Loader2 className="h-4 w-4 animate-spin" /> Iskanje…
              </p>
            )}
            
            {search.isError && (
              <p role="alert" className="text-sm text-destructive font-medium">Iskanje trenutno ni uspelo. Poskusite znova.</p>
            )}

            {search.isSuccess && candidates.length === 0 && (
              <div className="rounded-[10px] border border-dashed border-[#C9D2CB] p-4 text-sm bg-[#F4F6F2]/50 text-center">
                <p className="mb-2 text-[#66716A]">Ni zadetkov.</p>
                <p className="mb-3 text-[13px] text-[#9AA39D]">{PLACE_ADDRESS_SEARCH_HINT}</p>
                <Button type="button" variant="outline" onClick={() => setManual(true)} className="border-[#157347] text-[#157347] hover:bg-[#157347] hover:text-white rounded-full">
                  <MapPin className="h-4 w-4 mr-2" /> Ročno označi na zemljevidu
                </Button>
              </div>
            )}
            
            {search.isSuccess && candidates.length > 0 && (
              <div>
                <Label className="text-[12px] font-bold text-[#9AA39D] mb-2 block uppercase tracking-wider">Zadetki — izberite pravega</Label>
                <div className="space-y-2">
                  {candidates.map((candidate) => {
                    const isSelected = selected?.osmType === candidate.osmType && selected?.osmId === candidate.osmId;
                    const hasRouting = candidate.routeStatus === "available" && candidate.roadDistanceM != null && candidate.travelDurationS != null;
                    return (
                      <button data-help="Izbere ta zadetek iskanja kot kraj, ki ga dodate."
                        key={`${candidate.osmType}:${candidate.osmId}`}
                        type="button"
                        disabled={busy}
                        aria-pressed={isSelected}
                        style={{ borderColor: isSelected ? "#157347" : "#E8EBE6", borderWidth: isSelected ? 2 : 1 }}
                        onClick={() => {
                          if (candidate.duplicateMatch && candidate.duplicateMatch.kind !== "pending") {
                            setSelected(null);
                            setDuplicateNotice(candidate.duplicateMatch);
                            return;
                          }
                          setDuplicateNotice(null);
                          setSelected({ osmType: candidate.osmType, osmId: candidate.osmId });
                          const suggested = guessCategory(candidate, allCategories);
                          if (suggested) setSelectedCatId(suggested);
                        }}
                        className={`w-full flex items-center justify-between text-left p-3 rounded-[10px] border transition-colors ${isSelected ? 'border-[#157347] border-2 bg-[#F4F6F2]' : 'border-[#E8EBE6] bg-white hover:border-[#C9D2CB]'}`}
                      >
                         <div className="flex-1 min-w-0 pr-4">
                           <div className="flex items-center gap-2">
                             <span className={`font-bold text-[15px] truncate ${isSelected ? 'text-[#157347]' : 'text-[#1a1a1a]'}`}>{candidate.name}</span>
                             {candidate.duplicate && candidate.duplicateMatch?.kind !== "pending" && <Badge className="bg-[#F4F6F2] text-[#66716A] hover:bg-[#F4F6F2] border-none font-medium">že v vodniku</Badge>}
                           </div>
                           <span className="block text-[13px] text-[#9AA39D] mt-0.5 whitespace-normal break-words">{candidate.address}</span>
                         </div>
                         <div className="flex items-center gap-3 shrink-0">
                           {hasRouting ? (
                             <span className={`px-2.5 py-1 rounded-full text-[12px] font-bold whitespace-nowrap ${isSelected ? 'bg-[#157347] text-white' : 'bg-[#F4F6F2] text-[#66716A]'}`}>
                               {formatKm(candidate.roadDistanceM ?? null)} · {formatTravelTime(candidate.travelDurationS ?? null)}
                             </span>
                           ) : (
                             <span className="text-[12px] text-[#9AA39D] italic whitespace-nowrap">Ni poti</span>
                           )}
                           {isSelected && <CheckCircle2 className="w-5 h-5 text-[#157347] shrink-0" />}
                         </div>
                      </button>
                    );
                  })}
                </div>
                <button type="button" onClick={() => setManual(true)} className="text-[#157347] font-semibold text-sm flex items-center gap-1 mt-4 hover:underline">
                  Ni pravega zadetka? Postavite točko ročno na zemljevidu →
                </button>
              </div>
            )}

            <div>
              <Label className="text-[12px] font-bold text-[#9AA39D] mb-2 block uppercase tracking-wider">Kategorija</Label>
              <div className="flex flex-wrap gap-2">
                {chipsToRender.map(c => (
                  <button data-help="Izbere kategorijo, v katero se doda ta kraj."
                    key={c.id}
                    type="button"
                    onClick={() => { setSelectedCatId(c.id); setDuplicateNotice(null); }}
                    className={`px-4 py-2 rounded-full text-[14px] font-bold border transition-colors ${selectedCatId === c.id ? 'bg-[#157347] text-white border-[#157347]' : 'bg-white text-[#66716A] border-[#E8EBE6] hover:bg-[#F4F6F2]'}`}
                  >
                    {c.label}
                  </button>
                ))}
                {!showAllCategories && sectionCategories.length > PRESET_LIMIT && (
                  <button 
                    type="button"
                    onClick={() => setShowAllCategories(true)} 
                    className="px-3 py-2 text-[14px] text-[#66716A] font-bold border border-transparent hover:underline"
                  >
                    Vse kategorije ⌄
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-[10px] border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 font-medium">
              Ročni vnos uporabite le, če kraja res ni na zemljevidu (npr. skrita plaža, neoznačena pot).
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="manual-place-name">Ime kraja *</Label>
              <Input
                id="manual-place-name"
                ref={manualNameRef}
                data-testid="input-manual-place-name"
                value={manualName}
                onChange={(e) => updateManualField("manualName", e.target.value)}
                placeholder={namePlaceholder}
                disabled={busy}
                aria-invalid={Boolean(fieldErrors.manualName)}
                aria-describedby={fieldErrors.manualName ? "manual-place-name-error" : undefined}
                style={fieldErrors.manualName ? { border: "1px solid #DD9A2B" } : undefined}
                className="h-11 rounded-[10px]"
              />
              {fieldErrors.manualName && <p id="manual-place-name-error" role="alert" className="text-xs text-[#9A660F]">{fieldErrors.manualName}</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="manual-place-location">Opis lokacije *</Label>
              <Input
                id="manual-place-location"
                ref={locationTextRef}
                data-testid="input-manual-place-location"
                value={locationText}
                onChange={(e) => updateManualField("locationText", e.target.value)}
                placeholder="npr. 5 min hoda od kampa"
                disabled={busy}
                aria-invalid={Boolean(fieldErrors.locationText)}
                aria-describedby={fieldErrors.locationText ? "manual-place-location-hint manual-place-location-error" : "manual-place-location-hint"}
                style={fieldErrors.locationText ? { border: "1px solid #DD9A2B" } : undefined}
                className="h-11 rounded-[10px]"
              />
              {fieldErrors.locationText && <p id="manual-place-location-error" role="alert" className="text-xs text-[#9A660F]">{fieldErrors.locationText}</p>}
              <p id="manual-place-location-hint" className="text-xs text-[#9AA39D]">Kratek opis kje se nahaja, da gostje lažje najdejo.</p>
            </div>
            <PinPlacementMap
              latitude={latitude}
              longitude={longitude}
              origin={search.data ? {
                latitude: search.data.originLatitude,
                longitude: search.data.originLongitude,
              } : undefined}
              onPlace={(lat, lng) => {
                setLatitude(String(lat));
                setLongitude(String(lng));
                setFieldErrors((current) => ({ ...current, latitude: undefined, longitude: undefined }));
                setServiceError(null);
              }}
            />
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="manual-place-latitude">Geografska širina (Lat) *</Label>
                <Input
                  id="manual-place-latitude"
                  ref={latitudeRef}
                  data-testid="input-manual-place-latitude"
                  inputMode="decimal"
                  value={latitude}
                  onChange={(e) => updateManualField("latitude", e.target.value)}
                  placeholder="npr. 46.362"
                  disabled={busy}
                  aria-invalid={Boolean(fieldErrors.latitude)}
                  aria-describedby={fieldErrors.latitude ? "manual-place-latitude-error" : undefined}
                  style={fieldErrors.latitude ? { border: "1px solid #DD9A2B" } : undefined}
                  className="h-11 rounded-[10px]"
                />
                {fieldErrors.latitude && <p id="manual-place-latitude-error" role="alert" className="text-xs text-[#9A660F]">{fieldErrors.latitude}</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="manual-place-longitude">Geografska dolžina (Lng) *</Label>
                <Input
                  id="manual-place-longitude"
                  ref={longitudeRef}
                  data-testid="input-manual-place-longitude"
                  inputMode="decimal"
                  value={longitude}
                  onChange={(e) => updateManualField("longitude", e.target.value)}
                  placeholder="npr. 13.821"
                  disabled={busy}
                  aria-invalid={Boolean(fieldErrors.longitude)}
                  aria-describedby={fieldErrors.longitude ? "manual-place-longitude-error" : undefined}
                  style={fieldErrors.longitude ? { border: "1px solid #DD9A2B" } : undefined}
                  className="h-11 rounded-[10px]"
                />
                {fieldErrors.longitude && <p id="manual-place-longitude-error" role="alert" className="text-xs text-[#9A660F]">{fieldErrors.longitude}</p>}
              </div>
            </div>
            <Button type="button" variant="ghost" onClick={() => setManual(false)} disabled={busy} className="mt-2 text-[#157347]">
              ← Nazaj na iskanje
            </Button>
          </div>
        )}
      </DialogScrollBody>
      
      <DialogFooter className="gap-2 flex-wrap shrink-0 border-t border-[#E8EBE6] pt-4 mt-2 bg-white">
        {duplicateNotice && manual && <DuplicatePlaceNotice match={duplicateNotice} onOpen={() => navigateDuplicate(duplicateNotice)} />}
        {serviceError && <p role="alert" data-testid="status-manual-place-service-error" className="w-full text-sm text-destructive">{serviceError}</p>}
        <p className="w-full text-xs text-[#66716A] mb-2 text-center sm:text-left">
          Opis in fotografije dodate po vnosu — kot osnutek, gostje vidijo šele po objavi.
        </p>
        <Button variant="outline" onClick={onDone} disabled={busy} className="rounded-full border-[#C9D2CB] text-[#66716A] hover:bg-[#F4F6F2] h-10 px-6 font-bold">
          Prekliči
        </Button>
        <Button type="button" onClick={save} disabled={busy || (!selected && !manual)} className="rounded-full bg-[#157347] text-white hover:bg-[#0f5935] h-10 px-6 font-bold">
          {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
          Dodaj v vodnik
        </Button>
      </DialogFooter>
    </div>
  );
}
// ==========================================
// Item row
// ==========================================

function ItemRow({ item, tenantId, category, sectionKey, sectionCategories, allCategories }: { item: Item; tenantId: string; category: Category; sectionKey?: string; sectionCategories?: Category[]; allCategories?: Category[] }) {
  const layout = category.layout;
  const [editOpen, setEditOpen] = useState(false);
  const preview = usePreviewEdit();
  const previewInline = preview.target?.kind === "item" && preview.target.id === item.id;
  const rowRef = useRevealPreviewTarget(previewInline, preview.token, previewInline && preview.target?.kind === "item" ? preview.target.field : null);
  const closeEdit = (open: boolean) => {
    setEditOpen(open);
    if (!open && previewInline) preview.close();
  };
  useEffect(() => {
    const navigate = () => {
      if (new URLSearchParams(window.location.search).get("placeItem") === item.id) setEditOpen(true);
    };
    navigate();
    window.addEventListener("admin-place-navigate", navigate);
    return () => window.removeEventListener("admin-place-navigate", navigate);
  }, [item.id]);

  return (
    <>
      <div ref={rowRef} data-testid={`row-item-${item.id}`} data-preview-selected={previewInline || undefined} className={`flex items-center gap-3 bg-white border rounded-[10px] p-2 pr-3 min-h-[46px] scroll-mt-24 transition-colors hover:border-[#C9D2CB] ${previewInline ? "border-[#157347] ring-2 ring-[#157347]/25" : "border-[#E8EBE6]"} ${!item.isVisible ? "opacity-60" : ""}`}>
        <div className="w-6 h-6 flex items-center justify-center bg-[#F4F6F2] rounded text-[#157347] shrink-0">
          <IconRenderer icon={getLayoutIcon(layout || "")} className="w-3.5 h-3.5" />
        </div>
        <span className="text-[15.5px] font-semibold flex-1 truncate text-[#1a1a1a]">{item.title || "Neimenovan vnos"}</span>
        
        {!item.isVisible && (
          <span className="flex items-center gap-1 px-1.5 py-0.5 bg-[#F4F6F2] rounded text-[10px] text-[#66716A] font-medium shrink-0">
            <EyeOff className="w-3 h-3" /> Skrito
          </span>
        )}
        
        {layout && (
          <span className="text-[11px] font-medium text-[#9AA39D] shrink-0 hidden sm:inline-block">
            {layoutToLabel(layout)}
          </span>
        )}

        <button type="button" onClick={() => setEditOpen(true)} aria-label="Uredi kategorijo" className="text-[#9AA39D] hover:text-[#157347] p-1 shrink-0 ml-1">
          <Pencil className="w-4 h-4" />
        </button>
      </div>

      <EditDialog open={editOpen || previewInline} inline={previewInline} onOpenChange={closeEdit} title="Uredi vnos">
          <ItemDialog
            mode="edit"
            tenantId={tenantId}
             categoryId={category.id}
             category={category}
            sectionKey={sectionKey}
            sectionCategories={sectionCategories}
            allCategories={allCategories}
            item={item}
            onDone={() => closeEdit(false)}
          />
      </EditDialog>
    </>
  );
}

// ==========================================
// Category block
// ==========================================

export function categoryAddLabel(sectionKey?: string): "Dodaj vnos" | "Dodaj ponudbo" | "Dodaj kraj" {
  if (sectionKey === "explore" || sectionKey === "services") return "Dodaj kraj";
  if (sectionKey === "offer") return "Dodaj ponudbo";
  return "Dodaj vnos";
}

/** Ponudba: one switch for guest ordering of every entry in the category. */
function CategoryOrdering({ tenantId, categoryId, items }: { tenantId: string; categoryId: string; items: Item[] }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const orderable = items.filter((item) => item.orderEnabled).length;
  const all = orderable === items.length;
  const toggle = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/categories/${categoryId}/ordering`, {
        method: "POST", credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: !all }),
      });
      if (!res.ok) {
        setError(res.status === 403 ? "Za to nimate dovoljenja." : "Naročanja ni bilo mogoče spremeniti. Poskusite znova.");
        return;
      }
      await refreshTenantAfterAdminWrite(queryClient, tenantId);
    } catch {
      setError("Povezava ni uspela. Poskusite znova.");
    } finally {
      setBusy(false);
    }
  };
  return <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[#E8EBE6] bg-white px-3 py-2" data-testid={`category-ordering-${categoryId}`}>
    <span className="text-[13px] text-[#66716A]">Naročanje: <strong className="text-[#121A14]">{orderable} / {items.length}</strong> vnosov</span>
    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void toggle()} data-testid={`button-category-ordering-${categoryId}`}>
      {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}{all ? "Izklopi naročanje za vse" : "Omogoči naročanje za vse"}
    </Button>
    {error && <p role="alert" className="w-full text-[13px] rounded-[8px] border px-2 py-1.5 text-[#121A14]" style={{ borderColor: "#DD9A2B" }}>{error}</p>}
  </div>;
}

function CategoryBlock({ category, tenantId, sectionKey, sectionCategories, isExplore, allCategories, operatorPlaceCreation }: { category: Category; tenantId: string; sectionKey?: string; sectionCategories?: Category[]; isExplore?: boolean; allCategories?: Category[]; operatorPlaceCreation: boolean }) {
  const [editOpen, setEditOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const preview = usePreviewEdit();
  const previewInline = preview.target?.kind === "category" && preview.target.id === category.id;
  const rowRef = useRevealPreviewTarget(previewInline, preview.token, null);
  const closeEdit = (open: boolean) => {
    setEditOpen(open);
    if (!open && previewInline) preview.close();
  };

  const isCustom = isExplore && String((category as any).key).startsWith("host-custom");
  const items = category.items || [];
  const isEmpty = items.length === 0;
  const addLabel = categoryAddLabel(sectionKey);
  const canAdd = true;

  if (isEmpty) {
    return (
      <>
        <div ref={rowRef} className={`scroll-mt-24 rounded-[10px] ${previewInline ? "ring-2 ring-[#157347]/40" : ""}`}>
        <EmptyCategoryRow
          id={category.id}
          icon={<IconRenderer icon={category.icon} className="h-3.5 w-3.5" />}
          name={category.label}
          isVisible={category.isVisible}
          extraLabel={isCustom ? <span className="shrink-0 text-[10px] font-medium text-[#9AA39D]">gostiteljeva</span> : undefined}
          addLabel={addLabel}
          onEdit={operatorPlaceCreation ? () => setEditOpen(true) : undefined}
          onAdd={canAdd ? () => setAddOpen(true) : undefined}
        />
        </div>

        {(operatorPlaceCreation || editOpen || previewInline) && <EditDialog open={editOpen || previewInline} inline={previewInline} onOpenChange={closeEdit} title="Uredi kategorijo">
          <ContentDraftAccess allowed={operatorPlaceCreation}>
            <CategoryDialog mode="edit" tenantId={tenantId} sectionId={category.id} sectionKey={sectionKey} category={category} onDone={() => closeEdit(false)} />
          </ContentDraftAccess>
        </EditDialog>}
        {canAdd && <EditDialog open={addOpen} onOpenChange={setAddOpen} title={addLabel}>
            <ItemDialog mode="create" tenantId={tenantId} categoryId={category.id} sectionKey={sectionKey} sectionCategories={sectionCategories} allCategories={allCategories} operatorPlaceCreation={operatorPlaceCreation} onDone={() => setAddOpen(false)} />
        </EditDialog>}
      </>
    );
  }

  return (
    <>
      <div ref={rowRef} data-testid={`block-category-${category.id}`} className={`mt-4 scroll-mt-24 rounded-[12px] ${previewInline ? "ring-2 ring-[#157347]/40 ring-offset-4 ring-offset-[#F4F6F2]" : ""} ${!category.isVisible ? "opacity-70" : ""}`}>
        <div className="flex items-center justify-between mb-3 px-1">
          <h4 className="flex items-center gap-2 text-[14px] font-bold text-[#66716A]">
            <div className="w-6 h-6 flex items-center justify-center bg-[#F4F6F2] rounded text-[#157347]">
              <IconRenderer icon={category.icon} className="w-3.5 h-3.5" />
            </div>
            {category.label}
            {isCustom && <span className="text-[11px] font-normal text-[#9AA39D] hidden sm:inline-block">gostiteljeva</span>}
            {!category.isVisible && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-[#F4F6F2] border border-[#E8EBE6] rounded text-[10px] text-[#66716A] font-medium">
                <EyeOff className="w-3 h-3" /> Skrito
              </span>
            )}
            <span className="font-normal text-[#9AA39D]">· {items.length} {isExplore ? 'krajev' : 'elementov'}</span>
          </h4>
          {operatorPlaceCreation && <button type="button" onClick={() => setEditOpen(true)} className="text-[#157347] hover:underline flex items-center gap-1 text-[13px] font-bold">
            <Pencil className="w-3.5 h-3.5" /> Uredi
          </button>}
        </div>

        {sectionKey === "offer" && <CategoryOrdering tenantId={tenantId} categoryId={category.id} items={items} />}

        <div className="space-y-1.5">
          {items.map((item) => (
             <ItemRow key={item.id} item={item} tenantId={tenantId} category={category} sectionKey={sectionKey} sectionCategories={sectionCategories} allCategories={allCategories} />
          ))}
          {canAdd && <button
            type="button"
            className="w-full flex items-center justify-center gap-2 border border-dashed border-[#C9D2CB] rounded-[10px] py-2 text-[#157347] font-bold text-[14px] hover:bg-[#F4F6F2] transition-colors h-[46px]"
            onClick={() => setAddOpen(true)}
          >
            <Plus className="w-4 h-4" />
            {addLabel}
          </button>}
        </div>
      </div>

      {(operatorPlaceCreation || editOpen || previewInline) && <EditDialog open={editOpen || previewInline} inline={previewInline} onOpenChange={closeEdit} title="Uredi kategorijo">
        <ContentDraftAccess allowed={operatorPlaceCreation}>
          <CategoryDialog mode="edit" tenantId={tenantId} sectionId={category.id} sectionKey={sectionKey} category={category} onDone={() => closeEdit(false)} />
        </ContentDraftAccess>
      </EditDialog>}
      {canAdd && <EditDialog open={addOpen} onOpenChange={setAddOpen} title={addLabel}>
          <ItemDialog mode="create" tenantId={tenantId} categoryId={category.id} sectionKey={sectionKey} sectionCategories={sectionCategories} allCategories={allCategories} operatorPlaceCreation={operatorPlaceCreation} onDone={() => setAddOpen(false)} />
      </EditDialog>}
    </>
  );
}

// ==========================================
// Section block
// ==========================================

function SectionBlock({ section, tenantId, allCategories, operatorPlaceCreation }: { section: Section; tenantId: string; allCategories?: Category[]; operatorPlaceCreation: boolean }) {
  const queryClient = useQueryClient();
  const [editOpen, setEditOpen] = useState(false);
  const [addCatOpen, setAddCatOpen] = useState(false);
  const preview = usePreviewEdit();
  const previewInline = preview.target?.kind === "section" && preview.target.id === section.id;
  const rowRef = useRevealPreviewTarget(previewInline, preview.token, null);
  const closeEdit = (open: boolean) => {
    setEditOpen(open);
    if (!open && previewInline) preview.close();
  };

  const isExplore = section.key === "explore" || section.key === "services";
  
  let sortedCategories = [...(section.categories || [])];
  if (isExplore) {
    sortedCategories.sort((a, b) => {
      const idxA = getSkeletonIndex(a);
      const idxB = getSkeletonIndex(b);
      if (idxA !== idxB) return idxA - idxB;
      return a.position - b.position;
    });
  } else {
    sortedCategories.sort((a, b) => a.position - b.position);
  }

  const totalItems = sortedCategories.reduce((sum, c) => sum + (c.items?.length || 0), 0);
  const subtitle = isExplore 
    ? `${sortedCategories.length} kategorij · ${totalItems} krajev`
    : `${totalItems} elementov`;

  return (
    <>
      <div ref={rowRef} data-testid={`block-section-${section.id}`} className={`bg-[#F4F6F2] border rounded-[16px] p-4 sm:p-5 scroll-mt-24 font-['Archivo'] ${previewInline ? "border-[#157347] ring-2 ring-[#157347]/25" : "border-[#E8EBE6]"} ${!section.isVisible ? "opacity-70" : ""}`}>
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-4">
            <div className="w-[34px] h-[34px] rounded-[10px] bg-[#157347] flex items-center justify-center shrink-0">
              <IconRenderer icon={section.icon} className="w-5 h-5 text-white" />
            </div>
            <div>
              <h3 className="text-[18px] font-[800] leading-none mb-1 text-[#1a1a1a] flex items-center gap-2">
                {section.title}
                {!section.isVisible && (
                  <span className="flex items-center gap-1 px-1.5 py-0.5 bg-white border border-[#E8EBE6] rounded text-[10px] text-[#66716A] font-medium align-middle">
                    <EyeOff className="w-3 h-3" /> Skrito za goste
                  </span>
                )}
              </h3>
              <p className="text-[13px] text-[#66716A]">{subtitle}</p>
            </div>
          </div>
          {operatorPlaceCreation && <button
            type="button"
            onClick={() => setEditOpen(true)}
            className="flex items-center gap-1 text-[#157347] font-bold text-[14px] hover:underline whitespace-nowrap"
          >
            <Pencil className="w-4 h-4" /> <span className="hidden sm:inline">Uredi sekcijo</span>
          </button>}
        </div>

        {operatorPlaceCreation && <SectionVisibility id={section.id} visible={section.isVisible}
          save={async isVisible => {
            await updateSection(section.id, { isVisible });
            await refreshTenantAfterAdminWrite(queryClient, tenantId);
          }} />}
        <div className="space-y-3">
          {sortedCategories.map((cat) => (
            <CategoryBlock 
              key={cat.id} 
              category={cat} 
              tenantId={tenantId} 
              sectionKey={section.key} 
              sectionCategories={sortedCategories}
              isExplore={isExplore}
              allCategories={allCategories}
              operatorPlaceCreation={operatorPlaceCreation}
            />
          ))}
          {operatorPlaceCreation && <button
            type="button"
            className="w-full flex items-center justify-center gap-2 border border-dashed border-[#C9D2CB] rounded-[10px] py-2 text-[#157347] font-bold text-[14px] hover:bg-white transition-colors h-[46px]"
            onClick={() => setAddCatOpen(true)}
          >
            <Plus className="w-4 h-4" />
            Dodaj kategorijo
          </button>}
        </div>
      </div>

      {/* Edit section dialog */}
      {(operatorPlaceCreation || editOpen || previewInline) && <EditDialog open={editOpen || previewInline} inline={previewInline} onOpenChange={closeEdit} title="Uredi sekcijo">
        <ContentDraftAccess allowed={operatorPlaceCreation}>
          <SectionDialog
            mode="edit"
            tenantId={tenantId}
            section={section}
            onDone={() => closeEdit(false)}
          />
        </ContentDraftAccess>
      </EditDialog>}

      {/* Add category dialog */}
      {(operatorPlaceCreation || addCatOpen) && <EditDialog open={addCatOpen} onOpenChange={setAddCatOpen} title="Nova kategorija">
        <ContentDraftAccess allowed={operatorPlaceCreation}>
          <CategoryDialog
            mode="create"
            tenantId={tenantId}
            sectionId={section.id}
            sectionKey={section.key}
            onDone={() => setAddCatOpen(false)}
          />
        </ContentDraftAccess>
      </EditDialog>}
    </>
  );
}
// ==========================================
// Trash panel ("Nedavno izbrisano")
// ==========================================

function TrashPanel({ tenantId }: { tenantId: string }) {
  const queryClient = useQueryClient();
  const permissions = useTenantPermissions(tenantId);
  const [open, setOpen] = useState(false);
  const archivedTarget = new URLSearchParams(window.location.search).get("placeArchived");
  useEffect(() => {
    if (archivedTarget) setOpen(true);
  }, [archivedTarget]);
  useEffect(() => {
    const navigate = () => {
      if (!new URLSearchParams(window.location.search).get("placeArchived")) return;
      setOpen(true);
      window.setTimeout(() =>
        (document.getElementById(`archived-place-${new URLSearchParams(window.location.search).get("placeArchived")}`) ??
          document.getElementById("admin-place-archive"))?.scrollIntoView({ block: "center" }), 250);
    };
    window.addEventListener("admin-place-navigate", navigate);
    return () => window.removeEventListener("admin-place-navigate", navigate);
  }, []);
  const [busyId, setBusyId] = useState<string | null>(null);
  const { data, isLoading, isError, refetch } = useGetTrash(tenantId, {
    query: { queryKey: getGetTrashQueryKey(tenantId), refetchOnMount: "always" },
    request: { cache: "no-store" },
  });

  const refresh = async () => {
    await Promise.all([
      refreshTenantAfterAdminWrite(queryClient, tenantId),
      queryClient.invalidateQueries({ queryKey: getGetTrashQueryKey(tenantId) }),
    ]);
  };

  const categories = data?.categories ?? [];
  const sections = data?.sections ?? [];
  const items = data?.items ?? [];
  const total = sections.length + categories.length + items.length;
  const retentionDays = data?.retentionDays ?? 30;

  const run = async (id: string, fn: () => Promise<unknown>, failMsg: string) => {
    setBusyId(id);
    try {
      await fn();
      await refresh();
    } catch {
      alert(failMsg);
    } finally {
      setBusyId(null);
    }
  };

  const onRestoreCategory = (id: string) =>
    run(id, () => restoreCategory(id), "Obnovitev ni uspela.");
  const onRestoreSection = (id: string) =>
    run(id, () => restoreSection(id), "Obnovitev sekcije ni uspela.");
  const onPurgeCategory = (id: string, label: string) => {
    if (!confirm(`Kategorijo "${label}" trajno izbrišem? Tega ni mogoče razveljaviti.`)) return;
    run(id, () => purgeCategory(id), "Brisanje ni uspelo.");
  };
  const onRestoreItem = (id: string) =>
    run(id, () => restoreItem(id), "Obnovitev ni uspela.");
  const onPurgeItem = (id: string, title: string) => {
    if (!confirm(`Vnos "${title}" trajno izbrišem? Tega ni mogoče razveljaviti.`)) return;
    run(id, () => purgeItem(id), "Brisanje ni uspelo.");
  };

  return (
    <div id="admin-place-archive" className="mt-8 border rounded-xl">
      <button
        type="button"
        className="w-full flex items-center justify-between gap-2 px-4 py-3 text-left"
        onClick={() => {
          if (!open) void refetch();
          setOpen((v) => !v);
        }}
      >
        <span className="flex items-center gap-2 font-semibold text-sm">
          {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          <Trash2 className="w-4 h-4 text-muted-foreground" />
          Nedavno izbrisano
          {total > 0 && (
            <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">{total}</Badge>
          )}
        </span>
      </button>

      {open && (
        <div className="px-4 pb-4 space-y-4">
          <p className="text-xs text-muted-foreground">
            Kategorije in vnosi se trajno izbrišejo po {retentionDays} dneh. Sekcije ostanejo v košu do obnove.
          </p>

          {isError ? (
            <p role="alert" className="text-sm text-destructive">Koša ni bilo mogoče naložiti. Zaprite ga in poskusite znova.</p>
          ) : isLoading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="w-4 h-4 animate-spin" /> Nalaganje…
            </div>
          ) : total === 0 ? (
            <p className="text-sm text-muted-foreground">Koš je prazen.</p>
          ) : (
            <>
              {sections.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Sekcije</p>
                  {sections.map((section) => (
                    <div key={section.id} className="bg-muted/40 border rounded p-2 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium truncate">{section.title}</span>
                        {permissions.canManageContent && <Button variant="ghost" size="sm" className="h-7 px-2 text-xs"
                          disabled={busyId === section.id} onClick={() => onRestoreSection(section.id)}>
                          {busyId === section.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <RotateCcw className="w-3 h-3 mr-1" />}
                          Obnovi
                        </Button>}
                      </div>
                      {(categories.some(cat => cat.sectionId === section.id) || items.some(it => it.sectionId === section.id)) && (
                        <div className="mt-1 border-t pt-2 pl-2 text-xs text-muted-foreground">
                          <p>Neodvisno izbrisani vnosi — najprej obnovite sekcijo:</p>
                          {categories.filter(cat => cat.sectionId === section.id).map(cat => (
                            <p key={cat.id} id={`archived-place-${cat.id}`}>Kategorija: {cat.label}</p>
                          ))}
                          {items.filter(it => it.sectionId === section.id).map(it => (
                            <p key={it.id} id={`archived-place-${it.id}`}>Vnos: {it.title || "(Brez naslova)"} · {it.categoryLabel}</p>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {categories.some(cat => !cat.parentTrashed) && (
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Kategorije</p>
                  {categories.filter(cat => !cat.parentTrashed).map((cat) => (
                    <div key={cat.id} id={`archived-place-${cat.id}`} className="flex items-center justify-between gap-2 bg-muted/40 border rounded p-2 text-sm">
                      <div className="min-w-0">
                        <span className="font-medium truncate">{cat.label}</span>
                        <span className="text-xs text-muted-foreground ml-1">v „{cat.sectionTitle}“</span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {permissions.canManageContent && <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          disabled={busyId === cat.id}
                          onClick={() => onRestoreCategory(cat.id)}
                        >
                          {busyId === cat.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <RotateCcw className="w-3 h-3 mr-1" />}
                          Obnovi
                        </Button>}
                        {permissions.canPurge && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 text-xs text-destructive hover:text-destructive"
                            disabled={busyId === cat.id}
                            onClick={() => onPurgeCategory(cat.id, cat.label)}
                          >
                            <XCircle className="w-3 h-3 mr-1" />
                            Izbriši za vedno
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {items.some(it => !it.parentTrashed) && (
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Vnosi</p>
                  {items.filter(it => !it.parentTrashed).map((it) => {
                    const title = it.title || "(Brez naslova)";
                    return (
                      <div key={it.id} id={`archived-place-${it.id}`} className="flex items-center justify-between gap-2 bg-muted/40 border rounded p-2 text-sm">
                        <div className="min-w-0">
                          <span className="font-medium truncate">{title}</span>
                          <span className="text-xs text-muted-foreground ml-1">v „{it.categoryLabel}“</span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 text-xs"
                            disabled={busyId === it.id}
                            onClick={() => onRestoreItem(it.id)}
                          >
                            {busyId === it.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <RotateCcw className="w-3 h-3 mr-1" />}
                            Obnovi
                          </Button>
                          {permissions.canPurge && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-xs text-destructive hover:text-destructive"
                              disabled={busyId === it.id}
                              onClick={() => onPurgeItem(it.id, title)}
                            >
                              <XCircle className="w-3 h-3 mr-1" />
                              Izbriši za vedno
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ==========================================
// Main export
// ==========================================

export function ContentEditor({
  sections,
  tenantId,
  operatorPlaceCreation = false,
  scope,
}: {
  sections: Section[];
  tenantId: string;
  operatorPlaceCreation?: boolean;
  scope?: "events" | "offer";
}) {
  const [addSectionOpen, setAddSectionOpen] = useState(false);
  // Filter before deriving category/move targets as well as before rendering:
  // a scoped editor must not expose unrelated sections in its item dialogs.
  const visibleSections = React.useMemo(
    () => scope ? sections.filter(section => section.key === scope) : sections,
    [sections, scope],
  );
  // Living Guide guides keep »Dogodki« as a category inside Okolica (the old
  // events section is usually in the trash), so the Dogodki tab also lists
  // event categories from other sections.
  const eventCategories = React.useMemo(
    () => scope === "events"
      ? sections.filter(section => section.key !== "events")
        .flatMap(section => (section.categories || []).filter(category => category.key === "events" || category.layout === "events"))
      : [],
    [sections, scope],
  );
  const canCreateSection = operatorPlaceCreation && (!scope || (visibleSections.length === 0 && eventCategories.length === 0));
  // If a section arrives while its create dialog is open, close/unmount that
  // stale form before it can submit a second section with the same stable key.
  useEffect(() => {
    if (scope && visibleSections.length > 0) setAddSectionOpen(false);
  }, [scope, visibleSections.length]);
  const allCategories = React.useMemo(() => {
    return visibleSections.flatMap(s => (s.categories || []).map(c => ({ ...c, sectionKey: s.key })));
  }, [visibleSections]);

  return (
    <div className="font-['Archivo']">
      <div style={{ display: "none" }} aria-hidden="true"><IconSprite /></div>
      {!operatorPlaceCreation && <p className="mb-4 rounded-xl border bg-muted/40 p-4 text-sm text-muted-foreground">Sekcije in kategorije ureja Smart360. Vnose lahko še naprej dodajate, urejate in premikate med kategorijami.</p>}
      {scope === "offer" && visibleSections.length > 1 ? (
        <p role="alert" className="rounded-xl border p-4 text-sm">
          Obstaja več sekcij s ključem offer. V »Sekcije in vnosi« naj operater preveri podvojene sekcije. Tukaj ni mogoče ustvariti dodatne ponudbe.
        </p>
      ) : visibleSections.length === 0 && eventCategories.length > 0 ? (
        <div className="space-y-3" data-testid="events-categories">
          {eventCategories.map((category) => (
            <CategoryBlock key={category.id} category={category} tenantId={tenantId} sectionKey="events" sectionCategories={eventCategories} allCategories={eventCategories} operatorPlaceCreation={operatorPlaceCreation} />
          ))}
        </div>
      ) : visibleSections.length === 0 ? (
        <div className="text-center py-8 text-muted-foreground">
          {operatorPlaceCreation
            ? scope ? "Ta sekcija še ne obstaja. Ustvarite jo za začetek." : "Trenutno ni nobenih sekcij. Ustvarite prvo sekcijo za začetek."
            : "Sekcije še ni. Za pripravo strukture se obrnite na Smart360."}
        </div>
      ) : (
        <div className="space-y-6">
          {visibleSections.map((section) => (
            <SectionBlock key={section.id} section={section} tenantId={tenantId} allCategories={allCategories} operatorPlaceCreation={operatorPlaceCreation} />
          ))}
        </div>
      )}

      {canCreateSection && <Button
        className="w-full mt-4 h-[46px] border border-dashed border-[#C9D2CB] rounded-[10px] bg-white text-[#157347] font-bold hover:bg-[#F4F6F2]"
        variant="outline"
        onClick={() => setAddSectionOpen(true)}
      >
        <Plus className="w-4 h-4 mr-2" />
        Dodaj sekcijo
      </Button>}

      {!scope && <TrashPanel tenantId={tenantId} />}

      {(canCreateSection || addSectionOpen) && <EditDialog open={addSectionOpen} onOpenChange={setAddSectionOpen} title="Nova sekcija">
        <ContentDraftAccess allowed={canCreateSection}>
          <SectionDialog
            mode="create"
            tenantId={tenantId}
            scope={scope}
            onDone={() => setAddSectionOpen(false)}
          />
        </ContentDraftAccess>
      </EditDialog>}
    </div>
  );
}
