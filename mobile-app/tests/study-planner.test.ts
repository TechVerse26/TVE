// Study Planner — the rules: which sessions happen when, validation, overlaps, progress numbers, and what edit / delete / complete / move do.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  activeOccurrences, canComplete, cleanDays, dayBars, defaultDraft, draftDates, draftOf, editSession, findConflicts, firstOccurrenceDate, hasAnyOccurrence, newSession,
  nextOccurrence, occurrencesBetween, occurrencesOn, occursOn, recentSubjects, removeOccurrence, rescheduleOccurrence, sanitizeDraft, secondsUntilEnd,
  secondsUntilStart, setDone, statsFor, statusOf, suggestFreeSlot, validateDraft,
} from "../src/core/study/planner";
import type { SessionDraft, StudySession } from "../src/core/study/types";
import type { Moment } from "../src/core/study/dates";

const H = (h: number, m = 0) => h * 60 + m;
let seq = 0;
const mk = (over: Partial<StudySession> = {}): StudySession => ({
  id: `s${++seq}`, title: "Mathematics", subject: "Maths", notes: "", date: "2026-12-07", start: H(19), end: H(20, 30), days: [], until: null, done: [], skip: [],
  createdAt: 1, updatedAt: 1, ...over,
});
const at = (ymd: string, h: number, m = 0, s = 0): Moment => ({ ymd, sec: h * 3600 + m * 60 + s });
const draft = (over: Partial<SessionDraft> = {}): SessionDraft => ({ title: "Calculus", subject: "Maths", notes: "", date: "2026-12-07", start: H(9), end: H(10), days: [], until: null, ...over });
// 2026-12-07 is a Monday (weekday 1); 2026-12-13 is a Sunday (0).

// ---------------------------------------------------------------------------------------------------------- when sessions happen
test("a one-time session happens on its date only", () => {
  const s = mk();
  assert.equal(occursOn(s, "2026-12-07"), true);
  assert.equal(occursOn(s, "2026-12-06"), false); assert.equal(occursOn(s, "2026-12-08"), false); assert.equal(occursOn(s, "2027-12-07"), false);
});

test("a weekly session happens on its weekdays from the start date on, never before", () => {
  const s = mk({ days: [1, 3], date: "2026-12-07" });                    // Mon + Wed
  const dates = ["2026-12-07", "2026-12-09", "2026-12-14", "2026-12-16"];
  for (const d of dates) assert.equal(occursOn(s, d), true, d);
  for (const d of ["2026-12-08", "2026-12-10", "2026-12-13", "2026-11-30", "2026-12-02"]) assert.equal(occursOn(s, d), false, d);   // 2 Dec is a Wednesday BEFORE the start
});

test("the repeat end date is included, the day after is not", () => {
  const s = mk({ days: [1], date: "2026-12-07", until: "2026-12-21" });
  assert.equal(occursOn(s, "2026-12-21"), true); assert.equal(occursOn(s, "2026-12-28"), false);
});

test("a removed day (skip) is gone but the rest of the series stays", () => {
  const s = mk({ days: [1], date: "2026-12-07", skip: ["2026-12-14"] });
  assert.equal(occursOn(s, "2026-12-14"), false); assert.equal(occursOn(s, "2026-12-07"), true); assert.equal(occursOn(s, "2026-12-21"), true);
  assert.equal(occursOn(mk({ skip: ["2026-12-07"] }), "2026-12-07"), false);
});

test("weekly sessions keep their weekday across month and year ends and in leap years", () => {
  const s = mk({ days: [5], date: "2026-12-04" });                       // Fridays
  assert.equal(occursOn(s, "2027-01-01"), true); assert.equal(occursOn(s, "2027-02-26"), true); assert.equal(occursOn(s, "2028-02-25"), true);
  assert.equal(occursOn(s, "2028-02-29"), false);                        // a Tuesday
});

