import type { EventSchedule } from "@workspace/db";

/**
 * Event dates from the event's own text (owner, Dec 2026). Imported events
 * often carry their date only in the description, e.g. »Od 26. 11. 2026 do
 * 1. 1. 2027.« or »17. 12. 2026 od 15:00 do 18:00«. This deterministic reader
 * turns the FIRST explicit date expression into a schedule; it never guesses
 * a missing year, an end time or a date the text does not state.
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

const RANGE = /(?:\bod\s+)?(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})?\s*(?:do|–|—|-)\s*(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/i;
const SINGLE = /(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/;
const SPAN = /\bod\s+(\d{1,2})[:.](\d{2})\s*(?:h\s*)?(?:do|–|—|-)\s*(\d{1,2})[:.](\d{2})/i;
const AT = /\bob\s+(\d{1,2})[:.](\d{2})/i;

function times(text: string): { from: string; to: string } | { from: string; to: null } | null {
  const span = SPAN.exec(text);
  if (span) {
    const from = clock(span[1]!, span[2]!);
    const to = clock(span[3]!, span[4]!);
    // A span past midnight cannot be a same-day schedule; keep only the start.
    if (from && to) return to > from ? { from, to } : { from, to: null };
  }
  const at = AT.exec(text);
  if (at) {
    const from = clock(at[1]!, at[2]!);
    if (from) return { from, to: null };
  }
  return null;
}

export function eventDateFromText(text: string): EventDateResult | null {
  const plain = text.replace(/\s+/g, " ").trim();
  if (!plain) return null;
  const range = RANGE.exec(plain);
  const single = SINGLE.exec(plain);
  if (range && (!single || range.index <= single.index)) {
    const endYear = Number(range[6]);
    const endMonth = Number(range[5]);
    const startMonth = Number(range[2]);
    const startYear = range[3] ? Number(range[3]) : startMonth > endMonth ? endYear - 1 : endYear;
    const validFrom = dateKey(startYear, startMonth, Number(range[1]));
    const validTo = dateKey(endYear, endMonth, Number(range[4]));
    if (!validFrom || !validTo || validTo < validFrom) return null;
    const time = times(plain.slice(range.index));
    const withTimes = time && time.to ? { timeFrom: time.from, timeTo: time.to } : { timeFrom: "", timeTo: "" };
    return {
      kind: "schedule",
      schedule: { type: "weekly", days: ALL_DAYS, validFrom, validTo, ...withTimes },
      evidence: range[0]!.trim(),
      label: `vsak dan ${human(validFrom)} – ${human(validTo)}${withTimes.timeFrom ? `, ${withTimes.timeFrom}–${withTimes.timeTo}` : ", ves dan"}`,
    };
  }
  if (!single) return null;
  const date = dateKey(Number(single[3]), Number(single[2]), Number(single[1]));
  if (!date) return null;
  const time = times(plain.slice(single.index));
  if (time?.to) {
    return {
      kind: "schedule",
      schedule: { type: "once", date, timeFrom: time.from, timeTo: time.to },
      evidence: single[0]!.trim(),
      label: `${human(date)}, ${time.from}–${time.to}`,
    };
  }
  if (time) {
    return { kind: "eventStart", eventStart: `${date}T${time.from}:00`, evidence: single[0]!.trim(), label: `${human(date)} ob ${time.from}` };
  }
  return {
    kind: "schedule",
    schedule: { type: "once", date, timeFrom: "", timeTo: "" },
    evidence: single[0]!.trim(),
    label: `${human(date)}, ves dan`,
  };
}
