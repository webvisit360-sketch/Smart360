import { CoverMediaLayer, coverInkSource, resolveGuestCover, useCoverSlide } from "./cover-media";
import { GUIDE_LANGUAGES } from "@workspace/guide-languages";
import { useLandingInk } from "./use-landing-ink";
import { startOuterShadowStrip } from "./simple/strip-outer-shadows";
import {
  type CSSProperties,
  type FormEvent,
  type ReactNode,
  Fragment,
  createContext,
  useContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal, flushSync } from "react-dom";
import {
  getListDeviceOrdersQueryKey,
  useListDeviceOrders,
} from "@workspace/api-client-react";
import { useLocation } from "wouter";
import { getOpenStatus } from "@/lib/hours";
import { sanitizeHtml, sanitizeDetailHtml, ruleInlineHtml, ruleInlineText } from "@/lib/sanitize";
import { resolveTenantMapsUrl } from "@/lib/tenant-maps";
import { itemMapsHref } from "@/lib/maps-href";
import { beginGuestActivity, endGuestActivity, isReloadSafe } from "@/lib/bundle-freshness";
import {
  CARD_IMAGE_WIDTH,
  HERO_IMAGE_WIDTH,
  imgSrc,
  mediaImgSrc,
} from "../guest/img";
import { buildGuestPath } from "../guest/guest-url";
import { LivingGuideGpxRoute } from "./living-guide-gpx";
import { SosCard, SosView } from "./sos/SosView";
import { SosEntryContext } from "./living-guide-sos-context";
import { FreeTourRecorder, isTourRecordingEnabled } from "./living-guide-free-tour";
import { TourSummaryContext } from "./living-guide-tour-summary";
import { PanoramaStrip } from "./living-guide-panorama";
import { usesPhotoEntryList } from "../../lib/category-photo-list";
import { splitPanoramaMedia } from "@/lib/panorama-media";
import { detailSheetClass } from "@/lib/detail-sheet-layout";
import { WeatherCard, WeatherProvider } from "./living-guide-weather";
import { LivingGuideOfflineBanner, LivingGuideOfflineProvider } from "./living-guide-offline";
import { tenantWeatherLocation } from "./living-guide-weather-model";
import type { TenantWeather } from "@workspace/api-client-react";
import { EXPLORE_RECORDING_TAB_KEY, exploreCategoryChips, exploreRecorderVisible, recordingTabLabel } from "./living-guide-explore-tabs";

const GpxSlugContext = createContext("");
function ItemGpx({ item, t }: { item: any; t: UiTranslator }) {
  const slug = useContext(GpxSlugContext);
  if (!item?.gpxRoute || !slug) return null;
  return <LivingGuideGpxRoute route={item.gpxRoute} slug={slug} itemId={item.id} t={t} />;
}
import {
  makeT,
  type UiLanguage,
  type UiTranslator,
} from "../guest/i18n";
import { LivingGuideSprite } from "./LivingGuideSprite";
import { livingGuideInterWoff2 } from "./inter-font-source";
import { CategoryIcon, isAvailableLucideIcon } from "@/components/category-icon";
import { isDarkSurface, parseColor, ruleIconToneOnDark, RULE_ICON_PALE_INK, type Rgb } from "@/lib/rule-icon-contrast";
import { AUTOMATIC_TILE_ICON, matchRuleIcon, matchTileCatalog, ruleBulletTexts } from "@workspace/category-icons";
import {
  isLivingTheme,
  type LivingTheme,
  useLivingTheme,
} from "./theme-clock";
import { LivingGuideSearchSheet } from "./LivingGuideSearchSheet";
import { LivingGuideLanguageSheet } from "./LivingGuideLanguageSheet";
import {
  itemDistanceText,
  itemPriceText,
  itemSupportingText,
  normalizeGuestMedia,
} from "./living-guide-formatters";
import {
  calculateLivingGuideHeroLayout,
  calculateLivingGuideUniformGalleryLayout,
  stableMediaAspect,
  nearestGalleryIndex,
  galleryImageLoading,
  DETAIL_PHOTO_REVEAL_RATIO,
} from "./living-guide-hero-layout";
import "./living-guide-tokens.css";
import "./living-guide-guest.css";
import { OrderSheet, MyOrdersSheet } from "./living-guide-order-sheet";
import { MessagesView } from "./living-guide-messages";
import {
  forgetRememberedOrderPassword,
  getDeviceToken,
  getRememberedGuestIdentity,
  getRememberedOrderPassword,
  rememberGuestIdentity,
  rememberOrderPassword,
} from "./living-guide-orders";
import { WalkResetControl, hasLandingScreen } from "./simple/GuideHeaderControls";
import { usePwaLaunch } from "@/hooks/use-pwa-launch";
import { hasActiveTourView } from "@/lib/active-tour-views";
import { instagramLink, viberHref } from "@/lib/contact-links";
import {
  bottomNavScreen,
  findDatedEventDestination as datedEventDestination,
  getLivingGuideAvailableFeatures,
  resolveLivingGuideNav,
  shouldShowLivingGuideBottomNav,
  type NavState,
} from "./living-guide-nav-resolver";
import {
  nudgeTodayStrip,
  resolveHomeHeroMedia,
  selectHomeTodayEntries,
} from "./living-guide-home";
import { SiteMapGuestView } from "./SiteMapGuestView";
import { MoreGuestView } from "./MoreGuestView";
import {
  activeExploreCategories,
  EXPLORE_ALL_CATEGORY_KEY,
  exploreItemDescription,
  exploreItemsForCategory,
  groupExploreItemsByDistance,
  suppressesGuestDescription,
} from "./living-guide-explore";
import {
  OFFER_GROUPS,
  STAY_GROUPS,
  populatedSectionGroups,
  guestVisibleDraftTree,
  adminStructureCategoryStatus,
  adminStructureGroupStatus,
  selectedSectionGroup,
} from "./living-guide-groups";
import { buildEmergencyHelpCategory } from "./living-guide-emergency-help";
import { homeSectionLinks } from "./living-guide-home-sections";
import { lockDetailGesture, type DetailGestureLock } from "./detail-gesture-lock";
import { GuestInstallCard } from "./GuestInstallCard";
import { LivingGuideAnnouncements } from "./LivingGuideAnnouncements";
import { LivingGuideAbout, LivingGuideMenu, MenuGlyph, menuCopy } from "./LivingGuideMenu";
import { useGuestAnnouncements } from "./use-guest-announcements";
import { isGuestStandalone, requestGuestInstall } from "../guest/guest-install";
import { ProgramDetail, ProgramView } from "./LivingGuideProgram";
import { LandingFlagColumn } from "./simple/LanguageFlags";
import { GuideBackCircle, GuideHeaderControls } from "./simple/GuideHeaderControls";
import { SimpleCoverView, SimpleFullView, SimpleHomeView, SimpleSheet, SimpleWeatherSheet } from "./simple/SimpleViews";
import { simpleCopy } from "./simple/simple-copy";
import { systemTileVisible } from "./system-tile-visibility";
import { buildSimpleSections, type SimpleTile } from "./simple/simple-tiles";
import { resolveGuestDesign, resolveSimplePalette, simplePaletteStyle } from "./simple/simple-palette";
import { PROGRAM_ROUTE_ID, houseProgramContext, isProgramCategory, orderPrefillNoteFor, programEventOf, programHomeLabel, signupNote } from "./living-guide-program-model";

type GuestRecord = {
  unit: string;
  name: string;
  phone: string;
};

type ScreenName = "cover" | "home" | "grid" | "detail" | "explore" | "messages" | "site-map" | "more";
type LivingGuidePresentation = "standard" | "tab" | "detail";
type DetailTransitionPhase =
  | "idle"
  | "preparing"
  | "armed"
  | "open"
  | "closing"
  | "restoring";
type LivingGuideScrollSnapshot = {
  scrollTops: number[];
  galleryScrollLefts: number[];
  galleryIndex: number;
};
type HeldRouteSurface = {
  surface: HTMLElement;
  bottomNav: HTMLElement | null;
};

const MAX_HELD_VIEW_DEPTH = 2;
const HELD_LIVE_STATE_SELECTOR =
  "form,input,textarea,select,[contenteditable='true'],video,audio";
const HELD_ACTIVE_EMBED_SELECTOR =
  "iframe,video,audio,object,embed,source,track,script,link";

function nextPaintFrame(): Promise<void> {
  return new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
}

function detailVisualSignature(sheet: HTMLElement): string | null {
  const panel = sheet.querySelector<HTMLElement>(".lg2-detail-sheet");
  const hero = sheet.querySelector<HTMLElement>(".lg2-detail-hero");
  const photoHero = sheet.querySelector<HTMLElement>(
    ".lg2-detail-hero--photo",
  );
  const grabber = panel?.querySelector<HTMLElement>(".lg2-grabber") ?? null;
  const slides = [
    ...sheet.querySelectorAll<HTMLElement>(".lg2-gallery-slide"),
  ];
  const dots = [
    ...sheet.querySelectorAll<HTMLElement>(".lg2-gallery-dots i"),
  ];
  const title = sheet.querySelector<HTMLElement>(
    "h1, h2, [data-lg-detail-title]",
  );

  if (!title || !hero) return null;
  if (photoHero && photoHero.dataset.lgHeroLayoutReady !== "true") return null;
  if (
    panel &&
    !panel.classList.contains("lg2-detail-sheet--solo") &&
    !grabber
  ) {
    return null;
  }
  if (slides.length > 1 && dots.length !== slides.length) return null;

  const sheetStyle = getComputedStyle(sheet);
  if (
    Number.parseFloat(sheetStyle.borderTopLeftRadius) !== 0 ||
    Number.parseFloat(sheetStyle.borderTopRightRadius) !== 0
  ) {
    return null;
  }

  const rectValue = (element: HTMLElement | null) => {
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return {
      x: Number(rect.x.toFixed(3)),
      y: Number(rect.y.toFixed(3)),
      width: Number(rect.width.toFixed(3)),
      height: Number(rect.height.toFixed(3)),
      borderTopLeftRadius: style.borderTopLeftRadius,
      borderTopRightRadius: style.borderTopRightRadius,
      display: style.display,
      visibility: style.visibility,
    };
  };

  return JSON.stringify({
    panel: rectValue(panel),
    hero: rectValue(hero),
    grabber: rectValue(grabber),
    dots: dots.map((dot) => rectValue(dot)),
    images: [
      ...sheet.querySelectorAll<HTMLImageElement>(
        ".lg2-gallery-slide:first-child .lg2-hero-image-main",
      ),
    ].map((image) => ({
      complete: image.complete,
      naturalWidth: image.naturalWidth,
      naturalHeight: image.naturalHeight,
      confirmed: image.dataset.lgDimensionsConfirmed ?? null,
    })),
  });
}

async function waitForDetailVisualReadiness(
  sheet: HTMLElement,
  isCancelled: () => boolean,
): Promise<boolean> {
  await document.fonts.ready;
  const firstScreenImages = [
    ...sheet.querySelectorAll<HTMLImageElement>(
      ".lg2-gallery-slide:first-child .lg2-hero-image-main",
    ),
  ];
  await Promise.all(
    firstScreenImages.map((image) => image.decode().catch(() => undefined)),
  );
  let previousSignature: string | null = null;
  let stableFrames = 0;
  while (!isCancelled() && sheet.isConnected) {
    await nextPaintFrame();
    const signature = detailVisualSignature(sheet);
    if (signature && signature === previousSignature) {
      stableFrames += 1;
      if (stableFrames >= 2) return true;
    } else {
      previousSignature = signature;
      stableFrames = signature ? 1 : 0;
    }
  }
  return false;
}

function selfAndDescendants(
  root: HTMLElement,
  selector: string,
): HTMLElement[] {
  return [
    ...(root.matches(selector) ? [root] : []),
    ...root.querySelectorAll<HTMLElement>(selector),
  ];
}

function hasSelfOrDescendant(root: HTMLElement, selector: string): boolean {
  return root.matches(selector) || Boolean(root.querySelector(selector));
}

function sanitizeHeldClone(source: HTMLElement, clone: HTMLElement): boolean {
  // A detached visual clone must never become a second owner of live state.
  if (hasSelfOrDescendant(source, HELD_LIVE_STATE_SELECTOR)) return false;

  const sourceEmbeds = selfAndDescendants(source, HELD_ACTIVE_EMBED_SELECTOR);
  selfAndDescendants(clone, HELD_ACTIVE_EMBED_SELECTOR).forEach(
    (element, index) => {
      const placeholder = document.createElement("div");
      const sourceElement = sourceEmbeds[index];
      const rect = sourceElement?.getBoundingClientRect();
      placeholder.className = "lg2-held-embed-placeholder";
      placeholder.setAttribute("aria-hidden", "true");
      if (rect?.height) placeholder.style.height = `${rect.height}px`;
      element.replaceWith(placeholder);
    },
  );

  selfAndDescendants(clone, "[id]").forEach((element) => {
    element.removeAttribute("id");
  });
  selfAndDescendants(
    clone,
    "[for],[aria-labelledby],[aria-describedby],[aria-controls],[aria-owns]",
  ).forEach((element) => {
    element.removeAttribute("for");
    element.removeAttribute("aria-labelledby");
    element.removeAttribute("aria-describedby");
    element.removeAttribute("aria-controls");
    element.removeAttribute("aria-owns");
  });
  return true;
}

function visible(rows: any[] | null | undefined): any[] {
  return (rows ?? []).filter((row) => row.isVisible !== false);
}

function RichInline({ value }: { value: unknown }) {
  if (typeof value !== "string" || !value.trim()) return null;
  return <span dangerouslySetInnerHTML={{ __html: sanitizeHtml(value) }} />;
}

function adminTreeTenant(tenant: any): any {
  const expose = (row: any) => ({
    ...row,
    __adminInactive: row.isVisible === false,
    isVisible: true,
  });
  return {
    ...tenant,
    sections: (tenant?.sections ?? []).map((section: any) => ({
      ...expose(section),
      categories: (section.categories ?? []).map((category: any) => {
        const status = adminStructureCategoryStatus(category, section);
        return {
          ...expose(category),
          __adminStructurePreview: true,
          __adminInactive: status.inactive,
          __adminGuestEmpty: status.empty,
          items: (category.items ?? []).map(expose),
        };
      }),
    })),
  };
}

function adminCategoryNote(category: any): string | null {
  if (!category?.__adminStructurePreview) return null;
  if (category?.__adminGuestEmpty) return "Prazna — gostje je ne vidijo";
  if (category?.__adminInactive) return "Neaktivna kategorija";
  return null;
}

function bodyHtml(body: string | null | undefined): string {
  if (!body) return "";
  try {
    const parsed = JSON.parse(body);
    if (Array.isArray(parsed)) {
      return parsed
        .filter((part): part is string => typeof part === "string" && !!part.trim())
        .map((part) => `<p>${sanitizeDetailHtml(part)}</p>`)
        .join("");
    }
  } catch {}
  return sanitizeDetailHtml(body);
}

function normalizeDisplayText(value: unknown): string {
  return typeof value === "string"
    ? value.trim().replace(/\s+/g, " ").toLocaleLowerCase()
    : "";
}

function distinctSubtitle(
  title: unknown,
  subtitle: unknown,
): string | null {
  if (typeof subtitle !== "string" || !subtitle.trim()) return null;
  const cleanSubtitle = subtitle.trim();
  return normalizeDisplayText(cleanSubtitle) === normalizeDisplayText(title)
    ? null
    : cleanSubtitle;
}

function standaloneBodyBullets(body: unknown): string[] {
  return ruleBulletTexts({ body }, sanitizeHtml);
}

function itemBullets(item: any, _category?: any): string[] {
  // Same canonical extraction the server rule-icon audit uses.
  return ruleBulletTexts(item, sanitizeHtml, true);
}

function itemBodyHtml(item: any, category?: any): string {
  return standaloneBodyBullets(item?.body).length > 0
    ? ""
    : bodyHtml(item?.body);
}

function StructuredBulletRows({
  bullets,
  numbered = false,
}: {
  bullets: string[];
  numbered?: boolean;
}) {
  if (bullets.length === 0) return null;
  if (numbered) {
    return (
      <div className="lg2-steps">
        {bullets.map((bullet, index) => (
          <div className="lg2-step" key={`${index}-${bullet}`}>
            <span className="lg2-step-number">{index + 1}</span>
            <p dangerouslySetInnerHTML={{ __html: ruleInlineHtml(bullet) }} />
          </div>
        ))}
      </div>
    );
  }
  return (
    <RuleCardList>
      {bullets.map((bullet, index) => {
        const { entry } = matchRuleIcon(ruleInlineText(bullet));
        return (
          <div className="lg2-rule-row lg2-rule-card" key={`${index}-${bullet}`} data-rule-icon={entry.id} data-testid={`card-rule-${index}`}>
            {/* Trusted, checked-in catalogue SVG only (rule-catalog-data). */}
            <span className="lg2-rule-card-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: entry.svg }} />
            <p dangerouslySetInnerHTML={{ __html: ruleInlineHtml(bullet) }} />
          </div>
        );
      })}
    </RuleCardList>
  );
}

/**
 * Rule-card container. Measures the actual surface behind the cards and the
 * tenant accent (icon `color`), then sets data-rc-surface and, on dark
 * surfaces, --rc-ink-dark to the contrast-safe accent tone (>= 3:1).
 */
function RuleCardList({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const apply = () => {
      let node: HTMLElement | null = el.parentElement;
      let bg: Rgb | null = null;
      while (node) {
        const parsed = parseColor(getComputedStyle(node).backgroundColor);
        if (parsed && parsed.alpha > 0.5) { bg = parsed.rgb; break; }
        node = node.parentElement;
      }
      if (!bg) bg = parseColor(getComputedStyle(el).getPropertyValue("--bg"))?.rgb ?? [255, 255, 255];
      const dark = isDarkSurface(bg);
      el.dataset.rcSurface = dark ? "dark" : "light";
      el.style.removeProperty("--rc-ink-dark");
      if (!dark) return;
      const probe = el.querySelector<HTMLElement>(".lg2-rule-card-icon");
      const accent = parseColor(probe ? getComputedStyle(probe).color : null)?.rgb;
      const tone = accent ? ruleIconToneOnDark(accent, bg) : null;
      el.style.setProperty("--rc-ink-dark", tone ? tone.color : RULE_ICON_PALE_INK);
      el.dataset.rcContrast = tone ? tone.contrast.toFixed(2) : "";
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.body, { attributes: true, attributeFilter: ["data-t", "class", "style"] });
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} className="lg2-rule-list lg2-bullet-rules" data-testid="list-rule-cards">
      {children}
    </div>
  );
}

/** Plain-text of a body for rule matching (strip tags, collapse whitespace) — same as server audit. */
function ruleBodyText(body: unknown): string {
  if (typeof body !== "string") return "";
  return body.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}

/** RULES-layout row that is a single body-only sentence: rendered as a rule card. */
function isBodyOnlyRuleItem(item: any, category: any): boolean {
  return !item?.title && !item?.gpxRoute
    && itemBullets(item, category).length === 0
    && ruleBodyText(item?.body).length > 0;
}

function firstMedia(category: any): any | null {
  for (const item of visible(category?.items)) {
    const media = normalizeGuestMedia(item.media)[0];
    if (media) return media;
  }
  return null;
}

function itemOpenStatus(
  item: any,
  t: UiTranslator,
): { text: string; isOpen: boolean } | null {
  if (item?.open24) {
    return { text: t("UI.lg.hours.alwaysValue"), isOpen: true };
  }
  const status = getOpenStatus(item?.hoursJson);
  if (!status) return null;
  const closedText = status.opensAt
    ? `${t("UI.lg.hours.closed")} · ${t("UI.lg.hours.opensAt")} ${status.opensAt}`
    : t("UI.lg.hours.closed");
  return {
    text:
      status.isOpen && status.closesAt
        ? `${t("UI.lg.hours.openUntil")} ${status.closesAt}`
        : closedText,
    isOpen: status.isOpen,
  };
}

function categoryMedia(category: any): any[] {
  const seen = new Set<string>();
  const result: any[] = [];
  for (const item of visible(category?.items)) {
    for (const media of normalizeGuestMedia(item.media)) {
      const key = `${media.kind ?? "image"}:${media.url ?? media.posterUrl ?? ""}`;
      if (!key || seen.has(key)) continue;
      seen.add(key);
      result.push({ ...media, previewItemId: item.id });
    }
  }
  return result;
}

const DETAIL_SHELL_MAX_WIDTH = 430;

function detailHeroMedia(category: any, itemId: string | null): any[] {
  const items = visible(category?.items);
  const activeItem = itemId
    ? items.find((item: any) => item.id === itemId)
    : null;
  if (activeItem) return normalizeGuestMedia(activeItem.media);

  const layout = category?.layout ?? "";
  if (layout === "tabs" && items.length === 2) {
    return normalizeGuestMedia(items[0]?.media);
  }
  if (
    layout === "tabs" ||
    layout === "apartments" ||
    layout === "products" ||
    layout === "poi" ||
    layout === "routes" ||
    layout === "events"
  ) {
    const media = firstMedia(category);
    return media ? [media] : [];
  }
  return categoryMedia(category);
}

function detailHeroHeight(media: any[]): number {
  const frameWidth =
    typeof window === "undefined"
      ? 390
      : Math.min(window.innerWidth, DETAIL_SHELL_MAX_WIDTH);
  const viewportHeight =
    typeof window === "undefined" ? 844 : window.innerHeight;

  if (media.length > 1) {
    const galleryLayout = calculateLivingGuideUniformGalleryLayout({
      containerWidth: frameWidth,
      imageAspects: media.map(
        (entry: any) => stableMediaAspect(entry.width, entry.height).aspect,
      ),
      viewportHeight,
    });
    if (galleryLayout) return galleryLayout.heroHeight;
  }

  const entry = media[0];
  const layout = calculateLivingGuideHeroLayout({
    containerWidth: frameWidth,
    imageAspect: stableMediaAspect(entry?.width, entry?.height).aspect,
    viewportHeight,
  });
  return layout?.heroHeight ?? 1;
}

function categoryIcon(category: any): string {
  const firstItem = visible(category?.items)[0];
  if (category?.icon === AUTOMATIC_TILE_ICON) {
    const automatic = matchTileCatalog(category?.label ?? "");
    if (automatic) return automatic.id;
  }
  if (isAvailableLucideIcon(category?.icon)) return category.icon;
  if (category?.layout === "wifi") return "wifi";
  if (category?.layout === "apartments") return "bed";
  if (category?.layout === "products") return "bag";
  if (category?.layout === "poi" || category?.layout === "routes") return "pin";
  if (category?.layout === "events") return "cal";
  if (category?.layout === "tabs") return "tool";
  if (firstItem?.phone) return "phone";
  if (firstItem?.hoursJson || firstItem?.open24) return "clk";
  if (firstItem?.mapQuery) return "pin";
  return "doc";
}

function LivingGuideCategoryIcon({ icon }: { icon: string }) {
  return isAvailableLucideIcon(icon)
    ? <CategoryIcon icon={icon} />
    : <svg aria-hidden="true"><use href={`#lg-i-${icon}`} /></svg>;
}

function isOperationalRulesCategory(category: any): boolean {
  if (category?.layout !== "rules") return false;
  const items = visible(category.items);
  if (items.some((item: any) => item.hoursJson || item.open24)) return true;
  const firstItem = items[0];
  return !!firstItem?.title && !firstItem?.tint;
}

function enabledLanguageCodes(_tenant: any): string[] { return GUIDE_LANGUAGES; }

function externalUrl(value: string): string {
  return /^https?:\/\//i.test(value) ? value : `https://${value}`;
}

function imageStyle(media: any, tenantOverride?: any): CSSProperties | undefined {
  if (tenantOverride) {
    const focusX = tenantOverride.heroFocusX ?? media?.focusX ?? 50;
    const focusY = tenantOverride.heroFocusY ?? media?.focusY ?? 50;
    return { objectPosition: `${focusX}% ${focusY}%` };
  }
  if (!media) return undefined;
  return {
    objectPosition: `${media.focusX ?? 50}% ${media.focusY ?? 50}%`,
  };
}

