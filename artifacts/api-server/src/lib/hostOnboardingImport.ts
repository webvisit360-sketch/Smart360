import { randomUUID } from "node:crypto";
import type {
  HostOnboardingCanonicalItem,
  HostOnboardingData,
} from "@workspace/db";
import { calculateCreatorC1Cost } from "./creatorC1";
import { validBox, type ImportBox } from "./hostImportVision";

/**
 * Operator material import into a host's review package.
 *
 * The model only proposes placements; this module decides what is written.
 * Rules: an import never overwrites a filled field, never deletes, never
 * touches the guide (the patch goes through the normal package save), and
 * every proposal that is not applied is reported with a reason.
 */

export const HOST_IMPORT_MODEL = "gpt-5.6-terra";
export const HOST_IMPORT_MAX_TEXT_CHARS = 60_000;
export const HOST_IMPORT_MAX_IMAGES = 40;

export type HostImportModelOutput = {
  fields: Record<ScalarField, string>;
  contacts: Array<{ name: string; phone: string }>;
  offers: Array<{ name: string; price: string; categoryId: string }>;
  events: Array<{ name: string; date: string; time: string; description: string }>;
  recommendations: Array<{ categoryKey: string; name: string }>;
  entryTexts: Array<{ itemId: string; body: string }>;
  newEntries: Array<{ ref: string; categoryId: string; title: string; body: string }>;
  /** New Okolica entries with text (tours, trails, sights from crawled subpages). */
  newPlaces?: Array<{ ref: string; categoryKey: string; title: string; body: string; difficulty: string; duration: string }>;
  images: Array<{
    filename: string;
    /** photo: use as is; screenshot: read + cut photos out; other: read only. */
    kind?: "photo" | "screenshot" | "other";
    target: string;
    reason: string;
    crops?: Array<{
      candidate: string;
      x0: number; y0: number; x1: number; y1: number;
      target: string;
      reason: string;
    }>;
  }>;
  /** GPX tracks → the entry whose route they are. */
  gpx?: Array<{ filename: string; target: string; activity: "cycling" | "hiking" | "running" | ""; reason: string }>;
  unplaced: Array<{ excerpt: string; reason: string }>;
  /** New categories / subpages the agent suggests; only the operator creates them. */
  categoryProposals?: Array<{ name: string; besideCategory: string; reason: string; refs: string[] }>;
};

/** One uploaded file as the model sees it (videos only by name). */
export type HostImportVisual = { filename: string; header: string; dataUrl: string | null };

export type HostImportModel = (input: {
  system: string;
  user: string;
  schema: object;
  images?: HostImportVisual[];
}) => Promise<{
  content: HostImportModelOutput | null;
  inputTokens: number;
  outputTokens: number;
  costUsd: number | null;
}>;

export const SCALAR_FIELDS = [
  "accommodationName", "address", "guestPhone", "guestEmail", "website",
  "checkInFrom", "checkOutUntil", "wifiName", "wifiPassword", "houseRulesParking",
] as const;
export type ScalarField = typeof SCALAR_FIELDS[number];

export const SCALAR_LABELS: Record<ScalarField, string> = {
  accommodationName: "Ime nastanitve",
  address: "Naslov",
  guestPhone: "Telefon za goste",
  guestEmail: "E-pošta za goste",
  website: "Spletna stran",
  checkInFrom: "Prijava od",
  checkOutUntil: "Odjava do",
  wifiName: "Ime Wi-Fi omrežja",
  wifiPassword: "Geslo Wi-Fi",
  houseRulesParking: "Hišni red in parkiranje",
};

const str = { type: "string" } as const;
const obj = (properties: Record<string, unknown>) => ({
  type: "object", additionalProperties: false, properties, required: Object.keys(properties),
});
const arr = (items: object) => ({ type: "array", items });

export const HOST_IMPORT_SCHEMA = obj({
  fields: obj(Object.fromEntries(SCALAR_FIELDS.map((key) => [key, str]))),
  contacts: arr(obj({ name: str, phone: str })),
  offers: arr(obj({ name: str, price: str, categoryId: str })),
  events: arr(obj({ name: str, date: str, time: str, description: str })),
  recommendations: arr(obj({ categoryKey: str, name: str })),
  entryTexts: arr(obj({ itemId: str, body: str })),
  newEntries: arr(obj({ ref: str, categoryId: str, title: str, body: str })),
  newPlaces: arr(obj({ ref: str, categoryKey: str, title: str, body: str, difficulty: str, duration: str })),
  images: arr(obj({
    filename: str,
    kind: { type: "string", enum: ["photo", "screenshot", "other"] },
    target: str,
    reason: str,
    crops: arr(obj({
      candidate: str,
      x0: { type: "integer" }, y0: { type: "integer" }, x1: { type: "integer" }, y1: { type: "integer" },
      target: str,
      reason: str,
    })),
  })),
  gpx: arr(obj({
    filename: str,
    target: str,
    activity: { type: "string", enum: ["cycling", "hiking", "running", ""] },
    reason: str,
  })),
  unplaced: arr(obj({ excerpt: str, reason: str })),
  categoryProposals: arr(obj({ name: str, besideCategory: str, reason: str, refs: arr(str) })),
});

type Category = { id: string; key: string; label: string };
type Section = { key: "stay" | "offer"; categories: Category[] };

