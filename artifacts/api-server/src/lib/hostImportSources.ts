import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import * as cheerio from "cheerio";
import sharp from "sharp";
import { parseGpx } from "./gpxParser";
import { CreatorSourcePolicyError, guardedFetch, readLimitedBytes } from "./creatorSourceReader";

/**
 * Source readers of the operator material import: PDF documents and web
 * pages become plain text, page pictures, photographs and GPX tracks that the
 * import agent sorts like any uploaded material.
 *
 * Web pages are fetched only on the operator's explicit request: each pasted
 * link plus the PDF/GPX files it links to. A listing page (e.g. a grid of
 * bike tours) is followed exactly one level deep into its detail subpages,
 * each read for its main text, its photograph and its GPX track. Every
 * request and redirect hop is restricted to public HTTPS destinations.
 */

const run = promisify(execFile);

export type ImportVisualSource = {
  /** Unique label shown to the model and in the report. */
  name: string;
  buffer: Buffer;
  mimetype: string;
  /** Where it came from, e.g. the page URL; shown to the model. */
  origin?: string;
  /** Alt text, caption or nearby heading. */
  hint?: string;
  role: "pdf-page" | "pdf-image" | "web-image";
};

export type ImportGpxSource = { name: string; buffer: Buffer; summary: string; origin?: string };

export type ImportSourceSkip = { what: string; reason: string };

export type ExpandedSource = {
  texts: string[];
  visuals: ImportVisualSource[];
  gpx: ImportGpxSource[];
  skipped: ImportSourceSkip[];
  /** One report line per document or page that was read. */
  read: Array<{ what: string; where: string }>;
};

export const PDF_MAX_BYTES = 30 * 1024 * 1024;
export const PDF_MAX_PAGES_RENDERED = 8;
export const PDF_MAX_IMAGES = 12;
export const PDF_TEXT_MAX_CHARS = 30_000;
export const WEB_TEXT_MAX_CHARS = 20_000;
export const WEB_MAX_IMAGES = 16;
export const WEB_MAX_URLS = 5;
const WEB_HTML_MAX_BYTES = 4 * 1024 * 1024;
const WEB_IMAGE_MAX_BYTES = 12 * 1024 * 1024;
const WEB_GPX_MAX_BYTES = 5 * 1024 * 1024;
const WEB_LINKED_PDFS = 3;
const WEB_LINKED_GPX = 6;
/** Detail subpages read per import (shared by all pasted links). */
export const WEB_MAX_SUBPAGES = 30;
const SUBPAGE_TEXT_MAX_CHARS = 3_500;
const LISTING_TEXT_MAX_CHARS = 6_000;
/** Minimum number of detail cards for a page to count as a listing. */
const LISTING_MIN_CARDS = 3;
const MIN_PHOTO_WIDTH = 400;
const MIN_PHOTO_HEIGHT = 260;
const USER_AGENT = "Mozilla/5.0 (compatible; Smart360Import/1.0; operator request)";

