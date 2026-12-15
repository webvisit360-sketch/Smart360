import { HOST_IMPORT_MODEL } from "./hostOnboardingImport";

/**
 * Admin »Agent« on the guide list (operator only, owner Dec 2026): turns a
 * sentence such as »Ustvari nov vodnik Hotel Keltika Izola kot dvojnik Meli
 * Pu« into a proposed copy (source guide, new name, free slug). It never
 * copies by itself: the operator confirms in the ordinary »Podvoji« dialog.
 */

export type NewGuideIntent = { newName: string; sourceName: string };
export type NewGuideModel = (text: string) => Promise<NewGuideIntent | null>;

let override: NewGuideModel | null = null;
export function _setNewGuideModelOverride(model: NewGuideModel | null): void {
  override = model;
}

export const newGuideModel: NewGuideModel = async (text) => {
  if (override) return override(text);
  const { openai } = await import("@workspace/integrations-openai-ai-server");
  const response = await openai.chat.completions.create({
    model: HOST_IMPORT_MODEL,
    reasoning_effort: "low",
    max_completion_tokens: 2_000,
    messages: [
      {
        role: "system",
        content: "The Smart360 operator asks (usually in Slovenian) to create a new guest guide as a copy (dvojnik, kopija) of an existing guide. Return newName = the exact name of the NEW guide/accommodation as written (keep capitalisation and diacritics), sourceName = the name or slug of the EXISTING guide to copy. Use empty strings for anything the sentence does not say.",
      },
      { role: "user", content: text },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "new_guide_intent",
        strict: true,
        schema: {
          type: "object", additionalProperties: false,
          properties: { newName: { type: "string" }, sourceName: { type: "string" } },
          required: ["newName", "sourceName"],
        },
      },
    },
  }, { signal: AbortSignal.timeout(60_000) });
  const content = response.choices[0]?.message?.content;
  if (!content) return null;
  const parsed = JSON.parse(content) as NewGuideIntent;
  return { newName: String(parsed.newName ?? "").trim(), sourceName: String(parsed.sourceName ?? "").trim() };
};

const fold = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase("sl")
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// »Kopija Apartmajev …« uses the genitive. Only inflect the leading
// accommodation type, never the distinctive name or the stored slug.
const sourceNameKey = (value: string) => value
  .replace(/^apartma(?:ja|ji|jev) /, "apartma ")
  .replace(/^hotela /, "hotel ")
  .replace(/^kampa /, "kamp ");

/** Guides whose name or slug matches the operator's wording, best first. */
export function matchSourceGuides<T extends { name: string; slug: string }>(hint: string, tenants: T[]): T[] {
  const wanted = fold(hint);
  if (!wanted) return [];
  const exact = tenants.filter((tenant) => fold(tenant.name) === wanted || fold(tenant.slug) === wanted);
  if (exact.length) return exact;
  const key = sourceNameKey(wanted);
  const inflected = tenants.filter((tenant) => sourceNameKey(fold(tenant.name)) === key);
  if (inflected.length) return inflected;
  const words = wanted.split(" ");
  return tenants.filter((tenant) => {
    const hay = `${fold(tenant.name)} ${fold(tenant.slug)}`;
    return words.every((word) => hay.includes(word));
  });
}

/** Slug proposal from a name: a–z, digits and hyphens, at most 40 characters. */
export function slugFromName(name: string): string {
  return name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/g, "");
}
