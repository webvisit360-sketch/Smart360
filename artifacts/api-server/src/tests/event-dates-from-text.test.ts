import { test } from "node:test";
import assert from "node:assert/strict";
import { eventDateFromText, readEventDate } from "../lib/eventDatesFromText";
import { validateEventSchedule } from "../lib/eventSchedule";

test("period from description becomes an all-day daily season", () => {
  const r = eventDateFromText("Od 26. 11. 2026 do 1. 1. 2027. Praznične tržnice.");
  assert.equal(r?.kind, "schedule");
  if (r?.kind !== "schedule") return;
  assert.deepEqual(r.schedule, { type: "weekly", days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], validFrom: "2026-11-26", validTo: "2027-01-01", timeFrom: "", timeTo: "" });
  assert.equal(validateEventSchedule(r.schedule).success, true);
});

test("start year is inferred only from the stated end year", () => {
  const r = eventDateFromText("Od 26. 11. do 1. 1. 2027");
  assert.equal(r?.kind === "schedule" && r.schedule.validFrom, "2026-11-26");
});

test("single date with span is one-off; with start only it stays a start", () => {
  const a = eventDateFromText("17. 12. 2026 od 15:00 do 18:00");
  assert.deepEqual(a?.kind === "schedule" && a.schedule, { type: "once", date: "2026-12-17", timeFrom: "15:00", timeTo: "18:00" });
  const b = eventDateFromText("24. 12. 2026 ob 00:00. Na spletu");
  assert.equal(b?.kind === "eventStart" && b.eventStart, "2026-12-24T00:00:00");
});

test("no explicit date means no proposal", () => {
  assert.equal(eventDateFromText("Od 15:00 do 18:00 v središču kraja."), null);
  assert.equal(eventDateFromText("31. 2. 2026"), null);
});

test("validator accepts all-day only with both empty times and a bounded period", () => {
  assert.equal(validateEventSchedule({ type: "once", date: "2026-12-17", timeFrom: "", timeTo: "" }).success, true);
  assert.equal(validateEventSchedule({ type: "weekly", days: ["mon"], timeFrom: "", timeTo: "" }).success, false);
  assert.equal(validateEventSchedule({ type: "once", date: "2026-12-17", timeFrom: "10:00", timeTo: "" }).success, false);
});

test("several terms, several times or an end-only date are never guessed", () => {
  assert.match(readEventDate("Od 10. do 12. 12. 2026 ter od 17. do 19. 12. 2026, vsak dan od 15:00 do 18:00.").reason!, /več terminov/);
  assert.match(readEventDate("31. 12. 2026. V razporedu od 09:00 do 13:00, v opisu od 09:00 do 12:00.").reason!, /več različnih ur/);
  assert.match(readEventDate("Do 29. 11. 2026. Moravske Toplice.").reason!, /samo zadnji dan/);
  // The same date repeated is still one term.
  assert.equal(eventDateFromText("24. 12. 2026 ob 00:00. Premiera 24. 12. 2026.")!.label, "24. 12. 2026 ob 00:00");
  // Start day without its month.
  const r = eventDateFromText("Od 17. do 19. 12. 2026.");
  assert.ok(r && r.kind === "schedule");
  assert.equal(r.schedule.validFrom, "2026-12-17");
  assert.equal(r.schedule.validTo, "2026-12-19");
});

test("a range past midnight ends the next day", () => {
  const r = eventDateFromText("31. 12. 2026 od 22:00 do 02:00. Silvestrovanje.");
  assert.ok(r && r.kind === "schedule");
  assert.deepEqual(r.schedule, { type: "once", date: "2026-12-31", timeFrom: "22:00", timeTo: "02:00" });
});
