import type { EventSchedule } from "@workspace/db";

/**
 * Event dates from the event's own text (owner, Dec 2026). Imported events
 * often carry their date only in the description, e.g. »Od 26. 11. 2026 do
 * 1. 1. 2027.« or »17. 12. 2026 od 15:00 do 18:00«. This deterministic reader
 * turns a text with exactly ONE date expression into a schedule; it never
 * guesses a missing year, an end time or a date the text does not state, and
 * refuses texts with several terms or several different times.
 *
 * - range D. M. [YYYY] do D. M. YYYY → every day in that period (all day, or
 *   with »od HH:MM do HH:MM« when stated);
 * - single D. M. YYYY + »od HH:MM do HH:MM« → one-off schedule;
 * - single D. M. YYYY + »ob HH:MM« → eventStart (start only, no invented end);
 * - single D. M. YYYY without time → one-off all-day schedule.
 */

export type EventDateResult =
  | { kind: "eventStart"; eventStart: string; evidence: string; label: string }
  | { kind: "schedule"; schedule: EventSchedule; evidence: string; label: string };

const ALL_DAYS: NonNullable<EventSchedule["days"]> = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

const pad = (n: number) => String(n).padStart(2, "0");

function dateKey(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
}

function clock(h: string, m: string): string | null {
  const hour = Number(h);
  const minute = Number(m);
  if (hour > 23 || minute > 59) return null;
  return `${pad(hour)}:${pad(minute)}`;
}

const human = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return `${d}. ${m}. ${y}`;
};

// Start day may omit its month (»od 10. do 12. 12. 2026«, »10.–12. 12. 2026«).
const RANGE = /(?:\bod\s+)?(\d{1,2})\.\s*(?:(\d{1,2})\.\s*)?(\d{4})?\s*(?:do|–|—|-)\s*(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/gi;
const SINGLE = /(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/g;
const SPAN = /\bod\s+(\d{1,2})[:.](\d{2})\s*(?:h\s*)?(?:do|–|—|-)\s*(\d{1,2})[:.](\d{2})/gi;
const AT = /\bob\s+(\d{1,2})[:.](\d{2})/gi;

export type EventDateReading = { result: EventDateResult; reason: null } | { result: null; reason: string };

const NO_DATE = "Opis ne navaja datuma (npr. »17. 12. 2026« ali »Od 2. 12. 2026 do 31. 12. 2026«).";
const MANY_DATES = "Opis navaja več terminov — vpišite jih ročno v urejevalniku dogodka.";
const MANY_TIMES = "Opis navaja več različnih ur — vpišite termin ročno v urejevalniku dogodka.";
const END_ONLY = "Opis navaja samo zadnji dan (»Do …«), ne začetka — vpišite termin ročno.";

type DateExpr = { index: number; end: number; text: string; range: RegExpExecArray | null; single: RegExpExecArray | null };

function dateExpressions(plain: string): DateExpr[] {
  const out: DateExpr[] = [];
  for (const m of plain.matchAll(RANGE)) out.push({ index: m.index!, end: m.index! + m[0].length, text: m[0].trim(), range: m as RegExpExecArray, single: null });
  for (const m of plain.matchAll(SINGLE)) {
    const index = m.index!;
    if (out.some((e) => e.range && index >= e.index && index < e.end)) continue;
    out.push({ index, end: index + m[0].length, text: m[0].trim(), range: null, single: m as RegExpExecArray });
  }
  return out.sort((a, b) => a.index - b.index);
}

function times(text: string): { from: string; to: string | null } | null | "many" {
  const found = new Map<string, { from: string; to: string | null }>();
  for (const span of text.matchAll(SPAN)) {
    const from = clock(span[1]!, span[2]!);
    const to = clock(span[3]!, span[4]!);
    // A span past midnight cannot be a same-day schedule; keep only the start.
    if (from && to) found.set(`${from}-${to}`, to > from ? { from, to } : { from, to: null });
  }
  if (!found.size) {
    for (const at of text.matchAll(AT)) {
      const from = clock(at[1]!, at[2]!);
      if (from) found.set(from, { from, to: null });
    }
  }
  if (found.size > 1) return "many";
  return found.values().next().value ?? null;
}

/**
 * Conservative: exactly one date expression (a single date or one period) and
 * at most one distinct time. Several terms, several times or an end-only
 * »Do …« date return a reason instead of a guess.
 */
export function readEventDate(text: string): EventDateReading {
  const plain = text.replace(/\s+/g, " ").trim();
  const exprs = plain ? dateExpressions(plain) : [];
  if (!exprs.length) return { result: null, reason: NO_DATE };
  if (new Set(exprs.map((e) => e.text)).size > 1) return { result: null, reason: MANY_DATES };
  const expr = exprs[0]!;
  const time = times(plain);
  if (time === "many") return { result: null, reason: MANY_TIMES };
  if (expr.range) {
    const range = expr.range;
    const endYear = Number(range[6]);
    const endMonth = Number(range[5]);
    const startMonth = range[2] ? Number(range[2]) : endMonth;
    const startYear = range[3] ? Number(range[3]) : startMonth > endMonth ? endYear - 1 : endYear;
    const validFrom = dateKey(startYear, startMonth, Number(range[1]));
    const validTo = dateKey(endYear, endMonth, Number(range[4]));
    if (!validFrom || !validTo || validTo <= validFrom) return { result: null, reason: NO_DATE };
    const withTimes = time && time.to ? { timeFrom: time.from, timeTo: time.to } : { timeFrom: "", timeTo: "" };
    return { reason: null, result: {
      kind: "schedule",
      schedule: { type: "weekly", days: ALL_DAYS, validFrom, validTo, ...withTimes },
      evidence: expr.text,
      label: `vsak dan ${human(validFrom)} – ${human(validTo)}${withTimes.timeFrom ? `, ${withTimes.timeFrom}–${withTimes.timeTo}` : ", ves dan"}`,
    } };
  }
  const single = expr.single!;
  if (/\bdo\s*$/i.test(plain.slice(Math.max(0, expr.index - 4), expr.index))) return { result: null, reason: END_ONLY };
  const date = dateKey(Number(single[3]), Number(single[2]), Number(single[1]));
  if (!date) return { result: null, reason: NO_DATE };
  if (time?.to) {
    return { reason: null, result: {
      kind: "schedule",
      schedule: { type: "once", date, timeFrom: time.from, timeTo: time.to },
      evidence: expr.text,
      label: `${human(date)}, ${time.from}–${time.to}`,
    } };
  }
  if (time) {
    return { reason: null, result: { kind: "eventStart", eventStart: `${date}T${time.from}:00`, evidence: expr.text, label: `${human(date)} ob ${time.from}` } };
  }
  return { reason: null, result: {
    kind: "schedule",
    schedule: { type: "once", date, timeFrom: "", timeTo: "" },
    evidence: expr.text,
    label: `${human(date)}, ves dan`,
  } };
}

export function eventDateFromText(text: string): EventDateResult | null {
  return readEventDate(text).result;
}