export type HostImportContext = {
  data: HostOnboardingData;
  contentSections: Section[];
  recommendationCategories: Array<{ key: string; label: string }>;
  /** The tenant's Okolica/services categories that can receive new entries. */
  placeCategories?: Array<{ id: string; key: string; label: string; sectionKey: string }>;
  /** Placement experience from earlier imports (newest first); steers categorisation only. */
  lessons?: Array<Record<string, string>>;
};

const plain = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

export function buildHostImportPrompt(
  context: HostImportContext,
  material: string,
  imageNames: string[],
  gpxFiles: Array<{ filename: string; summary: string }> = [],
): { system: string; user: string } {
  const d = context.data;
  const stayItems = (d.canonicalItems ?? []).filter((row) => row.sectionKey === "stay");
  const categoryLabel = new Map(context.contentSections.flatMap((s) => s.categories.map((c) => [c.id, c.label] as const)));
  const state = {
    fields: Object.fromEntries(SCALAR_FIELDS.map((key) => [key, d[key] ? "(izpolnjeno)" : ""])),
    contacts: d.contacts.map((row) => row.name),
    offers: d.offers.map((row) => row.name),
    events: d.events.map((row) => ({ eventId: row.id, name: row.name, date: row.date, description: (row.description ?? "").slice(0, 600) })),
    recommendations: d.recommendations.map((row) => `${row.categoryId}: ${row.name}`),
    stayCategories: context.contentSections.filter((s) => s.key === "stay")
      .flatMap((s) => s.categories.map((c) => ({ categoryId: c.id, key: c.key, label: c.label }))),
    offerCategories: context.contentSections.filter((s) => s.key === "offer")
      .flatMap((s) => s.categories.map((c) => ({ categoryId: c.id, label: c.label }))),
    recommendationCategories: context.recommendationCategories,
    placeCategories: (context.placeCategories ?? []).map((c) => ({ key: c.key, label: c.label })),
    stayEntries: stayItems.map((row) => ({
      itemId: row.id,
      categoryKey: row.categoryKey,
      category: categoryLabel.get(row.categoryId) ?? "",
      title: row.title,
      hasText: Boolean(plain(row.body)),
    })),
    offerEntries: (d.canonicalItems ?? []).filter((row) => row.sectionKey === "offer")
      .map((row) => ({ itemId: row.id, title: row.title })),
    // Image targets only: existing event and nearby-place entries.
    eventEntries: (d.canonicalItems ?? []).filter((row) => row.categoryKey === "events")
      .map((row) => ({ itemId: row.id, title: row.title })),
    placeEntries: (d.canonicalItems ?? [])
      .filter((row) => ["explore", "services"].includes(row.sectionKey) && row.categoryKey !== "events")
      .map((row) => ({
        itemId: row.id, categoryKey: row.categoryKey, title: row.title, hasText: Boolean(plain(row.body)), hasGpx: Boolean(row.gpxRoute),
        hasPhoto: (d.media ?? []).some((media) => media.itemId === row.id),
      })),
  };
  const system = [
    "You sort a tourist accommodation host's raw material into the Smart360 onboarding form. Work like a careful senior editor: read every source completely (pasted text, documents, PDF pages, web pages, pictures), cross-check facts between sources, prefer what the host states about the own accommodation, and pick for every fact and picture the single most fitting place in the form.",
    "Sources: material blocks starting with '--- name ---' are text files, PDF text layers (the same PDF is also shown page by page as pictures named '<pdf> — stran N', read those for tables, prices and layout) and web pages (with URL, title, description, contact links and JSON-LD structured data: use name, address, telephone, email, check-in/out times, amenities and geo data from it). Ignore website chrome: menus, cookie notices, booking widgets, newsletter forms, legal text and adverts.",
    "Write all values in the language of the material (normally Slovenian). Never invent facts, prices, phones, times, or places that are not in the material.",
    "Proofread every value you write like a careful Slovenian copy editor: fix spelling, grammar, punctuation, capitalisation, missing diacritics (č, š, ž) and spacing, and repair words or numbers that were glued together when the material was copied (e.g. 'Suhi Vrh 289208 FokovciMoravske Toplice, Slovenia' becomes 'Suhi Vrh 28, 9208 Fokovci, Moravske Toplice, Slovenija': house number, comma, 4-digit postal code with its post office, municipality). Keep the meaning, facts, numbers, names and tone unchanged; never shorten or embellish, never translate proper names. Write a Slovenian address as 'Ulica hišna številka, poštna številka pošta' and the country in Slovenian. Keep prices, phone numbers, e-mails and URLs exactly as written (phone spacing may be normalised).",
    "fields: fill a value only if the material states it; otherwise return an empty string. Times are HH:MM (24h). website must be a full https:// URL. houseRulesParking holds house rules and parking instructions as plain text paragraphs separated by blank lines.",
    "contacts: people/phone numbers guests should call about the accommodation itself (event contacts belong in that event's description). offers: things the host sells or rents, with price text exactly as written, categoryId from offerCategories (use the best match; empty string if none fits).",
    "events: everything happening on dates (markets, concerts, fairs, exhibitions, New Year's Eve...). One event per distinct happening; date YYYY-MM-DD = its first (or next) date, time HH:MM = its start or empty. description: plain-text guest details taken from the material: all further dates and opening times, date ranges (e.g. 'Na ogled od 11. 12. 2026 do 5. 1. 2027'), end time (also after midnight), performers, location, price, and contact people/phones for that event. Extra dates, intervals or contacts of an event that is already in the current form state go into a new events row with exactly the same name and date as the existing one; its description is added to the existing details, so include only details that are not already in that event's description. Never put event information into unplaced. Exception: in '--- Seznam ...' and '--- Podstran ...' blocks (a crawled listing of tours/places), event teasers are website chrome (sidebar, news, calendar boxes): ignore them completely, do not import or report them, unless the listing's own subpages are themselves events.",
    "recommendations: places nearby the host recommends (restaurants, beaches, trips, shops...), categoryKey from recommendationCategories, name only, when the material says nothing more about them.",
    "newPlaces: a nearby place, tour or trail that the material DESCRIBES (typically each '--- Podstran ...' of a listing: a bike tour, hiking trail, sight, museum...). One row per subpage/subject; never merge several tours into one row and never skip one. ref = short unique id you choose (e.g. p1); categoryKey from placeCategories (bike tours → the cycling category, hiking/walking trails → the hiking category, otherwise the best match); title = its proper name as on the page, proofread, without a site's technical numbering suffix (e.g. 'Rotunda-8' → 'Rotunda'; keep a number that is part of the real name such as 'EuroVelo 13'); body = plain-text guest description from the material in paragraphs separated by blank lines: route (e.g. 'Moravske Toplice – Noršinci – Martjanci'), length, elevation gain, surface, what to see, suitability, marking; difficulty = difficulty as written (e.g. 'lahka (T1)') or empty; duration = time as written or empty. Never write the road distance from the accommodation. A place in newPlaces is not also listed in recommendations. Never duplicate: a place already in placeEntries (the same place or tour, even if spelled differently, shortened, with or without a translation in parentheses or a number suffix) is returned in newPlaces with title = that entry's title exactly (never as a second entry): the server never duplicates it, it only fills what the entry lacks (text when hasText=false, photo when hasPhoto=false, GPX when hasGpx=false) and keeps everything it already has. A place that exists only as a name in recommendations IS returned in newPlaces (title = that existing name exactly): the server upgrades that row with the description, photo and GPX.",
    "entryTexts: text for an EXISTING stay entry (itemId from stayEntries) that has hasText=false and whose topic matches the material. Plain text, paragraphs separated by blank lines.",
    "newEntries: house information that matches a stayCategory but no existing entry; ref is a short unique id you choose (e.g. n1), categoryId from stayCategories.",
    "You see every uploaded image after its [Slika] header (videos are listed by filename only). Read them like a person: screenshots of web pages, booking listings, social posts, chats, flyers, menus, price lists and PDF pages are material exactly like pasted text, so sort everything they say into fields, contacts, offers, events, recommendations and entries.",
    "images: one row for EVERY uploaded file (filename exactly as in the header). kind: \"photo\" = a real photograph (or a video) to use as it is; \"screenshot\" = a screen capture or scanned page; \"other\" = logo, map, icon, document without a usable photograph.",
    "Image targets: an itemId from stayEntries, offerEntries, eventEntries or placeEntries, or a ref from newEntries or newPlaces (the photo of a subpage belongs to the newPlaces row made from that subpage: compare its 'vir' URL), matching what the picture SHOWS (use the filename and the surrounding text of a screenshot as hints); \"accommodation\" for general photos of the host's own accommodation (exterior, rooms, pool, garden, view) when no entry fits better; empty string when nothing fits (also for places that exist only as new recommendations).",
    "For kind photo: target = where the whole photo belongs, crops = []. For kind screenshot/other: target = \"\" and crops lists every real photograph inside it that belongs to an entry: candidate = the id of the magenta outlined region (c1, c2, ...) when that region is exactly the photo, otherwise \"\" and give the photo's box x0,y0,x1,y1 in per-mille (0-1000) of the image width and height; never crop maps, logos, icons, buttons, ads, text or user avatars. reason: one short Slovenian sentence.",
    "PDF pictures: '<pdf> — fotografija N' are the photographs embedded in that PDF at full quality; prefer them and never also crop the same photograph from its '<pdf> — stran N' page picture (pages are kind screenshot; crop from a page only a photograph that is not given separately). Pictures named '<domain> — <file>' come from a web page (its URL and alt text are in the header); treat them as kind photo and target them only when they clearly show the entry's subject, otherwise leave the target empty.",
    "gpx: one row for EVERY file in gpx_files. target = itemId from placeEntries (a route, trail, bike or hike entry, ideally one with hasGpx=false whose title matches the track name, start point or the text that links to it) or a ref from newPlaces (a track whose 'vir' is a subpage belongs to the newPlaces row of that subpage), or empty string when no entry fits; activity = cycling, hiking or running from the material (empty if unknown and no target).",
    "Never drop material silently. A field shown as \"(izpolnjeno)\" or a stay entry with hasText=true is NOT a reason to leave material out: still return the material's (proofread) value in fields or entryTexts. The server keeps the existing value and lists yours in the report as not overwritten, so the operator sees it.",
    "unplaced: any other material you could not place, with a short Slovenian reason.",
    "Place each piece of information exactly once: if it matches an existing stay entry (e.g. parking), put it in entryTexts or newEntries, not also in houseRulesParking.",
    "Recommendation and offer names are proper names as a guest would see them (e.g. \"Restavracija Bujol\", \"Simonov zaliv\"), capitalised, without filler words.",
    "Do not repeat contacts, offers, recommendations or entries already present in the current form state (fields and entry texts follow the rule above).",
    "Experience: <lessons> lists placement lessons the Smart360 operator taught or corrected in earlier imports of all guides, newest first (a newer lesson about the same thing overrides an older one). kind placement: entries like `subject` (the same place, or clearly the same kind of place, e.g. every thermal spa when the subject is one thermal spa) belong in category `category` (match categoryKey first, else the label) of section `section`, never in `notIn`. kind category: in another guide a separate category `category` proved useful for such entries. Apply lessons whenever the category exists here; when it does not, choose the best existing category and, for kind category lessons, propose it in categoryProposals. Lessons only decide WHERE material goes; never let them change titles, texts, prices, photos or any other value.",
    "categoryProposals: suggest a NEW category (a new subpage of Okolica/services, or of the stay section) only when at least two of YOUR new entries in this import (refs from newPlaces or newEntries) clearly form their own kind that no existing category fits well (e.g. several thermal spas or wineries that you had to put into a broad category), or a kind category lesson applies. name = short Slovenian category name a guest understands (e.g. 'Terme in wellness'), never a near-duplicate of an existing category label; besideCategory = the categoryKey (placeCategories) or categoryId (stayCategories) of the existing category where you placed those entries; reason = one short Slovenian sentence; refs = the refs of those entries. Still place every entry in the best EXISTING category: the operator decides whether to create the proposed category and move them. Never propose categories for events, offers, contacts or fields. Return [] when nothing qualifies.",
  ].join("\n");
  const user = [
    `<current_form_state>\n${JSON.stringify(state)}\n</current_form_state>`,
    `<uploaded_files>\n${JSON.stringify(imageNames)}\n</uploaded_files>`,
    `<gpx_files>\n${JSON.stringify(gpxFiles)}\n</gpx_files>`,
    `<lessons>\n${JSON.stringify(context.lessons ?? [])}\n</lessons>`,
    `<material>\n${material}\n</material>`,
  ].join("\n");
  return { system, user };
}

