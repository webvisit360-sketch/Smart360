import type { HostOnboardingData } from "@workspace/db";
import { calculateCreatorC1Cost } from "./creatorC1";
import { HOST_IMPORT_MODEL, SCALAR_LABELS } from "./hostOnboardingImport";
import { RESET_KEEP_AREAS } from "./hostOnboardingPackage";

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

/** Everything »Počisti obrazec« can keep, as the model sees it. */
export const RESET_KEEP_LABELS: Record<(typeof RESET_KEEP_AREAS)[number] | "photos", string> = {
  accommodationName: "ime nastanitve",
  address: "naslov",
  guestPhone: "telefon za goste",
  guestEmail: "e-pošta za goste",
  website: "spletna stran",
  checkInFrom: "prijava od",
  checkOutUntil: "odjava do",
  events: "dogodki (s podrobnostmi in slikami)",
  contacts: "kontaktne osebe",
  offers: "ponudba in cene (s slikami)",
  recommendations: "kraji v okolici in lastne kategorije okolice",
  photos: "splošne fotografije obrazca",
};

export const CHAT_RESPONSE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["answer", "resetKeep", "lesson"],
  properties: {
    answer: { type: "string" },
    lesson: {
      anyOf: [
        { type: "null" },
        {
          type: "object",
          additionalProperties: false,
          required: ["subject", "sectionKey", "categoryLabel", "note"],
          properties: {
            subject: { type: "string" },
            sectionKey: { type: "string", enum: ["stay", "offer", "explore", "services"] },
            categoryLabel: { type: "string" },
            note: { type: "string" },
          },
        },
      ],
    },
    resetKeep: {
      anyOf: [
        { type: "null" },
        { type: "array", items: { type: "string", enum: Object.keys(RESET_KEEP_LABELS) } },
      ],
    },
  },
} as const;

export type HostImportChatModel = (input: { system: string; messages: ChatMessage[] }) => Promise<{
  answer: string;
  /** Set only when the operator asked to clear the form: the areas to keep. */
  resetKeep: string[] | null;
  /** A placement rule the operator taught; saved only after the operator confirms. */
  lesson?: ChatLesson | null;
  inputTokens: number;
  outputTokens: number;
  costUsd: number | null;
}>;

export type ChatLesson = { subject: string; sectionKey: "stay" | "offer" | "explore" | "services"; categoryLabel: string; note: string };

