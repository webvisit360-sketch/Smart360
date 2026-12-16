import { db, mediaTable, translationsTable } from "@workspace/db";
import { inArray } from "drizzle-orm";
import {
  bodyLanguages,
  bodyRows,
  emptyDescription,
} from "./itemBodyTranslations";
import type { GuideTree, ModelOp } from "./guideCommandPlan";

// Only presence and counts go to the model, never descriptions, addresses or media URLs.
export async function inventoryFor(ids: string[]) {
  const stats = new Map(
    ids.map((id) => [
      id,
      {
        photos: 0,
        videos: 0,
        translations: new Set<string>(),
        stale: new Set<string>(),
      },
    ]),
  );
  if (!ids.length) return stats;
  const [media, rows] = await Promise.all([
    db
      .select({ item: mediaTable.itemId, kind: mediaTable.kind })
      .from(mediaTable)
      .where(inArray(mediaTable.itemId, ids)),
    db
      .select({
        item: translationsTable.recordId,
        lang: translationsTable.lang,
        stale: translationsTable.stale,
        value: translationsTable.value,
      })
      .from(translationsTable)
      .where(bodyRows(ids)),
  ]);
  for (const m of media) {
    const stat = m.item && stats.get(m.item);
    if (stat) stat[m.kind === "video" ? "videos" : "photos"]++;
  }
  for (const row of rows) {
    const stat = stats.get(row.item);
    if (!stat || emptyDescription(row.value)) continue;
    stat.translations.add(row.lang);
    if (row.stale) stat.stale.add(row.lang);
  }
  return stats;
}

export const checks = [
  "all",
  "missing",
  "no_sl",
  "has_sl",
  "orphans",
  "missing_translations",
  "translated",
  "stale",
  "no_photo",
  "no_video",
  "no_media",
  "photos",
  "videos",
  "no_title",
  "no_price",
  "no_phone",
  "no_website",
  "no_map",
] as const;
export type Check = (typeof checks)[number];

// Run queries over the entire draft, not the truncated prompt. Reports never get a plan ID.
export function inspectGuide(tree: GuideTree, requests: ModelOp[]) {
  const matches = new Map<string, { path: string; detail: string }>();
  for (const req of requests) {
    const scope = req.targetId;
    const langs = req.languages?.length
      ? req.languages.filter((l) => l !== "sl")
      : bodyLanguages;
    const filter = req.check ?? "all";
    const ids = new Set<string>();
    if (
      !checks.includes(filter) ||
      langs.some((l) => !bodyLanguages.includes(l))
    )
      return null;
    for (const s of tree.sections)
      for (const c of s.categories)
        for (const item of c.items) {
          const path = [tree.tenantId, s.id, c.id, item.id];
          if (!path.includes(scope)) continue;
          path.forEach((id) => ids.add(id));
          if (req.excludeIds?.some((id) => path.includes(id))) continue;
          const { sl, translations, stale, photos, videos, fields } = item;
          const missing = langs.filter((l) => !translations.includes(l));
          const translated = langs.filter((l) => translations.includes(l));
          const tests: Record<Check, boolean> = {
            all: true,
            missing:
              !sl ||
              !photos ||
              !fields.title ||
              missing.length > 0 ||
              !!stale.length,
            no_sl: !sl,
            has_sl: sl,
            orphans: !sl && translated.length > 0,
            missing_translations: sl && !!missing.length,
            translated: !!translated.length,
            stale: stale.some((l) => langs.includes(l)),
            no_photo: !photos,
            no_video: !videos,
            no_media: !photos && !videos,
            photos: !!photos,
            videos: !!videos,
            no_title: !fields.title,
            no_price: !fields.price,
            no_phone: !fields.phone,
            no_website: !fields.website,
            no_map: !fields.map,
          };
          if (!tests[filter]) continue;
          const extra = Object.entries(fields)
            .filter(([, present]) => !present)
            .map(
              ([key]) =>
                ({
                  title: "naslov",
                  price: "cena",
                  phone: "telefon",
                  website: "spletna stran",
                  map: "zemljevid",
                })[key],
            );
          const detail = [
            sl ? "Slovenski opis: da" : "Slovenski opis: ne",
            `Prevodi: ${translations.join(", ").toUpperCase() || "—"}`,
            stale.length && `Zastareli: ${stale.join(", ").toUpperCase()}`,
            sl &&
              missing.length &&
              `Manjkajo prevodi: ${missing.join(", ").toUpperCase()}`,
            `Fotografije: ${photos}`,
            `Videi: ${videos}`,
            extra.length && `Neizpolnjeno: ${extra.join(", ")}`,
          ]
            .filter(Boolean)
            .join(" · ");
          matches.set(item.id, {
            path: `${s.title} → ${c.label} → ${item.title}`,
            detail,
          });
        }
    if (
      (!ids.size &&
        scope !== tree.tenantId &&
        !tree.sections.some(
          (s) => s.id === scope || s.categories.some((c) => c.id === scope),
        )) ||
      req.excludeIds?.some((id) => !ids.has(id))
    )
      return null;
  }
  return [...matches.values()];
}