test("occurrencesOn lists the day's sessions earliest first, with the completed ones marked", () => {
  const a = mk({ title: "Physics", start: H(9), end: H(10) });
  const b = mk({ title: "Chemistry", start: H(11), end: H(12), days: [1], done: ["2026-12-07"] });
  const c = mk({ title: "Biology", start: H(16), end: H(17) });
  const d = mk({ title: "English", date: "2026-12-08" });
  const list = occurrencesOn([c, d, b, a], "2026-12-07");
  assert.deepEqual(list.map((o) => o.session.title), ["Physics", "Chemistry", "Biology"]);
  assert.deepEqual(list.map((o) => o.done), [false, true, false]);
  assert.deepEqual(occurrencesOn([a], "2026-12-09"), []);
});

test("occurrencesBetween covers a date range in order", () => {
  const s = mk({ days: [1, 4], date: "2026-12-07", start: H(8), end: H(9) });     // Mon + Thu
  const list = occurrencesBetween([s, mk({ date: "2026-12-10", start: H(7), end: H(8), title: "Early" })], "2026-12-07", "2026-12-14");
  assert.deepEqual(list.map((o) => `${o.date} ${o.session.title}`), ["2026-12-07 Mathematics", "2026-12-10 Early", "2026-12-10 Mathematics", "2026-12-14 Mathematics"]);
  assert.deepEqual(occurrencesBetween([s], "2026-12-14", "2026-12-07"), []);
});

// ---------------------------------------------------------------------------------------------------------- active / upcoming / missed
test("status of a session: upcoming → active at its start → missed at its end; completed always wins", () => {
  const s = mk();                                                        // 7:00 PM – 8:30 PM on Mon 7 Dec
  const o = occurrencesOn([s], "2026-12-07")[0];
  assert.equal(statusOf(o, at("2026-12-07", 18, 59, 59)), "upcoming");
  assert.equal(statusOf(o, at("2026-12-07", 19, 0, 0)), "active");       // the very second it starts
  assert.equal(statusOf(o, at("2026-12-07", 20, 29, 59)), "active");
  assert.equal(statusOf(o, at("2026-12-07", 20, 30, 0)), "missed");      // the very second it ends
  assert.equal(statusOf(o, at("2026-12-06", 23)), "upcoming"); assert.equal(statusOf(o, at("2026-12-08", 0)), "missed");
  const done = { ...o, done: true };
  for (const t of [at("2026-12-06", 1), at("2026-12-07", 19, 30), at("2026-12-09", 1)]) assert.equal(statusOf(done, t), "done");
});

test("a session can be ticked off once it has started, not before; taking the tick back is always allowed", () => {
  const o = occurrencesOn([mk()], "2026-12-07")[0];
  assert.equal(canComplete(o, at("2026-12-07", 18, 59)), false);
  assert.equal(canComplete(o, at("2026-12-07", 19, 0)), true);
  assert.equal(canComplete(o, at("2026-12-07", 22)), true);
  assert.equal(canComplete(o, at("2026-12-09", 8)), true);
  assert.equal(canComplete(o, at("2026-12-06", 8)), false);
  assert.equal(canComplete({ ...o, done: true }, at("2026-12-06", 8)), true);
});

test("activeOccurrences: overlapping sessions are all active, completed ones are not, the earliest end comes first", () => {
  const a = mk({ title: "A", start: H(19), end: H(21) });
  const b = mk({ title: "B", start: H(20), end: H(20, 30) });
  const c = mk({ title: "C", start: H(20), end: H(22), done: ["2026-12-07"], days: [1] });
  const d = mk({ title: "D", start: H(21), end: H(22) });
  assert.deepEqual(activeOccurrences([a, b, c, d], at("2026-12-07", 20, 10)).map((o) => o.session.title), ["B", "A"]);
  assert.deepEqual(activeOccurrences([a, b, c, d], at("2026-12-07", 21, 0)).map((o) => o.session.title), ["D"]);   // A ended at 21:00 exactly, D starts then
  assert.deepEqual(activeOccurrences([a], at("2026-12-07", 18, 59, 59)), []);
});

