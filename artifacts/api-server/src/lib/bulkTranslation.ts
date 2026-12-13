// »Prevedi vse manjkajoče« (lastnik, 13. 12. 2026): strojni predlogi za vse
// manjkajoče prevode enega jezika. Predogled nikoli ne piše; potrditev zapiše
// samo vrstice, ki so še vedno brez prevoda in katerih slovenski izvirnik se
// od predogleda ni spremenil. Obstoječi (tudi ročni) prevodi ostanejo.
import { and, eq, inArray } from "drizzle-orm";
import { db, translationsTable, type Tenant } from "@workspace/db";
import { openai } from "@workspace/integrations-openai-ai-server";
import { LANGUAGE_REGISTRY } from "@workspace/guide-languages";
import { buildKeyList, CONTENT_LANGS, type KeyEntry } from "./translationKeys";
import { sanitizeBody, sanitizePlain } from "./sanitizeBody";
import { isRichField } from "./normalizeContent";
import { TranslationFailure, withTranslationRetries, type TranslationRetryOptions } from "./creatorEditorialTranslation";
import { calculateCreatorC1Cost } from "./creatorC1";

export const BULK_TRANSLATION_MODEL = "gpt-5.6-terra";
/** One model call: at most this many rows and roughly this many source characters. */
export const BULK_BATCH_ROWS = 40;
const BULK_BATCH_CHARS = 12_000;

export type BulkProposal = Pick<KeyEntry, "key" | "model" | "recordId" | "field" | "source" | "rich"> & { value: string };
export type BulkPreview = {
  lang: string;
  proposals: BulkProposal[];
  /** Missing rows (for this language) that come after this batch. */
  remaining: number;
  totalMissing: number;
  cost: { model: string; inputTokens: number; outputTokens: number; usd: number | null };
};

const meaningful = (value: string) => value.replace(/<[^>]*>/g, "").replace(/&nbsp;|&#160;/gi, " ").trim().length > 0;
const clean = (field: string, value: string) => isRichField(field) ? sanitizeBody(value) : sanitizePlain(value);
const ref = (model: string, recordId: string, field: string) => `${model}|${recordId}|${field}`;

export function assertBulkLanguage(lang: string): void {
  if (lang === "sl" || !(CONTENT_LANGS as readonly string[]).includes(lang)) {
    throw new BulkTranslationInputError(`Neznan ciljni jezik: ${lang}`);
  }
}
export class BulkTranslationInputError extends Error {}

/** Translatable rows of this tenant that have no (non-empty) translation in `lang`. */
export async function missingTranslationKeys(tenant: Tenant, lang: string): Promise<KeyEntry[]> {
  // The postal address is one canonical value for all languages; never translated.
  const keys = (await buildKeyList(tenant)).filter((k) => !(k.model === "tenant" && k.field === "address"));
  const recordIds = [...new Set(keys.map((k) => k.recordId))];
  const rows = recordIds.length
    ? await db.select().from(translationsTable)
      .where(and(inArray(translationsTable.recordId, recordIds), eq(translationsTable.lang, lang)))
    : [];
  const done = new Set(rows.filter((r) => meaningful(r.value ?? "")).map((r) => ref(r.model, r.recordId, r.field)));
  return keys.filter((k) => !done.has(ref(k.model, k.recordId, k.field)));
}

type Client = Pick<typeof openai, "chat">;

export async function previewBulkTranslation(
  tenant: Tenant,
  lang: string,
  offset: number,
  client: Client = openai,
  retryOptions?: TranslationRetryOptions,
): Promise<BulkPreview> {
  assertBulkLanguage(lang);
  const missing = await missingTranslationKeys(tenant, lang);
  const start = Math.max(0, Math.min(offset, missing.length));
  const batch: KeyEntry[] = [];
  let chars = 0;
  for (const entry of missing.slice(start)) {
    if (batch.length >= BULK_BATCH_ROWS || (batch.length > 0 && chars + entry.source.length > BULK_BATCH_CHARS)) break;
    batch.push(entry);
    chars += entry.source.length;
  }
  const empty = { model: BULK_TRANSLATION_MODEL, inputTokens: 0, outputTokens: 0, usd: 0 };
  if (batch.length === 0) return { lang, proposals: [], remaining: 0, totalMissing: missing.length, cost: empty };

  const language = LANGUAGE_REGISTRY.find((l) => l.code === lang)?.name ?? lang;
  const response = await withTranslationRetries(() => client.chat.completions.create({
    model: BULK_TRANSLATION_MODEL,
    max_completion_tokens: 16_384,
    response_format: { type: "json_object" },
    messages: [{
      role: "system",
      content: `You translate a holiday-accommodation guest guide from Slovenian into ${language} (${lang}). Translate each supplied text faithfully. Preserve meaning, numbers, prices, times, phone numbers, e-mail addresses, URLs and allowed HTML tags exactly. Keep proper names of the accommodation, places, businesses and people unchanged unless a well-established ${language} exonym exists. Do not add facts, claims, explanations or content. French uses vous, Dutch uses je, Croatian is polite and natural. Return JSON only: {"translations":[{"id":number,"text":string}]} with exactly one entry for every supplied id.`,
    }, {
      role: "user",
      content: JSON.stringify({ items: batch.map((entry, id) => ({ id, html: entry.rich, text: entry.source })) }),
    }],
  }, { maxRetries: 0 }), retryOptions);

  let translations: Array<{ id: number; text: string }>;
  try {
    const parsed = JSON.parse(response.choices[0]?.message?.content ?? "") as { translations?: unknown };
    if (!Array.isArray(parsed.translations)) throw new Error();
    translations = parsed.translations as Array<{ id: number; text: string }>;
  } catch {
    throw new TranslationFailure("invalid_output", null, null);
  }
  const byId = new Map<number, string>();
  for (const row of translations) {
    if (!row || typeof row.id !== "number" || typeof row.text !== "string" || byId.has(row.id)) {
      throw new TranslationFailure("invalid_output", null, null);
    }
    byId.set(row.id, row.text);
  }
  if (byId.size !== batch.length) throw new TranslationFailure("invalid_output", null, null);
  const proposals = batch.map((entry, id) => {
    const text = byId.get(id);
    if (text === undefined) throw new TranslationFailure("invalid_output", null, null);
    const value = clean(entry.field, text);
    if (!meaningful(value)) throw new TranslationFailure("invalid_output", null, null);
    return { key: entry.key, model: entry.model, recordId: entry.recordId, field: entry.field, source: entry.source, rich: entry.rich, value };
  });

  const usage = (response as unknown as { usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number; prompt_tokens_details?: { cached_tokens?: number } } }).usage;
  const inputTokens = usage?.prompt_tokens ?? 0;
  const outputTokens = usage?.completion_tokens ?? 0;
  return {
    lang,
    proposals,
    remaining: Math.max(0, missing.length - start - batch.length),
    totalMissing: missing.length,
    cost: {
      model: BULK_TRANSLATION_MODEL, inputTokens, outputTokens,
      usd: usage ? usage.cost ?? calculateCreatorC1Cost({
        inputTokens, outputTokens, cachedInputTokens: usage.prompt_tokens_details?.cached_tokens ?? 0, cacheWriteTokens: 0,
      }) : null,
    },
  };
}

