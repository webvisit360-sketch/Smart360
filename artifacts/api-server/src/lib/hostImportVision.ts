import sharp from "sharp";

/**
 * Image side of the operator material import.
 *
 * Every uploaded image is shown to the model (it reads screenshots like a
 * person would). For screenshots the server itself finds rectangular photo
 * regions, because pixel-exact boxes are something a vision model only
 * approximates; the model then only decides which region shows what. A box
 * the model proposes on its own is snapped to the photo edges before cropping.
 */

/** Box in per-mille of the (EXIF-rotated) image: 0..1000 on both axes. */
export type ImportBox = { x0: number; y0: number; x1: number; y1: number };

export type PreparedImportImage = {
  /** EXIF-rotated original; crops are cut from this at full resolution. */
  oriented: Buffer;
  width: number;
  height: number;
  /** JPEG shown to the model, with the candidate regions outlined and numbered. */
  modelDataUrl: string;
  candidates: Array<{ id: string; box: ImportBox }>;
};

const MODEL_LONG_EDGE = 1600;
const GRID_WIDTH = 400;
const MAX_CANDIDATES = 12;
/** Smallest crop worth keeping as a guide photo (source pixels). */
export const MIN_CROP_WIDTH = 240;
export const MIN_CROP_HEIGHT = 160;

type Rect = { x0: number; y0: number; x1: number; y1: number };
type Raster = { data: Buffer; width: number; height: number };

const quant = (data: Buffer, at: number) =>
  ((data[at]! >> 4) << 8) | ((data[at + 1]! >> 4) << 4) | (data[at + 2]! >> 4);

/** Most common quantized colour in a rectangle and its share. */
function dominant(img: Raster, r: Rect): { rgb: [number, number, number]; share: number } {
  const counts = new Map<number, { n: number; at: number }>();
  let total = 0;
  for (let y = r.y0; y <= r.y1; y += 1) for (let x = r.x0; x <= r.x1; x += 1) {
    const at = (y * img.width + x) * 3;
    const key = quant(img.data, at);
    const entry = counts.get(key);
    if (entry) entry.n += 1; else counts.set(key, { n: 1, at });
    total += 1;
  }
  let best = { n: 0, at: 0 };
  for (const entry of counts.values()) if (entry.n > best.n) best = entry;
  return { rgb: [img.data[best.at]!, img.data[best.at + 1]!, img.data[best.at + 2]!], share: best.n / Math.max(1, total) };
}

/**
 * Splits a container into foreground components: everything that differs from
 * its background colour. Photos become large dense components; text lines and
 * icons stay small or sparse. A component dominated by one flat colour is a
 * nested card and is searched again inside.
 */
function findPhotos(img: Raster, area: Rect, depth: number, out: Rect[]): void {
  const bg = dominant(img, area).rgb;
  const w = area.x1 - area.x0 + 1;
  const h = area.y1 - area.y0 + 1;
  const fg = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const at = ((area.y0 + y) * img.width + area.x0 + x) * 3;
    const diff = Math.max(
      Math.abs(img.data[at]! - bg[0]), Math.abs(img.data[at + 1]! - bg[1]), Math.abs(img.data[at + 2]! - bg[2]),
    );
    fg[y * w + x] = diff > 22 ? 1 : 0;
  }
  const seen = new Uint8Array(fg.length);
  for (let start = 0; start < fg.length; start += 1) {
    if (!fg[start] || seen[start]) continue;
    const stack = [start];
    seen[start] = 1;
    let x0 = w, y0 = h, x1 = 0, y1 = 0, count = 0;
    while (stack.length) {
      const at = stack.pop()!;
      const x = at % w, y = (at - x) / w;
      count += 1;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (x > 0 && fg[at - 1] && !seen[at - 1]) { seen[at - 1] = 1; stack.push(at - 1); }
      if (x < w - 1 && fg[at + 1] && !seen[at + 1]) { seen[at + 1] = 1; stack.push(at + 1); }
      if (y > 0 && fg[at - w] && !seen[at - w]) { seen[at - w] = 1; stack.push(at - w); }
      if (y < h - 1 && fg[at + w] && !seen[at + w]) { seen[at + w] = 1; stack.push(at + w); }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (bw < img.width * 0.15 || bh < img.height * 0.04 || bw < 40 || bh < 30) continue;
    const rect = { x0: area.x0 + x0, y0: area.y0 + y0, x1: area.x0 + x1, y1: area.y0 + y1 };
    const density = count / (bw * bh);
    const own = dominant(img, rect);
    if (depth < 2 && own.share > 0.4 && (bw < w || bh < h)) {
      const before = out.length;
      findPhotos(img, rect, depth + 1, out);
      // A solid block with nothing inside may still be a photo with a large
      // even area (sky, wall); the model decides whether it shows anything.
      if (out.length === before && density >= 0.9) out.push(rect);
      continue;
    }
    if (density >= 0.55 && own.share <= 0.4) out.push(rect);
  }
}