test("nextOccurrence: later today, then later days; completed ones are skipped; nothing → null", () => {
  const a = mk({ title: "Today late", start: H(21), end: H(22) });
  const b = mk({ title: "Tomorrow", date: "2026-12-08", start: H(8), end: H(9) });
  assert.equal(nextOccurrence([b, a], at("2026-12-07", 20))!.session.title, "Today late");
  assert.equal(nextOccurrence([b, a], at("2026-12-07", 21, 0, 1))!.session.title, "Tomorrow");   // 21:00 already started
  assert.equal(nextOccurrence([b, { ...a, done: ["2026-12-07"], days: [1] }], at("2026-12-07", 20))!.session.title, "Tomorrow");
  assert.equal(nextOccurrence([a], at("2026-12-08", 1)), null);
  assert.equal(nextOccurrence([], at("2026-12-07", 1)), null);
  const far = mk({ date: "2027-06-01" });
  assert.equal(nextOccurrence([far], at("2026-12-07", 1), 60), null); assert.equal(nextOccurrence([far], at("2026-12-07", 1), 400)!.session.id, far.id);
});

test("seconds until a session starts / ends", () => {
  const o = occurrencesOn([mk()], "2026-12-07")[0];
  assert.equal(secondsUntilStart(o, at("2026-12-07", 18, 0)), 3600);
  assert.equal(secondsUntilStart(o, at("2026-12-07", 19, 0, 30)), -30);
  assert.equal(secondsUntilEnd(o, at("2026-12-07", 20, 0)), 1800);
  assert.equal(secondsUntilStart(o, at("2026-12-06", 19, 0)), 86400);
});

// ---------------------------------------------------------------------------------------------------------- the form
test("validateDraft: a good draft has no issues", () => assert.deepEqual(validateDraft(draft()), []));

test("validateDraft: title and subject are required", () => {
  assert.deepEqual(validateDraft(draft({ title: "   " })).map((i) => i.field), ["title"]);
  assert.deepEqual(validateDraft(draft({ subject: "" })).map((i) => i.field), ["subject"]);
  assert.deepEqual(validateDraft(draft({ title: "", subject: "" })).map((i) => i.field), ["title", "subject"]);
});

test("validateDraft: the time range must be a real range inside one day", () => {
  const f = (start: number, end: number) => validateDraft(draft({ start, end }));
  assert.deepEqual(f(H(9), H(9)).map((i) => i.field), ["time"]);                        // zero length
  assert.deepEqual(f(H(10), H(9)).map((i) => i.field), ["time"]);                       // backwards
  assert.match(f(H(23), H(1))[0].message, /after the start time/);
  assert.match(f(H(23), H(1))[0].message, /midnight/);
  assert.deepEqual(f(H(9), H(9, 4)).map((i) => i.field), ["time"]);                     // 4 minutes < 5
  assert.deepEqual(f(H(9), H(9, 5)), []);                                               // exactly the minimum
  assert.deepEqual(f(H(23, 30), 1439), []);                                             // up to 11:59 PM
  assert.deepEqual(f(0, 5), []);
  assert.deepEqual(f(H(9), 1440).map((i) => i.field), ["time"]);                        // 24:00 is not a time of day
  assert.deepEqual(f(-1, H(9)).map((i) => i.field), ["time"]);
  assert.deepEqual(f(9.5, H(10)).map((i) => i.field), ["time"]);
  assert.deepEqual(f(NaN, H(10)).map((i) => i.field), ["time"]);
});

test("validateDraft: the date must be a real calendar date", () => {
  assert.deepEqual(validateDraft(draft({ date: "2026-02-30" })).map((i) => i.field), ["date"]);
  assert.deepEqual(validateDraft(draft({ date: "" })).map((i) => i.field), ["date"]);
});