function noticeTimestamp(notice: any): number | null {
  const value = notice?.publishedAt ?? notice?.createdAt;
  if (!value) return null;
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : null;
}

function noticeDayGroup(notice: any): "today" | "yesterday" | "older" {
  const timestamp = noticeTimestamp(notice);
  if (timestamp === null) return "older";
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const noticeDate = new Date(timestamp);
  const noticeDay = new Date(
    noticeDate.getFullYear(),
    noticeDate.getMonth(),
    noticeDate.getDate(),
  ).getTime();
  const difference = Math.round((today - noticeDay) / 86_400_000);
  if (difference === 0) return "today";
  if (difference === 1) return "yesterday";
  return "older";
}

function isNewNotice(notice: any): boolean {
  const timestamp = noticeTimestamp(notice);
  if (timestamp === null) return false;
  const age = Date.now() - timestamp;
  return age >= 0 && age < 72 * 60 * 60 * 1000;
}

function minutesUntilClock(clock: string | null, now = new Date()): number {
  if (!clock) return Number.POSITIVE_INFINITY;
  const [hours, minutes] = clock.split(":").map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) {
    return Number.POSITIVE_INFINITY;
  }
  let delta =
    hours * 60 + minutes - (now.getHours() * 60 + now.getMinutes());
  if (delta <= 0) delta += 24 * 60;
  return delta;
}