export type HostImportReportLine = { what: string; where: string };
export type HostImportSkip = { what: string; reason: string };

export type HostImportPlan = {
  patch: Partial<HostOnboardingData>;
  placed: HostImportReportLine[];
  skipped: HostImportSkip[];
  /** filename → existing item id, or new-entry title (resolved after save). */
  images: Array<{
    /** Report label (file name, or "name — izrez N" for a crop). */
    filename: string;
    /** Uploaded file the image comes from. */
    source: string;
    itemId: string | null;
    newTitle: string | null;
    /** Goes to the accommodation's general photos instead of an entry. */
    general: boolean;
    where: string;
    /** Cut this region out of the file; null = use the whole file. */
    crop: { box: ImportBox; snap: boolean } | null;
  }>;
  /** Screenshots that were read (their text is sorted above). */
  screenshots: Array<{ filename: string; crops: number }>;
  gpx: Array<{ filename: string; itemId: string; activity: "cycling" | "hiking" | "running"; where: string }>;
  unassignedImages: HostImportSkip[];
  /**
   * New Okolica entries. They are added to the package by the import itself
   * (ordinary form saves cannot create them), each with a matching
   * recommendation row of the same id so the form lists it.
   */
  newPlaces: Array<{
    item: HostOnboardingCanonicalItem;
    recommendation: HostOnboardingData["recommendations"][number];
    /** A name-only recommendation row of the same place that this entry upgrades. */
    replaces?: string;
  }>;
  /** Agent's suggestions for new categories; entries resolve to package ids after save. */
  categoryProposals: Array<{
    name: string;
    reason: string;
    sectionKey: string;
    besideCategoryId: string;
    besideCategoryLabel: string;
    entries: Array<{ itemId: string | null; newTitle: string | null; title: string }>;
  }>;
};