test("validateDraft: the repeat end date", () => {
  const w = (over: Partial<SessionDraft>) => validateDraft(draft({ days: [2], date: "2026-12-07", ...over }));        // Tuesdays, starting Monday 7 Dec
  assert.deepEqual(w({ until: null }), []);
  assert.deepEqual(w({ until: "2026-12-08" }), []);                                      // Tuesday 8 Dec is the first one
  assert.deepEqual(w({ until: "2026-12-06" }).map((i) => i.field), ["until"]);           // before the start
  assert.deepEqual(w({ until: "2026-12-07" }).map((i) => i.field), ["until"]);           // the start day is a Monday: no Tuesday before the end
  assert.match(w({ until: "2026-12-07" })[0].message, /None of the chosen weekdays/);
  assert.deepEqual(w({ until: "garbage" as string }).map((i) => i.field), ["until"]);
  assert.deepEqual(validateDraft(draft({ days: [], until: "2020-01-01" })), []);        // without a repeat the end date is simply ignored
});

test("sanitizeDraft trims and bounds what was typed", () => {
  const s = sanitizeDraft(draft({ title: "  Organic   Chemistry \n ", subject: "x".repeat(200), notes: "  a\r\nb  " + "z".repeat(600), days: [3, 1, 3, 9, -1, 1.5, "2" as unknown as number] }));
  assert.equal(s.title, "Organic Chemistry"); assert.equal(s.subject.length, 60); assert.equal(s.notes.length, 500); assert.ok(s.notes.startsWith("a\nb"));
  assert.deepEqual(s.days, [1, 3]);
  assert.equal(sanitizeDraft(draft({ days: [], until: "2027-01-01" })).until, null);
  assert.deepEqual(cleanDays("nope"), []); assert.deepEqual(cleanDays([6, 0, 6]), [0, 6]);
});

test("firstOccurrenceDate: a weekly session starts on the first chosen weekday on or after its date", () => {
  assert.equal(firstOccurrenceDate("2026-12-07", []), "2026-12-07");
  assert.equal(firstOccurrenceDate("2026-12-07", [1]), "2026-12-07");
  assert.equal(firstOccurrenceDate("2026-12-07", [3, 5]), "2026-12-09");
  assert.equal(firstOccurrenceDate("2026-12-07", [0]), "2026-12-13");
});

test("defaultDraft: the next half hour today, 9:00 AM on other days, one hour long", () => {
  const f = (h: number, m: number, s = 0) => defaultDraft("2026-12-07", at("2026-12-07", h, m, s));
  assert.equal(f(19, 10).start, H(19, 30)); assert.equal(f(19, 29, 59).start, H(19, 30)); assert.equal(f(19, 30).start, H(20)); assert.equal(f(19, 30).end, H(21));
  assert.equal(f(23, 50).start, H(22)); assert.equal(f(23, 50).end, H(23));                       // capped so the hour still fits
  assert.equal(defaultDraft("2026-12-09", at("2026-12-07", 19)).start, H(9));
  assert.deepEqual(validateDraft({ ...f(19, 10), title: "T", subject: "S" }), []);
});

test("recentSubjects: most recently used first, no repeats (case-insensitive)", () => {
  const list = [mk({ subject: "Physics", updatedAt: 5 }), mk({ subject: "physics", updatedAt: 9 }), mk({ subject: "Maths", updatedAt: 7 }), mk({ subject: "Biology", updatedAt: 1 })];
  assert.deepEqual(recentSubjects(list), ["physics", "Maths", "Biology"]);
  assert.deepEqual(recentSubjects(list, 2), ["physics", "Maths"]);
});

// ---------------------------------------------------------------------------------------------------------- overlaps
test("overlap detection: overlapping, containing and contained ranges conflict; touching ones do not", () => {
  const existing = mk({ start: H(9), end: H(10) });
  const f = (start: number, end: number) => findConflicts([existing], { date: "2026-12-07", start, end, days: [], until: null });
  assert.equal(f(H(9, 30), H(10, 30)).length, 1);   // overlaps the end
  assert.equal(f(H(8, 30), H(9, 30)).length, 1);    // overlaps the start
  assert.equal(f(H(8), H(11)).length, 1);           // contains
  assert.equal(f(H(9, 15), H(9, 45)).length, 1);    // contained
  assert.equal(f(H(9), H(10)).length, 1);           // identical
  assert.equal(f(H(10), H(11)).length, 0);          // starts exactly when the other ends
  assert.equal(f(H(8), H(9)).length, 0);            // ends exactly when the other starts
  assert.equal(f(H(14), H(15)).length, 0);
  const c = f(H(9, 30), H(10, 30))[0]; assert.deepEqual([c.date, c.start, c.end, c.other.id], ["2026-12-07", H(9), H(10), existing.id]);
});