/** Rectangular photo regions found in an image (per-mille boxes). */
export async function detectPhotoRegions(oriented: Buffer): Promise<ImportBox[]> {
  const { data, info } = await sharp(oriented).resize({ width: GRID_WIDTH }).flatten({ background: "#ffffff" })
    .removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const img = { data, width: info.width, height: info.height };
  const found: Rect[] = [];
  findPhotos(img, { x0: 0, y0: 0, x1: img.width - 1, y1: img.height - 1 }, 0, found);
  return found
    .sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0))
    .slice(0, MAX_CANDIDATES)
    .sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)
    .map((r) => ({
      x0: Math.round((r.x0 / img.width) * 1000), y0: Math.round((r.y0 / img.height) * 1000),
      x1: Math.round(((r.x1 + 1) / img.width) * 1000), y1: Math.round(((r.y1 + 1) / img.height) * 1000),
    }));
}

const escapeXml = (value: string) => value.replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`);

export async function prepareImportImage(buffer: Buffer): Promise<PreparedImportImage> {
  const oriented = await sharp(buffer, { failOn: "error" }).rotate().toBuffer();
  const meta = await sharp(oriented).metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (!width || !height) throw new Error("Slike ni mogoče prebrati.");
  const boxes = await detectPhotoRegions(oriented);
  const candidates = boxes.map((box, index) => ({ id: `c${index + 1}`, box }));
  const scale = Math.min(1, MODEL_LONG_EDGE / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const stroke = Math.max(2, Math.round(Math.min(w, h) / 250));
  const font = Math.max(14, Math.round(Math.min(w, h) / 28));
  const overlay = candidates.length
    ? Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${candidates.map(({ id, box }) => {
      const x = (box.x0 / 1000) * w, y = (box.y0 / 1000) * h;
      const bw = ((box.x1 - box.x0) / 1000) * w, bh = ((box.y1 - box.y0) / 1000) * h;
      return `<rect x="${x}" y="${y}" width="${bw}" height="${bh}" fill="none" stroke="#ff00ff" stroke-width="${stroke}"/>` +
        `<rect x="${x}" y="${y}" width="${font * 2}" height="${font * 1.3}" fill="#ff00ff"/>` +
        `<text x="${x + font * 0.25}" y="${y + font}" font-family="sans-serif" font-weight="bold" font-size="${font}" fill="#fff">${escapeXml(id)}</text>`;
    }).join("")}</svg>`)
    : null;
  let pipeline = sharp(oriented).resize(w, h).flatten({ background: "#ffffff" });
  if (overlay) pipeline = sharp(await pipeline.png().toBuffer()).composite([{ input: overlay }]);
  const jpeg = await pipeline.jpeg({ quality: 82 }).toBuffer();
  return {
    oriented, width, height, candidates,
    modelDataUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}`,
  };
}

const clamp = (value: number) => Math.min(1000, Math.max(0, Math.round(value)));

export function validBox(box: Partial<ImportBox> | null | undefined): ImportBox | null {
  if (!box) return null;
  const values = [box.x0, box.y0, box.x1, box.y1];
  if (values.some((value) => typeof value !== "number" || !Number.isFinite(value))) return null;
  const next = { x0: clamp(box.x0!), y0: clamp(box.y0!), x1: clamp(box.x1!), y1: clamp(box.y1!) };
  if (next.x1 - next.x0 < 30 || next.y1 - next.y0 < 30) return null;
  return next;
}

export type CropOutcome =
  | { ok: true; buffer: Buffer; width: number; height: number }
  | { ok: false; reason: string };

/**
 * Cuts a region at full resolution. `snap` (model-proposed boxes) widens the
 * box slightly and then trims flat margins so the photo edge is exact.
 */
export async function cropImportImage(
  image: Pick<PreparedImportImage, "oriented" | "width" | "height">,
  box: ImportBox,
  snap: boolean,
): Promise<CropOutcome> {
  const pad = snap ? 15 : 0;
  const left = Math.floor(((Math.max(0, box.x0 - pad)) / 1000) * image.width);
  const top = Math.floor(((Math.max(0, box.y0 - pad)) / 1000) * image.height);
  const right = Math.ceil(((Math.min(1000, box.x1 + pad)) / 1000) * image.width);
  const bottom = Math.ceil(((Math.min(1000, box.y1 + pad)) / 1000) * image.height);
  let region = await sharp(image.oriented)
    .extract({ left, top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) })
    .toBuffer();
  if (snap) {
    try {
      region = await sharp(region).trim({ threshold: 18 }).toBuffer();
    } catch {
      // Nothing uniform to trim: keep the padded box.
    }
  }
  const meta = await sharp(region).metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (width < MIN_CROP_WIDTH || height < MIN_CROP_HEIGHT) {
    return { ok: false, reason: `Izrez je premajhen za fotografijo v vodniku (${width} × ${height} px).` };
  }
  const buffer = await sharp(region).flatten({ background: "#ffffff" }).jpeg({ quality: 90 }).toBuffer();
  return { ok: true, buffer, width, height };
}