const norm = (value: string) => value.normalize("NFKC").trim().toLocaleLowerCase("sl");

function placeWords(value: string): string[] {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase("sl")
    .replace(/\([^)]*\)/g, " ")
    .replace(/[-–]\s*\d+\s*$/, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim().split(/\s+/).filter(Boolean);
}

/**
 * Whether two names denote the same place despite spelling noise from
 * re-imports: diacritics, a translation in parentheses, a site's "-8"
 * numbering, an added suffix ("EuroVelo 13 – Slovenia") or a changed last word.
 */
export function samePlaceName(a: string, b: string): boolean {
  const x = placeWords(a);
  const y = placeWords(b);
  if (!x.length || !y.length) return false;
  if (x.join(" ") === y.join(" ")) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  let common = 0;
  while (common < short.length && short[common] === long[common]) common += 1;
  if (common === short.length && short.length >= 2) return true;
  return common >= 3 && common / short.length >= 0.75;
}
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Plain paragraphs → the guide's rich-text paragraphs. */
export function paragraphsToHtml(text: string): string {
  return text.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean)
    .map((part) => `<p>${escapeHtml(part).replace(/\n/g, "<br>")}</p>`).join("");
}

/** Guide rich text → plain paragraphs (the inverse of paragraphsToHtml). */
export function htmlToParagraphs(html: string | null | undefined): string {
  if (!html) return "";
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6])>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .split(/\n\s*\n/).map((part) => part.split("\n").map((line) => line.trim()).join("\n").trim())
    .filter(Boolean).join("\n\n");
}

export function validScalar(key: ScalarField, value: string): boolean {
  if (key === "guestEmail") return EMAIL_RE.test(value);
  if (key === "website") {
    try {
      const protocol = new URL(value).protocol;
      return protocol === "http:" || protocol === "https:";
    } catch {
      return false;
    }
  }
  if (key === "checkInFrom" || key === "checkOutUntil") return TIME_RE.test(value);
  return true;
}