test("overlap detection looks at the right days: other days don't conflict, completed sessions still occupy their time", () => {
  const monday = mk({ start: H(9), end: H(10) });
  assert.equal(findConflicts([monday], { date: "2026-12-08", start: H(9), end: H(10), days: [], until: null }).length, 0);
  assert.equal(findConflicts([{ ...monday, days: [1], done: ["2026-12-07"] }], { date: "2026-12-07", start: H(9), end: H(10), days: [], until: null }).length, 1);
  assert.equal(findConflicts([{ ...monday, days: [1], skip: ["2026-12-07"] }], { date: "2026-12-07", start: H(9), end: H(10), days: [], until: null }).length, 0);
});

test("overlap detection for weekly drafts checks every chosen weekday over the coming weeks", () => {
  const wedOnly = mk({ date: "2026-12-16", start: H(9), end: H(10) });                      // one Wednesday, 2 weeks ahead
  const weekly = { date: "2026-12-07", start: H(9, 30), end: H(10, 30), days: [1, 3], until: null };
  const hits = findConflicts([wedOnly], weekly);
  assert.deepEqual(hits.map((h) => h.date), ["2026-12-16"]);
  assert.equal(findConflicts([wedOnly], { ...weekly, until: "2026-12-15" }).length, 0);       // the series ends before that Wednesday
  assert.equal(findConflicts([mk({ date: "2027-06-02", start: H(9), end: H(10) })], weekly).length, 0);   // beyond the 12-week horizon
  const three = [1, 2, 3, 4].map((n) => mk({ date: `2026-12-0${n + 6}`, start: H(9), end: H(10) }));
  assert.equal(findConflicts(three, { date: "2026-12-07", start: H(9), end: H(10), days: [1, 2, 3, 4], until: "2026-12-10" }, { limit: 3 }).length, 3);
  assert.deepEqual(draftDates({ date: "2026-12-07", days: [1], until: "2026-12-22" }), ["2026-12-07", "2026-12-14", "2026-12-21"]);
  assert.deepEqual(draftDates({ date: "nope", days: [], until: null }), []);
});

test("editing a session does not conflict with itself; moving one day of a series ignores that day", () => {
  const s = mk({ days: [1], start: H(9), end: H(10) });
  assert.equal(findConflicts([s], { date: "2026-12-07", start: H(9), end: H(10), days: [1], until: null }, { ignoreId: s.id }).length, 0);
  assert.equal(findConflicts([s], { date: "2026-12-14", start: H(9, 30), end: H(10, 30), days: [], until: null }, { ignoreOccurrence: { id: s.id, date: "2026-12-14" } }).length, 0);
  assert.equal(findConflicts([s], { date: "2026-12-14", start: H(9, 30), end: H(10, 30), days: [], until: null }, { ignoreOccurrence: { id: s.id, date: "2026-12-07" } }).length, 1);
});

test("suggestFreeSlot finds the first gap that fits", () => {
  const a = mk({ start: H(9), end: H(10) }), b = mk({ start: H(10), end: H(11) }), c = mk({ start: H(12), end: H(13) });
  assert.deepEqual(suggestFreeSlot([a, b, c], "2026-12-07", 60, H(9)), { start: H(11), end: H(12) });
  assert.deepEqual(suggestFreeSlot([a, b, c], "2026-12-07", 90, H(9)), { start: H(13), end: H(14, 30) });
  assert.deepEqual(suggestFreeSlot([a], "2026-12-07", 30, H(9, 2)), { start: H(10), end: H(10, 30) });
  assert.deepEqual(suggestFreeSlot([a], "2026-12-07", 60, H(9), { ignoreId: a.id }), { start: H(9), end: H(10) });
  assert.equal(suggestFreeSlot([mk({ start: 0, end: 1439 })], "2026-12-07", 30, 0), null);
  assert.equal(suggestFreeSlot([], "2026-12-07", 30, H(23, 50)), null);                      // would run past midnight
});