export default function LivingGuideGuestShell({
  tenant,
  slug,
  lang,
  adminFullTree = false,
  onLanguageChange,
  onReady,
  devWeather,
}: {
  tenant: any;
  slug: string;
  lang: string;
  adminFullTree?: boolean;
  onLanguageChange: (lang: string) => void;
  onReady?: () => void;
  /** Dev fixture only: deterministic weather, ignored in production builds. */
  devWeather?: TenantWeather | null;
}) {
  const [location, setLocation] = useLocation();
  tenant = useMemo(
    () => (adminFullTree ? adminTreeTenant(tenant) : guestVisibleDraftTree(tenant)),
    [adminFullTree, tenant],
  );
  const requestedTheme = new URLSearchParams(window.location.search).get("theme");
  const themeOverride: LivingTheme | undefined =
    import.meta.env.DEV && isLivingTheme(requestedTheme)
      ? requestedTheme
      : undefined;
  // Real-sun themes: tenant coordinates (derived from the pasted Maps link)
  // drive dawn/sunrise/sunset/dusk; tenants without coordinates keep the
  // fixed-hour clock (handled inside the hook — never crashes).
  const theme = useLivingTheme(themeOverride, {
    latitude: tenant?.latitude ?? null,
    longitude: tenant?.longitude ?? null,
  });
  const t = makeT(tenant, lang);
  // An independent sibling overlay: opening SOS must not navigate, replace the
  // detail, reset a recorder, or unmount its timer / geolocation hook.
  const [showSos, setShowSos] = useState(false);
  const openSos = useCallback(() => setShowSos(true), []);
  const sosTileVisible = systemTileVisible(tenant, "sos");
  const sosEntry = useMemo(() => (sosTileVisible ? { lang, onOpen: openSos, isOpen: showSos } : null), [sosTileVisible, lang, openSos, showSos]);
  const rootRef = useRef<HTMLDivElement>(null);
  const heldLayerRef = useRef<HTMLDivElement>(null);
  const heldViewStackRef = useRef<HeldRouteSurface[]>([]);
  const routeScrollSnapshotsRef = useRef(
    new Map<string, LivingGuideScrollSnapshot>(),
  );
  const compactHistoryAfterCloseRef = useRef(false);
  const closeTransitionCleanupRef = useRef<(() => void) | null>(null);
  const closeSourceLocationRef = useRef<string | null>(null);
  const detailSourceLocationRef = useRef<string | null>(null);
  const detailSourceScrollRef = useRef<{
    element: HTMLElement;
    scrollTop: number;
  } | null>(null);
  const detailTriggerSelectorRef = useRef<string | null>(null);
  const restoreDetailFocusRef = useRef(false);
  const [detailTransitionPhase, setDetailTransitionPhase] =
    useState<DetailTransitionPhase>("idle");
  const [suppressRouteEntryAnimation, setSuppressRouteEntryAnimation] =
    useState(false);
  const [galleryIndex, setGalleryIndex] = useState(0);
  const sections = useMemo(() => visible(tenant?.sections), [tenant?.sections]);
  // Only mounted cards/details request their media. Do not warm every gallery
  // from the tenant payload: the cover must not fill the offline browse cache.

  useEffect(() => {
    onReady?.();
  }, [onReady]);
  const allCategories = useMemo(
    () =>
      sections.flatMap((section: any) =>
        visible(section.categories).map((category: any) => ({
          category,
          section,
        })),
      ),
    [sections],
  );
  const staySection =
    sections.find((section: any) => section.key === "stay") ?? sections[0] ?? null;

  const pathParts = location.split("/").filter(Boolean);
  const routeSectionKey = pathParts[1] === "s" ? decodeURIComponent(pathParts[2] ?? "") : null;
  const routeCategoryId = pathParts[1] === "c" ? decodeURIComponent(pathParts[2] ?? "") : null;
  const routeItemId = pathParts[3] === "i" ? decodeURIComponent(pathParts[4] ?? "") : null;

  const emergencyHelpCategory = useMemo(
    () => buildEmergencyHelpCategory(sections, lang),
    [lang, sections],
  );
  // House programme: dedicated Domov route, available only with guest-visible
  // upcoming published occurrences and when the system tile is not hidden.
  const houseProgramAvailable =
    Boolean(datedEventDestination(sections)) && systemTileVisible(tenant, "program");
  const categoryContext =
    pathParts[1] === "program"
      ? houseProgramAvailable ? houseProgramContext(lang) : null
      : pathParts[1] === "help"
      ? { category: emergencyHelpCategory, section: null }
      : routeCategoryId
        ? allCategories.find((entry: any) => entry.category.id === routeCategoryId) ?? null
        : null;
  const currentSection = categoryContext?.section ?? (routeSectionKey ? sections.find((section: any) => section.key === routeSectionKey) ?? null : staySection);

  let screen: ScreenName = "cover";
  if (pathParts[1] === "home") screen = "home";
  else if (pathParts[1] === "messages") screen = "messages";
  else if (pathParts[1] === "site-map") screen = "site-map";
  else if (pathParts[1] === "more") screen = "more";
  else if (pathParts[1] === "program" && !categoryContext) screen = "home";
  else if (categoryContext) screen = "detail";
  else if (routeSectionKey === "explore") screen = "explore";
  else if (routeSectionKey) screen = "grid";

  const validFeatures = useMemo(
    () => getLivingGuideAvailableFeatures(sections),
    [sections],
  );

  const sitePlanImages = visible(tenant?.sitePlanImages);
  
  const navState = useMemo(() => {
    return resolveLivingGuideNav(tenant?.livingGuideNav, validFeatures, sitePlanImages.length > 0);
  }, [tenant?.livingGuideNav, validFeatures, sitePlanImages]);
  const unavailableGuestSubroute =
    (screen === "site-map" && !navState.hasSiteMap) ||
    (screen === "more" && navState.omitted.length === 0);
  if (unavailableGuestSubroute) screen = "home";
  const detailPresentationRequested =
    window.history.state?.livingGuidePresentation === "detail";
  const canRenderDetailSheet =
    (screen === "detail" && Boolean(categoryContext)) ||
    screen === "messages" ||
    screen === "explore";
  const isDetailPresentation =
    // A valid category/item URL is a detail even on cold boot, where no SPA
    // history metadata exists. Never assign "detail" to the base-only layer.
    (detailPresentationRequested || screen === "detail") && canRenderDetailSheet;
  const [baseScreen, setBaseScreen] = useState<ScreenName>(() =>
    screen === "detail" ? "home" : screen,
  );
  const [baseSectionKey, setBaseSectionKey] = useState<string | null>(
    currentSection?.key ?? null,
  );
  const baseSection =
    sections.find((section: any) => section.key === baseSectionKey) ??
    currentSection;
  useLayoutEffect(() => {
    if (isDetailPresentation) return;
    setBaseScreen(screen);
    setBaseSectionKey(currentSection?.key ?? null);
    detailSourceLocationRef.current = location;
  }, [currentSection?.key, isDetailPresentation, location, screen]);
  const detailHeroHeightLockRef = useRef<{
    location: string;
    height: number;
  } | null>(null);
  if (
    screen === "detail" &&
    categoryContext &&
    detailHeroHeightLockRef.current?.location !== location
  ) {
    detailHeroHeightLockRef.current = {
      location,
      height: detailHeroHeight(
        detailHeroMedia(categoryContext.category, routeItemId),
      ),
    };
  }
  const detailRouteStyle =
    screen === "detail" &&
    detailHeroHeightLockRef.current?.location === location
      ? ({
          "--lg2-detail-hero-height": `${detailHeroHeightLockRef.current.height}px`,
          "--lg2-detail-photo-reveal": `${Math.min(window.innerWidth, DETAIL_SHELL_MAX_WIDTH) * DETAIL_PHOTO_REVEAL_RATIO}px`,
        } as CSSProperties)
      : undefined;
  const detailSheetActive =
    isDetailPresentation &&
    (detailTransitionPhase === "open" ||
      (detailTransitionPhase === "restoring" &&
        closeSourceLocationRef.current !== location));

  const [guest, setGuest] = useState<GuestRecord | null>(() =>
    getRememberedGuestIdentity(slug),
  );
  const [messagePassword, setMessagePassword] = useState(() =>
    tenant.orderPasswordConfigured ? getRememberedOrderPassword(slug) : "",
  );
  const [showSignIn, setShowSignIn] = useState(false);
  const [messageAccessError, setMessageAccessError] = useState<string | null>(
    null,
  );
  const [credentialsRevision, setCredentialsRevision] = useState(0);
  const [credentialsCancelRevision, setCredentialsCancelRevision] = useState(0);
  const [pendingOrderItemId, setPendingOrderItemId] = useState<string | null>(null);
  const [showNotices, setShowNotices] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [showSimpleWeather, setShowSimpleWeather] = useState(false);
  const [showSimpleContact, setShowSimpleContact] = useState(false);
  const [showSimpleRecorder, setShowSimpleRecorder] = useState(false);
  // Once opened, the recorder stays mounted (hidden) so a live tour's
  // geolocation watch / wake lock survives going back to the tile page.
  const [simpleRecorderMounted, setSimpleRecorderMounted] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
    const [showLanguages, setShowLanguages] = useState(false);
  const [orderItemId, setOrderItemId] = useState<string | null>(null);
  const [orderPrefill, setOrderPrefill] = useState<{ itemId: string; note: string } | null>(null);
  const [showOrders, setShowOrders] = useState(false);
  const [messageDraft, setMessageDraft] = useState("");
  const messagePasswordRequired = Boolean(tenant.orderPasswordConfigured);

  // Reload safety for the stale-bundle check (mounted in GuestHost): never
  // reload while an order flow or the sign-in sheet is open.
  useEffect(() => {
    const busy = Boolean(orderItemId || pendingOrderItemId || showSignIn);
    if (busy) beginGuestActivity("order-flow");
    else endGuestActivity("order-flow");
    return () => endGuestActivity("order-flow");
  }, [orderItemId, pendingOrderItemId, showSignIn]);
  const guestSignedIn = Boolean(guest?.unit.trim() && guest?.name.trim());
  const guestIdentityComplete = Boolean(
    guestSignedIn &&
    guest?.phone.trim() &&
    (guest.phone.match(/\d/g)?.length ?? 0) >= 6,
  );
  const messageAccessReady =
    guestIdentityComplete &&
    (!messagePasswordRequired || Boolean(messagePassword.trim()));

  const deviceToken = useMemo(() => getDeviceToken(slug), [slug]);
  const { data: deviceOrders } = useListDeviceOrders(slug, {
    query: {
      refetchInterval: 15000,
      queryKey: getListDeviceOrdersQueryKey(slug),
    },
    request: { headers: { "x-device-token": deviceToken } },
  });
  const orderSummary = useMemo(() => {
    if (!deviceOrders?.length) return null;
    return {
      totalCount: deviceOrders.length,
      openCount: deviceOrders.filter(
        (order) => order.status === "novo" || order.status === "potrjeno",
      ).length,
    };
  }, [deviceOrders]);

  useEffect(() => {
    const previousTheme = document.documentElement.getAttribute("data-theme");
    document.documentElement.removeAttribute("data-theme");
    document.body.setAttribute("data-t", theme);
    return () => {
      document.body.removeAttribute("data-t");
      if (previousTheme) {
        document.documentElement.setAttribute("data-theme", previousTheme);
      }
    };
  }, [theme]);

  const resetNavigationState = useCallback(() => {
    const routeView = rootRef.current?.querySelector<HTMLElement>(
      ".lg2-route-layer > .lg2-view",
    );
    if (!routeView) return;
    selfAndDescendants(routeView, "[data-lg-scroll]").forEach((element) => {
      element.scrollTop = 0;
    });
    selfAndDescendants(
      routeView,
      "[data-lg-gallery],[data-lg-scroll-x]",
    ).forEach((element) => {
      element.scrollLeft = 0;
    });
    setGalleryIndex(0);
  }, []);

  const captureRouteScroll = useCallback(() => {
    const routeView = rootRef.current?.querySelector<HTMLElement>(
      ".lg2-route-layer.v--det > .lg2-view",
    ) ?? rootRef.current?.querySelector<HTMLElement>(
      ".lg2-route-layer > .lg2-view",
    );
    if (!routeView) return;
    routeScrollSnapshotsRef.current.set(location, {
      scrollTops: selfAndDescendants(routeView, "[data-lg-scroll]").map(
        (element) => element.scrollTop,
      ),
      galleryScrollLefts: selfAndDescendants(
        routeView,
        "[data-lg-gallery],[data-lg-scroll-x]",
      ).map((element) => element.scrollLeft),
      galleryIndex,
    });
  }, [galleryIndex, location]);

  useLayoutEffect(() => {
    if (!isDetailPresentation || resolveGuestDesign(tenant?.guestDesign) !== "simple") return;
    const routeView = rootRef.current?.querySelector<HTMLElement>(".lg2-route-layer.v--det > .lg2-view");
    const snapshot = routeScrollSnapshotsRef.current.get(location);
    if (!routeView || !snapshot) return;
    selfAndDescendants(routeView, "[data-lg-scroll]").forEach((element, index) => {
      element.scrollTop = snapshot.scrollTops[index] ?? 0;
    });
  }, [location, isDetailPresentation, tenant?.guestDesign]);

  useLayoutEffect(() => {
    if (isDetailPresentation) return;
    if (detailSourceScrollRef.current?.element.isConnected) {
      return;
    }
    const routeView = rootRef.current?.querySelector<HTMLElement>(
      ".lg2-route-layer > .lg2-view",
    );
    const snapshot = routeScrollSnapshotsRef.current.get(location);
    if (!routeView || !snapshot) {
      resetNavigationState();
      return;
    }
    selfAndDescendants(routeView, "[data-lg-scroll]").forEach(
      (element, index) => {
        element.scrollTop = snapshot.scrollTops[index] ?? 0;
      },
    );
    selfAndDescendants(
      routeView,
      "[data-lg-gallery],[data-lg-scroll-x]",
    ).forEach(
      (element, index) => {
        element.scrollLeft = snapshot.galleryScrollLefts[index] ?? 0;
      },
    );
    setGalleryIndex(snapshot.galleryIndex);
  }, [isDetailPresentation, location, resetNavigationState]);

  useLayoutEffect(() => {
    if (!detailSheetActive) return;
    if (!rootRef.current?.querySelector(".lg2-route-layer.v--det.on"))
      setDetailTransitionPhase("idle");
  }, [detailSheetActive, location]);

  const captureHeldView = useCallback((resetStack: boolean) => {
    try {
      const source = rootRef.current?.querySelector<HTMLElement>(
        ".lg2-route-layer.v--det > .lg2-view",
      ) ?? rootRef.current?.querySelector<HTMLElement>(
        ".lg2-route-layer > .lg2-view",
      );
      if (!source) {
        if (resetStack) heldViewStackRef.current = [];
        console.warn("[living-guide] Held background unavailable: source view missing");
        return;
      }

      const clone = source.cloneNode(true) as HTMLElement;
      // Nested details lose their route ancestor when held. Preserve its
      // sizing inputs instead of re-measuring the clone under the next entry.
      if (source.parentElement?.classList.contains("v--det")) {
        const measured = getComputedStyle(source);
        for (const property of ["--lg2-detail-hero-height", "--lg2-detail-photo-reveal"]) {
          const value = measured.getPropertyValue(property);
          if (value.trim()) clone.style.setProperty(property, value);
        }
      }
      if (!sanitizeHeldClone(source, clone)) {
        if (resetStack) heldViewStackRef.current = [];
        console.warn(
          "[living-guide] Held background refused because the source owns live form/media state; navigation continues with the real view",
        );
        return;
      }
      // Held navigation backgrounds are inert snapshots, not live route views.
      // Do not let an expired guided result reappear in one of these snapshots.
      clone.querySelectorAll('[data-testid="lg-gpx-route"] [data-testid="panel-tour-result"]')
        .forEach(result => result.remove());
      const sourceBottomNav =
        rootRef.current?.querySelector<HTMLElement>(":scope > .lg2-bottom-nav");
      const bottomNavClone = sourceBottomNav?.cloneNode(true) as
        | HTMLElement
        | undefined;
      if (
        sourceBottomNav &&
        bottomNavClone &&
        !sanitizeHeldClone(sourceBottomNav, bottomNavClone)
      ) {
        if (resetStack) heldViewStackRef.current = [];
        console.warn(
          "[living-guide] Held bottom navigation refused; route navigation continues",
        );
        return;
      }
      const sourceScrollers = selfAndDescendants(source, "[data-lg-scroll]");
      const cloneScrollers = selfAndDescendants(clone, "[data-lg-scroll]");
      sourceScrollers.forEach((scroller, index) => {
      if (cloneScrollers[index]) {
        cloneScrollers[index]!.dataset.lgHeldScrollTop = String(
          scroller.scrollTop,
        );
      }
      });
      const sourceGalleries = selfAndDescendants(
      source,
      "[data-lg-gallery],[data-lg-scroll-x]",
    );
      const cloneGalleries = selfAndDescendants(
      clone,
      "[data-lg-gallery],[data-lg-scroll-x]",
    );
      sourceGalleries.forEach((gallery, index) => {
      if (cloneGalleries[index]) {
        cloneGalleries[index]!.dataset.lgHeldScrollLeft = String(
          gallery.scrollLeft,
        );
      }
      });
      const surface = document.createElement("div");
      surface.className = "lg2-held-surface";
      surface.dataset.lgHeldCompleteRoute = "true";
      surface.dataset.lgHeldDetail = String(
      source.parentElement?.classList.contains("v--det") === true,
    );
      surface.setAttribute("aria-hidden", "true");
      surface.setAttribute("inert", "");
      surface.append(clone);
      // The category's floating back control is a route sibling, not part of
      // .lg2-view. Include that chrome in nested-entry snapshots as well.
      if (source.parentElement?.classList.contains("v--det")) {
        const routeStyle = getComputedStyle(source.parentElement);
        surface.style.borderRadius = routeStyle.borderRadius;
        surface.style.willChange = routeStyle.willChange;
        source.parentElement.querySelectorAll<HTMLElement>(":scope > .lg-back-circle")
          .forEach(control => {
            const controlClone = control.cloneNode(true) as HTMLElement;
            if (sanitizeHeldClone(control, controlClone)) surface.append(controlClone);
          });
      }
      heldViewStackRef.current = [
      ...(resetStack ? [] : heldViewStackRef.current),
      { surface, bottomNav: bottomNavClone ?? null },
      ].slice(-MAX_HELD_VIEW_DEPTH);
    } catch (error) {
      if (resetStack) heldViewStackRef.current = [];
      console.warn(
        "[living-guide] Held background capture failed; navigation continues with the real view",
        error,
      );
    }
  }, []);

  const syncHeldViewStack = useCallback((holdImmediate = true) => {
    const heldLayer = heldLayerRef.current;
    if (!heldLayer) return;
    const lastIndex = heldViewStackRef.current.length - 1;
    const stateForIndex = (index: number) =>
      index === lastIndex
        ? holdImmediate
          ? "hold"
          : "closing"
        : "deep";
    const applyWrapperState = (
      wrapper: HTMLElement,
      index: number,
    ) => {
      const state = stateForIndex(index);
      wrapper.className =
        state === "hold"
          ? "lg2-held-view v on hold"
          : state === "closing"
            ? "lg2-held-view lg2-held-view--closing v on"
            : "lg2-held-view lg2-held-view--deep v on";
      wrapper.dataset.lgHeldDepth = String(index);
      wrapper.style.zIndex = String(index * 2 + 1);
    };
    const applyBottomNavState = (
      bottomNav: HTMLElement,
      index: number,
    ) => {
      const state = stateForIndex(index);
      bottomNav.classList.add("lg2-held-bottom-nav");
      bottomNav.classList.toggle(
        "lg2-held-bottom-nav--hold",
        state === "hold",
      );
      bottomNav.classList.toggle(
        "lg2-held-bottom-nav--closing",
        state === "closing",
      );
      bottomNav.classList.toggle(
        "lg2-held-bottom-nav--deep",
        state === "deep",
      );
      bottomNav.dataset.lgHeldDepth = String(index);
      bottomNav.style.zIndex = String(index * 2 + 2);
    };
    const existingWrappers = Array.from(
      heldLayer.querySelectorAll<HTMLElement>(":scope > .lg2-held-view"),
    );
    const expectedBottomNavs = heldViewStackRef.current.flatMap(
      ({ bottomNav }, index) => (bottomNav ? [{ bottomNav, index }] : []),
    );
    const existingBottomNavs = Array.from(
      heldLayer.querySelectorAll<HTMLElement>(
        ":scope > .lg2-held-bottom-nav",
      ),
    );
    const canReuseExisting =
      !holdImmediate &&
      existingWrappers.length === heldViewStackRef.current.length &&
      existingWrappers.every(
        (wrapper, index) =>
          wrapper.firstElementChild ===
          heldViewStackRef.current[index]?.surface,
      ) &&
      existingBottomNavs.length === expectedBottomNavs.length &&
      existingBottomNavs.every(
        (bottomNav, index) =>
          bottomNav === expectedBottomNavs[index]?.bottomNav,
      );
    if (canReuseExisting) {
      existingWrappers.forEach(applyWrapperState);
      expectedBottomNavs.forEach(({ bottomNav, index }) =>
        applyBottomNavState(bottomNav, index),
      );
      return;
    }

    const wrappers = heldViewStackRef.current.map(({ surface }, index) => {
      const wrapper = document.createElement("div");
      applyWrapperState(wrapper, index);
      wrapper.setAttribute("aria-hidden", "true");
      wrapper.setAttribute("inert", "");
      wrapper.append(surface);
      return wrapper;
    });
    const bottomNavs = expectedBottomNavs.map(({ bottomNav, index }) => {
      applyBottomNavState(bottomNav, index);
      return bottomNav;
    });
    heldLayer.replaceChildren(...wrappers, ...bottomNavs);
    // Detached overflow elements clamp scrollTop/scrollLeft to zero. Restore
    // them only after the clone participates in layout.
    void heldLayer.offsetHeight;
    heldLayer
      .querySelectorAll<HTMLElement>("[data-lg-held-scroll-top]")
      .forEach((element) => {
        element.scrollTop = Number(element.dataset.lgHeldScrollTop ?? 0);
      });
    heldLayer
      .querySelectorAll<HTMLElement>("[data-lg-held-scroll-left]")
      .forEach((element) => {
        element.scrollLeft = Number(element.dataset.lgHeldScrollLeft ?? 0);
      });
  }, []);

  const cancelPendingDetailClose = useCallback(() => {
    closeTransitionCleanupRef.current?.();
    closeTransitionCleanupRef.current = null;
    closeSourceLocationRef.current = null;
  }, []);

  const beginDetailCloseTransition = useCallback(
    (afterAnimation: () => void) => {
      if (closeTransitionCleanupRef.current) return;

      const sheet = rootRef.current?.querySelector<HTMLElement>(
        ".lg2-route-layer.v--det",
      );
      closeSourceLocationRef.current = location;
      performance.clearMarks("lg2-detail-close-animation-end");
      performance.clearMarks("lg2-detail-close-swap");
      performance.clearMeasures("lg2-detail-close-end-to-swap");

      let zeroDurationFrame = 0;
      let completed = false;
      const cleanup = () => {
        if (zeroDurationFrame) window.cancelAnimationFrame(zeroDurationFrame);
        if (closeTransitionCleanupRef.current === cleanup) {
          closeTransitionCleanupRef.current = null;
        }
      };
      const complete = () => {
        if (completed) return;
        completed = true;
        cleanup();
        // History traversal commits asynchronously (notably in Safari). Keep
        // this outgoing entry offscreen even if restoring/reconciliation changes
        // its classes before the location-keyed node is actually removed.
        // Do not apply this latch to category -> home transitions.
        if (sheet && screen === "detail" && routeItemId) {
          sheet.style.setProperty("transition", "none", "important");
          sheet.style.setProperty("transform", "translateY(100%)", "important");
          sheet.style.setProperty("visibility", "hidden", "important");
          sheet.dataset.closeEndLatched = "true";
        }
        performance.mark("lg2-detail-close-animation-end");
        window.dispatchEvent(new CustomEvent("lg2:detail-close-animation-end"));
        flushSync(() => setDetailTransitionPhase("restoring"));
        afterAnimation();
      };
      closeTransitionCleanupRef.current = cleanup;
      syncHeldViewStack(false);
      flushSync(() => setDetailTransitionPhase("closing"));

      // Observe the entire closing composition, not the first transitionend.
      // In particular a slower child/photo or the restoring source list must
      // finish before navigation. Cancelled opening transitions are not a
      // completion signal: the next frame observes their closing replacements.
      const awaitComposition = () => {
        const moving = [sheet, heldLayerRef.current].some(layer =>
          layer?.getAnimations({ subtree: true }).some(animation =>
            animation instanceof CSSTransition &&
            ["transform", "translate", "opacity", "filter"].includes(animation.transitionProperty) &&
            (animation.playState === "running" || animation.playState === "paused" || animation.pending),
          ),
        );
        if (moving) zeroDurationFrame = window.requestAnimationFrame(awaitComposition);
        else complete();
      };
      // Zero/reduced motion also completes here without a timer/event deadline.
      zeroDurationFrame = window.requestAnimationFrame(awaitComposition);
    },
    [location, screen, routeItemId, syncHeldViewStack],
  );

  const scheduleClosePaintHandoff = useCallback(
    (targetHeldDepth: number, targetIsDetail: boolean) => {
      const fromEntry = Boolean(closeSourceLocationRef.current?.includes("/i/"));
      let cancelled = false;
      const live = fromEntry ? rootRef.current?.querySelector<HTMLElement>(
        targetIsDetail ? ".lg2-route-layer.v--det" : ".lg2-base-route-layer",
      ) : null;
      // Keep the already-painted copy above the destination while its fonts,
      // images and saved scroll positions settle. Category close is unchanged.
      const previousZ = live?.style.zIndex ?? "";
      if (live) live.style.zIndex = "1";
      syncHeldViewStack(false);
      if (!targetIsDetail) {
        // The destination's real fixed nav is already mounted above the held
        // route. Retire only its clone now so backdrop-filter samples the same
        // pixels before and after the route surface swap.
        heldLayerRef.current
          ?.querySelectorAll<HTMLElement>(
            ":scope > .lg2-held-bottom-nav",
          )
          .forEach((bottomNav) => {
            bottomNav.style.visibility = "hidden";
          });
      }
      let secondFrame = 0;
      let firstScrollRestoreFrame = 0;
      let secondScrollRestoreFrame = 0;
      let releaseTestGate: (() => void) | null = null;
      const swapToRealRoute = () => {
        if (cancelled) return;
        if (live) live.style.zIndex = previousZ;
        performance.mark("lg2-detail-close-swap");
        performance.measure(
          "lg2-detail-close-end-to-swap",
          "lg2-detail-close-animation-end",
          "lg2-detail-close-swap",
        );
        const delay = performance
          .getEntriesByName("lg2-detail-close-end-to-swap", "measure")
          .at(-1)?.duration;
        if (delay !== undefined && rootRef.current) {
          rootRef.current.dataset.closeSwapDelayMs = delay.toFixed(1);
        }
        window.dispatchEvent(
          new CustomEvent("lg2:detail-close-swap", {
            detail: { delayMs: delay ?? null },
          }),
        );

        heldViewStackRef.current = heldViewStackRef.current.slice(
          0,
          Math.max(0, targetHeldDepth),
        );
        syncHeldViewStack();
        closeSourceLocationRef.current = null;

        if (restoreDetailFocusRef.current) {
          restoreDetailFocusRef.current = false;
          const selector = detailTriggerSelectorRef.current;
          const trigger = selector
            ? rootRef.current?.querySelector<HTMLElement>(selector)
            : null;
          trigger?.focus({ preventScroll: true });
        }
        flushSync(() =>
          setDetailTransitionPhase(targetIsDetail ? "open" : "idle"),
        );
        if (!targetIsDetail && detailSourceScrollRef.current) {
          const sourceScroll = detailSourceScrollRef.current;
          const restoreSourceScroll = () => {
            if (sourceScroll.element.isConnected) {
              sourceScroll.element.scrollTop = sourceScroll.scrollTop;
            }
          };
          restoreSourceScroll();
          firstScrollRestoreFrame = window.requestAnimationFrame(() => {
            restoreSourceScroll();
            secondScrollRestoreFrame = window.requestAnimationFrame(() => {
              restoreSourceScroll();
              if (detailSourceScrollRef.current === sourceScroll) {
                detailSourceScrollRef.current = null;
              }
            });
          });
        }
      };
      const scheduleSwap = async () => {
        if (live) {
          const copy = heldViewStackRef.current.at(-1)?.surface;
          const restore = () => {
            if (!copy) return;
            for (const [selector, property] of [
              ["[data-lg-scroll]", "scrollTop"],
              ["[data-lg-gallery],[data-lg-scroll-x]", "scrollLeft"],
            ] as const) {
              const sources = selfAndDescendants(copy, selector);
              selfAndDescendants(live, selector).forEach((element, index) => {
                if (sources[index]) element[property] = sources[index][property];
              });
            }
            const source = detailSourceScrollRef.current;
            if (!targetIsDetail && source?.element.isConnected) source.element.scrollTop = source.scrollTop;
          };
          restore();
          await document.fonts.ready;
          const images = [...live.querySelectorAll<HTMLImageElement>("img")].filter(image => {
            const box = image.getBoundingClientRect();
            return box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth;
          });
          await Promise.all(images.map(image => image.decode().catch(() => undefined)));
          if (cancelled || !live.isConnected) return;
          restore();
          void live.offsetHeight;
          // A frame callback runs BEFORE paint. Keep the copy for the full
          // intervening paint opportunity, then retire it on the next frame.
          await nextPaintFrame();
          if (cancelled) return;
          restore();
          window.dispatchEvent(new CustomEvent("lg2:detail-close-live-ready"));
        }
        if (!cancelled) secondFrame = window.requestAnimationFrame(swapToRealRoute);
      };
      const firstFrame = window.requestAnimationFrame(() => {
        window.dispatchEvent(new CustomEvent("lg2:detail-close-handoff-frame"));
        const testWindow = window as Window & {
          __LG2_TEST_HOLD_CLOSE_SWAP__?: boolean;
        };
        if (import.meta.env.DEV && testWindow.__LG2_TEST_HOLD_CLOSE_SWAP__) {
          releaseTestGate = () => {
            releaseTestGate = null;
            scheduleSwap();
          };
          window.addEventListener(
            "lg2:test-release-close-swap",
            releaseTestGate,
            { once: true },
          );
          return;
        }
        scheduleSwap();
      });
      return () => {
        cancelled = true;
        if (live) live.style.zIndex = previousZ;
        window.cancelAnimationFrame(firstFrame);
        if (secondFrame) window.cancelAnimationFrame(secondFrame);
        if (firstScrollRestoreFrame) {
          window.cancelAnimationFrame(firstScrollRestoreFrame);
        }
        if (secondScrollRestoreFrame) {
          window.cancelAnimationFrame(secondScrollRestoreFrame);
        }
        if (releaseTestGate) {
          window.removeEventListener(
            "lg2:test-release-close-swap",
            releaseTestGate,
          );
        }
      };
    },
    [syncHeldViewStack],
  );

  const navigate = useCallback(
    (
      path: string,
      replace = false,
      presentation: LivingGuidePresentation = "standard",
    ) => {
      cancelPendingDetailClose();
      if (presentation === "detail") {
        if (!isDetailPresentation) {
          detailSourceLocationRef.current = location;
          const sourceScroller =
            rootRef.current?.querySelector<HTMLElement>(
              ".lg2-base-route-layer [data-lg-scroll]",
            ) ?? null;
          detailSourceScrollRef.current = sourceScroller
            ? { element: sourceScroller, scrollTop: sourceScroller.scrollTop }
            : null;
        }
        captureRouteScroll();
        const trigger = document.activeElement;
        if (trigger instanceof HTMLElement) {
          const testId = trigger.getAttribute("data-testid");
          const cardId = trigger.getAttribute("data-lg-card");
          const ariaLabel = trigger.getAttribute("aria-label");
          detailTriggerSelectorRef.current = testId
            ? `[data-testid="${CSS.escape(testId)}"]`
            : cardId
              ? `[data-lg-card="${CSS.escape(cardId)}"]`
              : ariaLabel
                ? `[aria-label="${CSS.escape(ariaLabel)}"]`
                : null;
        }
        // The standard source route remains mounted beneath the first detail.
        // Only nested detail navigation still needs a held detail surface.
        if (isDetailPresentation) captureHeldView(false);
        else heldViewStackRef.current = [];
        performance.clearMarks("lg2-detail-tap");
        performance.clearMarks("lg2-detail-title-painted");
        performance.clearMeasures("lg2-detail-tap-to-title-paint");
        performance.mark("lg2-detail-tap");
        setDetailTransitionPhase("preparing");
      } else {
        heldViewStackRef.current = [];
        setSuppressRouteEntryAnimation(false);
        setDetailTransitionPhase("idle");
      }
      // buildGuestPath keeps the authenticated draft preview, language and
      // development Living Guide override across in-shell routes.
      setLocation(buildGuestPath(path === `/${slug}` ? `/${slug}/` : path), {
        replace: presentation === "detail" ? true : replace,
        state: {
          livingGuide: true,
          from: location,
          livingGuidePresentation: presentation,
          livingGuideFromPresentation: isDetailPresentation
            ? "detail"
            : "standard",
          livingGuideHeldDepth:
            presentation === "detail" ? heldViewStackRef.current.length : 0,
        },
      });
    },
    [
      captureHeldView,
      captureRouteScroll,
      cancelPendingDetailClose,
      isDetailPresentation,
      location,
      setLocation,
      slug,
    ],
  );

  const [launchRevision, setLaunchRevision] = useState(0);
  const [launchOverActiveTour, setLaunchOverActiveTour] = useState(false);
  usePwaLaunch(slug, hasLandingScreen(tenant), () => {
    // A foreground wake must never close the recorder or discard a typed
    // message. Publication refresh is independently deferred until safe.
    if (hasActiveTourView(slug) || !isReloadSafe()) return;
    setShowSignIn(false);
    setShowNotices(false);
    setShowSearch(false);
    setShowLanguages(false);
    setShowSos(false);
    setShowAbout(false);
    setShowOrders(false);
    setShowSimpleWeather(false);
    setShowSimpleContact(false);
    setShowSimpleRecorder(false);
    setLaunchRevision(value => value + 1);
    // A passive OS resume must not unmount a GPS owner. Present the fresh
    // landing above it; ordinary navigation happens only on the user's tap.
    if (hasActiveTourView(slug)) {
      setLaunchOverActiveTour(true);
      return;
    }
    setLaunchOverActiveTour(false);
    resetNavigationState();
    navigate(`/${slug}`, true);
  });

  const navigateDetail = useCallback(
    (path: string) => navigate(path, false, "detail"),
    [navigate],
  );

  useLayoutEffect(() => {
    if (isDetailPresentation) return;
    const state = window.history.state ?? {};

    if (compactHistoryAfterCloseRef.current) {
      compactHistoryAfterCloseRef.current = false;
      window.history.pushState(
        {
          ...state,
          livingGuideRestingBase: false,
          livingGuideRestingGuard: true,
          livingGuideCloseGuard: false,
        },
        "",
        window.location.href,
      );
      return;
    }

    if (state.livingGuideRestingGuard || state.livingGuideRestingBase) return;
    const baseState = {
      ...state,
      livingGuideRestingBase: true,
      livingGuideRestingGuard: false,
      livingGuideCloseGuard: false,
    };
    window.history.replaceState(baseState, "", window.location.href);
    window.history.pushState(
      {
        ...baseState,
        livingGuideRestingBase: false,
        livingGuideRestingGuard: true,
      },
      "",
      window.location.href,
    );
  }, [isDetailPresentation, location]);

  useLayoutEffect(() => {
    if (!isDetailPresentation) {
      if (
        detailTransitionPhase === "restoring" &&
        closeSourceLocationRef.current !== location
      ) {
        setSuppressRouteEntryAnimation(true);
        return scheduleClosePaintHandoff(0, false);
      }
      cancelPendingDetailClose();
      heldViewStackRef.current = [];
      syncHeldViewStack();
      if (detailTransitionPhase !== "idle") setDetailTransitionPhase("idle");
      if (restoreDetailFocusRef.current) {
        restoreDetailFocusRef.current = false;
        window.requestAnimationFrame(() => {
          const selector = detailTriggerSelectorRef.current;
          const trigger = selector
            ? rootRef.current?.querySelector<HTMLElement>(selector)
            : null;
          trigger?.focus({ preventScroll: true });
        });
      }
      return;
    }

    if (screen === "detail" && !detailPresentationRequested) {
      // No live source list exists for a direct entry. Normalize this one
      // history entry so both the close button and phone Back return safely
      // to Home rather than rendering an empty base layer or leaving the app.
      detailSourceLocationRef.current = `/${slug}/home`;
      window.history.replaceState({
        ...window.history.state,
        livingGuide: true,
        livingGuidePresentation: "detail",
        livingGuideFromPresentation: "standard",
        livingGuideDirectEntry: true,
        livingGuideHeldDepth: 0,
        livingGuideCloseGuard: false,
      }, "", window.location.href);
    }
    if (!window.history.state?.livingGuideCloseGuard) {
      window.history.pushState(
        { ...window.history.state, livingGuideCloseGuard: true },
        "",
        window.location.href,
      );
    }

    const expectedHeldDepth = Number(
      window.history.state?.livingGuideHeldDepth,
    );
    if (
      detailTransitionPhase === "restoring" &&
      closeSourceLocationRef.current !== location
    ) {
      const targetHeldDepth =
        Number.isInteger(expectedHeldDepth) && expectedHeldDepth >= 0
          ? expectedHeldDepth
          : Math.max(0, heldViewStackRef.current.length - 1);
      return scheduleClosePaintHandoff(targetHeldDepth, true);
    }
    if (
      Number.isInteger(expectedHeldDepth) &&
      expectedHeldDepth >= 0 &&
      heldViewStackRef.current.length > expectedHeldDepth
    ) {
      heldViewStackRef.current = heldViewStackRef.current.slice(
        0,
        expectedHeldDepth,
      );
    }
    syncHeldViewStack();

    // The sheet remains at translateY(100%) until its complete first screenful
    // is decoded, composed, and geometrically stable for consecutive paints.
    // Only then may the opening transform begin.
    let cancelled = false;
    let armedSheet: HTMLElement | null = null;
    let removeTransitionEndListener: (() => void) | null = null;
    const prepareAndOpen = async () => {
      const sheet = rootRef.current?.querySelector<HTMLElement>(
        ".lg2-route-layer.v--det",
      );
      if (!sheet) return;
      const ready =
        screen === "messages" ||
        screen === "explore" ||
        (screen === "detail" &&
          categoryContext?.category.layout === "apartments")
          ? await (async () => {
              await document.fonts.ready;
              await nextPaintFrame();
              await nextPaintFrame();
              return !cancelled && sheet.isConnected;
            })()
          : await waitForDetailVisualReadiness(sheet, () => cancelled);
      if (!ready || cancelled) return;

      const tap = performance.getEntriesByName("lg2-detail-tap", "mark").at(-1);
      const tapToReadyMs = tap ? performance.now() - tap.startTime : 0;
      sheet.dataset.tapToTitlePaintMs = tapToReadyMs.toFixed(1);
      sheet.dataset.tapToVisualReadyMs = tapToReadyMs.toFixed(1);
      performance.mark("lg2-detail-title-painted");
      performance.mark("lg2-detail-visual-ready");
      if (tap) {
        performance.measure(
          "lg2-detail-tap-to-title-paint",
          "lg2-detail-tap",
          "lg2-detail-title-painted",
        );
        performance.measure(
          "lg2-detail-tap-to-visual-ready",
          "lg2-detail-tap",
          "lg2-detail-visual-ready",
        );
      }
      window.dispatchEvent(
        new CustomEvent("lg2:detail-open-visual-ready", {
          detail: { delayMs: tapToReadyMs },
        }),
      );

      flushSync(() => setDetailTransitionPhase("armed"));
      armedSheet = rootRef.current?.querySelector<HTMLElement>(
        ".lg2-route-layer.v--det",
      ) ?? null;
      if (!armedSheet || cancelled) return;
      const transitionSheet = armedSheet;

      // Re-enable the transition while the complete sheet is still at 100%,
      // then force that state to layout before `.on` is committed.
      void transitionSheet.offsetHeight;
      const onTransitionEnd = (event: TransitionEvent) => {
        if (
          event.target !== transitionSheet ||
          event.propertyName !== "transform"
        ) {
          return;
        }
        performance.mark("lg2-detail-open-transition-end");
        transitionSheet.dataset.openTransitionEndMs =
          performance.now().toFixed(1);
        window.dispatchEvent(
          new CustomEvent("lg2:detail-open-transition-end", {
            detail: { endTimeMs: performance.now() },
          }),
        );
      };
      transitionSheet.addEventListener("transitionend", onTransitionEnd, {
        once: true,
      });
      removeTransitionEndListener = () =>
        transitionSheet.removeEventListener("transitionend", onTransitionEnd);

      flushSync(() => setDetailTransitionPhase("open"));
      const openStartTimeMs = performance.now();
      performance.mark("lg2-detail-open-transition-start");
      window.dispatchEvent(
        new CustomEvent("lg2:detail-open-transition-start", {
          detail: {
            startTimeMs: openStartTimeMs,
            durationMs: 550,
          },
        }),
      );
      window.requestAnimationFrame(() => {
        rootRef.current
          ?.querySelector<HTMLElement>(".lg2-route-layer.v--det .lg2-detail-back")
          ?.focus({ preventScroll: true });
      });
    };
    void prepareAndOpen();

    return () => {
      cancelled = true;
      removeTransitionEndListener?.();
    };
    // The destination location starts one transition. Phase changes must not
    // restart the two-frame paint gate.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    cancelPendingDetailClose,
    isDetailPresentation,
    location,
    scheduleClosePaintHandoff,
    syncHeldViewStack,
  ]);

  useEffect(() => {
    return () => {
      closeTransitionCleanupRef.current?.();
      heldViewStackRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (unavailableGuestSubroute) {
      navigate(`/${slug}/home`, true);
    }
  }, [navigate, slug, unavailableGuestSubroute]);

  const gridPath = (section = currentSection) =>
    `/${slug}/s/${encodeURIComponent(section?.key ?? "stay")}`;

  const closePresentedView = useCallback(
    (fallbackPath: string) => {
      const navigateAfterAnimation = () => {
        restoreDetailFocusRef.current = true;
        const returnsToDetail =
          window.history.state?.livingGuideFromPresentation === "detail";
        if (!returnsToDetail) {
          compactHistoryAfterCloseRef.current = false;
          setLocation(buildGuestPath(fallbackPath), {
            replace: true,
            state: {
              livingGuide: true,
              from: location,
              livingGuidePresentation: "standard",
              livingGuideFromPresentation: "standard",
              livingGuideHeldDepth: 0,
            },
          });
          return;
        }
        if (window.history.state?.livingGuideCloseGuard) {
          compactHistoryAfterCloseRef.current = false;
          window.history.go(-2);
        } else if (window.history.length > 1 && window.history.state?.livingGuide) {
          compactHistoryAfterCloseRef.current = false;
          window.history.back();
        } else {
          setLocation(buildGuestPath(fallbackPath), {
            replace: true,
            state: {
              livingGuide: true,
              from: location,
              livingGuidePresentation: "standard",
              livingGuideFromPresentation: "standard",
              livingGuideHeldDepth: 0,
            },
          });
        }
      };

      if (!isDetailPresentation) {
        navigateAfterAnimation();
        return;
      }
      if (
        detailTransitionPhase === "closing" ||
        detailTransitionPhase === "restoring"
      ) {
        return;
      }
      beginDetailCloseTransition(navigateAfterAnimation);
    },
    [
      beginDetailCloseTransition,
      detailTransitionPhase,
      isDetailPresentation,
      location,
      setLocation,
      tenant?.guestDesign,
      slug,
    ],
  );

  useEffect(() => {
    const onPopState = () => {
      if (
        !isDetailPresentation &&
        window.history.state?.livingGuideRestingBase &&
        !compactHistoryAfterCloseRef.current
      ) {
        // One phone-Back action skips the invisible resting duplicate.
        window.history.back();
        return;
      }
      const compactAfterClose =
        window.history.state?.livingGuideFromPresentation !== "detail";
      if (
        !isDetailPresentation ||
        compactHistoryAfterCloseRef.current ||
        window.history.state?.livingGuideCloseGuard ||
        closeTransitionCleanupRef.current !== null ||
        detailTransitionPhase === "restoring"
      ) {
        return;
      }
      if (window.history.state?.livingGuideDirectEntry) {
        closePresentedView(`/${slug}/home`);
        return;
      }
      beginDetailCloseTransition(() => {
        restoreDetailFocusRef.current = true;
        compactHistoryAfterCloseRef.current = compactAfterClose;
        window.history.back();
      });
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [
    beginDetailCloseTransition,
    closePresentedView,
    detailTransitionPhase,
    isDetailPresentation,
    slug,
  ]);

  const goBack = useCallback(() => {
    if (screen !== "detail") return;
    const returnsToDetail =
      window.history.state?.livingGuideFromPresentation === "detail";
    const fallbackPath =
      !returnsToDetail && detailSourceLocationRef.current
        ? detailSourceLocationRef.current
        : routeItemId
          ? `/${slug}/c/${routeCategoryId}`
          : gridPath(categoryContext?.section ?? staySection);
    closePresentedView(fallbackPath);
  }, [
    categoryContext?.section,
    closePresentedView,
    routeCategoryId,
    routeItemId,
    screen,
    slug,
    staySection,
  ]);

  const cancelSignIn = useCallback(() => {
    setShowSignIn(false);
    setPendingOrderItemId(null);
    setCredentialsCancelRevision((value) => value + 1);
  }, []);

  useEffect(() => {
    if (showSos) return; // SOS owns Escape; do not close the retained tour/detail.
    if (screen !== "detail" && !showLanguages && !showNotices && !showSearch && !showSignIn) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (showSignIn) cancelSignIn();
        else if (showNotices) setShowNotices(false);
        else if (showSearch) setShowSearch(false);
        else if (showLanguages) setShowLanguages(false);
        else if (orderItemId) setOrderItemId(null);
        else if (showOrders) setShowOrders(false);
        else if (isDetailPresentation) closePresentedView(`/${slug}/home`);
        else goBack();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    showSos,
    cancelSignIn,
    closePresentedView,
    goBack,
    isDetailPresentation,
    orderItemId,
    screen,
    showLanguages,
    showNotices,
    showOrders,
    showSearch,
    showSignIn,
  ]);

  const saveGuest = (record: GuestRecord & { password?: string }) => {
    const clean = {
      unit: record.unit.trim(),
      name: record.name.trim(),
      phone: record.phone.trim(),
    };
    if (
      !clean.unit ||
      !clean.name ||
      !clean.phone ||
      (clean.phone.match(/\d/g)?.length ?? 0) < 6
    ) {
      return;
    }
    const nextPassword = record.password?.trim() ?? "";
    if (messagePasswordRequired && !nextPassword) return;
    setGuest(clean);
    if (messagePasswordRequired) {
      setMessagePassword(nextPassword);
      rememberOrderPassword(slug, nextPassword);
    } else {
      setMessagePassword("");
    }
    rememberGuestIdentity(slug, clean);
    setMessageAccessError(null);
    setShowSignIn(false);
    setCredentialsRevision((value) => value + 1);
    if (pendingOrderItemId) {
      setOrderItemId(pendingOrderItemId);
      setPendingOrderItemId(null);
    }
    if (screen === "cover") {
      navigate(`/${slug}/home`);
    }
  };

  const requestCredentials = () => {
    setMessageAccessError(null);
    setShowSignIn(true);
  };

  const requestOrder = (itemId: string, prefillNote?: string) => {
    // Keyed by item so the note survives the sign-in detour (pendingOrderItemId).
    setOrderPrefill(typeof prefillNote === "string" && prefillNote ? { itemId, note: prefillNote } : null);
    if (messageAccessReady) {
      setOrderItemId(itemId);
      return;
    }
    setPendingOrderItemId(itemId);
    requestCredentials();
  };

  const openCategory = (id: string) => navigateDetail(`/${slug}/c/${id}`);
  const openItem = (categoryId: string, itemId: string) =>
    navigateDetail(`/${slug}/c/${categoryId}/i/${itemId}`);
  const openEmergencyHelp = () => navigateDetail(`/${slug}/help`);

  const exploreCategories = useMemo(() => {
    const exploreSec = sections.find((s: any) => s.key === "explore");
    const servicesSec = sections.find((s: any) => s.key === "services");
    return [
      ...(exploreSec ? visible(exploreSec.categories) : []),
      ...(servicesSec ? visible(servicesSec.categories) : [])
    ];
  }, [sections]);

  const notices = visible(tenant?.notices);
  const announcements = useGuestAnnouncements(slug, String(tenant?.id ?? slug));
  const installEnabled = typeof window !== "undefined" && window.location.pathname.startsWith(`/${slug}/`) && !new URLSearchParams(window.location.search).has("preview");
  // Enostaven: a presentation layer over the same data/routes. NULL/"trend"
  // keeps every Trend code path below byte-identical.
  const isSimple = resolveGuestDesign(tenant?.guestDesign) === "simple";
  // Portals (SOS, fullscreen tour) render under <body>; mark it so Enostaven-only
  // button rules also reach them; the runtime strip removes only OUTER drop
  // shadows (inset rings/selected states kept). Never set for Trend.
  useEffect(() => {
    if (!isSimple) return;
    document.body.dataset.guestDesign = "simple";
    const stop = startOuterShadowStrip(document.body);
    return () => { stop(); delete document.body.dataset.guestDesign; };
  }, [isSimple]);
  const simpleStyle = isSimple
    ? (simplePaletteStyle(resolveSimplePalette(tenant?.simplePalette, tenant?.simpleBaseColor)) as CSSProperties)
    : ({ "--rule-tenant-accent": resolveSimplePalette(tenant?.simplePalette, tenant?.simpleBaseColor).tile2 } as CSSProperties);
  const simpleHasContact = ["phone", "whatsapp", "viber", "instagram", "email"].some((key) => Boolean(tenant?.[key]));
  const simpleSections = isSimple
    ? buildSimpleSections(sections, lang, {
        hasWeather: tenant?.latitude != null && tenant?.longitude != null,
        hasContact: simpleHasContact,
        installAvailable: installEnabled && !isGuestStandalone(slug),
        hasOrderable: allCategories.some((entry: any) => visible(entry.category.items).some((item: any) => item.orderEnabled)),
        recordingEnabled: isTourRecordingEnabled(tenant),
        mapHref: resolveTenantMapsUrl(tenant, "search"),
        hasSiteMap: navState.hasSiteMap,
        systemTileVisibility: tenant?.systemTileVisibility,
        hasProgram: houseProgramAvailable,
      })
    : [];
  const simpleBaseIsHome = isSimple && ["home", "grid", "more"].includes(baseScreen);
  const onSimpleTile = (tile: SimpleTile) => {
    const action = tile.action;
    if (action.kind === "category") openCategory(action.categoryId);
    else if (action.kind === "notices") setShowNotices(true);
    else if (action.kind === "weather") setShowSimpleWeather(true);
    else if (action.kind === "contact") setShowSimpleContact(true);
    else if (action.kind === "map" && action.siteMap) navigate(`/${slug}/site-map`);
    else if (action.kind === "sos") openEmergencyHelp();
    else if (action.kind === "install") requestGuestInstall(slug);
    else if (action.kind === "about") setShowAbout(true);
    else if (action.kind === "program") navigateDetail(`/${slug}/program`);
    else if (action.kind === "orders") setShowOrders(true);
    else if (action.kind === "record") { setSimpleRecorderMounted(true); setShowSimpleRecorder(true); }
    else if (action.kind === "messages") navigateDetail(`/${slug}/messages`);
  };

  return (
    <SosEntryContext.Provider value={sosEntry}>
    <LivingGuideOfflineProvider slug={slug} lang={lang}>
    <WeatherProvider slug={slug} lang={lang} override={import.meta.env.DEV ? devWeather : undefined}>
    <div
      ref={rootRef}
      data-static-detail-source={
        (screen === "detail" && Boolean(routeItemId)) ||
        Boolean(closeSourceLocationRef.current?.includes("/i/"))
          ? "true" : undefined
      }
      className={isSimple ? "lg2-app lgs-root notranslate" : "lg2-app notranslate"}
      style={simpleStyle}
      data-guest-design={isSimple ? "simple" : undefined}
      data-living-guide
      data-living-guide-app
      data-screen={screen}
      data-detail-open={
        isDetailPresentation || screen === "detail" ? "true" : undefined
      }
      translate="no"
    >
      <style>{`@font-face{font-family:"Inter";src:url("${livingGuideInterWoff2}") format("woff2");font-weight:100 900;font-style:normal;font-display:swap}`}</style>
      <LivingGuideSprite />
      <Starfield theme={theme} />
      <LivingGuideOfflineBanner lang={lang} />

      <main className="lg2-stage">
        {heldViewStackRef.current.length > 0 && (
          <div
            ref={heldLayerRef}
            className="lg2-held-stack"
            aria-hidden="true"
          />
        )}
        <div
          className={`lg2-route-layer lg2-base-route-layer${
            detailSheetActive ? " lg2-base-route-layer--held" : ""
          }`}
          data-suppress-entry-animation={
            suppressRouteEntryAnimation ? "true" : undefined
          }
        >
        {baseScreen === "cover" && isSimple && (
          <SimpleCoverView key={launchRevision} tenant={tenant} lang={lang} openLabel={t("UI.lg.openGuide")} onOpen={() => navigate(`/${slug}/home`)} onLanguage={onLanguageChange} />
        )}
        {baseScreen === "cover" && !isSimple && (
          <CoverView key={launchRevision} tenant={tenant} lang={lang} t={t} onOpen={() => {
            if (guest) navigate(`/${slug}/home`);
            else setShowSignIn(true);
          }} onSearch={() => setShowSearch(true)} onSelectLanguage={onLanguageChange} />
        )}

        {simpleBaseIsHome && (
          <SimpleHomeView
            tenant={tenant}
            lang={lang}
            sections={simpleSections}
            onTile={onSimpleTile}
            onLanguage={() => setShowLanguages(true)}
            onReturn={() => navigate(`/${slug}`)}
          />
        )}

        {!isSimple && baseScreen === "home" && (
          <HomeView
            tenant={tenant}
            sections={sections}
            lang={lang}
            t={t}
            onOpenCategory={openCategory}
            onOpenItem={openItem}
            onOpenNotices={() => setShowNotices(true)}
            notices={notices}
            announcementsUnread={announcements.unread}
            onOpenMenu={() => setShowMenu(true)}
            onLanguage={() => setShowLanguages(true)}
            navigate={navigate}
            navigateDetail={navigateDetail}
            slug={slug}
            onSearch={() => setShowSearch(true)}
            navState={navState}
            onOpenHelp={systemTileVisible(tenant, "sos") ? openEmergencyHelp : undefined}
            helpTitle={emergencyHelpCategory.label}
          />
        )}

        {baseScreen === "site-map" && navState.hasSiteMap && (
          <SiteMapGuestView
            images={sitePlanImages}
            t={t}
            onBack={() => closePresentedView(`/${slug}/home`)}
          />
        )}

        {!isSimple && baseScreen === "more" && navState.omitted.length > 0 && (
          <MoreGuestView
            omitted={navState.omitted}
            t={t}
            onBack={() => closePresentedView(`/${slug}/home`)}
            onNavigate={navigateDetail}
            sections={sections}
            slug={slug}
          />
        )}

        {!isSimple && baseScreen === "grid" && baseSection && baseSection.key === "offer" && (
          <ShopView
            tenant={tenant}
            section={baseSection}
            adminFullTree={adminFullTree}
            t={t}
            orderSummary={orderSummary}
            onOpenOrders={() => setShowOrders(true)}
            onOpenItem={openItem}
            onOpenCategory={openCategory}
          />
        )}

        {!isSimple && baseScreen === "grid" && baseSection && baseSection.key === "stay" && (
          <StayView
            tenant={tenant}
            section={baseSection}
            adminFullTree={adminFullTree}
            t={t}
            guest={guest}
            onEditGuest={requestCredentials}
            onOpenCategory={openCategory}
            onOpenNotices={() => setShowNotices(true)}
            notices={notices}
            onOpenHelp={systemTileVisible(tenant, "sos") ? openEmergencyHelp : undefined}
            helpTitle={emergencyHelpCategory.label}
          />
        )}

        {!isSimple && baseScreen === "grid" && baseSection && baseSection.key !== "offer" && baseSection.key !== "stay" && (
          <GridView
            tenant={tenant}
            section={baseSection}
            lang={lang}
            t={t}
            guest={null}
            onEditGuest={requestCredentials}
            onOpenCategory={openCategory}
            onOpenNotices={() => setShowNotices(true)}
            notices={[]}
            orderSummary={orderSummary}
            onOpenOrders={() => setShowOrders(true)}
          />
        )}

        {baseScreen === "explore" && (
          <ExploreView
            viewVisible={screen === "explore"}
            tenant={tenant}
            categories={exploreCategories}
            lang={lang}
            t={t}
            onOpenCategory={openCategory}
            onOpenItem={openItem}
            slug={slug}
          />
        )}

        {baseScreen === "messages" && (
          <MessagesView
            tenant={tenant}
            slug={slug}
            guest={guest}
            canSend={messageAccessReady}
            password={messagePasswordRequired ? messagePassword : undefined}
            credentialsRevision={credentialsRevision}
            credentialsCancelRevision={credentialsCancelRevision}
            lang={lang}
            t={t}
            onBack={() => closePresentedView(`/${slug}/home`)}
            onCredentialsRequired={requestCredentials}
            onCredentialsRejected={(message) => {
              setMessagePassword("");
              forgetRememberedOrderPassword(slug);
              setMessageAccessError(message);
              setShowSignIn(true);
            }}
            draft={messageDraft}
            onDraftChange={setMessageDraft}
          />
        )}

        </div>

        {isDetailPresentation && canRenderDetailSheet && (
          <div
            key={location}
            className={`lg2-route-layer v v--det${
              detailSheetActive ? " on" : ""
            }`}
            data-detail-transition={detailTransitionPhase}
            style={detailRouteStyle}
          >
          {screen === "detail" && <GuideBackCircle className="lg-back-circle--float" label={simpleCopy("back", lang)} onClick={goBack} testId={isSimple ? "button-simple-detail-back" : "button-detail-back"} />}
          {screen === "detail" && categoryContext ? (
          <DetailView
            category={categoryContext.category}
            section={categoryContext.section}
            itemId={routeItemId}
            lang={lang}
            t={t}
            galleryIndex={galleryIndex}
            onGalleryIndex={setGalleryIndex}
            onBack={goBack}
            slug={slug}
            setLocation={setLocation}
            tenant={tenant}
            onOpenItem={(id: string, categoryId?: string) => openItem(categoryId ?? categoryContext.category.id, id)}
            showHostContacts={systemTileVisible(tenant, "contact") && 
              categoryContext.section?.key === "stay" &&
              categoryContext.category.id ===
                visible(categoryContext.section?.categories)[0]?.id
            }
            onOrderClick={requestOrder}
          />
          ) : screen === "explore" ? (
            <ExploreView
              tenant={tenant}
              categories={exploreCategories}
              lang={lang}
              t={t}
              onOpenCategory={openCategory}
              onOpenItem={openItem}
              slug={slug}
              onBack={() => closePresentedView(`/${slug}/home`)}
            />
          ) : (
            <MessagesView
              tenant={tenant}
              slug={slug}
              guest={guest}
              canSend={messageAccessReady}
              password={messagePasswordRequired ? messagePassword : undefined}
              credentialsRevision={credentialsRevision}
              credentialsCancelRevision={credentialsCancelRevision}
              lang={lang}
              t={t}
              onBack={() => closePresentedView(`/${slug}/home`)}
              onCredentialsRequired={requestCredentials}
              onCredentialsRejected={(message) => {
                setMessagePassword("");
                forgetRememberedOrderPassword(slug);
                setMessageAccessError(message);
                setShowSignIn(true);
              }}
              draft={messageDraft}
              onDraftChange={setMessageDraft}
            />
          )}
          </div>
        )}
      </main>

      {isSimple && showSimpleWeather && (
        <SimpleWeatherSheet lang={lang} location={tenantWeatherLocation(tenant)} onClose={() => setShowSimpleWeather(false)} />
      )}

      {isSimple && showSimpleContact && (
        <SimpleSheet lang={lang} label={simpleCopy("contact", lang)} testId="simple-contact" onClose={() => setShowSimpleContact(false)}>
          <TenantContactRows tenant={tenant} t={t} />
        </SimpleSheet>
      )}

      {isSimple && simpleRecorderMounted && isTourRecordingEnabled(tenant) && (
        <SimpleFullView lang={lang} hidden={!showSimpleRecorder} label={simpleCopy("record", lang)} onBack={() => setShowSimpleRecorder(false)}>
          <FreeTourRecorder
            slug={slug}
            t={t}
            center={Number.isFinite(tenant?.longitude) && Number.isFinite(tenant?.latitude) ? [tenant.longitude, tenant.latitude] : null}
            tenantName={tenant?.name ?? ""}
            lang={lang}
            viewVisible={showSimpleRecorder}
            viewKey="simple-recorder"
          />
        </SimpleFullView>
      )}

      {!isSimple && shouldShowLivingGuideBottomNav(baseScreen) && (
        <BottomNav
          resolvedNav={navState.resolved}
          sections={sections}
          slug={slug}
          t={t}
          activeSectionKey={baseSection?.key ?? null}
          activeCategoryId={categoryContext?.category?.id ?? null}
          onNavigate={(path: string) => navigate(path, false, "tab")}
          screen={bottomNavScreen(screen, baseScreen, categoryContext?.category, categoryContext?.section)}
        />
      )}



      {showNotices && (
        <LivingGuideAnnouncements state={announcements} lang={lang} tenantName={tenant?.name ?? ""} simple={isSimple} onClose={() => setShowNotices(false)} />
      )}

      {showMenu && (
        <LivingGuideMenu
          lang={lang}
          t={t}
          installAvailable={installEnabled && !isGuestStandalone(slug) && systemTileVisible(tenant, "install")}
          aboutVisible={systemTileVisible(tenant, "about")}
          helpVisible={systemTileVisible(tenant, "sos")}
          onClose={() => setShowMenu(false)}
          onLanguage={() => { setShowMenu(false); setShowLanguages(true); }}
          onInstall={() => {
            setShowMenu(false);
            requestGuestInstall(slug);
            window.requestAnimationFrame(() => document.querySelector("[data-lg-install-card]")?.scrollIntoView({ behavior: "smooth", block: "center" }));
          }}
          onHelp={() => { setShowMenu(false); openEmergencyHelp(); }}
          onAbout={() => { setShowMenu(false); setShowAbout(true); }}
        />
      )}

      {showAbout && <LivingGuideAbout lang={lang} onClose={() => setShowAbout(false)} />}

      {showSearch && (
        <LivingGuideSearchSheet
          sections={sections}
          t={t}
          onClose={() => setShowSearch(false)}
          onOpenCategory={(categoryId) => {
            setShowSearch(false);
            openCategory(categoryId);
          }}
          onOpenItem={(categoryId, itemId) => {
            setShowSearch(false);
            openItem(categoryId, itemId);
          }}
        />
      )}

      {orderItemId && (() => {
        const item = allCategories.flatMap((c: any) => visible(c.category.items)).find((i: any) => i.id === orderItemId);
        if (!item) return null;
        return (
          <OrderSheet
            item={item}
            initialNote={orderPrefillNoteFor(orderPrefill, item.id)}
            slug={slug}
            lang={lang as UiLanguage}
            t={t}
            guest={guest}
            password={messagePasswordRequired ? messagePassword : undefined}
            passwordRequired={Boolean(tenant.orderPasswordConfigured)}
            canSubmitWithCredentials={messageAccessReady}
            credentialsRevision={credentialsRevision}
            credentialsCancelRevision={credentialsCancelRevision}
            onClose={() => { setOrderItemId(null); setOrderPrefill(null); }}
            onOpenOrders={() => {
              setOrderItemId(null);
              setShowOrders(true);
            }}
            onCredentialsAccepted={(nextGuest) => {
              setGuest(nextGuest);
              rememberGuestIdentity(slug, nextGuest);
            }}
            onCredentialsRejected={(nextGuest, message) => {
              setGuest(nextGuest);
              rememberGuestIdentity(slug, nextGuest);
              setMessagePassword("");
              forgetRememberedOrderPassword(slug);
              setMessageAccessError(message);
              setShowSignIn(true);
            }}
          />
        );
      })()}

      {showOrders && (
        <MyOrdersSheet slug={slug} lang={lang as UiLanguage} t={t} onClose={() => setShowOrders(false)} />
      )}
      {showSignIn && (
        <SignInSheet
          tenantName={tenant.name}
          t={t}
          initialGuest={guest}
          initialPassword={messagePassword}
          passwordRequired={messagePasswordRequired}
          serverError={messageAccessError}
          allowLater
          onClose={cancelSignIn}
          onLater={() => {
            cancelSignIn();
            if (screen === "cover") navigate(`/${slug}/home`);
          }}
          onSave={saveGuest}
        />
      )}
      {showLanguages && (
        <LivingGuideLanguageSheet
          languages={enabledLanguageCodes(tenant)}
          currentLanguage={lang}
          t={t}
          onClose={() => setShowLanguages(false)}
          onSelect={(nextLang) => {
            setShowLanguages(false);
            onLanguageChange(nextLang);
          }}
        />
      )}
      {launchOverActiveTour && (
        <div data-testid="pwa-active-tour-landing" style={{position:"absolute",inset:0,zIndex:10000,background:"var(--bg)"}}>
          {isSimple
            ? <SimpleCoverView key={launchRevision} tenant={tenant} lang={lang} openLabel={t("UI.lg.openGuide")} onLanguage={onLanguageChange} onOpen={() => { setLaunchOverActiveTour(false); navigate(`/${slug}/home`, true); }} />
            : <CoverView key={launchRevision} tenant={tenant} lang={lang} t={t} onSearch={() => { setLaunchOverActiveTour(false); setShowSearch(true); }} onSelectLanguage={onLanguageChange} onOpen={() => { setLaunchOverActiveTour(false); navigate(`/${slug}/home`, true); }} />}
        </div>
      )}
      {showSos && createPortal(
        <div className="s360-sos-layer"><SosView tenant={tenant} lang={lang} onClose={() => setShowSos(false)} /></div>,
        document.body,
      )}
    </div>
    </WeatherProvider>
    </LivingGuideOfflineProvider>
    </SosEntryContext.Provider>
  );
}

function Starfield({ theme }: { theme: LivingTheme }) {
  const stars = useMemo(
    () =>
      Array.from({ length: 90 }, (_, index) => {
        const pseudo = (index * 47 + 19) % 101;
        const pseudo2 = (index * 71 + 7) % 103;
        return {
          left: `${pseudo}%`,
          top: `${pseudo2}%`,
          width: `${1 + (index % 3) * 0.65}px`,
          height: `${1 + (index % 3) * 0.65}px`,
          "--d": `${2.4 + (index % 8) * 0.31}s`,
          "--dl": `${(index % 11) * -0.19}s`,
          "--o": `${0.35 + (index % 6) * 0.1}`,
        } as CSSProperties;
      }),
    [],
  );
  if (theme !== "noc") return null;
  return (
    <div className="lg-stars lg2-stars" aria-hidden="true">
      {stars.map((style, index) => (
        <i key={index} style={style} />
      ))}
    </div>
  );
}

function CoverView({ tenant, lang, t, onOpen, onSearch, onSelectLanguage }: { tenant: any; lang: string; t: UiTranslator; onOpen: () => void; onSearch: () => void; onSelectLanguage: (lang: string) => void; }) {
  const title = tenant.coverTitle || tenant.name;
  const cover = resolveGuestCover(tenant);
  const tourUrl = cover.kind === "tour" ? cover.url : null;
  const slide = useCoverSlide(cover.kind === "photos" ? cover.urls.length : 0);
  const [walkRevision, setWalkRevision] = useState(0);
  const { rootRef, ink } = useLandingInk(coverInkSource(cover, slide), ".lg2-cover-mast", `${lang}:${title}:${tenant.address}:${tenant.coverSubtitle}:${tenant.heroFocusX}:${tenant.heroFocusY}:${cover.kind}:${slide}`, tenant.landingTextMode);

  return (
    <section ref={rootRef} data-landing-ink={ink} className="lg2-view lg2-cover is-on" style={simplePaletteStyle(resolveSimplePalette(tenant.simplePalette, tenant.simpleBaseColor)) as CSSProperties} aria-label={title} data-testid="screen-cover">
      <div className={tourUrl ? "lg2-cover-tour" : "lg2-cover-photo"} aria-hidden={tourUrl ? undefined : true}>
        {tourUrl ? (
          <iframe
            key={`${tourUrl}:${walkRevision}`}
            src={tourUrl}
            scrolling="no"
            loading="eager"
            title={title}
          />
        ) : cover.kind === "hero" ? (
          cover.url && <img src={cover.url} alt="" fetchPriority="high" decoding="async" style={imageStyle(tenant.heroMedia, tenant)} />
        ) : (
          <CoverMediaLayer cover={cover} slide={slide} />
        )}
      </div>
      {tourUrl && <WalkResetControl lang={lang} trend onReset={() => setWalkRevision(n => n + 1)} />}
      {tourUrl && <div className="lg2-hint360">{t("UI.lg.tour.hint")}</div>}
      <div className="lg2-landing-bottom">
      <div className="lg2-cover-mast">
        <p className="lg2-cover-kicker">{t("UI.lg.guide")}</p>
        {title && <h1>{title}</h1>}
        {tenant.coverSubtitle && <p className="lg2-cover-subtitle">{tenant.coverSubtitle}</p>}
        {tenant.address && <p className="lg2-cover-address">{tenant.address}</p>}
      </div>
      <div className="lg2-cbar">
        <button className="lg2-fab lg2-cover-search" type="button" onClick={onSearch} aria-label={t("UI.lg.search.title")} data-testid="button-cover-search">
          <svg aria-hidden="true"><use href="#lg-i-srch" /></svg>
        </button>
        <button className="lg2-open-guide" type="button" onClick={onOpen} data-testid="button-open-guide">
          <svg aria-hidden="true"><use href="#lg-i-down" /></svg>
          {t("UI.lg.openGuide")}
        </button>
      </div>
      </div>
      <LandingFlagColumn lang={lang} onSelect={onSelectLanguage} />
    </section>
  );
}

function SignInSheet({
  tenantName,
  t,
  initialGuest,
  initialPassword,
  passwordRequired,
  serverError,
  allowLater,
  onClose,
  onLater,
  onSave,
}: any) {
  const [unit, setUnit] = useState(initialGuest?.unit ?? "");
  const [name, setName] = useState(initialGuest?.name ?? "");
  const [phone, setPhone] = useState(initialGuest?.phone ?? "");
  const [password, setPassword] = useState(initialPassword ?? "");
  const [phoneError, setPhoneError] = useState("");
  const unitInput = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const phoneInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      if (!unit.trim()) unitInput.current?.focus();
      else if (!name.trim()) nameInput.current?.focus();
      else if ((phone.match(/\d/g)?.length ?? 0) < 6) phoneInput.current?.focus();
      else if (passwordRequired && (!password.trim() || serverError)) {
        passwordInput.current?.focus();
      } else {
        unitInput.current?.focus();
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if ((phone.match(/\d/g)?.length ?? 0) < 6) {
      setPhoneError(t("UI.lg.order.validation.phoneDigits"));
      phoneInput.current?.focus();
      return;
    }
    setPhoneError("");
    onSave({ unit, name, phone, password });
  };

  return (
    <div className="lg2-sheet-overlay" role="presentation" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <form className="lg2-welcome-sheet" role="dialog" aria-modal="true" aria-labelledby="lg2-welcome-title" onSubmit={submit}>
        <div className="lg2-grabber" aria-hidden="true" />
        <div className="lg2-welcome-heading">
          <p>{tenantName}</p>
          <h2 id="lg2-welcome-title">{t("UI.lg.welcome.title")}</h2>
          <span>{t("UI.lg.welcome.description")}</span>
        </div>
        {serverError && (
          <p
            className="lg2-msg-send-error"
            role="alert"
            data-testid="messages-signin-error"
          >
            {serverError}
          </p>
        )}
        <label className="lg2-field lg2-field--required">
          <span>{t("UI.lg.welcome.unit")}</span>
          <input ref={unitInput} required autoComplete="off" value={unit} placeholder={t("UI.lg.welcome.unitPlaceholder")} onChange={(event) => setUnit(event.target.value)} />
        </label>
        <label className="lg2-field lg2-field--required">
          <span>{t("UI.lg.welcome.name")}</span>
          <input ref={nameInput} required autoComplete="name" value={name} placeholder={t("UI.lg.welcome.namePlaceholder")} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="lg2-field lg2-field--required">
          <span>{t("UI.lg.welcome.phone")}</span>
          <input
            ref={phoneInput}
            required
            type="tel"
            maxLength={50}
            autoComplete="tel"
            value={phone}
            placeholder={t("UI.lg.welcome.phonePlaceholder")}
            onChange={(event) => {
              setPhone(event.target.value);
              if (phoneError) setPhoneError("");
            }}
            data-testid="guest-phone"
          />
        </label>
        {phoneError && <p className="lg2-msg-send-error" role="alert">{phoneError}</p>}
        {passwordRequired && (
          <label className="lg2-field lg2-field--required">
            <span>{t("UI.lg.welcome.password")}</span>
            <input
              ref={passwordInput}
              type="password"
              required
              maxLength={200}
              autoComplete="current-password"
              value={password}
              placeholder={t("UI.lg.welcome.passwordPlaceholder")}
              onChange={(event) => setPassword(event.target.value)}
              data-testid="messages-password"
            />
          </label>
        )}
        <button
          className="lg2-primary-button"
          type="submit"
          disabled={
            !unit.trim() ||
            !name.trim() ||
            (phone.match(/\d/g)?.length ?? 0) < 6 ||
            (passwordRequired && !password.trim())
          }
        >
          {t("UI.lg.welcome.save")}
        </button>
        {allowLater && (
          <button className="lg2-later" type="button" onClick={onLater}>
            {t("UI.lg.welcome.later")}
          </button>
        )}
      </form>
    </div>
  );
}

function NoticesSheet({ notices, onClose, t }: any) {
  const grouped = useMemo(() => {
    const today: any[] = [];
    const yesterday: any[] = [];
    const older: any[] = [];
    for (const notice of notices) {
      const row = { ...notice, isNew: isNewNotice(notice) };
      const group = noticeDayGroup(notice);
      if (group === "today") today.push(row);
      else if (group === "yesterday") yesterday.push(row);
      else older.push(row);
    }
    return { today, yesterday, older };
  }, [notices]);

  return (
    <div className="lg2-sheet-overlay" role="presentation" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="lg2-welcome-sheet" role="dialog" aria-modal="true" aria-labelledby="notices-title">
        <div className="lg2-grabber" aria-hidden="true" />
        <h2 className="lg2-notices-title" id="notices-title">{t("UI.lg.notices.title")}</h2>
        <div className="lg2-subs">
          {grouped.today.length > 0 && <div className="lg2-notice-group">{t("UI.lg.notices.today")}</div>}
          {grouped.today.map(n => <NoticeRow key={n.id} n={n} t={t} />)}

          {grouped.yesterday.length > 0 && <div className="lg2-notice-group">{t("UI.lg.notices.yesterday")}</div>}
          {grouped.yesterday.map(n => <NoticeRow key={n.id} n={n} t={t} />)}

          {grouped.older.map(n => <NoticeRow key={n.id} n={n} t={t} />)}

          {notices.length === 0 && <p className="lg2-notices-empty">{t("UI.lg.notices.empty")}</p>}
        </div>
      </div>
    </div>
  );
}

function NoticeRow({ n, t }: { n: any, t: UiTranslator }) {
  return (
    <div className="lg2-notice-row">
      {n.media?.[0] && <img src={mediaImgSrc(n.media[0], 620)} alt="" className="lg2-notice-thumb" style={imageStyle(n.media[0])} />}
      <div>
        <b>{n.title}</b>
        <small>{n.body ? sanitizeHtml(n.body).replace(/<[^>]+>/g, '') : ""}</small>
      </div>
      {n.isNew && <span className="lg2-new">{t("UI.lg.notices.new")}</span>}
    </div>
  );
}

function GridView({ tenant, section, lang, t, guest, onEditGuest, onOpenCategory, onOpenNotices, notices, orderSummary, onOpenOrders, onOpenOffer }: any) {
  const categories = visible(section.categories);
  const featuredCategory = categories.find(isOperationalRulesCategory) ??
    categories.find((c: any) => { const firstItem = visible(c.items)[0]; return !firstItem?.tint && !!firstMedia(c); });
  const orderedCategories = featuredCategory ? [featuredCategory, ...categories.filter((c: any) => c.id !== featuredCategory.id)] : categories;

  const hasNew = notices.some(isNewNotice);

  return (
    <section className="lg2-view lg2-grid-view">
      <header className="lg2-grid-header">
        <div>
          <p>{tenant.name}</p>
          <h1>{section.title}</h1>
        </div>
        {notices.length > 0 && systemTileVisible(tenant, "notices") && (
          <button className={`lg2-bell${hasNew ? " lg2-bell--dot" : ""}`} type="button" onClick={onOpenNotices} aria-label={t("UI.lg.notices.title")}>
            <svg aria-hidden="true"><use href="#lg-i-bell"/></svg>
          </button>
        )}
      </header>
      <div className="lg2-screen-scroll" data-lg-scroll>
        {guest && (
          <div style={{ margin: "0 16px 12px" }}>
            <button className="lg2-greeting" style={{ margin: 0, width: "100%" }} type="button" onClick={onEditGuest}>
              <span className="lg2-greeting-icon" aria-hidden="true"><svg><use href="#lg-i-usr" /></svg></span>
              <span>
                <b>{guest.name ? t("UI.lg.greeting.named", { name: guest.name }) : t("UI.lg.greeting.generic")}</b>
                <small>{t("UI.lg.greeting.ordersTo")} {guest.unit}</small>
              </span>
              <em>{t("UI.lg.greeting.change")}</em>
            </button>
          </div>
        )}
        {orderSummary && (
          <button
            className="lg2-orders-entry"
            type="button"
            onClick={onOpenOrders}
            data-testid="my-orders-entry"
          >
            <span className="lg2-orders-entry-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/>
                <path d="M3 6h18"/>
                <path d="M16 10a4 4 0 0 1-8 0"/>
              </svg>
            </span>
            <span>
              <b>{t("UI.lg.order.myOrders")}</b>
              <small>
                {orderSummary.openCount > 0
                  ? t("UI.lg.order.entryOpen", { count: orderSummary.openCount })
                  : t("UI.lg.order.entryClosed", { count: orderSummary.totalCount })}
              </small>
            </span>
            <span className="lg2-orders-entry-arrow" aria-hidden="true">›</span>
          </button>
        )}
        <div className="lg2-grid lg2-stagger">
          {orderedCategories.map((category: any, index: number) => {
            const item = visible(category.items)[0];
            const media = firstMedia(category);
            const isPhotoCard = !!media || (!!item?.title && !item?.tint);
            const isWide = category.id === featuredCategory?.id;
            const supporting = distinctSubtitle(category.label, category.subtitle);
            const staggerStyle = { "--lg2-delay": `${0.05 + Math.min(index, 6) * 0.06}s` } as CSSProperties;

            if (isPhotoCard) {
              return (
                <button key={category.id} data-lg-card={category.label} className={`lg2-photo-card${isWide ? " lg2-photo-card--wide" : ""}${adminCategoryNote(category) ? " lg2-admin-category-muted" : ""}`} style={staggerStyle} type="button" onClick={() => onOpenCategory(category.id)}>
                  {media ? (
                    <img data-lg-card-image src={mediaImgSrc(media, CARD_IMAGE_WIDTH)} alt="" loading={index < 2 ? "eager" : "lazy"} decoding="async" style={imageStyle(media)} />
                  ) : (
                    <div className="lg2-photo-card-media lg2-card-ambient" data-lg-card-ambient aria-hidden="true" />
                  )}
                  <span>
                    <b>{category.label}</b>
                    {adminCategoryNote(category) && <small>{adminCategoryNote(category)}</small>}
                    {!adminCategoryNote(category) && supporting && <small>{supporting}</small>}
                  </span>
                </button>
              );
            }
            return (
              <button key={category.id} className={`lg2-utility-card${isWide ? " lg2-utility-card--wide" : ""}${adminCategoryNote(category) ? " lg2-admin-category-muted" : ""}`} style={staggerStyle} type="button" onClick={() => onOpenCategory(category.id)}>
                <span className="lg2-utility-icon" aria-hidden="true"><LivingGuideCategoryIcon icon={categoryIcon(category)} /></span>
                <span>
                  <b>{category.label}</b>
                  {adminCategoryNote(category) && <small>{adminCategoryNote(category)}</small>}
                </span>
              </button>
            );
          })}
          {onOpenOffer && (
            <button
              className="lg2-utility-card"
              type="button"
              onClick={onOpenOffer}
              data-testid="button-stay-offer"
            >
              <span className="lg2-utility-icon" aria-hidden="true">
                <svg><use href="#lg-i-bag" /></svg>
              </span>
              <span><b>{t("UI.lg.nav.offer")}</b></span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

// Shared Okolica building blocks (prototype .gtabs / .pcard), reused verbatim
// by the Okolica, Ponudba and Nastanitev screens — never re-implemented.
function AdminEmptyCategoryRow({ category, onOpen }: { category: any; onOpen: () => void }) {
  return (
    <button type="button" className="lg2-admin-empty-category" data-admin-state="Prazna — gostje je ne vidijo" onClick={onOpen}>
      <span>{category.label}</span>
      {category.__adminInactive && <small>Neaktivna kategorija</small>}
      <small>Prazna — gostje je ne vidijo</small>
    </button>
  );
}

function GroupTabs({ groups, selectedKey, onSelect, label }: any) {
  return (
    <div
      className="lg2-gtabs"
      role="tablist"
      aria-label={label}
      data-lg-scroll-x
    >
      {groups.map((group: any) => (
        <button
          type="button"
          role="tab"
          aria-selected={group.key === selectedKey}
          className={`${group.key === selectedKey ? "is-active" : ""}${group.empty || group.inactive ? " lg2-admin-group-empty" : ""}`}
          key={group.key}
          onClick={() => onSelect(group.key)}
        >
          {group.label}
          {group.empty && <small>Prazna — gostje je ne vidijo</small>}
          {group.inactive && <small>{group.inactive === "group" ? "Neaktivna skupina — gostje je ne vidijo" : "Neaktivna kategorija"}</small>}
        </button>
      ))}
    </div>
  );
}

function PCard({ ariaLabel, onOpen, media, meta, title, description, categoryIcon: icon = "doc", adminNote }: any) {
  return (
    <article
      className={`lg2-pcard${adminNote ? " lg2-pcard--inactive" : ""}`}
      data-admin-state={adminNote || undefined}
      role="button"
      tabIndex={0}
      aria-label={ariaLabel}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen();
        }
      }}
    >
      <div className={`lg2-pcard-photo${media ? "" : " lg2-card-ambient"}`}>
        {media && (
          <img
            src={mediaImgSrc(media, CARD_IMAGE_WIDTH)}
            alt=""
            loading="lazy"
            decoding="async"
            style={imageStyle(media)}
          />
        )}
        {!media && (
          <span className="lg2-card-missing-photo" aria-label="fotografija manjka">
            <LivingGuideCategoryIcon icon={icon} />
            <span>fotografija manjka</span>
          </span>
        )}
      </div>
      <div className="lg2-pcard-body">
        <div className="lg2-pcard-meta">{meta}</div>
        <h3><RichInline value={title} /></h3>
        {adminNote && <p className="lg2-admin-category-note">{adminNote}</p>}
        {description && <p>{description}</p>}
      </div>
    </article>
  );
}

function ExploreCard({
  ariaLabel,
  onOpen,
  media,
  categoryLabel,
  infoIcon,
  infoText,
  status,
  title,
  categoryIcon: icon = "doc",
  adminNote,
}: any) {
  return (
    <article
      className={`lg2-explore-card${adminNote ? " lg2-explore-card--inactive" : ""}`}
      data-admin-state={adminNote || undefined}
      role="button"
      tabIndex={0}
      aria-label={ariaLabel}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen();
        }
      }}
    >
      <div
        className={`lg2-explore-card-photo${
          media ? "" : " lg2-explore-card-photo--placeholder"
        }`}
      >
        {media ? (
          <img
            src={mediaImgSrc(media, CARD_IMAGE_WIDTH)}
            alt=""
            loading="lazy"
            decoding="async"
            style={imageStyle(media)}
          />
        ) : (
          <span className="lg2-explore-card-missing-photo" aria-label="fotografija manjka">
            <LivingGuideCategoryIcon icon={icon} />
          </span>
        )}
      </div>
      <div className="lg2-explore-card-body">
        {categoryLabel && <span className="lg2-explore-card-category">{categoryLabel}</span>}
        <h3><RichInline value={title} /></h3>
        {adminNote && <p className="lg2-admin-category-note">{adminNote}</p>}
        {(infoText || status) && (
          <div className="lg2-explore-card-info">
            {infoIcon && <svg aria-hidden="true" className="lg2-explore-card-info-icon"><use href={`#lg-i-${infoIcon}`} /></svg>}
            {infoText && <span>{infoText}</span>}
            {infoText && status && <span className="lg2-explore-card-info-dot">·</span>}
            {status && (
              <span className={`lg2-explore-card-status${status.isOpen ? " is-open" : ""}`}>
                {status.text}
              </span>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

function useGroupTabsState(groups: any[]) {
  const [activeGroup, setActiveGroup] = useState<string | null>(
    groups[0]?.key ?? null,
  );
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!groups.some((group) => group.key === activeGroup)) {
      setActiveGroup(groups[0]?.key ?? null);
    }
  }, [activeGroup, groups]);

  const selectedGroup = selectedSectionGroup(groups, activeGroup);

  const selectGroup = (groupKey: string) => {
    setActiveGroup(groupKey);
    listRef.current?.scrollTo({ top: 0, behavior: "auto" });
    navigator.vibrate?.(6);
  };

  return { listRef, selectedGroup, selectGroup };
}

export function ExploreView({
  tenant,
  categories,
  lang,
  t,
  onOpenCategory,
  onOpenItem,
  onBack,
  slug,
  viewVisible = true,
}: any) {
  // Published flag only, default off: no mount (no hook, no geolocation) when false.
  const freeTourEnabled = isTourRecordingEnabled(tenant) && typeof slug === "string" && !!slug;
  const freeTourCenter: [number, number] | null =
    Number.isFinite(tenant?.longitude) && Number.isFinite(tenant?.latitude)
      ? [tenant.longitude, tenant.latitude]
      : null;
  const activeCategories = useMemo(
    () => activeExploreCategories(categories),
    [categories],
  );
  const categoryChips = useMemo(
    () => exploreCategoryChips(activeCategories, t("UI.lg.categoryFilter.all"), recordingTabLabel(lang), freeTourEnabled),
    [activeCategories, t, lang, freeTourEnabled],
  );
  const {
    listRef,
    selectedGroup: selectedCategoryChip,
    selectGroup: selectCategoryChip,
  } = useGroupTabsState(categoryChips);
  const recordingVisible = exploreRecorderVisible(
    activeCategories,
    selectedCategoryChip?.key ?? EXPLORE_ALL_CATEGORY_KEY,
    freeTourEnabled,
  );
  const recordingSelected = recordingVisible && selectedCategoryChip?.key === EXPLORE_RECORDING_TAB_KEY;
  // Once opened, keep the recorder mounted while browsing other chips: unmounting
  // useLiveTour would stop its geolocation watch and wake lock during a live tour.
  const [recorderMounted, setRecorderMounted] = useState(false);
  useEffect(() => {
    if (recordingVisible) setRecorderMounted(true);
  }, [recordingVisible]);
  const selectExploreChip = (key: string) => {
    if (exploreRecorderVisible(activeCategories, key, freeTourEnabled)) setRecorderMounted(true);
    selectCategoryChip(key);
  };
  const filteredItems = useMemo(
    () =>
      exploreItemsForCategory(
        activeCategories,
        selectedCategoryChip?.key ?? EXPLORE_ALL_CATEGORY_KEY,
      ),
    [activeCategories, selectedCategoryChip?.key],
  );
  const distanceSections = useMemo(
    () => groupExploreItemsByDistance(filteredItems),
    [filteredItems],
  );
  const emptyCategories = useMemo(() => {
    const selectedCategories =
      selectedCategoryChip?.key === EXPLORE_ALL_CATEGORY_KEY
        ? activeCategories
        : activeCategories.filter(
            (category: any) => category.id === selectedCategoryChip?.key,
          );
    return selectedCategories.filter(
      (category: any) => visible(category.items).length === 0,
    );
  }, [activeCategories, selectedCategoryChip?.key]);

  const openPlace = (categoryId: string, itemId: string) => {
    navigator.vibrate?.(6);
    onOpenItem(categoryId, itemId);
  };

  return (
    <section className="lg2-view lg2-explore-view" data-testid="screen-explore">
      {onBack && (
        <GuideBackCircle
          className="lg-back-circle--float"
          onClick={onBack}
          label={t("UI.lg.action.back")}
          testId="explore-sheet-back"
        />
      )}
      <header className="lg2-explore-header">
        <p>{tenant.name}</p>
        <h1>{t("UI.lg.exploreTitle")}</h1>
      </header>
      <GroupTabs
        groups={categoryChips}
        selectedKey={selectedCategoryChip?.key}
        onSelect={selectExploreChip}
        label={t("UI.lg.exploreTitle")}
      />
      <div
        className="lg2-screen-scroll lg2-explore-list"
        data-lg-scroll
        ref={listRef}
      >
        {!recordingSelected && <>
        {distanceSections.map((section) => (
          <section className="lg2-distance-section" key={section.key}>
            {section.labelKey && (
              <header className="lg2-distance-section-header">
                <h2 className="lg2-distance-section-heading">{t(section.labelKey)}</h2>
                <span className="lg2-distance-section-hint">
                  {section.key === "near" ? t("UI.lg.distanceHint.near", { defaultValue: "do 20 min" }) : t("UI.lg.distanceHint.excursion", { defaultValue: "nad 20 min" })}
                </span>
              </header>
            )}
            {section.items.map(({ item, category }: any) => {
              const distance = itemDistanceText(item);
              const status = itemOpenStatus(item, t);
              return (
                <ExploreCard
                  key={item.id}
                  ariaLabel={item.title || category.label}
                  onOpen={() => openPlace(category.id, item.id)}
                  media={normalizeGuestMedia(item.media)[0]}
                  categoryIcon={categoryIcon(category)}
                  categoryLabel={category.label}
                  infoIcon={distance ? "pin" : undefined}
                  infoText={distance}
                  status={status}
                  title={item.title || category.label}
                  adminNote={adminCategoryNote(category)}
                />
              );
            })}
          </section>
        ))}
        {emptyCategories.map((category: any) => (
          <AdminEmptyCategoryRow key={category.id} category={category} onOpen={() => onOpenCategory(category.id)} />
        ))}
        </>}
        {freeTourEnabled && (recorderMounted || recordingVisible) && (
          <div hidden={!recordingVisible} data-testid="explore-recording-panel">
            <FreeTourRecorder slug={slug} t={t} center={freeTourCenter} tenantName={tenant?.name ?? ""} lang={lang} viewVisible={viewVisible && recordingVisible} viewKey={selectedCategoryChip?.key ?? EXPLORE_ALL_CATEGORY_KEY} />
          </div>
        )}
      </div>
    </section>
  );
}

// Ponudba (prototype #v-shop): one card per ITEM, meta = authored price
// text · CATEGORY; "Moja naročila" row on top when this device has orders.
function ShopView({ tenant, section, adminFullTree, t, orderSummary, onOpenOrders, onOpenItem, onOpenCategory }: any) {
  const groups = useMemo(
    () =>
      populatedSectionGroups(section.categories, OFFER_GROUPS, adminFullTree, section.groupOrder),
    [section.categories, section.groupOrder, adminFullTree],
  );
  const { listRef, selectedGroup, selectGroup } = useGroupTabsState(groups);

  const openOffer = (categoryId: string, itemId: string) => {
    navigator.vibrate?.(6);
    onOpenItem(categoryId, itemId);
  };

  return (
    <section className="lg2-view lg2-explore-view" data-testid="screen-offer">
      <header className="lg2-grid-header">
        <div>
          <p>{tenant.name}</p>
          <h1>{section.title}</h1>
        </div>
      </header>
      {(adminFullTree || groups.length > 1) && (
        <GroupTabs
          groups={groups.map((group) => ({
            key: group.key, label: t(group.labelKey),
            empty: adminFullTree && adminStructureGroupStatus(group.categories).empty,
            inactive: adminFullTree && adminStructureGroupStatus(group.categories).inactive ? "group" : false,
          }))}
          selectedKey={selectedGroup?.key}
          onSelect={selectGroup}
          label={section.title}
        />
      )}
      <div
        className="lg2-screen-scroll lg2-explore-list"
        data-lg-scroll
        ref={listRef}
      >
        {orderSummary && (
          <button
            className="lg2-orders-entry"
            type="button"
            onClick={onOpenOrders}
            data-testid="my-orders-entry"
          >
            <span className="lg2-orders-entry-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/>
                <path d="M3 6h18"/>
                <path d="M16 10a4 4 0 0 1-8 0"/>
              </svg>
            </span>
            <span>
              <b>{t("UI.lg.order.myOrders")}</b>
              <small>
                {orderSummary.openCount > 0
                  ? t("UI.lg.order.entryOpen", { count: orderSummary.openCount })
                  : t("UI.lg.order.entryClosed", { count: orderSummary.totalCount })}
              </small>
            </span>
            <span className="lg2-orders-entry-arrow" aria-hidden="true">›</span>
          </button>
        )}
        {selectedGroup?.items.map(({ item, category }: any) => {
          const price = itemPriceText(item, t);
          return (
            <PCard
              key={item.id}
              ariaLabel={item.title || category.label}
              onOpen={() => openOffer(category.id, item.id)}
              media={normalizeGuestMedia(item.media)[0] ?? firstMedia(category)}
              categoryIcon={categoryIcon(category)}
              meta={
                <>
                  {price && <span>{price}</span>}
                  {price && <i aria-hidden="true" />}
                  <span className="lg2-pcard-category">{category.label}</span>
                </>
              }
              title={item.title || category.label}
              description={exploreItemDescription(item, category)}
              adminNote={adminCategoryNote(category)}
            />
          );
        })}
        {selectedGroup?.categories
          .filter((category: any) => visible(category.items).length === 0)
          .map((category: any) => (
            <AdminEmptyCategoryRow key={category.id} category={category} onOpen={() => onOpenCategory(category.id)} />
          ))}
      </div>
    </section>
  );
}

// Nastanitev (prototype #v-grid): one card per CATEGORY, meta = optional live
// status · category label; greeting strip directly under the tabs, quiet help
// link at the bottom of the list.
function StayView({ tenant, section, adminFullTree, t, guest, onEditGuest, onOpenCategory, onOpenNotices, notices, onOpenHelp, helpTitle }: any) {
  const groups = useMemo(
    () =>
      populatedSectionGroups(section.categories, STAY_GROUPS, adminFullTree, section.groupOrder),
    [section.categories, section.groupOrder, adminFullTree],
  );
  const { listRef, selectedGroup, selectGroup } = useGroupTabsState(groups);
  const hasNew = notices.some(isNewNotice);

  const openStayCategory = (categoryId: string) => {
    navigator.vibrate?.(6);
    onOpenCategory(categoryId);
  };

  return (
    <section className="lg2-view lg2-explore-view" data-testid="screen-stay">
      <header className="lg2-grid-header">
        <div>
          <p>{tenant.name}</p>
          <h1>{section.title}</h1>
        </div>
        {notices.length > 0 && systemTileVisible(tenant, "notices") && (
          <button className={`lg2-bell${hasNew ? " lg2-bell--dot" : ""}`} type="button" onClick={onOpenNotices} aria-label={t("UI.lg.notices.title")}>
            <svg aria-hidden="true"><use href="#lg-i-bell"/></svg>
          </button>
        )}
      </header>
      {(adminFullTree || groups.length > 1) && (
        <GroupTabs
          groups={groups.map((group) => ({
            key: group.key, label: t(group.labelKey),
            empty: adminFullTree && adminStructureGroupStatus(group.categories).empty,
            inactive: adminFullTree && adminStructureGroupStatus(group.categories).inactive ? "group" : false,
          }))}
          selectedKey={selectedGroup?.key}
          onSelect={selectGroup}
          label={section.title}
        />
      )}
      <div
        className="lg2-screen-scroll lg2-explore-list"
        data-lg-scroll
        ref={listRef}
      >
        {guest && (
          <button className="lg2-greeting" type="button" onClick={onEditGuest}>
            <span className="lg2-greeting-icon" aria-hidden="true"><svg><use href="#lg-i-usr" /></svg></span>
            <span>
              <b>{guest.name ? t("UI.lg.greeting.named", { name: guest.name }) : t("UI.lg.greeting.generic")}</b>
              <small>{t("UI.lg.greeting.ordersTo")} {guest.unit}</small>
            </span>
            <em>{t("UI.lg.greeting.change")}</em>
          </button>
        )}
        {selectedGroup?.categories.map((category: any) => {
          const item = visible(category.items)[0];
          if (!item) return <AdminEmptyCategoryRow key={category.id} category={category} onOpen={() => openStayCategory(category.id)} />;
          const status = item ? itemOpenStatus(item, t) : null;
          return (
            <PCard
              key={category.id}
              ariaLabel={category.label}
              onOpen={() => openStayCategory(category.id)}
              media={firstMedia(category)}
              categoryIcon={categoryIcon(category)}
              meta={
                <>
                  {status && (
                    <span className={`lg2-pcard-status${status.isOpen ? " is-open" : ""}`}>
                      {status.text}
                    </span>
                  )}
                  {status && <i aria-hidden="true" />}
                  <span className="lg2-pcard-category">{category.label}</span>
                </>
              }
              title={item?.title || category.label}
              description={item ? exploreItemDescription(item, category) : null}
              adminNote={adminCategoryNote(category)}
            />
          );
        })}
        {onOpenHelp && <div className="lg2-help-entry">
          <button type="button" onClick={onOpenHelp}>{helpTitle}</button>
        </div>}
        {groups.length === 0 && (
          <div className="lg2-empty">{t("UI.lg.search.empty")}</div>
        )}
      </div>
    </section>
  );
}

function HeroGallery({ media, onBack, galleryIndex, onGalleryIndex, singleOnly, t }: any) {
  const galleryTrackRef = useRef<HTMLDivElement>(null);
  const settleTimeoutRef = useRef<number | null>(null);
  const suppressGalleryClickRef = useRef(false);
  const galleryDragRef = useRef<{
    pointerId: number;
    startScrollLeft: number;
  } & DetailGestureLock | null>(null);
  const frameWidth =
    typeof window === "undefined"
      ? 390
      : Math.min(window.innerWidth, DETAIL_SHELL_MAX_WIDTH);
  const viewportHeight =
    typeof window === "undefined" ? 844 : window.innerHeight;
  const activeIndex = singleOnly
    ? 0
    : Math.max(0, Math.min((media?.length ?? 1) - 1, galleryIndex ?? 0));
  const isUniformGallery = !singleOnly && (media?.length ?? 0) > 1;
  const isSingleHero = !isUniformGallery;
  const activeEntry = media?.[activeIndex] ?? media?.[0];
  const activeStableAspect = stableMediaAspect(
    activeEntry?.width,
    activeEntry?.height,
  );
  const galleryStableAspects: ReturnType<typeof stableMediaAspect>[] = (
    media ?? []
  ).map((entry: any) => stableMediaAspect(entry.width, entry.height));
  const galleryAspects = galleryStableAspects.map(({ aspect }) => aspect);
  const galleryUsesFallback = galleryStableAspects.some(
    ({ source }) => source === "fallback",
  );
  const uniformGalleryLayout = isUniformGallery
    ? calculateLivingGuideUniformGalleryLayout({
        containerWidth: frameWidth,
        imageAspects: galleryAspects,
        viewportHeight,
      })
    : null;
  const singleHeroLayout = isSingleHero
    ? calculateLivingGuideHeroLayout({
        containerWidth: frameWidth,
        imageAspect: activeStableAspect.aspect,
        viewportHeight,
      })
    : null;
  const activeAspectSource = isUniformGallery
    ? galleryUsesFallback
      ? "fallback"
      : "payload"
    : activeStableAspect.source;
  const heroLayout = singleHeroLayout;
  const heroHeight =
    uniformGalleryLayout?.heroHeight ?? singleHeroLayout?.heroHeight ?? 0;
  const sideBlur = singleHeroLayout?.branch === "side-blur";
  const layoutReady =
    uniformGalleryLayout !== null || singleHeroLayout !== null;
  const activeNaturalHeight = isUniformGallery
    ? uniformGalleryLayout?.naturalHeights[activeIndex]
    : singleHeroLayout?.naturalHeight;

  const mediaKey = (media ?? [])
    .map((entry: any, index: number) => entry.id ?? entry.url ?? index)
    .join("|");
  const previousMediaKeyRef = useRef(mediaKey);
  useEffect(() => {
    if (previousMediaKeyRef.current === mediaKey) return;
    previousMediaKeyRef.current = mediaKey;
    onGalleryIndex?.(0);
  }, [mediaKey, onGalleryIndex]);

  const settleGallery = useCallback(
    (track: HTMLDivElement) => {
      const nextIndex = nearestGalleryIndex(
        track.scrollLeft,
        track.clientWidth,
        media?.length ?? 0,
      );
      const targetLeft = nextIndex * track.clientWidth;
      if (Math.abs(track.scrollLeft - targetLeft) > 0.5) {
        track.scrollTo({ left: targetLeft, behavior: "auto" });
      }
      onGalleryIndex(nextIndex);
    },
    [media?.length, onGalleryIndex],
  );

  const scheduleGallerySettle = useCallback(
    (track: HTMLDivElement) => {
      if (track.dataset.lgGalleryTouchActive || track.dataset.lgGalleryDragging) return;
      if (settleTimeoutRef.current !== null) {
        window.clearTimeout(settleTimeoutRef.current);
      }
      settleTimeoutRef.current = window.setTimeout(() => {
        settleTimeoutRef.current = null;
        if (track.dataset.lgGalleryTouchActive || track.dataset.lgGalleryDragging) return;
        settleGallery(track);
      }, 250);
    },
    [settleGallery],
  );

  const beginGalleryDrag = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (
        !isUniformGallery ||
        !event.isPrimary ||
        event.button !== 0 ||
        event.pointerType === "touch" ||
        galleryDragRef.current
      ) {
        return;
      }
      galleryDragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startScrollLeft: event.currentTarget.scrollLeft,
        axis: null,
      };
      suppressGalleryClickRef.current = false;
    },
    [isUniformGallery],
  );

  const moveGalleryDrag = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const drag = galleryDragRef.current;
      if (!drag || drag.pointerId !== event.pointerId || event.pointerType === "touch") return;
      const dx = event.clientX - drag.startX;
      const previousAxis = drag.axis;
      const axis = lockDetailGesture(drag, event.clientX, event.clientY);
      if (!previousAxis && axis === "horizontal") {
        event.currentTarget.dataset.lgGalleryDragging = "true";
        event.currentTarget.dataset.lgGalleryAxis = axis;
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      if (axis === "vertical") {
        // The sheet will capture this pointer as it bubbles; the gallery
        // will not receive its pointerup, so clear its own pending drag now.
        galleryDragRef.current = null;
        return;
      }
      if (axis !== "horizontal") return;
      suppressGalleryClickRef.current = true;
      event.currentTarget.scrollLeft = drag.startScrollLeft - dx;
      event.preventDefault();
    },
    [],
  );

  const finishGalleryDrag = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const drag = galleryDragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      galleryDragRef.current = null;
      delete event.currentTarget.dataset.lgGalleryDragging;
      delete event.currentTarget.dataset.lgGalleryAxis;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      if (drag.axis === "horizontal") {
        settleGallery(event.currentTarget);
      }
    },
    [settleGallery],
  );

  useEffect(() => {
    const track = galleryTrackRef.current;
    if (!track || !isUniformGallery || !media?.length) return;

    const handleScrollEnd = () => {
      if (track.dataset.lgGalleryTouchActive || track.dataset.lgGalleryDragging) return;
      if (settleTimeoutRef.current !== null) {
        window.clearTimeout(settleTimeoutRef.current);
        settleTimeoutRef.current = null;
      }
      settleGallery(track);
    };

    track.addEventListener("scrollend", handleScrollEnd);
    return () => {
      track.removeEventListener("scrollend", handleScrollEnd);
      if (settleTimeoutRef.current !== null) {
        window.clearTimeout(settleTimeoutRef.current);
        settleTimeoutRef.current = null;
      }
    };
  }, [isUniformGallery, media?.length, mediaKey, settleGallery]);

  useLayoutEffect(() => {
    const track = galleryTrackRef.current;
    if (!track || !isUniformGallery || !track.clientWidth) return;
    const targetLeft = activeIndex * track.clientWidth;
    if (Math.abs(track.scrollLeft - targetLeft) > 0.5) {
      track.scrollTo({ left: targetLeft, behavior: "auto" });
    }
  }, [activeIndex, frameWidth, isUniformGallery, mediaKey]);

  if (!media?.length) return (
    <div
      className="lg2-detail-hero lg2-detail-hero--ambient"
      data-lg-ambient-hero
      onClick={(event) => {
        event.stopPropagation();
        onBack();
      }}
    />
  );
  if (isSingleHero) {
    const entry = media[0];
    const expected = stableMediaAspect(entry.width, entry.height);
    return (
      <div
        className={`lg2-detail-hero lg2-detail-hero--photo${layoutReady ? " is-layout-ready" : " is-awaiting-dimensions"}`}
        data-lg-hero-height={Math.round(heroHeight)}
        data-lg-hero-natural-height={heroLayout?.naturalHeight}
        data-lg-hero-branch={heroLayout?.branch}
        data-lg-hero-aspect-source={activeAspectSource}
        data-lg-hero-layout-ready={layoutReady}
      >
        <div className="lg2-gallery-track">
          <div className="lg2-gallery-slide" data-item-id={entry.previewItemId}>
            <AspectAwareHeroImage
              entry={entry}
              loading="eager"
              sideBlur={sideBlur}
              aspectReady
              expectedAspect={expected.aspect}
              aspectSource={expected.source}
            />
          </div>
        </div>
        {entry?.provisional &&
          entry?.attributionAuthor &&
          entry?.attributionLicense &&
          entry?.attributionSourceUrl && (
            <p className="lg2-media-attribution">
              {entry.attributionAuthor} · {entry.attributionLicense} ·{" "}
              <a href={entry.attributionSourceUrl} target="_blank" rel="noreferrer">Wikimedia Commons</a>
            </p>
          )}
      </div>
    );
  }
  return (
    <div
      className={`lg2-detail-hero lg2-detail-hero--photo${layoutReady ? " is-layout-ready" : " is-awaiting-dimensions"} is-uniform-gallery`}
      data-lg-active-slide={activeIndex}
      data-lg-hero-height={Math.round(heroHeight)}
      data-lg-hero-natural-height={activeNaturalHeight}
      data-lg-hero-branch="gallery-cover"
      data-lg-hero-aspect-source={activeAspectSource}
      data-lg-hero-layout-ready={layoutReady}
      data-lg-hero-mode="uniform-gallery"
      data-lg-gallery-uniform-height={Math.round(heroHeight)}
      data-lg-gallery-median-height={uniformGalleryLayout?.medianHeight}
      data-lg-gallery-natural-heights={uniformGalleryLayout ? JSON.stringify(uniformGalleryLayout.naturalHeights) : undefined}
      data-lg-gallery-min-height={uniformGalleryLayout?.minHeight}
      data-lg-gallery-max-height={uniformGalleryLayout?.maxHeight}
    >
      <div
        ref={galleryTrackRef}
        className="lg2-gallery-track"
        data-lg-gallery
        onScroll={(event) => scheduleGallerySettle(event.currentTarget)}
        onPointerDown={beginGalleryDrag}
        onPointerMove={moveGalleryDrag}
        onPointerUp={finishGalleryDrag}
        onPointerCancel={finishGalleryDrag}
        onDragStart={(event) => event.preventDefault()}
        onTouchStart={(event) => {
          event.currentTarget.dataset.lgGalleryTouchActive = "true";
          delete event.currentTarget.dataset.lgGallerySwiped;
        }}
        onTouchEnd={(event) => {
          delete event.currentTarget.dataset.lgGalleryTouchActive;
          scheduleGallerySettle(event.currentTarget);
        }}
        onTouchCancel={(event) => {
          delete event.currentTarget.dataset.lgGalleryTouchActive;
          scheduleGallerySettle(event.currentTarget);
        }}
        onClick={(event) => {
          if (event.currentTarget.dataset.lgGallerySwiped) {
            delete event.currentTarget.dataset.lgGallerySwiped;
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          if (!suppressGalleryClickRef.current) return;
          suppressGalleryClickRef.current = false;
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        {media.map((entry: any, index: number) => {
          const entryKey = String(entry.id ?? entry.url ?? index);
          const expected = stableMediaAspect(entry.width, entry.height);
          return (
            <div className="lg2-gallery-slide" key={entryKey} data-item-id={entry.previewItemId}>
              <AspectAwareHeroImage
                entry={entry}
                loading={galleryImageLoading(index, activeIndex, layoutReady)}
                sideBlur={false}
                galleryCover
                aspectReady
                expectedAspect={expected.aspect}
                aspectSource={expected.source}
              />
            </div>
          );
        })}
      </div>
      {media.length > 1 && (
        <div className="lg2-gallery-dots" aria-hidden="true">
          {media.map((_: any, index: number) => <i key={index} className={index === activeIndex ? "is-active" : undefined} />)}
        </div>
      )}
      {media[activeIndex]?.provisional &&
        media[activeIndex]?.attributionAuthor &&
        media[activeIndex]?.attributionLicense &&
        media[activeIndex]?.attributionSourceUrl && (
          <p className="lg2-media-attribution">
            {media[activeIndex].attributionAuthor} · {media[activeIndex].attributionLicense} ·{" "}
            <a href={media[activeIndex].attributionSourceUrl} target="_blank" rel="noreferrer">Wikimedia Commons</a>
          </p>
        )}
    </div>
  );
}

function AspectAwareHeroImage({
  entry,
  loading,
  sideBlur,
  galleryCover = false,
  aspectReady,
  expectedAspect,
  aspectSource,
}: {
  entry: any;
  loading: "eager" | "lazy";
  sideBlur: boolean;
  galleryCover?: boolean;
  aspectReady: boolean;
  expectedAspect: number;
  aspectSource: "payload" | "fallback";
}) {
  const source = mediaImgSrc(entry, HERO_IMAGE_WIDTH);

  return (
    <div
      className={`lg2-hero-image-frame${sideBlur ? " is-side-blur" : galleryCover ? " is-gallery-cover" : " is-full-bleed"}`}
      data-lg-hero-fit={sideBlur ? "side-blur" : galleryCover ? "gallery-cover" : "full-bleed"}
    >
      {sideBlur && (
        <img
          className="lg2-hero-image-blur"
          src={source}
          alt=""
          aria-hidden="true"
          draggable={false}
          decoding="async"
        />
      )}
      <img
        className={`lg2-hero-image-main${aspectReady ? " is-ready" : ""}`}
        data-lg-hero-image
        data-lg-aspect-source={aspectSource}
        src={source}
        alt=""
        draggable={false}
        loading={loading}
        decoding="async"
        style={galleryCover ? imageStyle(entry) : undefined}
        onLoad={(event) => {
          const image = event.currentTarget;
          if (image.naturalWidth > 0 && image.naturalHeight > 0) {
            const naturalAspect = image.naturalWidth / image.naturalHeight;
            const relativeError =
              Math.abs(naturalAspect - expectedAspect) / expectedAspect;
            image.dataset.lgDimensionsConfirmed =
              relativeError <= 0.01 ? "true" : "mismatch";
          }
        }}
      />
    </div>
  );
}

const DETAIL_SHEET_CLOSE_DISTANCE = 72;
const DETAIL_SHEET_CLOSE_VELOCITY = 0.55;
const DETAIL_SHEET_MOMENTUM_MS = 180;
const DETAIL_SHEET_MAX_MOMENTUM = 54;

function useDraggableDetailSheet(
  rootRef: React.RefObject<HTMLElement | null>,
  onClose: () => void,
) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useLayoutEffect(() => {
    const root = rootRef.current;
    const nativeScroll = Boolean(root?.closest(".lgs-root"));
    const sheet = root?.querySelector<HTMLElement>(".lg2-detail-sheet");
    const sheetRoot = root?.querySelector<HTMLElement>(".lg2-detail-sheet-root");
    if (!root || !sheet || !sheetRoot) return;

    let activeGesture: (DetailGestureLock & {
      id: number;
      kind: "pointer" | "touch";
      gallery: HTMLElement | null;
    }) | null = null;
    let startClientY = 0;
    let startOffset = 0;
    let currentOffset = 0;
    let lastClientY = 0;
    let lastMoveAt = 0;
    let velocity = 0;
    let minOffset = 0;
    let initialTop = 0;
    const scroller = root.querySelector<HTMLElement>(".lg2-detail-scroll");
    const route = root.closest<HTMLElement>(".lg2-route-layer");
    let startedAtTop = false;
    let initialDirection: "up" | "down" | null = null;
    let closeTimer: number | null = null;
    let resizeFrame: number | null = null;

    const writeOffset = (
      offset: number,
      phase: "idle" | "dragging" | "settling" | "closing" = "idle",
    ) => {
      currentOffset = offset;
      sheet.style.setProperty("--lg2-sheet-translate-y", `${offset}px`);
      sheet.dataset.lgSheetPhase = phase;
      sheet.dataset.lgSheetOffset = String(Math.round(offset));
      // Move the route/photo more slowly than the sheet. Their combined
      // translation is exactly the finger distance, not two added offsets.
      const photoOffset = Math.max(0, offset) * 0.35;
      if (route && route.dataset.detailTransition !== "closing") {
        route.style.transform = photoOffset ? `translateY(${photoOffset}px)` : "";
        route.style.transition = phase === "dragging" ? "none" : "";
        sheet.style.setProperty("--lg2-sheet-translate-y", `${offset - photoOffset}px`);
      }
    };

    const measure = () => {
      if (activeGesture || sheet.dataset.lgSheetPhase === "closing") return;
      if (nativeScroll) return;
      const startsAtTop =
        sheet.classList.contains("lg2-detail-sheet--full-height") ||
        sheet.classList.contains("lg2-detail-sheet--solo");
      sheet.toggleAttribute("data-lg-sheet-starts-at-top", startsAtTop);
      sheetRoot.toggleAttribute("data-lg-sheet-starts-at-top", startsAtTop);
      sheet.style.top = startsAtTop ? "0px" : "";
      initialTop = sheet.offsetTop;
      // A percentage-height root can extend beyond its flex/route clip on iOS.
      // Measure the visible intersection, not the overflowing root's own height.
      const rootRect = sheetRoot.getBoundingClientRect();
      const clipRect = root.getBoundingClientRect();
      const viewportHeight = Math.max(0, Math.min(rootRect.bottom, clipRect.bottom,
        window.visualViewport?.height ?? window.innerHeight) - rootRect.top);
      minOffset = Math.min(
        0,
        viewportHeight - initialTop - sheet.scrollHeight,
      );
      sheet.dataset.lgSheetInitialTop = String(Math.round(initialTop));
      sheet.dataset.lgSheetMinOffset = String(Math.round(minOffset));
      writeOffset(Math.max(minOffset, Math.min(0, currentOffset)));
    };

    const scheduleMeasure = () => {
      if (resizeFrame !== null) window.cancelAnimationFrame(resizeFrame);
      resizeFrame = window.requestAnimationFrame(() => {
        resizeFrame = null;
        measure();
      });
    };

    const resizeObserver =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(scheduleMeasure);
    resizeObserver?.observe(sheet);
    resizeObserver?.observe(sheetRoot);
    window.addEventListener("resize", scheduleMeasure);
    window.addEventListener("orientationchange", scheduleMeasure);
    void document.fonts?.ready.then(scheduleMeasure);
    measure();

    const ignoredDragTarget = (target: EventTarget | null) =>
      target instanceof Element &&
      Boolean(
        target.closest(
          ".lg2-gallery-track,.lg2-detail-back,.lg2-order-dock,button,a,input,textarea,select,[contenteditable='true']",
        ),
      );

    const begin = (
      id: number,
      kind: "pointer" | "touch",
      x: number,
      y: number,
      time: number,
      target: EventTarget | null,
    ) => {
      if (activeGesture || !(target instanceof Element)) return;
      const gallery = target.closest<HTMLElement>(".lg2-gallery-track");
      if (!gallery && (!target.closest(".lg2-detail-sheet") || ignoredDragTarget(target))) return;
      activeGesture = {
        id, kind, gallery,
        startX: x, startY: y, axis: null,
      };
      startClientY = y;
      startOffset = currentOffset;
      lastClientY = y;
      lastMoveAt = time;
      velocity = 0;
      startedAtTop = nativeScroll ? (scroller?.scrollTop ?? 0) <= 0 : currentOffset >= 0;
      initialDirection = null;
    };

    const move = (
      kind: "pointer" | "touch", id: number, x: number, y: number,
      time: number, event: Event,
    ) => {
      const gesture = activeGesture;
      if (!gesture || gesture.kind !== kind || gesture.id !== id) return;
      const previousAxis = gesture.axis;
      const axis = lockDetailGesture(gesture, x, y);
      if (kind === "touch" && axis && gesture.gallery) {
        gesture.gallery.dataset.lgGallerySwiped = "true";
      }
      if (axis === "horizontal") {
        return;
      }
      if (axis !== "vertical") return;
      if (!initialDirection) initialDirection = y >= startClientY ? "down" : "up";
      if (nativeScroll && (!startedAtTop || initialDirection !== "down")) return;
      if (!previousAxis) {
        writeOffset(currentOffset, "dragging");
        if (kind === "pointer" && event instanceof PointerEvent) {
          sheet.setPointerCapture(event.pointerId);
        }
      }
      const elapsed = Math.max(1, time - lastMoveAt);
      velocity = (y - lastClientY) / elapsed;
      lastClientY = y;
      lastMoveAt = time;
      const rawOffset = nativeScroll || (startedAtTop && initialDirection === "down")
        ? Math.max(0, y - startClientY)
        : startOffset + y - startClientY;
      const resistedOffset =
        rawOffset < minOffset
          ? minOffset + (rawOffset - minOffset) * 0.16
          : rawOffset;
      writeOffset(resistedOffset, "dragging");
      if (event.cancelable) event.preventDefault();
    };

    const finish = (kind: "pointer" | "touch", id: number, cancelled = false) => {
      const gesture = activeGesture;
      if (!gesture || gesture.kind !== kind || gesture.id !== id) return;
      activeGesture = null;
      if (kind === "pointer" && sheet.hasPointerCapture(id)) {
        sheet.releasePointerCapture(id);
      }
      if (gesture.axis !== "vertical") return;

      const shouldClose =
        !cancelled && startedAtTop && initialDirection === "down" &&
        (currentOffset >= DETAIL_SHEET_CLOSE_DISTANCE ||
        (currentOffset > 0 && velocity >= DETAIL_SHEET_CLOSE_VELOCITY));
      if (shouldClose) {
        // Continue from the actual drag position; do not finish an inner
        // animation before starting the route animation.
        if (route) {
          route.style.transition = "";
          void route.offsetHeight;
          route.style.transform = "";
        }
        sheet.style.setProperty("--lg2-sheet-translate-y", `${sheetRoot.clientHeight + 32}px`);
        sheet.dataset.lgSheetPhase = "closing";
        onCloseRef.current();
        return;
      }
      if (nativeScroll && (!startedAtTop || initialDirection !== "down")) return;

      if (currentOffset > 0 || (startedAtTop && initialDirection === "down")) {
        writeOffset(0, "settling");
        return;
      }

      const momentum = Math.max(
        -DETAIL_SHEET_MAX_MOMENTUM,
        Math.min(
          DETAIL_SHEET_MAX_MOMENTUM,
          (cancelled ? 0 : velocity) * DETAIL_SHEET_MOMENTUM_MS,
        ),
      );
      const projected = currentOffset + momentum;
      writeOffset(Math.max(minOffset, Math.min(0, projected)), "settling");
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType !== "touch" && event.button === 0 && event.isPrimary) {
        begin(event.pointerId, "pointer", event.clientX, event.clientY, event.timeStamp, event.target);
      }
    };
    const onPointerMove = (event: PointerEvent) =>
      move("pointer", event.pointerId, event.clientX, event.clientY, event.timeStamp, event);
    const onPointerUp = (event: PointerEvent) => finish("pointer", event.pointerId);
    const onPointerCancel = (event: PointerEvent) => finish("pointer", event.pointerId, true);
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        if (activeGesture?.kind === "touch") finish("touch", activeGesture.id, true);
        return;
      }
      const touch = event.changedTouches[0];
      begin(touch.identifier, "touch", touch.clientX, touch.clientY, event.timeStamp, event.target);
    };
    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length !== 1 || activeGesture?.kind !== "touch") return;
      const touch = Array.from(event.changedTouches).find((entry) => entry.identifier === activeGesture?.id);
      if (touch) move("touch", touch.identifier, touch.clientX, touch.clientY, event.timeStamp, event);
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (activeGesture?.axis === "vertical" &&
          (!nativeScroll || (startedAtTop && initialDirection === "down")) &&
          event.cancelable) event.preventDefault();
      for (const touch of Array.from(event.changedTouches)) finish("touch", touch.identifier);
    };
    const onTouchCancel = (event: TouchEvent) => {
      for (const touch of Array.from(event.changedTouches)) finish("touch", touch.identifier, true);
    };
    root.addEventListener("pointerdown", onPointerDown);
    root.addEventListener("pointermove", onPointerMove, { passive: false });
    root.addEventListener("pointerup", onPointerUp);
    root.addEventListener("pointercancel", onPointerCancel);
    root.addEventListener("touchstart", onTouchStart, { passive: true });
    root.addEventListener("touchmove", onTouchMove, { passive: false });
    root.addEventListener("touchend", onTouchEnd);
    root.addEventListener("touchcancel", onTouchCancel);
    window.visualViewport?.addEventListener("resize", scheduleMeasure);

    return () => {
      if (closeTimer !== null) window.clearTimeout(closeTimer);
      if (resizeFrame !== null) window.cancelAnimationFrame(resizeFrame);
      resizeObserver?.disconnect();
      window.removeEventListener("resize", scheduleMeasure);
      window.removeEventListener("orientationchange", scheduleMeasure);
      root.removeEventListener("pointerdown", onPointerDown);
      root.removeEventListener("pointermove", onPointerMove);
      root.removeEventListener("pointerup", onPointerUp);
      root.removeEventListener("pointercancel", onPointerCancel);
      root.removeEventListener("touchstart", onTouchStart);
      root.removeEventListener("touchmove", onTouchMove);
      root.removeEventListener("touchend", onTouchEnd);
      root.removeEventListener("touchcancel", onTouchCancel);
      window.visualViewport?.removeEventListener("resize", scheduleMeasure);
    };
  }, [rootRef]);
}

