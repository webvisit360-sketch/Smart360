import { randomUUID } from "node:crypto";
import type { HostOnboardingData } from "@workspace/db";
import {
  SCALAR_FIELDS,
  SCALAR_LABELS,
  htmlToParagraphs,
  paragraphsToHtml,
  validScalar,
  type HostImportContext,
  type ScalarField,
} from "./hostOnboardingImport";

/**
 * »Posodobi podatke« (owner, Dec 2026): a new guide usually starts as a copy
 * of another guide from the same town; the operator then lists what differs
 * for the new accommodation. Unlike the fill-only material import, this mode
 * may overwrite — but only what the operator's text explicitly gives as new
 * data, and only after the operator confirms an old → new preview. Offer
 * categories the text gives a new list for are replaced in full: the old
 * entries are marked for deletion and go to the trash on »Prenesi v vodnik«.
 * Nothing is written to the guide directly.
 */

export type HostUpdateModelOutput = {
  fields: Record<ScalarField, string>;
  whatsapp: string;
  entryTexts: Array<{ itemId: string; body: string }>;
  offerLists: Array<{ categoryId: string; items: Array<{ name: string; price: string }> }>;
  unplaced: Array<{ excerpt: string; reason: string }>;
};

const str = { type: "string" } as const;
const obj = (properties: Record<string, unknown>) => ({
  type: "object", additionalProperties: false, properties, required: Object.keys(properties),
});
const arr = (items: object) => ({ type: "array", items });

export const HOST_UPDATE_SCHEMA = obj({
  fields: obj(Object.fromEntries(SCALAR_FIELDS.map((key) => [key, str]))),
  whatsapp: str,
  entryTexts: arr(obj({ itemId: str, body: str })),
  offerLists: arr(obj({ categoryId: str, items: arr(obj({ name: str, price: str })) })),
  unplaced: arr(obj({ excerpt: str, reason: str })),
});

export type HostUpdateContext = HostImportContext & { whatsapp: string };

const clip = (value: string, max = 400) => (value.length > max ? `${value.slice(0, max)}…` : value);

export function buildHostUpdatePrompt(context: HostUpdateContext, material: string): { system: string; user: string } {
  const d = context.data;
  const stayCategory = new Map(context.contentSections.filter((s) => s.key === "stay")
    .flatMap((s) => s.categories.map((c) => [c.id, c.label] as const)));
  const state = {
    fields: Object.fromEntries(SCALAR_FIELDS.map((key) => [key, clip(d[key] ?? "")])),
    whatsapp: context.whatsapp,
    stayEntries: (d.canonicalItems ?? []).filter((row) => row.sectionKey === "stay").map((row) => ({
      itemId: row.id,
      categoryKey: row.categoryKey,
      category: stayCategory.get(row.categoryId) ?? "",
      title: row.title,
      text: clip(htmlToParagraphs(row.body)),
    })),
    offerCategories: context.contentSections.filter((s) => s.key === "offer").flatMap((s) => s.categories.map((c) => ({
      categoryId: c.id,
      label: c.label,
      currentItems: d.offers.filter((offer) => offer.categoryId === c.id).map((offer) => `${offer.name}${offer.price ? ` — ${offer.price}` : ""}`),
    }))),
  };
  const system = [
    "This Smart360 guide is a copy of another accommodation's guide from the same town. The operator now gives the data that is DIFFERENT for this accommodation. Everything the operator does not mention stays exactly as it is.",
    "Return only values the material explicitly gives as this accommodation's new data. Return an empty string (or omit the row) for everything else. Never invent facts, prices, phones or times; never 'improve' current values that the material does not mention.",
    "Proofread what you write like a careful Slovenian copy editor (spelling, diacritics, glued words and numbers; Slovenian address as 'Ulica hišna številka, poštna številka pošta'), but keep facts, prices, phones, e-mails and URLs exactly as written.",
    "fields: the new value of a form field (times HH:MM, website a full https:// URL). guestPhone is the phone guests call. whatsapp: the guests' WhatsApp number when the material gives one (phone digits as written, may start with +).",
    "entryTexts: a NEW complete text for an existing stay entry (itemId from stayEntries) when the material gives new content for that topic: the welcome message (categoryKey welcome), house rules (categoryKey house), parking, arrival, etc. Plain text paragraphs separated by blank lines. Use the entry's current text only to recognise the topic. House rules go into the house entry when one exists, otherwise into fields.houseRulesParking (never both).",
    "offerLists: when the material lists products the accommodation sells or things it rents, return the COMPLETE new list for the matching offer category (categoryId from offerCategories, by its label: e.g. products/home-made goods, equipment rental). Each item: name as a guest sees it and price text exactly as written (empty if none). The server replaces that category's whole current list with yours, so include every item the material lists for it. Do not return a category the material does not list items for.",
    "unplaced: material you could not place, with a short Slovenian reason.",
  ].join("\n");
  const user = [
    `<current_guide>\n${JSON.stringify(state)}\n</current_guide>`,
    `<material>\n${material}\n</material>`,
  ].join("\n");
  return { system, user };
}