// ---------------------------------------------------------------------------------------------------------- progress
test("progress numbers come from the sessions given — nothing invented", () => {
  const now = at("2026-12-07", 15);
  const a = mk({ start: H(7), end: H(8, 30), done: ["2026-12-07"], days: [1] });             // 90 min, done
  const b = mk({ start: H(9), end: H(11) });                                                  // 120 min, ended, not done → missed
  const c = mk({ start: H(14), end: H(16) });                                                 // 120 min, running now
  const d = mk({ start: H(20), end: H(21) });                                                 // 60 min, later
  const s = statsFor(occurrencesOn([a, b, c, d], "2026-12-07"), now);
  assert.deepEqual(s, { plannedMin: 390, doneMin: 90, remainingMin: 300, plannedCount: 4, doneCount: 1, pendingCount: 3, missedCount: 1, percent: 23 });
});

test("nothing planned → no percentage at all (the screen shows a dash, never 0 % or 100 %)", () => {
  const s = statsFor([], at("2026-12-07", 15));
  assert.deepEqual(s, { plannedMin: 0, doneMin: 0, remainingMin: 0, plannedCount: 0, doneCount: 0, pendingCount: 0, missedCount: 0, percent: null });
});

test("percentages round sensibly and reach 100 only when everything is done", () => {
  const three = [0, 1, 2].map((i) => mk({ start: H(9 + i), end: H(10 + i) }));
  const done = (n: number) => three.map((s, i) => (i < n ? { ...s, days: [1], done: ["2026-12-07"] } : s));
  const p = (n: number) => statsFor(occurrencesOn(done(n), "2026-12-07"), at("2026-12-07", 8)).percent;
  assert.deepEqual([p(0), p(1), p(2), p(3)], [0, 33, 67, 100]);
});

test("weekly bars: planned vs completed minutes for each day", () => {
  const s = mk({ days: [1, 3], date: "2026-12-07", start: H(9), end: H(10), done: ["2026-12-07"] });
  const bars = dayBars([s, mk({ date: "2026-12-09", start: H(14), end: H(14, 30) })], ["2026-12-07", "2026-12-08", "2026-12-09"]);
  assert.deepEqual(bars, [{ ymd: "2026-12-07", count: 1, plannedMin: 60, doneMin: 60 }, { ymd: "2026-12-08", count: 0, plannedMin: 0, doneMin: 0 }, { ymd: "2026-12-09", count: 2, plannedMin: 90, doneMin: 0 }]);
});

// ---------------------------------------------------------------------------------------------------------- changing sessions
test("a new session is saved exactly as cleaned, with no completed or removed days", () => {
  const s = newSession(draft({ title: "  Calculus  " }), "abc", 123);
  assert.deepEqual([s.id, s.title, s.done, s.skip, s.createdAt, s.updatedAt], ["abc", "Calculus", [], [], 123, 123]);
});

test("editing changes the whole series; completed marks of days that no longer exist are dropped", () => {
  const s = mk({ days: [1], date: "2026-12-07", done: ["2026-12-07", "2026-12-14"], skip: ["2026-12-21"] });
  const e = editSession(s, { ...draftOf(s), title: "Renamed", days: [1], start: H(10), end: H(11) }, 99);
  assert.deepEqual([e.title, e.start, e.end, e.updatedAt, e.createdAt], ["Renamed", H(10), H(11), 99, s.createdAt]);
  assert.deepEqual(e.done, ["2026-12-07", "2026-12-14"]); assert.deepEqual(e.skip, ["2026-12-21"]);
  const wed = editSession(s, { ...draftOf(s), days: [3] }, 100);                                // Mondays → Wednesdays: Monday marks no longer apply
  assert.deepEqual(wed.done, []); assert.deepEqual(wed.skip, []);
  const moved = editSession(mk({ done: ["2026-12-07"], days: [1] }), { ...draftOf(mk()), days: [], date: "2026-12-09" }, 5);   // one-off moved to another day → not done again
  assert.deepEqual(moved.done, []);
});

