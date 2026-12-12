import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isEventScheduleItem, scheduleDraft, scheduleFromDraft, validateSchedule } from "../components/admin/event-schedule-editor";

test("a new event needs a date and either both times or none (all day)", () => {
  const draft = scheduleDraft();
  assert.match(validateSchedule(draft) ?? "", /datum/);
  draft.date = "2026-06-15";
  // Both times empty = all day (owner, Dec 2026); a single time is still incomplete.
  assert.equal(validateSchedule(draft), null);
  draft.timeFrom = "09:00";
  assert.match(validateSchedule(draft) ?? "", /začetek in konec/);
  draft.timeTo = "10:00";
  assert.equal(validateSchedule(draft), null);
  assert.deepEqual(scheduleFromDraft(draft), {
    type: "once", date: "2026-06-15", timeFrom: "09:00", timeTo: "10:00",
  });
});

test("legacy timestamp prepopulates Ljubljana date and start but does not invent an end or save on opening", () => {
  const local = scheduleDraft(null, "2026-06-15T09:30:00");
  assert.equal(local.date, "2026-06-15");
  assert.equal(local.timeFrom, "09:30");
  assert.equal(local.timeTo, "");
  assert.notEqual(validateSchedule(local), null);
  const utc = scheduleDraft(null, "2026-06-14T22:05:00Z");
  assert.equal(utc.date, "2026-06-15");
  assert.equal(utc.timeFrom, "00:05");
  const malformed = scheduleDraft(null, "not-a-date");
  assert.match(validateSchedule(malformed) ?? "", /datum/);
});

test("editing a weekly schedule preserves the current values and submits only weekly fields", () => {
  const existing = {
    type: "weekly" as const, days: ["thu", "sun"] as const,
    timeFrom: "09:00", timeTo: "10:00",
    validFrom: "2026-06-01", validTo: "2026-09-30",
    locationText: "Healthy Corner", ageText: "18+", inCamp: false,
  };
  const draft = scheduleDraft({ ...existing, days: [...existing.days] });
  assert.equal(validateSchedule(draft), null);
  assert.deepEqual(scheduleFromDraft(draft), existing);
  draft.days = [];
  assert.match(validateSchedule(draft) ?? "", /vsaj en dan/);
  draft.days = ["mon"];
  draft.validTo = "2026-05-01";
  assert.match(validateSchedule(draft) ?? "", /sezone/);
  draft.validTo = "";
  draft.type = "once";
  draft.date = "2026-07-07";
  assert.equal(validateSchedule(draft), null);
  assert.deepEqual(scheduleFromDraft(draft), {
    type: "once", date: "2026-07-07", timeFrom: "09:00", timeTo: "10:00",
    locationText: "Healthy Corner", ageText: "18+", inCamp: false,
  });
});

test("an earlier end means the next day; equal times are rejected; extras can stay unspecified", () => {
  const draft = scheduleDraft();
  draft.date = "2026-02-30";
  draft.timeFrom = "23:30";
  draft.timeTo = "00:05";
  assert.match(validateSchedule(draft) ?? "", /datum/);
  draft.date = "2026-02-28";
  // 23:30–00:05 ends after midnight (owner, Dec 2026).
  assert.equal(validateSchedule(draft), null);
  draft.timeTo = "23:30";
  assert.match(validateSchedule(draft) ?? "", /Konec dogodka/);
  draft.timeTo = "23:40";
  assert.equal(validateSchedule(draft), null);
  assert.equal("inCamp" in scheduleFromDraft(draft), false);
});