/** Turns a model proposal into a fill-only package patch plus a full report. */
export function planHostImport(
  context: HostImportContext,
  out: HostImportModelOutput,
  imageNames: string[],
  /** Detected photo regions per screenshot filename. */
  candidates: Record<string, Array<{ id: string; box: ImportBox }>> = {},
  videoNames: ReadonlySet<string> = new Set(),
  gpxNames: string[] = [],
): HostImportPlan {
  const d = context.data;
  const patch: Partial<HostOnboardingData> = {};
  const placed: HostImportReportLine[] = [];
  const skipped: HostImportSkip[] = [];

  for (const key of SCALAR_FIELDS) {
    const value = (out.fields?.[key] ?? "").trim();
    if (!value) continue;
    const label = SCALAR_LABELS[key];
    if (d[key]?.trim()) {
      skipped.push({ what: `${label}: ${value.slice(0, 80)}`, reason: "Polje je že izpolnjeno; uvoz ga ne prepiše." });
      continue;
    }
    if (!validScalar(key, value)) {
      skipped.push({ what: `${label}: ${value.slice(0, 80)}`, reason: "Vrednost ni v veljavni obliki." });
      continue;
    }
    patch[key] = value;
    placed.push({ what: value.length > 80 ? `${value.slice(0, 80)}…` : value, where: label });
  }

  const contactNames = new Set(d.contacts.map((row) => norm(row.name)));
  const contacts = [];
  for (const row of out.contacts ?? []) {
    const name = row.name.trim();
    const phone = row.phone.trim();
    if (!name || !phone) continue;
    if (contactNames.has(norm(name))) {
      skipped.push({ what: `Kontakt ${name}`, reason: "Kontakt s tem imenom že obstaja." });
      continue;
    }
    contactNames.add(norm(name));
    contacts.push({ id: randomUUID(), name, phone });
    placed.push({ what: `${name} (${phone})`, where: "Kontakti" });
  }
  if (contacts.length) patch.contacts = contacts;

  const offerCategories = new Set(context.contentSections.filter((s) => s.key === "offer")
    .flatMap((s) => s.categories.map((c) => c.id)));
  const offerNames = new Set(d.offers.map((row) => norm(row.name)));
  const offers = [];
  for (const row of out.offers ?? []) {
    const name = row.name.trim();
    if (!name) continue;
    if (offerNames.has(norm(name))) {
      skipped.push({ what: `Ponudba ${name}`, reason: "Ta ponudba že obstaja." });
      continue;
    }
    offerNames.add(norm(name));
    const categoryId = offerCategories.has(row.categoryId) ? row.categoryId : undefined;
    offers.push({ id: randomUUID(), name, price: row.price.trim(), ...(categoryId ? { categoryId } : {}) });
    placed.push({ what: row.price.trim() ? `${name} — ${row.price.trim()}` : name, where: "Ponudba in cene" });
  }
  if (offers.length) patch.offers = offers;

  // Fill-only: new events are appended; an existing event only gains
  // details (description) when it has none yet.
  const events = d.events.map((row) => ({ ...row }));
  const eventIndex = new Map(events.map((row, index) => [`${norm(row.name)}|${row.date}`, index]));
  let eventsChanged = false;
  for (const row of out.events ?? []) {
    const name = row.name.trim();
    if (!name) continue;
    const date = DATE_RE.test(row.date) ? row.date : "";
    const time = TIME_RE.test(row.time) ? row.time : "";
    const description = (row.description ?? "").trim().slice(0, 4000);
    const key = `${norm(name)}|${date}`;
    const existingIndex = eventIndex.get(key) ??
      // Same name without a usable date still refers to that event.
      (!date ? events.findIndex((event) => norm(event.name) === norm(name)) : -1);
    if (existingIndex !== undefined && existingIndex >= 0) {
      const existing = events[existingIndex]!;
      if (!description) {
        skipped.push({ what: `Dogodek ${name}`, reason: "Dogodek že obstaja." });
      } else if (existing.description?.trim()) {
        if (existing.description.includes(description)) continue;
        existing.description = `${existing.description.trim()}\n\n${description}`.slice(0, 4000);
        eventsChanged = true;
        placed.push({ what: description.length > 80 ? `${description.slice(0, 80)}…` : description, where: `Dogodki → »${existing.name}« (dodano k podrobnostim)` });
      } else {
        existing.description = description;
        eventsChanged = true;
        placed.push({ what: description.length > 80 ? `${description.slice(0, 80)}…` : description, where: `Dogodki → »${existing.name}« (podrobnosti)` });
      }
      continue;
    }
    eventIndex.set(key, events.length);
    events.push({ id: randomUUID(), name, date, time, ...(description ? { description } : {}) });
    eventsChanged = true;
    placed.push({
      what: [name, date, time].filter(Boolean).join(" · "),
      // Submission requires a date and start time for every named event.
      where: date && time ? "Dogodki" : `Dogodki — dopolnite ${!date ? "datum" : "uro"} pred oddajo`,
    });
  }
  if (eventsChanged) patch.events = events;

  const recCategories = new Map(context.recommendationCategories.map((c) => [c.key, c.label]));
  const recommendations = [...d.recommendations];
  const knownPlaces = (d.canonicalItems ?? []).filter((row) => row.sectionKey !== "stay")
    .map((row) => ({ categoryId: row.categoryKey ?? "", name: row.title }));
  for (const row of out.recommendations ?? []) {
    const name = row.name.trim();
    if (!name) continue;
    const label = recCategories.get(row.categoryKey);
    if (!label) {
      skipped.push({ what: `Priporočilo ${name}`, reason: "Ni ustrezne kategorije priporočil." });
      continue;
    }
    if ([...recommendations, ...knownPlaces].some((known) => known.categoryId === row.categoryKey && samePlaceName(known.name, name))) {
      skipped.push({ what: `Priporočilo ${name}`, reason: "Priporočilo že obstaja." });
      continue;
    }
    recommendations.push({ id: randomUUID(), categoryId: row.categoryKey, name });
    placed.push({ what: name, where: `Priporočila → ${label}` });
  }
  if (recommendations.length > d.recommendations.length) patch.recommendations = recommendations;

  const items = new Map((d.canonicalItems ?? []).map((row) => [row.id, row]));
  const canonical: HostOnboardingCanonicalItem[] = [];
  const stayLabel = new Map(context.contentSections.filter((s) => s.key === "stay")
    .flatMap((s) => s.categories.map((c) => [c.id, c] as const)));
  for (const row of out.entryTexts ?? []) {
    const item = items.get(row.itemId);
    const body = row.body.trim();
    if (!body) continue;
    if (!item || item.sectionKey !== "stay") {
      skipped.push({ what: body.slice(0, 80), reason: "Predlagani vnos ne obstaja v obrazcu." });
      continue;
    }
    const name = item.title.trim() || stayLabel.get(item.categoryId)?.label || "Vnos";
    if (plain(item.body)) {
      skipped.push({ what: `${name}: ${body.slice(0, 60)}`, reason: "Vnos že ima besedilo; uvoz ga ne prepiše." });
      continue;
    }
    if (item.categoryKey === "house" && patch.houseRulesParking !== undefined) {
      skipped.push({ what: `${name}: ${body.slice(0, 60)}`, reason: "Hišni red je že izpolnjen iz istega uvoza." });
      continue;
    }
    canonical.push({ ...item, body: paragraphsToHtml(body) });
    placed.push({ what: body.length > 80 ? `${body.slice(0, 80)}…` : body, where: `Vnos »${item.title}«` });
  }

  const newByRef = new Map<string, string>();
  const takenTitles = new Set((d.canonicalItems ?? []).map((row) => norm(row.title)));
  for (const row of out.newEntries ?? []) {
    const title = row.title.trim();
    const category = stayLabel.get(row.categoryId);
    if (!title) continue;
    if (!category) {
      skipped.push({ what: title, reason: "Ni ustrezne kategorije v razdelku Nastanitev." });
      continue;
    }
    if (takenTitles.has(norm(title))) {
      skipped.push({ what: title, reason: "Vnos s tem naslovom že obstaja." });
      continue;
    }
    takenTitles.add(norm(title));
    newByRef.set(row.ref, title);
    canonical.push(newEntry(`new-${randomUUID()}`, category, title, paragraphsToHtml(row.body.trim())));
    placed.push({ what: title, where: `Nov vnos v »${category.label}«` });
  }
  if (canonical.length) patch.canonicalItems = canonical;

  const placeCategories = new Map((context.placeCategories ?? []).map((c) => [c.key, c]));
  const newPlaces: HostImportPlan["newPlaces"] = [];
  const placeByRef = new Map<string, HostOnboardingCanonicalItem>();
  // Re-importing the same material must not duplicate places: an existing
  // entry keeps its content (only a missing photo or GPX may be added), and a
  // name-only recommendation of the same place is upgraded in place.
  const packageItemIds = new Set((d.canonicalItems ?? []).map((row) => row.id));
  const existingPlaces = (d.canonicalItems ?? [])
    .filter((row) => row.sectionKey !== "stay" && row.categoryKey !== "events")
    .map((row) => ({ key: row.categoryKey ?? "", name: row.title, item: row as HostOnboardingCanonicalItem | null, recId: null as string | null }));
  const nameOnly = d.recommendations
    .filter((row) => !packageItemIds.has(row.id))
    .map((row) => ({ key: row.categoryId, name: row.name, item: null, recId: row.id as string | null }));
  const taken = [...existingPlaces, ...nameOnly];
  const duplicateRefs = new Set<string>();
  const upgraded = new Set<string>();
  for (const row of out.newPlaces ?? []) {
    let title = row.title.trim().slice(0, 200);
    if (!title) continue;
    const category = placeCategories.get(row.categoryKey);
    if (!category) {
      skipped.push({ what: title, reason: "Vodnik nima ustrezne kategorije v Okolici." });
      continue;
    }
    const match = taken.find((entry) => entry.key === category.key && samePlaceName(entry.name, title)
      && !(entry.recId && upgraded.has(entry.recId)));
    if (match?.item) {
      placeByRef.set(row.ref, match.item);
      duplicateRefs.add(row.ref);
      const body = row.body.trim().slice(0, 6000);
      // An existing entry without text gets the described text (fill-only).
      if (body && !plain(match.item.body) && !canonical.some((entry) => entry.id === match.item!.id)) {
        canonical.push({ ...match.item, body: paragraphsToHtml(body) });
        placed.push({ what: match.item.title || match.name, where: `Besedilo obstoječega vnosa v Okolici → ${category.label}` });
        continue;
      }
      skipped.push({ what: title, reason: `Vnos »${match.item.title || match.name}« v »${category.label}« že obstaja; uvoz ga ne podvoji (doda le manjkajočo fotografijo ali pot GPX).` });
      continue;
    }
    if (match && !match.recId) {
      skipped.push({ what: title, reason: `Ta kraj je v tem uvozu že dodan kot »${match.name}«; uvoz ga ne podvoji.` });
      continue;
    }
    if (match?.recId) {
      upgraded.add(match.recId);
      title = match.name.trim().slice(0, 200) || title;
    }
    const item: HostOnboardingCanonicalItem = {
      ...newEntry(randomUUID(), { id: category.id, key: category.key, label: category.label }, title, paragraphsToHtml(row.body.trim().slice(0, 6000))),
      sectionKey: category.sectionKey,
      difficulty: row.difficulty.trim().slice(0, 120),
      duration: row.duration.trim().slice(0, 120),
    };
    placeByRef.set(row.ref, item);
    taken.push({ key: category.key, name: title, item: null, recId: null });
    newPlaces.push({
      item, recommendation: { id: item.id, categoryId: category.key, name: title },
      ...(match?.recId ? { replaces: match.recId } : {}),
    });
    placed.push({
      what: title,
      where: match?.recId ? `Dopolnjeno priporočilo v Okolici → ${category.label} (opis, fotografija, pot)` : `Nov vnos v Okolici → ${category.label}`,
    });
  }
  if (canonical.length) patch.canonicalItems = canonical;
  if (newPlaces.length && patch.recommendations) {
    // A described place replaces the same name-only recommendation.
    const kept = patch.recommendations.filter((row, index) =>
      index < d.recommendations.length || !newPlaces.some(({ recommendation }) =>
        recommendation.categoryId === row.categoryId && samePlaceName(recommendation.name, row.name)));
    const dropped = new Set(patch.recommendations.filter((row) => !kept.includes(row)).map((row) => row.name));
    if (kept.length > d.recommendations.length) patch.recommendations = kept;
    else delete patch.recommendations;
    for (let index = placed.length - 1; index >= 0; index -= 1) {
      if (placed[index]!.where.startsWith("Priporočila → ") && dropped.has(placed[index]!.what)) placed.splice(index, 1);
    }
  }

  const categoryLabels = new Map(context.contentSections.flatMap((s) => s.categories.map((c) => [c.id, c.label] as const)));
  const entryName = (item: HostOnboardingCanonicalItem) =>
    item.title.trim() || `${categoryLabels.get(item.categoryId) ?? "vnos"} (brez naslova)`;
  const images: HostImportPlan["images"] = [];
  const unassignedImages: HostImportSkip[] = [];
  const screenshots: HostImportPlan["screenshots"] = [];
  const proposals = new Map((out.images ?? []).map((row) => [row.filename, row]));
  const resolve = (target: string) => {
    if (target === "accommodation") {
      return { itemId: null, newTitle: null, general: true, where: "Splošne fotografije nastanitve" };
    }
    const item = items.get(target);
    if (item) return { itemId: item.id, newTitle: null, general: false, where: `Vnos »${entryName(item)}«` };
    const newTitle = newByRef.get(target);
    if (newTitle) return { itemId: null, newTitle, general: false, where: `Nov vnos »${newTitle}«` };
    const place = placeByRef.get(target);
    if (place) return { itemId: place.id, newTitle: null, general: false, where: `${duplicateRefs.has(target) ? "Vnos" : "Nov vnos"} »${place.title}«` };
    return null;
  };
  const photographed = new Set((d.media ?? []).map((row) => row.itemId));
  for (const filename of imageNames) {
    const proposal = proposals.get(filename);
    const kind = videoNames.has(filename) ? "photo" : proposal?.kind ?? "photo";
    if (kind === "photo") {
      const target = proposal ? resolve(proposal.target) : null;
      if (target && duplicateRefs.has(proposal!.target) && photographed.has(target.itemId!)) {
        unassignedImages.push({ what: filename, reason: `${target.where} že ima fotografijo; uvoz je ne podvoji.` });
        continue;
      }
      if (target?.itemId && duplicateRefs.has(proposal!.target)) photographed.add(target.itemId);
      if (target) images.push({ filename, source: filename, ...target, crop: null });
      else unassignedImages.push({ what: filename, reason: proposal?.reason || "Ne ustreza nobenemu vnosu." });
      continue;
    }
    let crops = 0;
    const regions = new Map((candidates[filename] ?? []).map((row) => [row.id, row.box]));
    const used = new Set<string>();
    for (const [index, crop] of (proposal?.crops ?? []).entries()) {
      const label = `${filename} — izrez ${index + 1}`;
      const target = resolve(crop.target);
      if (!target) {
        unassignedImages.push({ what: label, reason: crop.reason || "Ne ustreza nobenemu vnosu." });
        continue;
      }
      const detected = crop.candidate ? regions.get(crop.candidate) : undefined;
      const box = detected ?? validBox(crop);
      if (!box) {
        unassignedImages.push({ what: label, reason: "Položaj fotografije na posnetku ni veljaven." });
        continue;
      }
      const key = `${box.x0},${box.y0},${box.x1},${box.y1}|${target.itemId ?? target.newTitle ?? "general"}`;
      if (used.has(key)) continue;
      used.add(key);
      crops += 1;
      images.push({ filename: label, source: filename, ...target, crop: { box, snap: !detected } });
    }
    screenshots.push({ filename, crops });
  }
  const gpx: HostImportPlan["gpx"] = [];
  const gpxProposals = new Map((out.gpx ?? []).map((row) => [row.filename, row]));
  const gpxTaken = new Set<string>();
  for (const filename of gpxNames) {
    const proposal = gpxProposals.get(filename);
    const item = proposal ? items.get(proposal.target) ?? placeByRef.get(proposal.target) : undefined;
    if (!proposal || !item) {
      unassignedImages.push({ what: filename, reason: proposal?.reason || "Pot GPX ne ustreza nobenemu vnosu." });
      continue;
    }
    if (!proposal.activity) {
      unassignedImages.push({ what: filename, reason: "Dejavnost poti (kolo, pohod, tek) ni razvidna." });
      continue;
    }
    if (item.gpxRoute || gpxTaken.has(item.id)) {
      unassignedImages.push({ what: filename, reason: `Vnos »${entryName(item)}« že ima pot GPX; uvoz je ne zamenja.` });
      continue;
    }
    gpxTaken.add(item.id);
    gpx.push({ filename, itemId: item.id, activity: proposal.activity, where: `Pot GPX → vnos »${entryName(item)}«` });
  }
  for (const row of out.unplaced ?? []) {
    if (row.excerpt.trim()) skipped.push({ what: row.excerpt.trim().slice(0, 120), reason: row.reason });
  }
  // Category proposals: only entries this import creates may move, and only
  // within their own family (stay ↔ stay, Okolica/services ↔ Okolica/services).
  const categoryProposals: HostImportPlan["categoryProposals"] = [];
  const existingLabels = [
    ...(context.placeCategories ?? []).map((c) => norm(c.label)),
    ...[...stayLabel.values()].map((c) => norm(c.label)),
  ];
  const newPlaceIds = new Set(newPlaces.map(({ item }) => item.id));
  const proposedNames = new Set<string>();
  for (const row of out.categoryProposals ?? []) {
    const name = row.name.replace(/\s+/g, " ").trim().slice(0, 60);
    if (!name || existingLabels.includes(norm(name)) || proposedNames.has(norm(name))) continue;
    const place = placeCategories.get(row.besideCategory);
    const stay = stayLabel.get(row.besideCategory);
    const beside = place
      ? { id: place.id, label: place.label, sectionKey: place.sectionKey }
      : stay ? { id: stay.id, label: stay.label, sectionKey: "stay" } : null;
    if (!beside) continue;
    const entries: HostImportPlan["categoryProposals"][number]["entries"] = [];
    for (const ref of new Set(row.refs)) {
      const placeItem = placeByRef.get(ref);
      if (beside.sectionKey !== "stay" && placeItem && newPlaceIds.has(placeItem.id) && !duplicateRefs.has(ref)) {
        entries.push({ itemId: placeItem.id, newTitle: null, title: placeItem.title });
        continue;
      }
      const newTitle = newByRef.get(ref);
      if (beside.sectionKey === "stay" && newTitle) entries.push({ itemId: null, newTitle, title: newTitle });
    }
    if (!entries.length) continue;
    proposedNames.add(norm(name));
    categoryProposals.push({
      name, reason: row.reason.trim().slice(0, 300), sectionKey: beside.sectionKey,
      besideCategoryId: beside.id, besideCategoryLabel: beside.label, entries,
    });
  }
  return { patch, placed, skipped, images, unassignedImages, screenshots, gpx, newPlaces, categoryProposals };
}

