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
 * Web pages are fetched only on the operator's explicit request (one page per
 * pasted link plus the PDF/GPX files it links to; no crawling). Every request
 * and redirect hop is restricted to public HTTPS destinations.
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

type Fetched = { body: Buffer; contentType: string; finalUrl: string };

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

/** Everything a guest-guide writer needs from one HTML page. */
export function extractWebPage(html: string, pageUrl: string): {
  text: string;
  images: Array<{ url: string; hint: string }>;
  pdfs: string[];
  gpx: string[];
} {
  const $ = cheerio.load(html);
  const base = $("base[href]").attr("href");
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
  const structured = $('script[type="application/ld+json"]').map((_, el) => $(el).text().trim()).get()
    .filter(Boolean).join("\n").replace(/\s+/g, " ").slice(0, 8000);
  const contacts = new Set<string>();
  $("a[href^='tel:'], a[href^='mailto:']").each((_, el) => {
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
  $("img, picture source").each((_, el) => {
    const node = $(el);
    const src = largestFromSrcset(node.attr("srcset") ?? node.attr("data-srcset"))
      ?? node.attr("data-src") ?? node.attr("data-lazy-src") ?? node.attr("data-original") ?? node.attr("src");
    const caption = node.closest("figure").find("figcaption").first().text();
    addImage(src, node.attr("alt") || node.attr("title") || caption || "");
  });
  $("[style*='background']").each((_, el) => {
    const match = /url\(\s*['"]?([^'")]+)['"]?\s*\)/i.exec($(el).attr("style") ?? "");
    if (match) addImage(match[1], $(el).attr("aria-label") ?? "");
  });

  const pdfs = new Set<string>();
  const gpx = new Set<string>();
  $("a[href]").each((_, el) => {
    const url = resolve($(el).attr("href"));
    if (!url) return;
    const path = new URL(url).pathname.toLowerCase();
    if (path.endsWith(".pdf")) {
      if (!LEGAL_DOCUMENT.test(path) && !LEGAL_DOCUMENT.test($(el).text())) pdfs.add(url);
    }
    else if (path.endsWith(".gpx")) gpx.add(url);
  });

  $("script, style, noscript, svg, iframe, template, canvas, form select").remove();
  $("br").replaceWith("\n");
  $(BLOCK).each((_, el) => { $(el).append("\n"); });
  $("td, th").each((_, el) => { $(el).append(" · "); });
  const body = $("body").text()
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
  return { text: `${head}\n\n${clip(body, WEB_TEXT_MAX_CHARS)}`, images, pdfs: [...pdfs], gpx: [...gpx] };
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

/** Reads one operator-pasted link: an HTML page, or a PDF/GPX/image file. */
export async function readWebSource(url: string): Promise<ExpandedSource> {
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
  const extracted = extractWebPage(decodeHtml(page.body, page.contentType), page.finalUrl);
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
    try {
      const got = await fetchPublic(gpxUrl, WEB_GPX_MAX_BYTES, "application/gpx+xml,application/xml,*/*;q=0.5");
      const summary = gpxSummary(got.body);
      if (!summary) {
        out.skipped.push({ what: gpxUrl, reason: "Datoteka GPX ni veljavna." });
        continue;
      }
      out.gpx.push({ name: fileName(got.finalUrl, "pot.gpx"), buffer: got.body, summary, origin: got.finalUrl });
      linkedGpx += 1;
    } catch (error) {
      out.skipped.push({ what: gpxUrl, reason: fetchFailure(error) });
    }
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