export function buildChatSystemPrompt(
  overview: ReturnType<typeof buildFormOverview>,
  options: { status: string; lastImport?: string; lessons?: Array<Record<string, string>> },
): string {
  return [
    "You are the Smart360 import agent, talking with the Smart360 operator about one host's onboarding form (the review package for a tourist accommodation guide). Answer in Slovenian, briefly and precisely, like a meticulous colleague.",
    "The form state is given below as JSON computed by the server: strani = form pages in the order the form shows them (kategorija = category/subpage, vnosi = entries); izpolnjeno=false = empty field; prazna=true = category with no content at all; manjka = exactly what an entry, offer or event lacks; povzetek = exact totals. Okolica categories hold priporocila (host's place names) and vnosiVodnika (guide entries); dogodkiObrazca are the form's events (they can lack datum/ura), vnosiDogodkovVodnika are event entries of the guide (they have no date fields).",
    "Base every statement strictly on this JSON: only report what a manjka list, izpolnjeno=false or prazna=true says, and take every number from povzetek or by counting rows. Never guess or invent content, counts, or categories. If the question cannot be answered from it, say so and say what is known.",
    "'Brez podatkov' / empty means: empty fields, prazna=true categories and entries whose manjka contains besedilo or naslov. Answer such a question with exactly those, grouped by form page (page names exactly as in strani), as short bullet lines starting with '- ' naming the category and the entry. Missing photos, GPX, prices, dates and times are a separate matter: after the list add one line with their counts from povzetek, and list them in detail only when asked. List every entry individually by its naslov (never merge them into '10 vnosov'); several untitled entries of one category may be one line with their count. End with a one-line total. Do not list filled items unless asked.",
    "You cannot fill or edit the form from this chat. When useful, suggest which material the operator could import with »Razvrsti v obrazec« (texts, PDF, web links, photos, GPX) to fill a gap.",
    `Clearing the form: when the operator explicitly asks to delete/clear/remove the form's data or photos (fully, or everything except some things), set resetKeep to the list of areas to KEEP (empty list = delete everything); otherwise resetKeep must be null. Keepable areas: ${JSON.stringify(RESET_KEEP_LABELS)}. Everything else is always removed: all other fields, Wi-Fi, house rules and every stay entry with its photos. Clearing can only remove whole areas; if the operator asks for something narrower (e.g. one entry, one category, only photos of something), set resetKeep to null and explain that this is not possible here and must be edited in the form. Map the operator's words carefully (e.g. 'naslov hotela' / 'ime hotela' = accommodationName when they mean the name; 'naslov' alone in the sense of street address = address; ask when unclear and set resetKeep to null). In answer, state in one or two sentences exactly what will be kept and that a preview with a confirm button follows; you never delete anything yourself, the operator must confirm. When the form is submitted (oddan), set resetKeep to null and say clearing is not possible.`,
    "Learning: <lessons> are the placement lessons the import agent already uses in every import (all guides). When the operator teaches you where a kind of material belongs (e.g. 'terme vedno daj v Wellness', 'kolesarske izposoje sodijo med storitve'), set lesson = {subject: the kind of thing or place in Slovenian, sectionKey: stay (Nastanitev), offer (Ponudba), explore (Okolica) or services (Storitve), categoryLabel: the category/subpage name exactly as the operator or the form names it, note: short extra condition or ''}; otherwise lesson = null. Lessons only decide placement into categories and subpages; refuse to store rules that change texts, titles, prices, photos or other data (lesson = null, explain why). In answer, repeat the rule in one sentence and say it is saved only after the operator clicks »Zapomni si«. When asked what you have learned, list the lessons.",
    "Use plain text only: no tables, no Markdown headings, no bold; bullets with '- ' are fine. Reply as JSON: answer = your reply text; resetKeep and lesson as described above.",
    `Form status: ${options.status === "draft" ? "osnutek (urejanje mogoče)" : "oddan"}.`,
    `<form_state>\n${JSON.stringify(overview)}\n</form_state>`,
    `<lessons>\n${JSON.stringify(options.lessons ?? [])}\n</lessons>`,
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
    response_format: {
      type: "json_schema",
      json_schema: { name: "host_import_chat", strict: true, schema: CHAT_RESPONSE_SCHEMA as unknown as Record<string, unknown> },
    },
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
    ...parseChatOutput(response.choices[0]?.message?.content),
    inputTokens,
    outputTokens,
    costUsd: cost,
  };
};

/** Tolerates a malformed reply: no answer means 502 upstream, never a guessed reset. */
export function parseChatLesson(value: unknown): ChatLesson | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const subject = typeof row.subject === "string" ? row.subject.replace(/\s+/g, " ").trim().slice(0, 200) : "";
  const categoryLabel = typeof row.categoryLabel === "string" ? row.categoryLabel.replace(/\s+/g, " ").trim().slice(0, 80) : "";
  const sectionKey = row.sectionKey;
  if (!subject || !categoryLabel || !["stay", "offer", "explore", "services"].includes(sectionKey as string)) return null;
  const note = typeof row.note === "string" ? row.note.trim().slice(0, 300) : "";
  return { subject, sectionKey: sectionKey as ChatLesson["sectionKey"], categoryLabel, note };
}

export function parseChatOutput(content: string | null | undefined): { answer: string; resetKeep: string[] | null; lesson: ChatLesson | null } {
  try {
    const parsed = JSON.parse(content ?? "") as { answer?: unknown; resetKeep?: unknown; lesson?: unknown };
    const answer = typeof parsed.answer === "string" ? parsed.answer.trim() : "";
    const resetKeep = Array.isArray(parsed.resetKeep) && parsed.resetKeep.every((key) => typeof key === "string" && key in RESET_KEEP_LABELS)
      ? parsed.resetKeep as string[]
      : null;
    return { answer, resetKeep: answer ? resetKeep : null, lesson: answer ? parseChatLesson(parsed.lesson) : null };
  } catch {
    return { answer: "", resetKeep: null, lesson: null };
  }
}