function DetailView({ category, section, itemId, lang, t, galleryIndex, onGalleryIndex, onBack, tenant, onOpenItem, showHostContacts, onOrderClick, slug }: any) {
  const detailViewRef = useRef<HTMLElement>(null);
  useDraggableDetailSheet(detailViewRef, onBack);
  const items = visible(category.items);
  const activeItem = itemId ? items.find((i: any) => i.id === itemId) : null;

  const layout = category.layout || "";

  const programSurface = isProgramCategory(category, section);
  const programDetailItem =
    activeItem && programSurface && programEventOf(activeItem) ? activeItem : null;
  let content = null;
  if (programDetailItem) {
    content = (
      <ProgramDetail
        item={programDetailItem}
        lang={lang}
        t={t}
        onBack={onBack}
        onSignup={(item: any, event: any, date: string | null) =>
          onOrderClick(item.id, signupNote(String(item.title ?? ""), date, event, lang))
        }
      />
    );
  } else if (!activeItem && programSurface) {
    content = <ProgramView category={category} tenant={tenant} lang={lang} onOpenItem={onOpenItem} onBack={onBack} title={category.id === PROGRAM_ROUTE_ID ? programHomeLabel(lang) : undefined} />;
  } else if (activeItem) {
    if (layout === "poi") {
      content = <TemplateF item={activeItem} category={category} lang={lang} t={t} onBack={onBack} onOrderClick={onOrderClick} galleryIndex={galleryIndex} onGalleryIndex={onGalleryIndex} />;
    } else if (layout === "routes") {
      content = <TemplateG item={activeItem} category={category} t={t} onBack={onBack} onOrderClick={onOrderClick} galleryIndex={galleryIndex} onGalleryIndex={onGalleryIndex} />;
    } else if (layout === "tabs") {
      content = <TemplateB2 key={activeItem.id} items={items} initialItemId={activeItem.id} onOrderClick={onOrderClick} category={category} t={t} onBack={onBack} galleryIndex={galleryIndex} onGalleryIndex={onGalleryIndex} />;
    } else {
        content = <TemplateA category={category} items={[activeItem]} onOrderClick={onOrderClick} mediaOverride={normalizeGuestMedia(activeItem.media)} titleOverride={activeItem.title} tenant={tenant} lang={lang} t={t} onBack={onBack} galleryIndex={galleryIndex} onGalleryIndex={onGalleryIndex} />;
    }
  } else {
    if (usesPhotoEntryList(layout, items)) {
      content = <TemplateB category={category} items={items} t={t} onBack={onBack} onOpenItem={onOpenItem} onOrderClick={onOrderClick} fullHeight={layout === "apartments"} />;
    } else if (layout === "wifi") {
      content = <TemplateE category={category} items={items} tenant={tenant} t={t} onBack={onBack} />;
    } else if (layout === "help") {
      content = <EmergencyHelpTemplate category={category} items={items} onBack={onBack} />;
    } else if (layout === "tabs" && items.length === 2) {
      content = <TemplateD category={category} items={items} t={t} onBack={onBack} onOrderClick={onOrderClick} galleryIndex={galleryIndex} onGalleryIndex={onGalleryIndex} />;
    } else if (layout === "tabs" || layout === "apartments" || layout === "products" || layout === "poi" || layout === "routes" || layout === "events") {
      content = <TemplateB category={category} items={items} t={t} onBack={onBack} onOpenItem={onOpenItem} onOrderClick={onOrderClick} fullHeight={layout === "apartments"} />;
    } else if (layout === "rules") {
      if (isOperationalRulesCategory(category)) {
        content = <TemplateA category={category} items={items} tenant={tenant} onOrderClick={onOrderClick} showHostContacts={showHostContacts} lang={lang} t={t} onBack={onBack} galleryIndex={galleryIndex} onGalleryIndex={onGalleryIndex} />;
      } else {
        content = <TemplateC category={category} items={items} t={t} onBack={onBack} galleryIndex={galleryIndex} onGalleryIndex={onGalleryIndex} />;
      }
    } else {
      content = <TemplateA category={category} items={items} tenant={tenant} onOrderClick={onOrderClick} showHostContacts={showHostContacts} lang={lang} t={t} onBack={onBack} galleryIndex={galleryIndex} onGalleryIndex={onGalleryIndex} />;
    }
  }

  return (
    <section
      ref={detailViewRef}
      className={`lg2-view lg2-detail-view${activeItem?.orderEnabled && layout !== "tabs" && !programDetailItem ? " has-order-dock" : ""}`}
      onClick={(event) => {
        const target = event.target;
        if (
          target instanceof Element &&
          !target.closest(".lg2-detail-sheet,.lg2-order-dock,a,button,input,textarea,select")
        ) {
          onBack();
        }
      }}
    >
      <TourSummaryContext.Provider value={{ tenantName: tenant?.name ?? "", lang: lang ?? "sl" }}><GpxSlugContext.Provider value={slug ?? ""}>{content}</GpxSlugContext.Provider></TourSummaryContext.Provider>
      {activeItem?.orderEnabled && layout !== "tabs" && !programDetailItem && (
        <OrderDock item={activeItem} t={t} onOrderClick={onOrderClick} />
      )}
    </section>
  );
}