const empty = (): ExpandedSource => ({ texts: [], visuals: [], gpx: [], skipped: [], read: [] });

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max)}\n[… skrajšano]` : text;

/** Large enough to be a guide photograph (not an icon, logo or spacer). */
async function photoSized(buffer: Buffer): Promise<{ width: number; height: number } | null> {
  try {
    const meta = await sharp(buffer, { failOn: "error" }).metadata();
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    const [long, short] = width >= height ? [width, height] : [height, width];
    if (long < MIN_PHOTO_WIDTH || short < MIN_PHOTO_HEIGHT || long / Math.max(1, short) > 4) return null;
    return { width, height };
  } catch {
    return null;
  }
}

export function gpxSummary(buffer: Buffer): string | null {
  try {
    const derived = parseGpx(buffer, "hiking");
    const name = /<name>([^<]{1,120})<\/name>/.exec(buffer.toString("utf8"))?.[1]?.trim();
    const start = derived.segments[0]?.[0];
    return [
      name ? `ime »${name}«` : null,
      `${derived.distanceKm.toFixed(1)} km`,
      derived.ascentM !== null ? `vzpon ${Math.round(derived.ascentM)} m` : null,
      start ? `začetek ${start.lat.toFixed(4)}, ${start.lon.toFixed(4)}` : null,
    ].filter(Boolean).join(", ");
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// PDF (mupdf's mutool; untrusted input runs in a temp dir with a timeout)
// ---------------------------------------------------------------------------

export async function readPdf(name: string, buffer: Buffer, origin?: string): Promise<ExpandedSource> {
  const out = empty();
  if (buffer.length > PDF_MAX_BYTES) {
    out.skipped.push({ what: name, reason: "PDF presega 30 MB." });
    return out;
  }
  const dir = await mkdtemp(join(tmpdir(), "s360-pdf-"));
  try {
    const file = join(dir, "in.pdf");
    await writeFile(file, buffer);
    const options = { cwd: dir, timeout: 60_000, maxBuffer: 32 * 1024 * 1024 };
    let pageCount = 0;
    try {
      const info = await run("mutool", ["info", file], options);
      pageCount = Number(/Pages:\s*(\d+)/.exec(info.stdout)?.[1] ?? 0);
    } catch {
      out.skipped.push({ what: name, reason: "PDF-ja ni bilo mogoče odpreti (poškodovan ali zaklenjen z geslom)." });
      return out;
    }
    if (!pageCount) {
      out.skipped.push({ what: name, reason: "PDF nima strani." });
      return out;
    }
    let text = "";
    try {
      text = (await run("mutool", ["draw", "-q", "-F", "txt", "-o", "-", file], options)).stdout;
    } catch {
      // Text layer unreadable: the page pictures below still carry it.
    }
    text = text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    if (text) out.texts.push(`--- ${name}${origin ? ` (${origin})` : ""} ---\n${clip(text, PDF_TEXT_MAX_CHARS)}`);

    const rendered = Math.min(pageCount, PDF_MAX_PAGES_RENDERED);
    await run("mutool", ["draw", "-q", "-r", "110", "-o", join(dir, "page-%d.png"), file, `1-${rendered}`], options);
    for (let page = 1; page <= rendered; page += 1) {
      const png = await readFile(join(dir, `page-${page}.png`)).catch(() => null);
      if (!png) continue;
      out.visuals.push({ name: `${name} — stran ${page}`, buffer: png, mimetype: "image/png", origin, role: "pdf-page" });
    }

    // Embedded pictures at their original resolution (better than cutting
    // them out of the page render). Fonts and tiny decorations are dropped.
    const extractDir = join(dir, "x");
    await mkdir(extractDir);
    await run("mutool", ["extract", "-a", file], { ...options, cwd: extractDir }).catch(() => undefined);
    const files = (await readdir(extractDir).catch(() => [] as string[]))
      .filter((entry) => /^image-\d+\.(png|jpg|jpeg|jpx|tif|tiff|pam|pnm)$/i.test(entry)).sort();
    const photos: Array<{ buffer: Buffer; area: number; index: number }> = [];
    for (const entry of files) {
      const raw = await readFile(join(extractDir, entry));
      const size = await photoSized(raw);
      if (!size) continue;
      const jpeg = await sharp(raw).rotate().flatten({ background: "#ffffff" }).jpeg({ quality: 90 }).toBuffer().catch(() => null);
      if (jpeg) photos.push({ buffer: jpeg, area: size.width * size.height, index: photos.length });
    }
    const kept = photos.sort((a, b) => b.area - a.area).slice(0, PDF_MAX_IMAGES).sort((a, b) => a.index - b.index);
    kept.forEach((photo, index) => out.visuals.push({
      name: `${name} — fotografija ${index + 1}`, buffer: photo.buffer, mimetype: "image/jpeg", origin, role: "pdf-image",
    }));
    out.read.push({
      what: name,
      where: [
        `strani: ${pageCount}${pageCount > rendered ? ` (slikovno pregledanih ${rendered})` : ""}`,
        text ? "besedilo prebrano" : "brez besedilne plasti (prebrano s slik strani)",
        `vdelanih fotografij: ${kept.length}`,
      ].join(" · "),
    });
    if (photos.length > kept.length) {
      out.skipped.push({ what: name, reason: `Upoštevanih je ${kept.length} največjih od ${photos.length} vdelanih fotografij.` });
    }
    return out;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// Web pages
// ---------------------------------------------------------------------------

/** Operator-pasted links: https only (http is upgraded), deduplicated. */
export function parseImportUrls(value: unknown): { urls: string[]; invalid: string[] } {
  const raw = typeof value === "string" ? value.split(/[\s,]+/) : [];
  const urls: string[] = [];
  const invalid: string[] = [];
  for (const part of raw.map((row) => row.trim()).filter(Boolean)) {
    try {
      const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(part) ? part : `https://${part}`);
      if (url.protocol === "http:") url.protocol = "https:";
      if (url.protocol !== "https:" || url.username || url.password) throw new Error("scheme");
      url.hash = "";
      if (!urls.includes(url.href)) urls.push(url.href);
    } catch {
      invalid.push(part.slice(0, 200));
    }
  }
  return { urls, invalid };
}