export type BulkConfirmEntry = { model: string; recordId: string; field: string; source: string; value: string };
export type BulkConfirmReport = { set: number; skippedExisting: number; skippedChanged: number };

/** Writes only still-missing rows whose Slovenian source equals the previewed one. */
export async function confirmBulkTranslation(tenant: Tenant, lang: string, entries: BulkConfirmEntry[]): Promise<BulkConfirmReport> {
  assertBulkLanguage(lang);
  const report: BulkConfirmReport = { set: 0, skippedExisting: 0, skippedChanged: 0 };
  const keys = new Map((await buildKeyList(tenant))
    .filter((k) => !(k.model === "tenant" && k.field === "address"))
    .map((k) => [ref(k.model, k.recordId, k.field), k]));
  await db.transaction(async (tx) => {
    const recordIds = [...new Set(entries.map((e) => e.recordId))];
    const rows = recordIds.length
      ? await tx.select().from(translationsTable)
        .where(and(inArray(translationsTable.recordId, recordIds), eq(translationsTable.lang, lang)))
      : [];
    const existing = new Map(rows.map((r) => [ref(r.model, r.recordId, r.field), r]));
    const seen = new Set<string>();
    for (const entry of entries) {
      const id = ref(entry.model, entry.recordId, entry.field);
      const key = keys.get(id);
      const value = clean(entry.field, entry.value);
      if (!key || key.source !== entry.source || !meaningful(value)) { report.skippedChanged++; continue; }
      const row = existing.get(id);
      if (seen.has(id) || (row && meaningful(row.value ?? ""))) { report.skippedExisting++; continue; }
      seen.add(id);
      if (row) {
        await tx.update(translationsTable).set({ value, stale: false, updatedAt: new Date() }).where(eq(translationsTable.id, row.id));
      } else {
        await tx.insert(translationsTable).values({ model: entry.model, recordId: entry.recordId, field: entry.field, lang, value, stale: false });
      }
      report.set++;
    }
  });
  return report;
}