function EmergencyHelpTemplate({ category, items, onBack }: any) {
  const sos = useContext(SosEntryContext);
  return (
    <div className="lg2-screen-scroll lg2-detail-scroll" data-lg-scroll>
      <div className="lg2-detail-sheet-root">
        <HeroGallery media={[]} onBack={onBack} singleOnly={true} />
        <article className="lg2-detail-sheet lg2-detail-sheet--full-height lg2-emergency-sheet"
          data-testid="emergency-help-sheet"
        >
          <div className="lg2-grabber" aria-hidden="true" />
          <h1>{category.label}</h1>
          {sos && <SosCard lang={sos.lang} onOpen={sos.onOpen} />}
          <div className="lg2-emergency-contacts">
            {items.map((item: any) => (
              <a
                className={`lg2-emergency-contact${item.fixed ? " lg2-emergency-contact--fixed" : ""}`}
                href={`tel:${item.phone}`}
                key={item.id}
              >
                {item.fixed ? (
                  <>
                    <strong>{item.phone}</strong>
                    <span>{item.description}</span>
                  </>
                ) : (
                  <>
                    <span>{item.title}</span>
                    <strong>{item.phone}</strong>
                  </>
                )}
              </a>
            ))}
          </div>
        </article>
      </div>
    </div>
  );
}

