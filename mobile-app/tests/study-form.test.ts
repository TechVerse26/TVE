// The Create / Edit form's rules: start/end/duration, repeat days, the repeat sentence, ids.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LAST_MINUTE, describeRepeat, lengthOf, newSessionId, toggleDay, withDate, withDuration, withEnd, withRepeat, withStart } from "../src/core/study/form";
import { defaultDraft, validateDraft } from "../src/core/study/planner";
import { sanitizeSession } from "../src/core/study/store";
import type { SessionDraft } from "../src/core/study/types";

const base: SessionDraft = { title: "Maths", subject: "Mathematics", notes: "", date: "2026-12-07", start: 19 * 60, end: 20 * 60 + 30, days: [], until: null };   // Monday 7:00–8:30 PM

test("moving the start keeps the length (the end follows), up to 11:59 PM", () => {
  const moved = withStart(base, 18 * 60);
  assert.deepEqual([moved.start, moved.end, lengthOf(moved)], [18 * 60, 19 * 60 + 30, 90]);
  const late = withStart(base, 23 * 60);
  assert.equal(late.end, LAST_MINUTE, "never past midnight");
  assert.equal(withStart({ ...base, end: base.start }, 9 * 60).end, 10 * 60, "no usable length → one hour");
  assert.equal(withStart({ ...base, end: base.start - 30 }, 9 * 60).end, 10 * 60);
});

test("setting the end or a quick duration", () => {
  assert.equal(withEnd(base, 21 * 60).end, 21 * 60);
  assert.equal(withDuration(base, 45).end, 19 * 60 + 45);
  assert.equal(withDuration({ ...base, start: 23 * 60 + 30 }, 120).end, LAST_MINUTE);
  assert.equal(withDuration(base, -5).end, base.start, "a negative duration gives an empty range, which validation then rejects");
});

test("an end that is not after the start is reported by the validator, so the form can block it", () => {
  assert.equal(validateDraft(withEnd(base, base.start)).some((i) => i.field === "time"), true);
  assert.equal(validateDraft(withEnd(base, base.start - 1)).some((i) => i.field === "time"), true);
  assert.equal(validateDraft(withEnd(base, base.start + 3)).some((i) => i.field === "time"), true, "shorter than 5 minutes");
  assert.equal(validateDraft(withEnd(base, base.start + 5)).length, 0);
});

test("repeat on / off and the weekday of the date", () => {
  const on = withRepeat(base, true);
  assert.deepEqual(on.days, [1], "Monday");
  assert.equal(withRepeat(on, false).days.length, 0);
  assert.equal(withRepeat({ ...on, until: "2027-01-31" }, false).until, null, "off clears the end date");
  assert.deepEqual(withRepeat({ ...on, days: [2, 4] }, true).days, [2, 4], "already on: keeps the chosen days");
});

test("ticking weekdays: sorted, unique, and never empty", () => {
  let d = withRepeat(base, true);                              // [1]
  d = toggleDay(d, 3); d = toggleDay(d, 0);
  assert.deepEqual(d.days, [0, 1, 3]);
  d = toggleDay(d, 1);
  assert.deepEqual(d.days, [0, 3]);
  d = toggleDay(toggleDay(d, 0), 3);
  assert.deepEqual(d.days, [3], "the last weekday can't be unticked");
  assert.deepEqual(toggleDay(d, 9).days, [3]); assert.deepEqual(toggleDay(d, -1).days, [3]); assert.deepEqual(toggleDay(d, 1.5).days, [3]);
});

test("a series that repeats on the date's own weekday follows the date; a custom set does not", () => {
  const wed = "2026-12-09";
  assert.deepEqual(withDate(withRepeat(base, true), wed).days, [3]);
  assert.deepEqual(withDate({ ...base, days: [1, 3] }, wed).days, [1, 3]);
  assert.deepEqual(withDate({ ...base, days: [2] }, wed).days, [2], "a single weekday that was chosen on purpose stays");
  assert.deepEqual(withDate(base, wed).days, [], "no repeat: nothing to follow");
  assert.equal(withDate(base, "not a date").date, "not a date", "garbage is kept for the validator to report");
});

test("the repeat sentence", () => {
  assert.equal(describeRepeat([], null), "Does not repeat");
  assert.equal(describeRepeat([0, 1, 2, 3, 4, 5, 6], null), "Every day");
  assert.equal(describeRepeat([1, 2, 3, 4, 5], null), "Weekdays (Mon–Fri)");
  assert.equal(describeRepeat([6, 0], null), "Weekends");
  assert.equal(describeRepeat([1], null), "Every Monday");
  assert.equal(describeRepeat([5, 1, 3], null), "Every Mon, Wed, Fri");
  assert.equal(describeRepeat([1], "2027-01-31"), "Every Monday · until 31 Jan 2027");
});

test("the default draft for a day is a valid time range", () => {
  const d = defaultDraft("2026-12-07", { ymd: "2026-12-07", sec: 10 * 3600 + 5 * 60 });
  assert.equal(d.start % 30, 0); assert.ok(d.end > d.start);
  const late = defaultDraft("2026-12-07", { ymd: "2026-12-07", sec: 23 * 3600 + 50 * 60 });
  assert.ok(late.end > late.start, "even at 11:50 PM the proposed range is valid");
});

test("session ids are accepted by the storage rules, differ, and are short", () => {
  const ids = new Set<string>();
  for (let i = 0; i < 2000; i++) ids.add(newSessionId(1_700_000_000_000 + i));
  assert.equal(ids.size, 2000);
  const id = newSessionId();
  assert.match(id, /^ss-[a-z0-9]+-[a-z0-9]{14}$/); assert.ok(id.length <= 64);
  const s = sanitizeSession({ id, title: "t", subject: "s", date: "2026-12-07", start: 60, end: 120, days: [], until: null, done: [], skip: [], notes: "", createdAt: 1, updatedAt: 1 });
  assert.equal(s?.id, id);
  assert.match(newSessionId(0, () => 0), /^ss-0-0{14}$/);
  assert.match(newSessionId(Number.NaN, () => 0.999999999), /^ss-0-[a-z0-9]{14}$/, "a broken clock never produces an invalid id");
});