/**
 * Web links pasted into the text box instead of the links field. Operators
 * do this naturally; the pages are read just like links in the links field.
 */
export function urlsInText(text: string): string[] {
  const found = text.match(/\bhttps?:\/\/[^\s<>"'`]+/gi) ?? [];
  return found.map((row) => row.replace(/[.,;:!?)\]}»«]+$/, ""));
}

type Fetched = { body: Buffer; contentType: string; finalUrl: string; filename: string | null };

/** Filename from Content-Disposition (RFC 6266 filename* or filename). */
function dispositionFilename(header: string | null): string | null {
  if (!header) return null;
  const star = /filename\*\s*=\s*([^']*)'[^']*'([^;]+)/i.exec(header);
  if (star?.[2]) {
    try {
      return decodeURIComponent(star[2].trim().replace(/^"|"$/g, ""));
    } catch {
      // fall through to the plain parameter
    }
  }
  const plainName = /filename\s*=\s*("([^"]*)"|[^;]+)/i.exec(header);
  const value = (plainName?.[2] ?? plainName?.[1] ?? "").trim();
  if (!value) return null;
  // Servers often send raw UTF-8 bytes in the header; undici exposes them as latin1.
  const bytes = Buffer.from(value, "latin1");
  const utf8 = bytes.toString("utf8");
  return utf8.includes("\uFFFD") ? value : utf8;
}

async function fetchPublic(url: string, maxBytes: number, accept: string): Promise<Fetched> {
  const result = await guardedFetch(url, { allowedRedirectOrigins: "any-public", accept, userAgent: USER_AGENT });
  try {
    if (!result.response.ok) {
      await result.response.body?.cancel().catch(() => undefined);
      throw new CreatorSourcePolicyError(`HTTP ${result.response.status}`, "network", url);
    }
    const body = Buffer.from(await readLimitedBytes(result.response, maxBytes, result.signal));
    return {
      body,
      contentType: result.response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "",
      finalUrl: result.finalUrl,
      filename: dispositionFilename(result.response.headers.get("content-disposition")),
    };
  } finally {
    result.release();
  }
}

function fetchFailure(error: unknown): string {
  if (error instanceof CreatorSourcePolicyError) {
    if (error.kind === "private-destination") return "Naslov ni javna spletna stran.";
    if (error.kind === "response-too-large") return "Datoteka je prevelika.";
    if (error.kind === "invalid-url") return "Povezava ni veljavna (podprt je samo https).";
    if (/^HTTP (\d+)/.test(error.message)) return `Stran je vrnila napako (${error.message}).`;
  }
  return "Strani ni bilo mogoče prebrati (ni odziva ali zavrnjen dostop).";
}

function decodeHtml(body: Buffer, contentTypeHeader: string): string {
  const declared = /charset=([\w-]+)/i.exec(contentTypeHeader)?.[1]
    ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(body.subarray(0, 4096).toString("latin1"))?.[1]
    ?? "utf-8";
  try {
    return new TextDecoder(declared.toLowerCase(), { fatal: false }).decode(body);
  } catch {
    return new TextDecoder("utf-8").decode(body);
  }
}

const BLOCK = "p,div,li,h1,h2,h3,h4,h5,h6,tr,section,article,header,footer,dt,dd,blockquote,address,figcaption,table,ul,ol";
/** Linked legal documents never hold guide content. */
const LEGAL_DOCUMENT = /(pogoj|zasebnost|privacy|terms|gdpr|pi[sš]kot|cookie|impressum|agb|datenschutz|privacy-policy|politika|izjava|reklamacij)/i;
const NOT_A_PHOTO = /(logo|icon|sprite|favicon|avatar|flag|badge|pixel|spacer|loader|placeholder|blank|emoji|payment|social|banner-ad|tripadvisor|booking-logo)/i;

/** Chrome that never holds a listing's cards: menus, headers, footers, sidebars. */
const CHROME = "nav, header, footer, aside, [role=navigation], .navbar, .dropdown-menu, .menu, #menu, .breadcrumb";
/** A link to a downloadable GPX track, whatever its file name or host. */
const GPX_LINK_TEXT = /\bgpx\b/i;

const sameSite = (a: URL, b: URL) => a.hostname.replace(/^www\./, "") === b.hostname.replace(/^www\./, "");

/** Detail links of one URL pattern (e.g. /si/S/<id>/<slug>) shown as picture cards. */
export type WebLinkGroup = { pattern: string; urls: string[] };

/**
 * Everything a guest-guide writer needs from one HTML page.
 * mainOnly: read only the article around the page's main heading (used for
 * crawled detail subpages, whose sidebars repeat on every page).
 */
export function extractWebPage(html: string, pageUrl: string, options: { mainOnly?: boolean } = {}): {
  text: string;
  title: string;
  images: Array<{ url: string; hint: string }>;
  pdfs: string[];
  gpx: string[];
  /** Candidate listing groups, most picture cards first. */
  linkGroups: WebLinkGroup[];
  /** Every same-site link on the page (to recognise repeated sidebars). */
  links: Set<string>;
} {
  const $ = cheerio.load(html);
  const base = $("base[href]").attr("href");
  const page = new URL(pageUrl);
  const resolve = (value: string | undefined) => {
    if (!value) return null;
    try {
      const url = new URL(value.trim(), new URL(base ?? pageUrl, pageUrl));
      if (url.protocol !== "https:" && url.protocol !== "http:") return null;
      url.hash = "";
      return url.href;
    } catch {
      return null;
    }
  };
  const meta = (selector: string) => $(selector).attr("content")?.trim() ?? "";
  const title = ($("h1").first().text().trim() || meta('meta[property="og:title"]') || $("title").first().text().trim())
    .replace(/\s+/g, " ").slice(0, 200);

  // Listing detection runs on the whole page, before anything is removed.
  const links = new Set<string>();
  const groups = new Map<string, { urls: string[]; cards: Set<string> }>();
  $("a[href]").each((_, el) => {
    const anchor = $(el);
    const href = resolve(anchor.attr("href"));
    if (!href) return;
    const url = new URL(href);
    if (!sameSite(url, page)) return;
    links.add(url.href);
    if (url.href === page.href || /\.(pdf|gpx|jpe?g|png|webp|gif|zip|docx?)$/i.test(url.pathname)) return;
    if (anchor.closest(CHROME).length) return;
    const segments = url.pathname.split("/").filter(Boolean);
    if (segments.length < 2) return;
    const pattern = segments.slice(0, -1).map((part) => /\d/.test(part) ? "#" : part).join("/");
    // A card: the link holds a picture, or a small block around it does.
    let card = anchor.find("img").length > 0;
    let parent = anchor.parent();
    for (let depth = 0; depth < 4 && !card && parent.length; depth += 1) {
      if (parent.find("img, [style*='background']").length && parent.find("a[href]").length <= 4) card = true;
      parent = parent.parent();
    }
    const group = groups.get(pattern) ?? { urls: [], cards: new Set<string>() };
    if (!group.urls.includes(url.href)) group.urls.push(url.href);
    if (card) group.cards.add(url.href);
    groups.set(pattern, group);
  });
  const linkGroups = [...groups.entries()]
    .map(([pattern, group]) => ({ pattern, urls: group.urls.filter((url) => group.cards.has(url)) }))
    .filter((group) => group.urls.length >= LISTING_MIN_CARDS)
    .sort((a, b) => b.urls.length - a.urls.length);

  // Detail subpage: the article around the main heading, not its sidebars.
  let root = $("body");
  if (options.mainOnly) {
    let node = $("main h1, article h1, h1").first();
    while (node.length && !node.is("body") && node.text().replace(/\s+/g, " ").trim().length < 600) {
      node = node.parent();
    }
    if (node.length && !node.is("body") && !node.is("html")) root = node;
  }

  const structured = $('script[type="application/ld+json"]').map((_, el) => $(el).text().trim()).get()
    .filter(Boolean).join("\n").replace(/\s+/g, " ").slice(0, 8000);
  const contacts = new Set<string>();
  root.find("a[href^='tel:'], a[href^='mailto:']").each((_, el) => {
    contacts.add(decodeURIComponent(($(el).attr("href") ?? "").replace(/^(tel|mailto):/i, "")).split("?")[0]!.trim());
  });

  const images: Array<{ url: string; hint: string }> = [];
  const seenImages = new Set<string>();
  const addImage = (value: string | undefined, hint: string) => {
    const url = resolve(value);
    if (!url || seenImages.has(url) || /\.svg(\?|$)/i.test(url) || /^data:/i.test(url)) return;
    if (NOT_A_PHOTO.test(new URL(url).pathname) || NOT_A_PHOTO.test(hint)) return;
    seenImages.add(url);
    images.push({ url, hint: hint.replace(/\s+/g, " ").trim().slice(0, 160) });
  };
  const largestFromSrcset = (srcset: string | undefined) => {
    if (!srcset) return undefined;
    let best: { url: string; size: number } | null = null;
    for (const part of srcset.split(",")) {
      const [candidate, descriptor] = part.trim().split(/\s+/);
      if (!candidate) continue;
      const size = Number.parseFloat(descriptor ?? "1") || 1;
      if (!best || size > best.size) best = { url: candidate, size };
    }
    return best?.url;
  };
  addImage(meta('meta[property="og:image"]') || meta('meta[name="twitter:image"]'), meta('meta[property="og:title"]'));
  root.find("img, picture source").each((_, el) => {
    const node = $(el);
    const src = largestFromSrcset(node.attr("srcset") ?? node.attr("data-srcset"))
      ?? node.attr("data-src") ?? node.attr("data-lazy-src") ?? node.attr("data-original") ?? node.attr("src");
    const caption = node.closest("figure").find("figcaption").first().text();
    addImage(src, node.attr("alt") || node.attr("title") || caption || "");
  });
  root.find("[style*='background']").each((_, el) => {
    const match = /url\(\s*['"]?([^'")]+)['"]?\s*\)/i.exec($(el).attr("style") ?? "");
    if (match) addImage(match[1], $(el).attr("aria-label") ?? "");
  });

  const pdfs = new Set<string>();
  const gpx = new Set<string>();
  $("a[href]").each((_, el) => {
    const url = resolve($(el).attr("href"));
    if (!url) return;
    const path = new URL(url).pathname.toLowerCase();
    const label = [$(el).text(), $(el).attr("title") ?? "", $(el).attr("download") ?? ""].join(" ");
    if (path.endsWith(".gpx") || /gpx/.test(path) || GPX_LINK_TEXT.test(label)) gpx.add(url);
    else if (path.endsWith(".pdf")) {
      if (!LEGAL_DOCUMENT.test(path) && !LEGAL_DOCUMENT.test($(el).text())) pdfs.add(url);
    }
  });

  $("script, style, noscript, svg, iframe, template, canvas, form select").remove();
  $("br").replaceWith("\n");
  $(BLOCK).each((_, el) => { $(el).append("\n"); });
  $("td, th").each((_, el) => { $(el).append(" · "); });
  const body = root.text()
    .replace(/[ \t\u00a0]+/g, " ")
    .split("\n").map((line) => line.trim()).filter(Boolean)
    // Navigation menus and footers repeat short lines; keep the first one.
    .filter((line, index, lines) => line.length > 40 || lines.indexOf(line) === index)
    .join("\n");
  const head = [
    `URL: ${pageUrl}`,
    `Naslov strani: ${$("title").first().text().trim()}`,
    meta('meta[name="description"]') ? `Opis: ${meta('meta[name="description"]')}` : "",
    meta('meta[property="og:description"]') && meta('meta[property="og:description"]') !== meta('meta[name="description"]')
      ? `Opis (deljenje): ${meta('meta[property="og:description"]')}` : "",
    contacts.size ? `Kontaktne povezave: ${[...contacts].join(", ")}` : "",
    structured ? `Strukturirani podatki (JSON-LD): ${structured}` : "",
  ].filter(Boolean).join("\n");
  const max = options.mainOnly ? SUBPAGE_TEXT_MAX_CHARS : WEB_TEXT_MAX_CHARS;
  return { text: `${head}\n\n${clip(body, max)}`, title, images, pdfs: [...pdfs], gpx: [...gpx], linkGroups, links };
}

async function mapLimit<T, R>(items: T[], limit: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await worker(items[index]!, index);
    }
  }));
  return results;
}