export type HostUpdateChange = { area: string; before: string; after: string };

export type HostUpdatePlan = {
  patch: Partial<HostOnboardingData>;
  whatsapp: string | null;
  changes: HostUpdateChange[];
  skipped: Array<{ what: string; reason: string }>;
};

const PHONE_RE = /^\+?[0-9][0-9 ()/.-]{4,28}$/;
const norm = (value: string) => value.replace(/\s+/g, " ").trim();

/** Turns the model's proposal into an overwrite patch plus an old → new preview. */
export function planHostUpdate(context: HostUpdateContext, out: HostUpdateModelOutput): HostUpdatePlan {
  const d = context.data;
  const patch: Partial<HostOnboardingData> = {};
  const changes: HostUpdateChange[] = [];
  const skipped: Array<{ what: string; reason: string }> = [...(out.unplaced ?? []).map((row) => ({ what: clip(row.excerpt, 120), reason: row.reason }))];

  const items = new Map((d.canonicalItems ?? []).map((row) => [row.id, row]));
  const canonical: NonNullable<HostOnboardingData["canonicalItems"]> = [];
  let houseEntryChanged = false;
  for (const row of out.entryTexts ?? []) {
    const body = row.body.trim();
    const item = items.get(row.itemId);
    if (!body) continue;
    if (!item || item.sectionKey !== "stay") {
      skipped.push({ what: clip(body, 120), reason: "Predlagani vnos ne obstaja v obrazcu." });
      continue;
    }
    if (canonical.some((entry) => entry.id === item.id)) continue;
    const before = htmlToParagraphs(item.body).trim();
    if (norm(before) === norm(body)) continue;
    canonical.push({ ...item, body: paragraphsToHtml(body) });
    if (item.categoryKey === "house") houseEntryChanged = true;
    changes.push({ area: `Vnos »${item.title || "brez naslova"}«`, before, after: body });
  }
  if (canonical.length) patch.canonicalItems = canonical;

  for (const key of SCALAR_FIELDS) {
    const value = (out.fields?.[key] ?? "").trim();
    if (!value) continue;
    const label = SCALAR_LABELS[key];
    if (key === "houseRulesParking" && houseEntryChanged) continue;
    if (!validScalar(key, value)) {
      skipped.push({ what: `${label}: ${clip(value, 80)}`, reason: "Vrednost ni v veljavni obliki." });
      continue;
    }
    const before = (d[key] ?? "").trim();
    if (norm(before) === norm(value)) continue;
    patch[key] = value;
    changes.push({ area: label, before, after: value });
  }

  let whatsapp: string | null = null;
  const nextWhatsapp = (out.whatsapp ?? "").trim();
  if (nextWhatsapp) {
    if (!PHONE_RE.test(nextWhatsapp)) {
      skipped.push({ what: `WhatsApp: ${clip(nextWhatsapp, 40)}`, reason: "Številka ni v veljavni obliki." });
    } else if (norm(nextWhatsapp) !== norm(context.whatsapp)) {
      whatsapp = nextWhatsapp;
      changes.push({ area: "WhatsApp", before: context.whatsapp, after: nextWhatsapp });
    }
  }

  const offerCategories = new Map(context.contentSections.filter((s) => s.key === "offer")
    .flatMap((s) => s.categories.map((c) => [c.id, c.label] as const)));
  const offers: HostOnboardingData["offers"] = [];
  const deleteOfferIds: string[] = [];
  const replaced = new Set<string>();
  for (const list of out.offerLists ?? []) {
    const label = offerCategories.get(list.categoryId);
    const rows = (list.items ?? []).map((row) => ({ name: norm(row.name), price: norm(row.price) })).filter((row) => row.name);
    if (!label) {
      if (rows.length) skipped.push({ what: rows.map((row) => row.name).join(", ").slice(0, 120), reason: "Ni ustrezne kategorije ponudbe." });
      continue;
    }
    if (!rows.length || replaced.has(list.categoryId)) continue;
    replaced.add(list.categoryId);
    const current = d.offers.filter((offer) => offer.categoryId === list.categoryId);
    const show = (row: { name: string; price?: string }) => (row.price ? `${row.name} — ${row.price}` : row.name);
    deleteOfferIds.push(...current.map((offer) => offer.id));
    offers.push(...rows.map((row) => ({ id: randomUUID(), name: row.name, price: row.price, categoryId: list.categoryId })));
    changes.push({
      area: `Ponudba »${label}« (celoten seznam)`,
      before: current.map(show).join("\n"),
      after: rows.map(show).join("\n"),
    });
  }
  if (offers.length) patch.offers = offers;
  if (deleteOfferIds.length) patch.deleteOfferIds = deleteOfferIds;

  return { patch, whatsapp, changes, skipped };
}

/** Keys an update confirmation may carry; anything else is rejected. */
export const HOST_UPDATE_PATCH_KEYS = new Set<string>([...SCALAR_FIELDS, "canonicalItems", "offers", "deleteOfferIds"]);