function OrderDock({ item, t, onOrderClick }: { item: any; t: UiTranslator; onOrderClick: (itemId: string) => void }) {
  return (
    <div className="lg2-order-dock" data-testid="order-dock">
      <div className="lg2-order-dock-inner">
        {(item.producerName || item.producerNote) && (
          <div className="lg2-order-producer">
            {item.producerName && <b>{item.producerName}</b>}
            {item.producerNote && <small>{item.producerNote}</small>}
          </div>
        )}
        {item.soldOut ? (
          <button className="lg2-primary-button lg2-primary-button--disabled" type="button" disabled>
            {t("UI.lg.order.soldOut")}
          </button>
        ) : (
          <button className="lg2-primary-button" type="button" onClick={() => onOrderClick(item.id)} data-testid={`order-cta-${item.id}`}>
            {t("UI.lg.order.title")}
          </button>
        )}
      </div>
    </div>
  );
}

// Template A: Content page (Bazen)
function TenantContactRows({ tenant, t }: { tenant: any; t: UiTranslator }) {
  const tenantMapsUrl = resolveTenantMapsUrl(tenant, "search");
  const viber = viberHref(tenant?.viber);
  const instagram = instagramLink(tenant?.instagram);
  const contacts = [
    tenant?.phone
      ? { key: "phone", icon: "phone", label: t("UI.contact.call"), value: tenant.phone, href: `tel:${tenant.phone}` }
      : null,
    tenant?.whatsapp
      /* wa.me prestreže aplikacija — brez target="_blank", da ne ostane prazen zavihek */
      ? { key: "whatsapp", icon: "chat", label: "WhatsApp", value: tenant.whatsapp, href: `https://wa.me/${String(tenant.whatsapp).replace(/\D/g, "")}` }
      : null,
    viber
      ? { key: "viber", icon: "viber", label: "Viber", value: tenant.viber, href: viber }
      : null,
    instagram
      ? { key: "instagram", icon: "instagram", label: "Instagram", value: instagram.label, href: instagram.href, external: true }
      : null,
    tenant?.email
      ? { key: "email", icon: "mail", label: t("UI.contact.email"), value: tenant.email, href: `mailto:${tenant.email}` }
      : null,
    tenant?.address && tenantMapsUrl
      ? { key: "address", icon: "pin", label: t("UI.contact.address"), value: tenant.address, href: tenantMapsUrl }
      : null,
  ].filter(Boolean) as Array<{ key: string; icon: string; label: string; value: string; href: string; external?: boolean }>;

  if (contacts.length === 0) return null;
  return (
    <div className="lg2-contact-list" data-lg-host-contacts>
      {contacts.map((contact) => (
        <a
          className="lg2-sub2"
          href={contact.href}
          key={contact.key}
          target={contact.external ? "_blank" : undefined}
          rel={contact.external ? "noopener noreferrer" : undefined}
        >
          <span className="lg2-sub-icon" aria-hidden="true"><svg><use href={`#lg-i-${contact.icon}`} /></svg></span>
          <span><b>{contact.label}</b><small>{contact.value}</small></span>
          <span className="lg2-chevron" aria-hidden="true">›</span>
        </a>
      ))}
    </div>
  );
}