const fileName = (url: string, fallback: string) => {
  const last = decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() ?? "");
  return (last || fallback).replace(/[\/\\\x00-\x1f\x7f]/g, "_").slice(0, 120);
};

/** Subpages still allowed in this import (shared by all pasted links). */
export type CrawlBudget = { subpages: number };
export const newCrawlBudget = (): CrawlBudget => ({ subpages: WEB_MAX_SUBPAGES });

type DetailRead = {
  url: string;
  title: string;
  text: string;
  photo: ImportVisualSource | null;
  gpx: ImportGpxSource[];
  skipped: ImportSourceSkip[];
};

async function fetchHtmlPage(url: string): Promise<{ finalUrl: string; html: string }> {
  const got = await fetchPublic(url, WEB_HTML_MAX_BYTES, "text/html,application/xhtml+xml");
  if (!/html|xml/.test(got.contentType)) throw new CreatorSourcePolicyError("not html", "network", url);
  return { finalUrl: got.finalUrl, html: decodeHtml(got.body, got.contentType) };
}

async function fetchGpx(gpxUrl: string, origin: string): Promise<ImportGpxSource | ImportSourceSkip> {
  try {
    const got = await fetchPublic(gpxUrl, WEB_GPX_MAX_BYTES, "application/gpx+xml,application/xml,*/*;q=0.5");
    const summary = gpxSummary(got.body);
    if (!summary) return { what: gpxUrl, reason: "Datoteka GPX ni veljavna." };
    const name = (got.filename ?? fileName(got.finalUrl, "pot.gpx")).replace(/[\/\\\x00-\x1f\x7f]/g, "_").slice(0, 120);
    return { name, buffer: got.body, summary, origin };
  } catch (error) {
    return { what: gpxUrl, reason: fetchFailure(error) };
  }
}

