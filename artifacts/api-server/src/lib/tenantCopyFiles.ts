import { readFile } from "node:fs/promises";
import { constants } from "node:fs";
import { photoVariant } from "./photo-processing";
import { IMG_WIDTHS, JPEG_QUALITY } from "../routes/storage";
import { randomUUID } from "node:crypto";
import type { File } from "@google-cloud/storage";
import { ObjectStorageService, objectStorageClient } from "./objectStorage";
import { gpxEnvironment, gpxObjectFile } from "../routes/gpx";
import { invalidateMediaUsage } from "./mediaUsage";

export class TenantDuplicateError extends Error {}

const legacyDirectory = new URL(import.meta.url.endsWith(".ts")
  ? "../../../smart360/public/images/" : "./legacy-images/", import.meta.url);
const legacyPath = /^\/images\/([\w-][\w.-]*\.jpe?g)(?:\?[^#]*)?$/i;
const managedPath = /^(?:https?:\/\/[^/]+)?(\/api\/storage\/(?:img|video)\/[a-zA-Z0-9-]+\/[\w.-]+)(?:\?[^#]*)?$/;

// Wait for every in-flight write before recovery can start deleting files.
async function batches<T>(entries: T[], run: (entry: T) => Promise<void>) {
  for (let i = 0; i < entries.length; i += 8) {
    const results = await Promise.allSettled(entries.slice(i, i + 8).map(run));
    for (const result of results) if (result.status === "rejected") throw result.reason;
  }
}

/** No writes during discovery/admission. Each copied object gets a unique name. */
export async function planTenantFiles(data: unknown, sourceId: string, targetId: string, slug: string,
  locations: ReadonlyMap<string, string> = new Map()) {
  const storage = new ObjectStorageService();
  const path = storage.getPublicObjectSearchPaths()[0].replace(/^\/|\/$/g, "").split("/");
  const bucket = objectStorageClient.bucket(path.shift()!);
  const prefix = path.join("/");
  const serialized = JSON.stringify(data);
  const replacements = new Map<string, string>();
  const copies: { target: File; size: number; label: string; write: () => Promise<unknown> }[] = [];
  const labels = new Map<string, string>();
  const legacy = new Map<string, string>();
  for (const [url, where] of locations) {
    const managed = managedPath.exec(url)?.[1];
    const local = legacyPath.exec(url)?.[1];
    const filename = url.split(/[?#]/, 1)[0].split("/").pop() || "neznana datoteka";
    const label = `${where} – »${filename.slice(0, 150)}«`;
    if (!managed && !local) throw new TenantDuplicateError(`${label}: medij ni v shrambi Smart360. Pred podvajanjem ga naložite v projekt.`);
    if (managed) labels.set(managed, label);
    if (!local) continue;
    const key = `/images/${local}`;
    if (legacy.has(key)) continue;
    const newName = `${randomUUID()}.jpg`;
    try {
      // Only flat JPEG filenames in the shipped collection; never fetch a URL.
      const original = await readFile(new URL(local, legacyDirectory), { flag: constants.O_RDONLY | constants.O_NOFOLLOW });
      for (const width of IMG_WIDTHS) {
        const bytes = await photoVariant(original, width, JPEG_QUALITY[width]);
        const target = bucket.file(`${prefix}/media/${slug}/${width}/${newName}`);
        copies.push({ target, size: bytes.length, label, write: () => target.save(bytes, {
          contentType: "image/jpeg", resumable: false, preconditionOpts: { ifGenerationMatch: 0 },
        }) });
      }
    } catch {
      throw new TenantDuplicateError(`${label}: stare fotografije ni mogoče prebrati. Pred podvajanjem jo ponovno naložite.`);
    }
    legacy.set(key, `/api/storage/img/${slug}/${newName}`);
  }
  const urls = new Set(serialized.match(/\/api\/storage\/(?:img|video)\/[a-zA-Z0-9-]+\/[\w.-]+/g) ?? []);
  await batches([...urls], async url => {
    const [, , , kind, oldSlug, filename] = url.split("/");
    const newName = `${randomUUID()}-${filename}`;
    const widths = kind === "img" ? ["200", "620", "1400"] : ["video"];
    const label = labels.get(url) ?? `Datoteka »${filename}«`;
    let found = 0;
    for (const width of widths) {
      const source = bucket.file(`${prefix}/media/${oldSlug}/${width}/${filename}`);
      try {
        const [meta] = await source.getMetadata();
        const target = bucket.file(`${prefix}/media/${slug}/${width}/${newName}`);
        copies.push({ target, label, size: Number(meta.size), write: () =>
          bucket.file(source.name, { generation: String(meta.generation) }).copy(target, { preconditionOpts: { ifGenerationMatch: 0 } }) });
        found++;
      } catch (e) {
        if ((e as { code?: number }).code !== 404) throw new TenantDuplicateError(`${label}: preverjanje shrambe ni uspelo. Poskusite znova.`);
      }
    }
    if (!found) throw new TenantDuplicateError(`${label}: datoteka manjka v shrambi. Podvajanje ni bilo izvedeno.`);
    replacements.set(url, `/api/storage/${kind}/${slug}/${newName}`);
  });
  const gpxIds = new Map<string, string>();
  function findGpx(value: unknown) {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) { value.forEach(findGpx); return; }
    const obj = value as Record<string, any>;
    if (obj.gpxRoute) {
      if (obj.gpxRoute.environment !== gpxEnvironment()) throw new TenantDuplicateError("GPX pripada drugemu okolju.");
      gpxIds.set(obj.gpxRoute.fileId, gpxIds.get(obj.gpxRoute.fileId) ?? randomUUID());
    }
    Object.values(obj).forEach(findGpx);
  }
  findGpx(data);
  for (const [oldId, newId] of gpxIds) {
    const source = gpxObjectFile(gpxEnvironment(), sourceId, oldId);
    const [meta] = await source.getMetadata();
    const target = gpxObjectFile(gpxEnvironment(), targetId, newId);
    copies.push({ target, label: "Datoteka GPX", size: Number(meta.size), write: () =>
      source.bucket.file(source.name, { generation: String(meta.generation) }).copy(target, { preconditionOpts: { ifGenerationMatch: 0 } }) });
  }
  const bytes = copies.reduce((sum, copy) => sum + copy.size, 0);
  if (!Number.isSafeInteger(bytes)) throw new TenantDuplicateError("Velikosti datotek ni mogoče preveriti.");
  const attempted: File[] = [];
  const rewriteLocal = (url: string) => {
    const filename = legacyPath.exec(url)?.[1];
    return (filename && legacy.get(`/images/${filename}`)) || url;
  };
  const sorted = [...replacements].sort((a, b) => b[0].length - a[0].length);
  return {
    bytes,
    count: copies.length,
    manifest: copies.map(({ target }) => ({ bucket: target.bucket.name, name: target.name })),
    rewrite<T>(value: T): T {
      const walk = (v: any): any => {
        if (v instanceof Date) return v;
        if (typeof v === "string") {
          if (gpxIds.has(v)) return gpxIds.get(v);
          if (legacy.size) {
            v = rewriteLocal(v).replace(/<(?:img|video|source)\b[^>]*>/gi, tag =>
              tag.replace(/(\b(?:src|poster)\s*=\s*["'])([^"']+)(["'])/gi,
                (_, start, url, end) => start + rewriteLocal(url) + end));
          }
          for (const [from, to] of sorted) v = v.split(from).join(to);
          return v;
        }
        if (Array.isArray(v)) return v.map(walk);
        if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
        return v;
      };
      return walk(value);
    },
    async copy() {
      await batches(copies, async entry => {
        attempted.push(entry.target);
        try { await entry.write(); }
        catch { throw new TenantDuplicateError(`${entry.label}: kopiranje v shrambo ni uspelo. Poskusite znova.`); }
      });
      invalidateMediaUsage();
    },
    async rollback() {
      const failures = [];
      for (const file of attempted) {
        let failure: unknown;
        for (let retry = 0; retry < 3; retry++) {
          try { await file.delete({ ignoreNotFound: true }); failure = undefined; break; }
          catch (e) { failure = e; }
        }
        if (failure) failures.push(failure);
      }
      invalidateMediaUsage();
      if (failures.length) throw new AggregateError(failures, "Odstranjevanje začasnih datotek ni uspelo.");
    },
  };
}