function TemplateA({ category, items, mediaOverride, titleOverride, tenant, showHostContacts, t, onBack, galleryIndex, onGalleryIndex, onOrderClick }: any) {
  const firstItem = items[0] ?? null;
  const media = mediaOverride ?? categoryMedia(category);
  const heading = titleOverride || category.label;
  const introTitle = distinctSubtitle(
    heading,
    titleOverride ? firstItem?.subtitle : category?.subtitle,
  );
  const openStatus = itemOpenStatus(firstItem, t);
  const introBody = itemBodyHtml(firstItem, category);
  const firstItemBullets = itemBullets(firstItem, category);
  const price = itemPriceText(firstItem, t);
  const detailRows = items.slice(1).filter((i: any) => i.title || i.body || i.bullets?.length);

  return (
    <div className="lg2-screen-scroll lg2-detail-scroll" data-lg-scroll>
      <div className="lg2-detail-sheet-root">
        <HeroGallery media={splitPanoramaMedia(media).regular} onBack={onBack} galleryIndex={galleryIndex} onGalleryIndex={onGalleryIndex} t={t} />
        <article className={detailSheetClass(media)}>
          <div className="lg2-grabber" aria-hidden="true" />
          {price ? (
            <div className="lg2-detail-title-row">
              <h1><RichInline value={heading} /></h1>
              <span className="lg2-price">{price}</span>
            </div>
          ) : (
            <h1><RichInline value={heading} /></h1>
          )}
          {openStatus && (
            <div className="lg2-chips">
              <span className={`lg2-chip${openStatus.isOpen ? " lg2-chip--open" : ""}`}>{openStatus.text}</span>
            </div>
          )}
          {introTitle && <p className="lg2-detail-lead">{introTitle}</p>}
          {introBody && <div className={`lg2-detail-prose${category?.layout === "products" && titleOverride ? " lg2-product-prose" : ""}`} dangerouslySetInnerHTML={{ __html: introBody }} />}
          <StructuredBulletRows bullets={firstItemBullets} />
          {detailRows.length > 0 && (
            <div className="lg2-rule-list">
              {detailRows.map((item: any) => (
                // Keyed fragment keeps item identity for preview click-to-edit;
                // bullet cards sit beside (not inside) the row at full width.
                <Fragment key={item.id}>
                  {(item.title || itemBodyHtml(item, category) || item.gpxRoute) && (
                    <div className={`lg2-rule-row${item.tint ? " lg2-rule-row--warning" : ""}`}>
                      <span className="lg2-rule-icon" aria-hidden="true"><svg><use href={`#lg-i-${item.tint ? "sos" : "doc"}`} /></svg></span>
                      <div>
                        {item.title && <b><RichInline value={item.title} /></b>}
                        {itemBodyHtml(item, category) && <span dangerouslySetInnerHTML={{ __html: itemBodyHtml(item, category) }} />}
                        <ItemGpx item={item} t={t} />
                      </div>
                    </div>
                  )}
                  <StructuredBulletRows bullets={itemBullets(item, category)} />
                </Fragment>
              ))}
            </div>
          )}
          {(itemMapsHref(firstItem) || firstItem?.phone || firstItem?.website) && (
            <div className="lg2-actions">
              {itemMapsHref(firstItem) && <a className="lg2-primary-button" href={itemMapsHref(firstItem) ?? undefined}><svg aria-hidden="true"><use href="#lg-i-nav2"/></svg>{t("UI.lg.action.maps")}</a>}
              {firstItem?.phone && <a className="lg2-primary-button lg2-secondary-button" href={`tel:${firstItem.phone}`}><svg aria-hidden="true"><use href="#lg-i-phone"/></svg>{t("UI.lg.action.call")}</a>}
              {firstItem?.website && <a className="lg2-primary-button lg2-secondary-button" href={externalUrl(firstItem.website)} target="_blank" rel="noopener noreferrer"><svg aria-hidden="true"><use href="#lg-i-comp"/></svg>{t("UI.lg.action.website")}</a>}
            </div>
          )}
          <ItemGpx item={firstItem} t={t} />
          {showHostContacts && <TenantContactRows tenant={tenant} t={t} />}
          <PanoramaStrip media={splitPanoramaMedia(media).panoramas} />
        </article>
      </div>
    </div>
  );
}

// Template B: List page
function TemplateB({ category, items, t, onBack, onOpenItem, onOrderClick, fullHeight = false }: any) {
  const media = firstMedia(category) ? [firstMedia(category)] : [];
  return (
    <div className="lg2-screen-scroll lg2-detail-scroll" data-lg-scroll>
      <div className="lg2-detail-sheet-root">
        {!fullHeight && (
          <HeroGallery media={media} onBack={onBack} singleOnly={true} t={t} />
        )}
        <article className={detailSheetClass(media, fullHeight)}>
           <div className="lg2-grabber" aria-hidden="true" />
           <h1>{category.label}</h1>
           <div className="lg2-subs">
              {items.map((item: any) => {
                const subtitle = distinctSubtitle(item.title, item.subtitle);
                const status = itemOpenStatus(item, t);
                 const price = itemPriceText(item, t);
                 const supporting = itemSupportingText(
                   item,
                   subtitle,
                   status?.text,
                 );
                return (
                  <button type="button" className="lg2-sub2" key={item.id} onClick={() => onOpenItem(item.id)}>
                    <span className="lg2-sub-icon" aria-hidden="true">
                       {normalizeGuestMedia(item.media)[0] ? <img src={mediaImgSrc(normalizeGuestMedia(item.media)[0], CARD_IMAGE_WIDTH)} alt="" style={imageStyle(normalizeGuestMedia(item.media)[0])} className="lg2-sub-img" /> : <LivingGuideCategoryIcon icon={categoryIcon(category)} />}
                    </span>
                     <div className="lg2-sub-content">
                       <span className="lg2-row-title">
                         <b><RichInline value={item.title} /></b>
                         {price && <span className="lg2-price">{price}</span>}
                       </span>
                       {supporting && <small>{supporting}</small>}
                     </div>
                    <span className="lg2-chevron" aria-hidden="true">›</span>
                  </button>
                );
              })}
           </div>
        </article>
      </div>
    </div>
  );
}

// Template B2: Direct route into a tabbed detail
function TemplateB2({ items, initialItemId, category, ...props }: any) {
  return (
    <TabbedDetail
      {...props}
      category={category}
      items={items}
      initialItemId={initialItemId}
    />
  );
}

// Template C: Rules
function groupRuleItems(items: any[], category: any): Array<{ cards: boolean; items: any[] }> {
  const groups: Array<{ cards: boolean; items: any[] }> = [];
  for (const item of items) {
    const cards = isBodyOnlyRuleItem(item, category);
    const last = groups[groups.length - 1];
    if (cards && last?.cards) last.items.push(item);
    else groups.push({ cards, items: [item] });
  }
  return groups;
}

function TemplateC({ category, items, t, onBack, galleryIndex, onGalleryIndex }: any) {
  const media = categoryMedia(category);
  return (
    <div className="lg2-screen-scroll lg2-detail-scroll" data-lg-scroll>
      <div className="lg2-detail-sheet-root">
        <HeroGallery media={splitPanoramaMedia(media).regular} onBack={onBack} galleryIndex={galleryIndex} onGalleryIndex={onGalleryIndex} t={t} />
        <article className={detailSheetClass(media)}>
          <div className="lg2-grabber" aria-hidden="true" />
          <h1>{category.label}</h1>
          <div className="lg2-rule-list">
             {groupRuleItems(items, category).map((group: any) => group.cards ? (
               <RuleCardList key={`cards-${group.items[0].id}`}>
                 {group.items.map((item: any) => {
                   const { entry } = matchRuleIcon(ruleBodyText(item.body));
                   return (
                     <div className="lg2-rule-row lg2-rule-card" key={item.id} data-item-id={item.id} data-rule-icon={entry.id} data-testid={`card-rule-item-${item.id}`}>
                       <span className="lg2-rule-card-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: entry.svg }} />
                       <div className="lg2-rule-card-body" dangerouslySetInnerHTML={{ __html: bodyHtml(item.body) }} />
                     </div>
                   );
                 })}
               </RuleCardList>
             ) : (() => {
               const item = group.items[0];
               const isWarning = !!item.tint;
               return (
                 <Fragment key={item.id}>
                   {(item.title || itemBodyHtml(item, category) || item.gpxRoute) && (
                     <div className={`lg2-rule-row${isWarning ? " lg2-rule-row--warning" : ""}`}>
                       <span className="lg2-rule-icon" aria-hidden="true"><svg><use href={`#lg-i-${isWarning ? "sos" : "doc"}`}/></svg></span>
                       <div>
                         {item.title && <b><RichInline value={item.title} /></b>}
                         {itemBodyHtml(item, category) && <div dangerouslySetInnerHTML={{ __html: itemBodyHtml(item, category) }} />}
                         <ItemGpx item={item} t={t} />
                       </div>
                     </div>
                   )}
                   <StructuredBulletRows bullets={itemBullets(item, category)} />
                 </Fragment>
               );
             })())}
          </div>
          <PanoramaStrip media={splitPanoramaMedia(media).panoramas} />
        </article>
      </div>
    </div>
  );
}