/** One detail subpage of a listing: its article text, main photograph and GPX. */
async function readDetailPage(url: string, prefetched?: { finalUrl: string; html: string }): Promise<DetailRead> {
  const page = prefetched ?? await fetchHtmlPage(url);
  const extracted = extractWebPage(page.html, page.finalUrl, { mainOnly: true });
  const host = new URL(page.finalUrl).hostname.replace(/^www\./, "");
  let photo: ImportVisualSource | null = null;
  for (const image of extracted.images.slice(0, 4)) {
    try {
      const got = await fetchPublic(image.url, WEB_IMAGE_MAX_BYTES, "image/avif,image/webp,image/jpeg,image/png,image/*;q=0.8");
      if (!got.contentType.startsWith("image/") || got.contentType.includes("svg")) continue;
      if (!await photoSized(got.body)) continue;
      photo = {
        name: `${host} — ${fileName(image.url, "slika.jpg")}`,
        buffer: got.body, mimetype: got.contentType, origin: page.finalUrl,
        hint: image.hint || extracted.title, role: "web-image",
      };
      break;
    } catch {
      // try the next picture
    }
  }
  const gpx: ImportGpxSource[] = [];
  const skipped: ImportSourceSkip[] = [];
  for (const gpxUrl of extracted.gpx.slice(0, 2)) {
    const got = await fetchGpx(gpxUrl, page.finalUrl);
    if ("buffer" in got) gpx.push(got);
    else skipped.push(got);
  }
  return { url: page.finalUrl, title: extracted.title, text: extracted.text, photo, gpx, skipped };
}