test("editor keeps opening read-only, retains eventStart and uses the ordinary draft/write flow", () => {
  const editor = readFileSync(new URL("../components/admin/content-editor.tsx", import.meta.url), "utf8");
  assert.match(editor, /isEventScheduleItem\(sectionKey, category, item\)/);
  assert.match(editor, /sectionKey=\{section\.key\}/);
  assert.match(editor, /sectionKey=\{sectionKey\}/);
  assert.match(editor, /category=\{category\}/);
  assert.match(editor, /useState\(\(\) => scheduleDraft\(item\?\.eventSchedule, item\?\.eventStart\)\)/);
  assert.match(editor, /eventScheduleDraft: scheduleDraft\(item\?\.eventSchedule, item\?\.eventStart\)/);
  assert.match(editor, /if \(editingSchedule\) \{\s*const error = validateSchedule\(eventScheduleDraft\)/);
  assert.match(editor, /eventSchedule: scheduleFromDraft\(eventScheduleDraft\)/);
  // Saving a schedule sends no legacy eventStart field, so the old timestamp stays readable.
  assert.match(editor, /\? \{ eventSchedule: scheduleFromDraft\(eventScheduleDraft\) \}\s*: \{ eventStart: toEventStartIso\(eventStart\) \}/);
  assert.doesNotMatch(editor, /useEffect\(\(\) => \{\s*updateItem\(/);
});

test("Termin follows stored section/category identity rather than translated or custom display titles", () => {
  assert.equal(isEventScheduleItem("events", { key: "host-custom", layout: "text" }), true);
  assert.equal(isEventScheduleItem("events", undefined), true);
  assert.equal(isEventScheduleItem("explore", { key: "events", layout: "text" }), true);
  assert.equal(isEventScheduleItem(undefined, { key: "events", layout: "text" }), true);
  assert.equal(isEventScheduleItem(undefined, { key: "host-custom", layout: "events" }), true);
  assert.equal(isEventScheduleItem("my-events", { key: "host-custom", layout: "text" }), false);
  assert.equal(isEventScheduleItem("offer", { key: "host-custom", layout: "products" }), false);
  assert.equal(isEventScheduleItem("offer", undefined, { eventSchedule: { type: "once", date: "2026-09-30", timeFrom: "09:00", timeTo: "10:00" } }), true);
});

test("isolated fixture mounts production editor, validates in memory and never calls admin writes", () => {
  const fixture = readFileSync(new URL("./fixtures/event-schedule.tsx", import.meta.url), "utf8");
  const html = readFileSync(new URL("./fixtures/event-schedule.html", import.meta.url), "utf8");
  assert.match(html, /src="\.\/event-schedule\.tsx"/);
  assert.match(fixture, /from "\.\.\/\.\.\/components\/admin\/event-schedule-editor"/);
  assert.match(fixture, /<EventScheduleEditor draft=\{draft\} onChange=\{setDraft\} error=\{error\}/);
  assert.match(fixture, /const message = validateSchedule\(draft\)/);
  assert.match(fixture, /setSaved\(\{ eventSchedule: scheduleFromDraft\(draft\) \}\)/);
  assert.doesNotMatch(fixture, /\b(?:fetch|updateItem|createItem|localStorage)\s*\(/);
});
test("period od–do: dates only or with daily hours, stored as every-day weekly with both bounds", () => {
  const draft = scheduleDraft();
  draft.type = "period";
  draft.timeFrom = ""; draft.timeTo = "";
  assert.match(validateSchedule(draft) ?? "", /obdobja/);
  draft.validFrom = "2026-12-19"; draft.validTo = "2026-12-17";
  assert.match(validateSchedule(draft) ?? "", /pred prvim/);
  draft.validFrom = "2026-12-17"; draft.validTo = "2026-12-19";
  assert.equal(validateSchedule(draft), null);
  const saved = scheduleFromDraft(draft);
  assert.deepEqual(saved, { type: "weekly", days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], validFrom: "2026-12-17", validTo: "2026-12-19", timeFrom: "", timeTo: "" });
  assert.equal(scheduleDraft(saved).type, "period");
  draft.timeFrom = "10:00";
  assert.match(validateSchedule(draft) ?? "", /Vnesite začetek/);
  draft.timeTo = "18:00";
  assert.equal(validateSchedule(draft), null);
  // A weekly schedule with only some days stays weekly.
  assert.equal(scheduleDraft({ type: "weekly", days: ["mon"], timeFrom: "", timeTo: "", validFrom: "2026-12-01", validTo: "2026-12-31" }).type, "weekly");
});

test("any entry can opt into a Termin; removing it clears the stored schedule", () => {
  const editor = readFileSync(new URL("../components/admin/content-editor.tsx", import.meta.url), "utf8");
  assert.match(editor, /const editingSchedule = eventCategoryItem \|\| scheduleOn/);
  assert.match(editor, /item\?\.eventSchedule \? \{ eventSchedule: null \}/);
  assert.match(editor, /Dodaj termin/);
});