function useEqualPanelHeight(panelCount: number) {
  const panelRefs = useRef<Array<HTMLDivElement | null>>([]);
  const measurementFrameRef = useRef<number | null>(null);
  const [lockedHeight, setLockedHeight] = useState<number | null>(null);

  const measure = useCallback(() => {
    if (measurementFrameRef.current !== null) return;
    measurementFrameRef.current = window.requestAnimationFrame(() => {
      measurementFrameRef.current = null;
      const measured = panelRefs.current
        .slice(0, panelCount)
        .map((panel) => (panel?.isConnected ? panel.scrollHeight : 0));
      const tallest = Math.max(0, ...measured);
      if (tallest > 0) {
        const stableHeight = tallest + 1;
        setLockedHeight((current) =>
          current === stableHeight ? current : stableHeight,
        );
      }
    });
  }, [panelCount]);

  useLayoutEffect(() => {
    measure();
    return () => {
      if (measurementFrameRef.current !== null) {
        window.cancelAnimationFrame(measurementFrameRef.current);
        measurementFrameRef.current = null;
      }
    };
  }, [measure]);

  useEffect(() => {
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(measure);
    panelRefs.current.slice(0, panelCount).forEach((panel) => {
      if (panel) observer?.observe(panel);
    });
    window.addEventListener("resize", measure);
    window.addEventListener("orientationchange", measure);
    let cancelled = false;
    if (document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!cancelled) measure();
      });
    }
    document.fonts?.addEventListener?.("loadingdone", measure);
    return () => {
      cancelled = true;
      observer?.disconnect();
      if (measurementFrameRef.current !== null) {
        window.cancelAnimationFrame(measurementFrameRef.current);
        measurementFrameRef.current = null;
      }
      window.removeEventListener("resize", measure);
      window.removeEventListener("orientationchange", measure);
      document.fonts?.removeEventListener?.("loadingdone", measure);
    };
  }, [measure, panelCount]);

  return { panelRefs, lockedHeight };
}

function TabbedDetail({
  category,
  items,
  initialItemId,
  numbered = false,
  t,
  onBack,
  galleryIndex,
  onGalleryIndex,
  onOrderClick,
}: any) {
  const initialSegment = Math.max(
    0,
    items.findIndex((item: any) => item.id === initialItemId),
  );
  const [segment, setSegment] = useState(initialSegment);
  const { panelRefs, lockedHeight } = useEqualPanelHeight(items.length);
  const activeItem = items[segment] || items[0];

  useEffect(() => {
    setSegment(initialSegment);
  }, [initialSegment]);

  if (!activeItem) return null;
  const media = normalizeGuestMedia(activeItem.media);
  const panelBaseId = `lg2-segment-${category.id}`;

  return (
    <div className={`lg2-screen-scroll lg2-detail-scroll${activeItem.orderEnabled ? " lg2-detail-scroll--orderable" : ""}`} data-lg-scroll>
      <div className="lg2-detail-sheet-root">
        <HeroGallery media={splitPanoramaMedia(media).regular} onBack={onBack} galleryIndex={galleryIndex} onGalleryIndex={onGalleryIndex} t={t} />
        <article className={detailSheetClass(media)}>
          <div className="lg2-grabber" aria-hidden="true" />
          <h1>{category.label}</h1>
          <div className="lg2-seg" role="tablist">
             {items.map((item: any, i: number) => (
                <button
                   id={`${panelBaseId}-tab-${item.id}`}
                  type="button"
                  role="tab"
                   aria-controls={`${panelBaseId}-panel-${item.id}`}
                  aria-selected={i === segment}
                  tabIndex={i === segment ? 0 : -1}
                  key={item.id}
                  className={i === segment ? "is-active" : ""}
                  onClick={() => { setSegment(i); onGalleryIndex(0); }}
                >
                  <RichInline value={item.title || item.label} />
                </button>
             ))}
          </div>
           <div
             className="lg2-segment-panels"
             data-lg-panel-locked-height={lockedHeight ?? undefined}
             style={lockedHeight === null ? undefined : { height: lockedHeight }}
           >
             {items.map((item: any, index: number) => (
               <div
                 id={`${panelBaseId}-panel-${item.id}`}
                 ref={(node) => { panelRefs.current[index] = node; }}
                 role="tabpanel"
                 aria-labelledby={`${panelBaseId}-tab-${item.id}`}
                 aria-hidden={index !== segment}
                 className={`lg2-segment-panel${index === segment ? " is-active" : ""}`}
                 key={item.id}
               >
                 {itemBodyHtml(item, category) && <div className="lg2-detail-prose" dangerouslySetInnerHTML={{ __html: itemBodyHtml(item, category) }} />}
                 <StructuredBulletRows bullets={itemBullets(item, category)} numbered={numbered} />
                 <ItemGpx item={item} t={t} />
                 {item?.phone && (
                   <div className="lg2-actions lg2-actions--spaced">
                     <a className="lg2-primary-button" href={`tel:${item.phone}`}><svg aria-hidden="true"><use href="#lg-i-phone"/></svg>{t("UI.lg.action.call")}</a>
                   </div>
                 )}
               </div>
             ))}
          </div>
          <PanoramaStrip media={splitPanoramaMedia(media).panoramas} />
        </article>
      </div>
      {activeItem.orderEnabled && (
        <OrderDock item={activeItem} t={t} onOrderClick={onOrderClick} />
      )}
    </div>
  );
}

// Template D: Segmented
function TemplateD(props: any) {
  return <TabbedDetail {...props} />;
}

// Template E: WiFi
function TemplateE({ category, items, tenant, t, onBack }: any) {
  const ssid = tenant?.wifiSsid;
  const pass = tenant?.wifiPass;
  const qrSvg = tenant?.wifiQrSvg
    ? sanitizeHtml(tenant.wifiQrSvg)
    : null;
  const wifiItem = items[0] || {};
  const media = categoryMedia(category);
  const wifiBullets = itemBullets(wifiItem, category);

  return (
    <div className="lg2-screen-scroll lg2-detail-scroll" data-lg-scroll>
      <div className="lg2-detail-sheet-root">
        <HeroGallery media={media} onBack={onBack} singleOnly={true} t={t} />
        <article className={detailSheetClass(media)}>
           <div className="lg2-grabber" aria-hidden="true" />
           <h1>{category.label}</h1>

           {qrSvg && (
             <div
               className="lg2-qr"
               aria-label={t("UI.lg.wifi.scan")}
               dangerouslySetInnerHTML={{ __html: qrSvg }}
             />
           )}

           {ssid && (
               <div className="lg2-wifi-row">
                 <div><b>{ssid}</b><small>{t("UI.lg.wifi.network")}</small></div>
                 <button type="button" className="lg2-wifi-copy" onClick={() => navigator.clipboard.writeText(ssid)}>{t("UI.lg.action.copy")}</button>
               </div>
           )}

           {pass && (
             <div className="lg2-wifi-row">
               <div><b>{pass}</b><small>{t("UI.lg.wifi.password")}</small></div>
               <button type="button" className="lg2-wifi-copy" onClick={() => navigator.clipboard.writeText(pass)}>{t("UI.lg.action.copy")}</button>
             </div>
           )}

           {itemBodyHtml(wifiItem, category) && <div className="lg2-detail-prose lg2-wifi-note" dangerouslySetInnerHTML={{ __html: itemBodyHtml(wifiItem, category) }} />}
           <StructuredBulletRows bullets={wifiBullets} />
           <ItemGpx item={wifiItem} t={t} />
           {items.slice(1).map((item: any) => <ItemGpx key={item.id} item={item} t={t} />)}
        </article>
      </div>
    </div>
  );
}

// Template F: Place
function TemplateF({ item, category, lang, t, onBack, galleryIndex, onGalleryIndex, onOrderClick }: any) {
  const media = normalizeGuestMedia(item?.media);
  const heading = item?.title || category?.label;
  const subtitle = distinctSubtitle(heading, item?.subtitle);
  const bullets = itemBullets(item, category);
  const openStatus = itemOpenStatus(item, t);
  const price = itemPriceText(item, t);

  return (
    <div className="lg2-screen-scroll lg2-detail-scroll" data-lg-scroll>
      <div className="lg2-detail-sheet-root">
        <HeroGallery media={splitPanoramaMedia(media).regular} onBack={onBack} galleryIndex={galleryIndex} onGalleryIndex={onGalleryIndex} t={t} />
        <article className={detailSheetClass(media)}>
           <div className="lg2-grabber" aria-hidden="true" />
           {price ? (
             <div className="lg2-detail-title-row">
               <h1><RichInline value={heading} /></h1>
               <span className="lg2-price">{price}</span>
             </div>
           ) : (
             <h1><RichInline value={heading} /></h1>
           )}
           {(openStatus || subtitle) && (
             <div className="lg2-chips">
                {openStatus && <span className={`lg2-chip${openStatus.isOpen ? " lg2-chip--open" : ""}`}>{openStatus.text}</span>}
                {subtitle && <span className="lg2-chip">{subtitle}</span>}
             </div>
           )}
           {itemBodyHtml(item, category) && <div className="lg2-detail-prose" dangerouslySetInnerHTML={{ __html: itemBodyHtml(item, category) }} />}
           <StructuredBulletRows bullets={bullets} />

           {(itemMapsHref(item) || item?.phone || item?.website) && (
             <div className="lg2-actions lg2-actions--spaced">
               {itemMapsHref(item) && <a className="lg2-primary-button" href={itemMapsHref(item) ?? undefined}><svg aria-hidden="true"><use href="#lg-i-nav2"/></svg>{t("UI.lg.action.maps")}</a>}
               {item?.phone && <a className="lg2-primary-button lg2-secondary-button" href={`tel:${item.phone}`}><svg aria-hidden="true"><use href="#lg-i-phone"/></svg>{t("UI.lg.action.call")}</a>}
                {item?.website && <a className="lg2-primary-button lg2-secondary-button" href={externalUrl(item.website)} target="_blank" rel="noopener noreferrer"><svg aria-hidden="true"><use href="#lg-i-comp"/></svg>{t("UI.lg.action.website")}</a>}
             </div>
           )}
           <ItemGpx item={item} t={t} />
          <PanoramaStrip media={splitPanoramaMedia(media).panoramas} />
        </article>
      </div>
    </div>
  );
}

// Template G: Trail
function TemplateG({ item, category, t, onBack, galleryIndex, onGalleryIndex, onOrderClick }: any) {
  const media = normalizeGuestMedia(item?.media);
  const heading = item?.title || category?.label;
  const subtitle = distinctSubtitle(heading, item?.subtitle);
  const bullets = itemBullets(item, category);
  const routeFacts = [item?.difficulty, item?.duration, item?.distance].filter(Boolean);
  return (
    <div className="lg2-screen-scroll lg2-detail-scroll" data-lg-scroll>
      <div className="lg2-detail-sheet-root">
        <HeroGallery media={splitPanoramaMedia(media).regular} onBack={onBack} galleryIndex={galleryIndex} onGalleryIndex={onGalleryIndex} t={t} />
        <article className={detailSheetClass(media)}>
           <div className="lg2-grabber" aria-hidden="true" />
           <h1><RichInline value={heading} /></h1>
           {(subtitle || routeFacts.length > 0) && (
             <div className="lg2-chips">
                {subtitle && <span className="lg2-chip">{subtitle}</span>}
               {routeFacts.map((fact: string) => <span className="lg2-chip" key={fact}>{fact}</span>)}
             </div>
           )}
           {itemBodyHtml(item, category) && <div className="lg2-detail-prose" dangerouslySetInnerHTML={{ __html: itemBodyHtml(item, category) }} />}
           <StructuredBulletRows bullets={bullets} />
           <ItemGpx item={item} t={t} />
          <PanoramaStrip media={splitPanoramaMedia(media).panoramas} />
        </article>
      </div>
    </div>
  );
}

function BottomNav({
  resolvedNav,
  sections,
  slug,
  t,
  activeSectionKey,
  activeCategoryId,
  onNavigate,
  screen,
}: any) {
  const sectionFor = (key: string) =>
    sections.find((section: any) => section.key === key);
  const eventDestination = datedEventDestination(sections);
  const programActive = sections.some((section: any) =>
    visible(section.categories).some((category: any) =>
      category.id === activeCategoryId && isProgramCategory(category, section)));
  const normalizedActive =
    activeSectionKey === "services" ? "explore" : activeSectionKey;

  const home = {
    key: "home",
    label: t("UI.lg.nav.home"),
    icon: "home",
    path: `/${slug}/home`,
  };
  const stay = {
    key: "stay",
    label: t("UI.lg.nav.stay"),
    icon: "tent",
    path: `/${slug}/s/stay`,
  };
  const offer = {
    key: "offer",
    label: t("UI.lg.nav.offer"),
    icon: "bag",
    path: `/${slug}/s/offer`,
  };
  const explore = {
    key: "explore",
    label: t("UI.lg.nav.area"),
    icon: "comp",
    path: `/${slug}/s/explore`, // onClick overrides if only services exists
  };
  const program = eventDestination
    ? {
        key: "program",
        label: t("UI.lg.nav.program"),
        icon: "cal",
        path: `/${slug}/c/${eventDestination.category.id}`,
        categoryId: eventDestination.category.id,
      }
    : null;
  const messages = {
    key: "messages",
    label: t("UI.lg.nav.messages"),
    icon: "chat",
    path: `/${slug}/messages`,
  };

  const getTab = (key: string) => {
    switch (key) {
      case "home": return home;
      case "stay": return stay;
      case "offer": return offer;
      case "explore": return explore;
      case "program": return program;
      case "messages": return messages;
      default: return null;
    }
  };

  const tabs = (resolvedNav || [])
    .map(getTab)
    .filter(Boolean)
    .slice(0, 5); // ensure max 5

  return (
    <nav
      className="lg2-bottom-nav"
      aria-label={t("UI.lg.nav.primary")}
      data-testid="nav-primary"
    >
      {tabs.map((tab: any) => {
        const isActive =
          screen === "messages"
            ? tab.key === "messages"
            : (tab.key === "home" && screen === "home") ||
              (screen !== "home" && tab.key === "program" && programActive) ||
              (screen !== "home" &&
                !programActive &&
                tab.key !== "home" &&
                tab.key !== "program" &&
                normalizedActive === tab.key);
        
        return (
          <button
            key={tab.key}
            className={`${isActive ? "is-active" : ""}${tab.disabled ? " is-disabled" : ""}`.trim() || undefined}
            type="button"
            disabled={tab.disabled}
            aria-disabled={tab.disabled || undefined}
            aria-label={
              tab.disabled
                ? `${tab.label} — ${t("UI.lg.nav.messagesUnavailable")}`
                : tab.label
            }
            onClick={tab.disabled ? undefined : () => {
              if (tab.key === "explore" && !sectionFor("explore") && sectionFor("services")) {
                onNavigate(`/${slug}/s/services`);
              } else {
                onNavigate(tab.path);
              }
            }}
            data-testid={`nav-${tab.key}`}
          >
            <svg aria-hidden="true"><use href={`#lg-i-${tab.icon}`} /></svg>
            <b>{tab.label}</b>
          </button>
        );
      })}
    </nav>
  );
}

function HomeView({
  tenant,
  sections,
  lang,
  t,
  onOpenCategory,
  onOpenItem,
  onOpenNotices,
  announcementsUnread,
  onOpenMenu,
  onLanguage,
  navigate,
  navigateDetail,
  slug,
  onSearch,
  navState,
  onOpenHelp,
  helpTitle,
}: any) {
  const now = new Date();
  const eventDestination = datedEventDestination(sections);
  const houseProgramAvailable = Boolean(eventDestination) && systemTileVisible(tenant, "program");
  const staySection = sections.find((section: any) => section.key === "stay");
  const wifiCategory = sections
    .flatMap((section: any) => visible(section.categories))
    .find((category: any) => category.layout === "wifi");
  const hasWifi =
    !!tenant.wifiSsid ||
    !!tenant.wifiNetwork ||
    !!tenant.wifiPassword ||
    !!wifiCategory;

  const heroMedia = resolveHomeHeroMedia(
    tenant.livingGuideHeroUrl,
    sections,
  );
  const { entries: todayEntries } = selectHomeTodayEntries(sections, now);
  const visibleDanesItems = todayEntries.slice(0, 6);
  const extraSections = homeSectionLinks(sections);
  const tenantMapsUrl = resolveTenantMapsUrl(tenant, "search");
  const mapAvailable = Boolean(tenantMapsUrl);

  // Pas Danes se ob prihodu sam pomakne do konca (vrednosti iz prototipa).
  const danesTrackRef = useRef<HTMLDivElement | null>(null);
  const danesCount = visibleDanesItems.length;
  useEffect(() => nudgeTodayStrip(danesTrackRef.current), [danesCount]);

  return (
    <section className="lg2-view lg2-home-view" data-testid="screen-home">
      <div className="lg2-screen-scroll lg2-home-scroll-container" data-lg-scroll>
        <div className="lg2-hhero lg2-hhero-ambient">
          {heroMedia && (
            <img
              src={mediaImgSrc(heroMedia, HERO_IMAGE_WIDTH)}
              alt=""
              className="lg2-hhero-pic"
              style={imageStyle(heroMedia, tenant)}
              onError={(event) => {
                event.currentTarget.style.display = "none";
              }}
            />
          )}
          <div className="lg2-hhero-vg" aria-hidden="true" />
          <div className="lg2-hhero-top">
            <GuideHeaderControls tenant={tenant} lang={lang} trend onLanguage={onLanguage} onReturn={() => navigate(`/${slug}`)} />
            <button
              className="lg2-hhero-fab"
              type="button"
              onClick={onSearch}
              aria-label={t("UI.lg.search.title")}
            >
              <svg aria-hidden="true"><use href="#lg-i-srch" /></svg>
            </button>
            <button
              className="lg2-hhero-fab lg2-hhero-menu"
              type="button"
              onClick={onOpenMenu}
              aria-label={menuCopy(lang).menu}
              aria-haspopup="dialog"
              data-testid="button-home-menu"
            >
              <MenuGlyph />
            </button>
          </div>
        </div>

        <div className="lg2-hsheet">
          <div className="lg2-home-identity">
            <div>
              <p className="lg2-k3">{tenant.name}</p>
              {tenant.address && <p className="lg2-home-address">{tenant.address}</p>}
            </div>
          </div>
          <div className="lg2-home-welcome">
            <h1>{t("UI.lg.welcome.title")}</h1>
            {tenant.logoUrl && (
              <img
                className="lg2-home-logo"
                src={imgSrc(tenant.logoUrl, CARD_IMAGE_WIDTH)}
                alt=""
              />
            )}
          </div>
          {systemTileVisible(tenant, "install") && <GuestInstallCard slug={tenant.slug} lang={lang} enabled={window.location.pathname.startsWith(`/${tenant.slug}/`) && !new URLSearchParams(window.location.search).has("preview")} />}

        <div className="lg2-hqbar">
          <button
            className="lg2-q lg2-q--w"
            type="button"
            disabled={!hasWifi || (!wifiCategory && !staySection)}
            onClick={() => {
              if (wifiCategory) onOpenCategory(wifiCategory.id);
              else if (staySection) navigateDetail(`/${slug}/s/stay`);
            }}
            data-testid="button-home-wifi"
          >
            <svg aria-hidden="true"><use href="#lg-i-wifi" /></svg>
            <b>WiFi</b>
          </button>
          {houseProgramAvailable && (
            <button
              className="lg2-q lg2-q--w lg2-q--program"
              type="button"
              onClick={() => navigateDetail(`/${slug}/program`)}
              data-testid="button-home-program"
            >
              <svg aria-hidden="true"><use href="#lg-i-cal" /></svg>
              <b>{programHomeLabel(lang)}</b>
            </button>
          )}
          {systemTileVisible(tenant, "notices") && <button
            className="lg2-q"
            type="button"
            onClick={onOpenNotices}
            data-testid="button-home-announcements"
          >
            <svg aria-hidden="true"><use href="#lg-i-bell" /></svg>
            <b>{t("UI.lg.notices.title", "Obvestila")}</b>
            {announcementsUnread && <span className="lg2-qd lg2-qd--ann" data-testid="dot-announcements-unread" />}
          </button>}
          <button
            className="lg2-q"
            type="button"
            onClick={() => navigateDetail(`/${slug}/messages`)}
          >
            <svg aria-hidden="true"><use href="#lg-i-chat" /></svg>
            <b>{t("UI.lg.nav.messages", "Sporočila")}</b>
          </button>
          {/* Navaden <a> brez target="_blank": window.open je na iOS pustil
              prazen zavihek, ko je povezavo prestregla aplikacija Zemljevidi. */}
          {mapAvailable ? (
            <a className="lg2-q" href={tenantMapsUrl ?? undefined}>
              <svg aria-hidden="true"><use href="#lg-i-pin" /></svg>
              <b>{t("UI.lg.home.map")}</b>
            </a>
          ) : (
            <button className="lg2-q" type="button" disabled>
              <svg aria-hidden="true"><use href="#lg-i-pin" /></svg>
              <b>{t("UI.lg.home.map")}</b>
            </button>
          )}
        </div>

        {systemTileVisible(tenant, "weather") && <WeatherCard location={tenantWeatherLocation(tenant)} />}

        {visibleDanesItems.length > 0 && (
          <>
            <div className="lg2-hsect">
              <h3>{t("UI.lg.home.today")}</h3>
              {houseProgramAvailable ? (
                <button
                  type="button"
                  onClick={() => navigateDetail(`/${slug}/program`)}
                >
                  {t("UI.lg.home.allProgram")}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => navigateDetail(`/${slug}/s/explore`)}
                >
                  {t("UI.lg.home.more")}
                </button>
              )}
            </div>
            <div className="lg2-hcards" ref={danesTrackRef}>
              {visibleDanesItems.map((item) => (
                <button
                  key={item.id}
                  className="lg2-hcard"
                  type="button"
                  onClick={() => onOpenItem(item.categoryId, item.item.id)}
                >
                  {item.media && (
                    <img
                      src={mediaImgSrc(item.media, CARD_IMAGE_WIDTH)}
                      alt=""
                      className="pic"
                      style={imageStyle(item.media)}
                    />
                  )}
                  {!item.media && (
                    <span className="lg2-card-missing-photo" aria-label="fotografija manjka">
                      <svg aria-hidden="true"><use href="#lg-i-pin" /></svg>
                      <span>fotografija manjka</span>
                    </span>
                  )}
                  <div className="vg" aria-hidden="true" />
                  <div className="tx">
                    <em>{item.categoryLabel}</em>
                    <b>{item.item.title}</b>
                      {item.detail && <small>{item.detail}</small>}
                  </div>
                </button>
              ))}
            </div>
          </>
        )}

        {extraSections.map((section) => (
          <div className="lg2-hsect" key={section.key} data-testid={`home-section-${section.key}`}>
            <h3>{section.label}</h3>
            <button type="button" data-testid={`button-home-section-${section.key}`}
              onClick={() => navigateDetail(`/${slug}/s/${encodeURIComponent(section.key)}`)}>
              {t("UI.lg.home.more")}
            </button>
          </div>
        ))}
        {onOpenHelp && <div className="lg2-hhelp">
          <button
            type="button"
            onClick={onOpenHelp}
          >
            {helpTitle}
          </button>
        </div>}
        <div className="lg2-made">
          <img
            src={`${import.meta.env.BASE_URL}brand/smart360-znak-40.png?v=faceted-1`}
            alt=""
            aria-hidden="true"
          />
          <span>Vodnik ustvarja Smart360</span>
        </div>
      </div>
    </div>
    </section>
  );
}