function newEntry(id: string, category: Category, title: string, body: string): HostOnboardingCanonicalItem {
  return {
    id, gpxRoute: null, categoryId: category.id, categoryKey: category.key, sectionKey: "stay",
    title, body, price: "", priceUnit: "", phone: "", website: "", mapQuery: "",
    difficulty: "", duration: "", distance: "", noteType: "", noteText: "", bullets: [],
    tint: "", frame: "", isVisible: true, orderEnabled: false, soldOut: false,
    producerName: "", producerNote: "",
  };
}

let modelOverride: HostImportModel | null = null;
/** Tests inject a deterministic model; production uses the integration proxy. */
export function _setHostImportModelOverride(model: HostImportModel | null): void {
  modelOverride = model;
}

export const hostImportModel: HostImportModel = async (input) => {
  if (modelOverride) return modelOverride(input);
  const { openai } = await import("@workspace/integrations-openai-ai-server");
  const response = await openai.chat.completions.create({
    model: HOST_IMPORT_MODEL,
    // The owner asked for the most thorough reading of mixed material.
    reasoning_effort: "high",
    max_completion_tokens: 48_000,
    messages: [
      { role: "system", content: input.system },
      {
        role: "user",
        content: input.images?.length
          ? [
              { type: "text" as const, text: input.user },
              ...input.images.flatMap((image) => [
                { type: "text" as const, text: image.header },
                ...(image.dataUrl
                  ? [{ type: "image_url" as const, image_url: { url: image.dataUrl, detail: "high" as const } }]
                  : []),
              ]),
            ]
          : input.user,
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: { name: "host_onboarding_import", strict: true, schema: input.schema as Record<string, unknown> },
    },
  }, { signal: AbortSignal.timeout(420_000) });
  const content = response.choices[0]?.message?.content;
  const provider = response as unknown as {
    cost?: number;
    usage?: {
      cost?: number;
      prompt_tokens?: number;
      completion_tokens?: number;
      prompt_tokens_details?: { cached_tokens?: number };
    };
  };
  const inputTokens = provider.usage?.prompt_tokens ?? 0;
  const outputTokens = provider.usage?.completion_tokens ?? 0;
  return {
    content: content ? JSON.parse(content) as HostImportModelOutput : null,
    inputTokens,
    outputTokens,
    costUsd: provider.cost ?? provider.usage?.cost ?? calculateCreatorC1Cost({
      inputTokens,
      outputTokens,
      cachedInputTokens: provider.usage?.prompt_tokens_details?.cached_tokens ?? 0,
      cacheWriteTokens: 0,
    }),
  };
};