test("deleting a one-time session removes it; deleting one day of a series keeps the other days", () => {
  assert.equal(removeOccurrence(mk(), "2026-12-07", 5), null);
  const weekly = mk({ days: [1], date: "2026-12-07", done: ["2026-12-14"] });
  const r = removeOccurrence(weekly, "2026-12-14", 5)!;
  assert.deepEqual(r.skip, ["2026-12-14"]); assert.deepEqual(r.done, []);
  assert.equal(occursOn(r, "2026-12-14"), false); assert.equal(occursOn(r, "2026-12-21"), true);
  assert.equal(occursOn(weekly, "2026-12-14"), true);                                             // the original is not mutated
});

test("deleting the last remaining day of a finished series removes the whole session", () => {
  const s = mk({ days: [1], date: "2026-12-07", until: "2026-12-14", skip: ["2026-12-07"] });
  assert.equal(hasAnyOccurrence(s), true);
  assert.equal(removeOccurrence(s, "2026-12-14", 5), null);
  assert.equal(hasAnyOccurrence(mk({ days: [1], date: "2026-12-07", until: null, skip: ["2026-12-07"] })), true);
});

test("marking completed is per day: Monday's tick never ticks next Monday", () => {
  const s = mk({ days: [1], date: "2026-12-07" });
  const ticked = setDone(s, "2026-12-07", true, 7);
  assert.deepEqual(ticked.done, ["2026-12-07"]);
  assert.equal(occurrencesOn([ticked], "2026-12-07")[0].done, true); assert.equal(occurrencesOn([ticked], "2026-12-14")[0].done, false);
  assert.deepEqual(setDone(ticked, "2026-12-07", true, 8).done, ["2026-12-07"]);                  // no duplicates
  assert.deepEqual(setDone(ticked, "2026-12-07", false, 9).done, []);
});

test("rescheduling a one-time session simply moves it", () => {
  const s = mk();
  let n = 0; const makeId = () => `new${++n}`;
  const out = rescheduleOccurrence([s], s.id, "2026-12-07", { date: "2026-12-09", start: H(8), end: H(9) }, makeId, 77)!;
  assert.equal(out.length, 1); assert.deepEqual([out[0].id, out[0].date, out[0].start, out[0].end], [s.id, "2026-12-09", H(8), H(9)]); assert.equal(n, 0);
});

test("rescheduling one day of a weekly series moves only that day; the rest of the series is untouched", () => {
  const s = mk({ days: [1], date: "2026-12-07" });
  let n = 0; const makeId = () => `new${++n}`;
  const out = rescheduleOccurrence([s], s.id, "2026-12-14", { date: "2026-12-15", start: H(18), end: H(19) }, makeId, 77)!;
  assert.equal(out.length, 2);
  const series = out.find((x) => x.id === s.id)!, moved = out.find((x) => x.id === "new1")!;
  assert.equal(occursOn(series, "2026-12-14"), false); assert.equal(occursOn(series, "2026-12-07"), true); assert.equal(occursOn(series, "2026-12-21"), true);
  assert.deepEqual([moved.date, moved.start, moved.end, moved.days, moved.title, moved.subject], ["2026-12-15", H(18), H(19), [], s.title, s.subject]);
  assert.deepEqual(moved.done, []);
});

test("rescheduling a day that isn't one of the session's days does nothing", () => {
  const s = mk({ days: [1], date: "2026-12-07" });
  assert.equal(rescheduleOccurrence([s], s.id, "2026-12-08", { date: "2026-12-09", start: H(8), end: H(9) }, () => "x", 1), null);
  assert.equal(rescheduleOccurrence([s], "missing", "2026-12-07", { date: "2026-12-09", start: H(8), end: H(9) }, () => "x", 1), null);
});