/**
 * The detail subpages of a listing page, or null for an ordinary page.
 * Sidebars (news, events) also look like picture-card groups; they repeat on
 * the detail pages, so one probed subpage tells them apart from the listing.
 */
async function findListing(
  groups: WebLinkGroup[],
): Promise<{ urls: string[]; probe: { url: string; page: { finalUrl: string; html: string } } | null } | null> {
  if (!groups.length) return null;
  const probeUrl = groups[0]!.urls[0]!;
  let probePage: { finalUrl: string; html: string };
  try {
    probePage = await fetchHtmlPage(probeUrl);
  } catch {
    return null;
  }
  const onProbe = extractWebPage(probePage.html, probePage.finalUrl).links;
  const listing = groups.find((group) => {
    const others = group.urls.filter((url) => url !== probeUrl);
    return others.filter((url) => onProbe.has(url)).length < others.length / 2;
  });
  if (!listing) return null;
  return {
    urls: listing.urls,
    probe: listing.urls.includes(probeUrl) ? { url: probeUrl, page: probePage } : null,
  };
}


export async function readWebSource(url: string, budget: CrawlBudget = newCrawlBudget()): Promise<ExpandedSource> {
  const out = empty();
  const host = new URL(url).hostname.replace(/^www\./, "");
  let page: Fetched;
  try {
    page = await fetchPublic(url, Math.max(WEB_HTML_MAX_BYTES, PDF_MAX_BYTES), "text/html,application/xhtml+xml,application/pdf,application/gpx+xml,image/*;q=0.8,*/*;q=0.5");
  } catch (error) {
    out.skipped.push({ what: url, reason: fetchFailure(error) });
    return out;
  }
  const path = new URL(page.finalUrl).pathname.toLowerCase();
  if (page.contentType === "application/pdf" || path.endsWith(".pdf")) {
    return readPdf(`${host} — ${fileName(page.finalUrl, "dokument.pdf")}`, page.body, page.finalUrl);
  }
  if (path.endsWith(".gpx") || page.contentType.includes("gpx")) {
    const summary = gpxSummary(page.body);
    if (summary) out.gpx.push({ name: fileName(page.finalUrl, "pot.gpx"), buffer: page.body, summary, origin: page.finalUrl });
    else out.skipped.push({ what: url, reason: "Datoteka GPX ni veljavna." });
    return out;
  }
  if (page.contentType.startsWith("image/")) {
    if (await photoSized(page.body)) {
      out.visuals.push({ name: `${host} — ${fileName(page.finalUrl, "slika.jpg")}`, buffer: page.body, mimetype: page.contentType, origin: page.finalUrl, role: "web-image" });
    } else out.skipped.push({ what: url, reason: "Slika je premajhna za vodnik." });
    return out;
  }
  if (!/html|xml|text\/plain/.test(page.contentType)) {
    out.skipped.push({ what: url, reason: `Vrsta vsebine ${page.contentType || "(neznana)"} ni podprta.` });
    return out;
  }
  if (page.body.length > WEB_HTML_MAX_BYTES) {
    out.skipped.push({ what: url, reason: "Stran je prevelika." });
    return out;
  }
  const html = decodeHtml(page.body, page.contentType);
  const extracted = extractWebPage(html, page.finalUrl);
  const listing = budget.subpages > 0 ? await findListing(extracted.linkGroups) : null;
  if (listing) {
    const allowed = listing.urls.slice(0, budget.subpages);
    budget.subpages -= allowed.length;
    for (const skippedUrl of listing.urls.slice(allowed.length)) {
      out.skipped.push({ what: skippedUrl, reason: `Na en uvoz agent prebere največ ${WEB_MAX_SUBPAGES} podstrani.` });
    }
    out.texts.push([
      `--- Seznam ${page.finalUrl} ---`,
      `Ta stran je seznam s ${listing.urls.length} podstranmi. Vsaka podstran spodaj (»--- Podstran …«) opisuje en kraj, pot ali ponudbo; uvozi vsako kot svoj vnos z njeno fotografijo in potjo GPX. Dogodki v stranskih stolpcih seznama in podstrani niso gradivo.`,
      clip(extracted.text, LISTING_TEXT_MAX_CHARS),
    ].join("\n"));
    const details = await mapLimit(allowed, 4, async (detailUrl) => {
      try {
        return await readDetailPage(detailUrl, listing.probe?.url === detailUrl ? listing.probe.page : undefined);
      } catch (error) {
        return { url: detailUrl, error: fetchFailure(error) };
      }
    });
    let photos = 0;
    let tracks = 0;
    let read = 0;
    const usedNames = new Set<string>();
    for (const detail of details) {
      if ("error" in detail) {
        out.skipped.push({ what: detail.url, reason: detail.error });
        continue;
      }
      read += 1;
      out.texts.push(`--- Podstran ${detail.url} (s seznama ${page.finalUrl}) ---\n${detail.text}`);
      if (detail.photo) {
        let name = detail.photo.name;
        for (let n = 2; usedNames.has(name); n += 1) name = `${detail.photo.name} (${n})`;
        usedNames.add(name);
        out.visuals.push({ ...detail.photo, name });
        photos += 1;
      }
      out.gpx.push(...detail.gpx);
      tracks += detail.gpx.length;
      out.skipped.push(...detail.skipped);
    }
    for (const pdfUrl of extracted.pdfs.slice(0, WEB_LINKED_PDFS)) {
      out.skipped.push({ what: pdfUrl, reason: "Pri seznamu agent bere podstrani, povezanega PDF-ja ne; po potrebi ga prilepite posebej." });
    }
    out.read.unshift({
      what: page.finalUrl,
      where: [`seznam: prebranih podstrani ${read} od ${listing.urls.length}`, `fotografij: ${photos}`, tracks ? `poti GPX: ${tracks}` : null]
        .filter(Boolean).join(" · "),
    });
    return out;
  }
  out.texts.push(`--- Spletna stran ${page.finalUrl} ---\n${extracted.text}`);

  // Photographs: fetch more than needed, keep those large enough.
  const tried = extracted.images.slice(0, WEB_MAX_IMAGES * 2);
  const images = await mapLimit(tried, 4, async (image) => {
    try {
      const got = await fetchPublic(image.url, WEB_IMAGE_MAX_BYTES, "image/avif,image/webp,image/jpeg,image/png,image/*;q=0.8");
      if (!got.contentType.startsWith("image/") || got.contentType.includes("svg")) return null;
      return await photoSized(got.body) ? { ...image, buffer: got.body, contentType: got.contentType } : null;
    } catch {
      return null;
    }
  });
  const usable = images.filter((row): row is NonNullable<typeof row> => row !== null).slice(0, WEB_MAX_IMAGES);
  const usedNames = new Set<string>();
  for (const image of usable) {
    let name = `${host} — ${fileName(image.url, "slika.jpg")}`;
    for (let n = 2; usedNames.has(name); n += 1) name = `${host} — ${fileName(image.url, "slika.jpg")} (${n})`;
    usedNames.add(name);
    out.visuals.push({ name, buffer: image.buffer, mimetype: image.contentType, origin: page.finalUrl, hint: image.hint, role: "web-image" });
  }

  let linkedPdfs = 0;
  for (const pdfUrl of extracted.pdfs.slice(0, WEB_LINKED_PDFS)) {
    try {
      const got = await fetchPublic(pdfUrl, PDF_MAX_BYTES, "application/pdf");
      const pdf = await readPdf(`${host} — ${fileName(got.finalUrl, "dokument.pdf")}`, got.body, got.finalUrl);
      out.texts.push(...pdf.texts);
      out.visuals.push(...pdf.visuals);
      out.skipped.push(...pdf.skipped);
      out.read.push(...pdf.read);
      linkedPdfs += 1;
    } catch (error) {
      out.skipped.push({ what: pdfUrl, reason: fetchFailure(error) });
    }
  }
  let linkedGpx = 0;
  for (const gpxUrl of extracted.gpx.slice(0, WEB_LINKED_GPX)) {
    const got = await fetchGpx(gpxUrl, page.finalUrl);
    if ("buffer" in got) {
      out.gpx.push(got);
      linkedGpx += 1;
    } else out.skipped.push(got);
  }
  out.read.unshift({
    what: page.finalUrl,
    where: [
      "besedilo prebrano",
      `fotografij: ${usable.length}`,
      linkedPdfs ? `povezanih PDF: ${linkedPdfs}` : null,
      linkedGpx ? `poti GPX: ${linkedGpx}` : null,
    ].filter(Boolean).join(" · "),
  });
  if (extracted.text.length < 400 && !usable.length) {
    out.skipped.push({ what: page.finalUrl, reason: "Stran skoraj nima besedila; morda se vsebina naloži šele v brskalniku. Prilepite besedilo ali posnetek zaslona." });
  }
  return out;
}

export function mergeSources(target: ExpandedSource, next: ExpandedSource): void {
  target.texts.push(...next.texts);
  target.visuals.push(...next.visuals);
  target.gpx.push(...next.gpx);
  target.skipped.push(...next.skipped);
  target.read.push(...next.read);
}

export { empty as emptyExpandedSource };
