import type { HostOnboardingData } from "@workspace/db";
import { calculateCreatorC1Cost } from "./creatorC1";
import { HOST_IMPORT_MODEL, SCALAR_LABELS } from "./hostOnboardingImport";

/**
 * »Vprašaj agenta«: the operator talks to the import agent about the current
 * form. The server computes the form overview (what is filled, what is
 * empty) deterministically; the model only reads and explains it, so its
 * answers about missing content cannot be invented. Read-only: the chat
 * never changes the form.
 */

export const CHAT_MAX_MESSAGES = 24;
export const CHAT_MAX_MESSAGE_CHARS = 4000;
const CHAT_MAX_CONTEXT_CHARS = 12_000;

export type ChatMessage = { role: "user" | "assistant"; content: string };

type Category = { id: string; key: string; label: string };
type Section = { key: "stay" | "offer"; title?: string; categories: Category[] };

export type FormOverviewInput = {
  data: HostOnboardingData;
  contentSections: Section[];
  recommendationCategories: Array<{ key: string; label: string }>;
  generalPhotos: number;
};

const plain = (html: string | null | undefined) =>
  (html ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

const ROUTE_CATEGORY = /^(bike|hike|run|activities|walk|trail|cycling|hiking)/i;

type EntryState = { naslov: string; manjka: string[]; fotografij: number };

/** The form page by page, in the order the form shows it, with explicit gaps. */
export function buildFormOverview(input: FormOverviewInput) {
  const d = input.data;
  const items = d.canonicalItems ?? [];
  const media = d.media ?? [];
  const photosOf = (itemId: string) => media.filter((row) => row.itemId === itemId && row.kind === "image").length;
  const totals = { praznaPolja: 0, prazneKategorije: 0, vnosiBrezBesedila: 0, vnosiBrezFotografij: 0, potiBrezGpx: 0, dogodkiBrezDatumaAliUre: 0, ponudbeBrezCene: 0 };
  const entry = (item: (typeof items)[number], withGpx: boolean): EntryState => {
    const manjka: string[] = [];
    const photos = photosOf(item.id);
    if (!plain(item.title)) manjka.push("naslov");
    if (!plain(item.body)) { manjka.push("besedilo"); totals.vnosiBrezBesedila += 1; }
    if (!photos) { manjka.push("fotografije"); totals.vnosiBrezFotografij += 1; }
    if (withGpx && !item.gpxRoute) { manjka.push("GPX"); totals.potiBrezGpx += 1; }
    return { naslov: plain(item.title) || "(brez naslova)", manjka, fotografij: photos };
  };
  const empty = <T,>(rows: T[]) => {
    if (!rows.length) totals.prazneKategorije += 1;
    return rows.length === 0;
  };
  const field = (key: keyof typeof SCALAR_LABELS) => {
    const filled = Boolean(d[key]?.trim());
    if (!filled) totals.praznaPolja += 1;
    return { polje: SCALAR_LABELS[key], izpolnjeno: filled };
  };
  const stay = input.contentSections.find((s) => s.key === "stay");
  const offer = input.contentSections.find((s) => s.key === "offer");
  const stayCategory = (key: string) => stay?.categories.find((c) => c.key === key);
  const stayEntries = (category: Category | undefined) =>
    category ? items.filter((row) => row.categoryId === category.id).map((row) => entry(row, false)) : [];
  const exploreItems = items.filter((row) => ["explore", "services"].includes(row.sectionKey) && row.categoryKey !== "events");
  const eventItems = items.filter((row) => row.categoryKey === "events");

  const pages = [
    {
      stran: "1 Osnovni podatki",
      polja: (["accommodationName", "address", "guestPhone", "guestEmail", "website", "checkInFrom", "checkOutUntil"] as const).map(field),
      kontaktneOsebe: d.contacts.map((row) => ({ ime: row.name, telefon: Boolean(row.phone?.trim()) })),
    },
    {
      stran: "2 Wi-Fi",
      polja: [field("wifiName"), field("wifiPassword")],
      vnosi: stayEntries(stayCategory("wifi")),
    },
    {
      stran: "3 Hišni red, parkiranje, posebnosti",
      polja: [field("houseRulesParking")],
      vnosi: stayEntries(stayCategory("house")),
    },
    {
      stran: `4 ${stay?.title || "Nastanitev"}`,
      kategorije: (stay?.categories ?? []).filter((c) => c.key !== "wifi" && c.key !== "house").map((category) => {
        const vnosi = stayEntries(category);
        return { kategorija: category.label, prazna: empty(vnosi), vnosi };
      }),
    },
    {
      stran: `5 ${offer?.title || "Ponudba"}`,
      kategorije: (offer?.categories ?? []).map((category) => {
        const ponudbe = d.offers.filter((row) => row.categoryId === category.id).map((row) => {
          const cena = Boolean(row.price?.trim());
          if (!cena) totals.ponudbeBrezCene += 1;
          return { ime: row.name, manjka: cena ? [] : ["cena"] };
        });
        const vnosi = items.filter((row) => row.categoryId === category.id).map((row) => entry(row, false));
        return { kategorija: category.label, prazna: empty([...ponudbe, ...vnosi]), ponudbe, vnosi };
      }),
      ponudbeBrezKategorije: d.offers.filter((row) => !row.categoryId).map((row) => row.name),
    },
    {
      stran: "6 Kaj priporočate v okolici",
      kategorije: input.recommendationCategories.map((category) => {
        const places = exploreItems.filter((row) => row.categoryKey === category.key);
        const priporocila = d.recommendations.filter((row) => row.categoryId === category.key).map((row) => row.name);
        const vnosiVodnika = places.map((row) => entry(row, ROUTE_CATEGORY.test(category.key)));
        return { kategorija: category.label, prazna: empty([...priporocila, ...vnosiVodnika]), priporocila, vnosiVodnika };
      }),
      dogodkiObrazca: d.events.map((row) => {
        const manjka = [!row.date ? "datum" : null, !row.time ? "ura" : null].filter((v): v is string => v !== null);
        if (manjka.length) totals.dogodkiBrezDatumaAliUre += 1;
        return { ime: row.name, datum: row.date || null, ura: row.time || null, manjka };
      }),
      vnosiDogodkovVodnika: eventItems.map((row) => entry(row, false)),
      svojeKategorije: d.customCategories.map((row) => ({ kategorija: row.name, vnosov: row.entries.length })),
    },
    {
      stran: "7 Splošne fotografije",
      naslovnaFotografija: Boolean(d.hero?.url),
      splosnihFotografij: input.generalPhotos,
      videov: media.filter((row) => row.itemId === null && row.kind === "video").length,
    },
  ];
  return { strani: pages, povzetek: totals };
}

export type HostImportChatModel = (input: { system: string; messages: ChatMessage[] }) => Promise<{
  answer: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number | null;
}>;

export function buildChatSystemPrompt(
  overview: ReturnType<typeof buildFormOverview>,
  options: { status: string; lastImport?: string },
): string {
  return [
    "You are the Smart360 import agent, talking with the Smart360 operator about one host's onboarding form (the review package for a tourist accommodation guide). Answer in Slovenian, briefly and precisely, like a meticulous colleague.",
    "The form state is given below as JSON computed by the server: strani = form pages in the order the form shows them (kategorija = category/subpage, vnosi = entries); izpolnjeno=false = empty field; prazna=true = category with no content at all; manjka = exactly what an entry, offer or event lacks; povzetek = exact totals. Okolica categories hold priporocila (host's place names) and vnosiVodnika (guide entries); dogodkiObrazca are the form's events (they can lack datum/ura), vnosiDogodkovVodnika are event entries of the guide (they have no date fields).",
    "Base every statement strictly on this JSON: only report what a manjka list, izpolnjeno=false or prazna=true says, and take every number from povzetek or by counting rows. Never guess or invent content, counts, or categories. If the question cannot be answered from it, say so and say what is known.",
    "'Brez podatkov' / empty means: empty fields, prazna=true categories and entries whose manjka contains besedilo or naslov. Answer such a question with exactly those, grouped by form page (page names exactly as in strani), as short bullet lines starting with '- ' naming the category and the entry. Missing photos, GPX, prices, dates and times are a separate matter: after the list add one line with their counts from povzetek, and list them in detail only when asked. List every entry individually by its naslov (never merge them into '10 vnosov'); several untitled entries of one category may be one line with their count. End with a one-line total. Do not list filled items unless asked.",
    "You cannot change the form from this chat. When useful, suggest which material the operator could import with »Razvrsti v obrazec« (texts, PDF, web links, photos, GPX) to fill a gap.",
    "Use plain text only: no tables, no Markdown headings, no bold; bullets with '- ' are fine.",
    `Form status: ${options.status === "draft" ? "osnutek (urejanje mogoče)" : "oddan"}.`,
    `<form_state>\n${JSON.stringify(overview)}\n</form_state>`,
    options.lastImport ? `<last_import_report>\n${options.lastImport}\n</last_import_report>` : "",
  ].filter(Boolean).join("\n");
}

/** Accepts only a well-formed alternating conversation ending with a question. */
export function parseChatMessages(value: unknown): ChatMessage[] | null {
  if (!Array.isArray(value) || !value.length || value.length > CHAT_MAX_MESSAGES) return null;
  const messages: ChatMessage[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object") return null;
    const { role, content } = row as Record<string, unknown>;
    if ((role !== "user" && role !== "assistant") || typeof content !== "string") return null;
    const text = content.trim();
    if (!text || text.length > CHAT_MAX_MESSAGE_CHARS) return null;
    messages.push({ role, content: text });
  }
  return messages.at(-1)?.role === "user" ? messages : null;
}

export function parseLastImport(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.slice(0, CHAT_MAX_CONTEXT_CHARS);
}

let chatOverride: HostImportChatModel | null = null;
/** Tests inject a deterministic model; production uses the integration proxy. */
export function _setHostImportChatModelOverride(model: HostImportChatModel | null): void {
  chatOverride = model;
}

export const hostImportChatModel: HostImportChatModel = async (input) => {
  if (chatOverride) return chatOverride(input);
  const { openai } = await import("@workspace/integrations-openai-ai-server");
  const response = await openai.chat.completions.create({
    model: HOST_IMPORT_MODEL,
    reasoning_effort: "high",
    max_completion_tokens: 16_000,
    messages: [{ role: "system", content: input.system }, ...input.messages],
  }, { signal: AbortSignal.timeout(180_000) });
  const usage = (response as unknown as {
    usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
  }).usage;
  const inputTokens = usage?.prompt_tokens ?? 0;
  const outputTokens = usage?.completion_tokens ?? 0;
  const cost = calculateCreatorC1Cost({
    inputTokens,
    cachedInputTokens: usage?.prompt_tokens_details?.cached_tokens ?? 0,
    cacheWriteTokens: 0,
    outputTokens,
  });
  return {
    answer: (response.choices[0]?.message?.content ?? "").trim(),
    inputTokens,
    outputTokens,
    costUsd: cost,
  };
};
