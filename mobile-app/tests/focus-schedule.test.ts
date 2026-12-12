// Focus Mode — the rule "is Focus active right now, for which subject, until when" and what the app hands to the native blocker.
// The same vectors (tests/fixtures/focus-vectors.json) are run through the native Java rule in the native JVM tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSnapshot, emptySnapshot, evaluateSnapshot, MAX_RULES, shouldBlock, type FocusSnapshot, type NativeRule } from "../src/core/focus/schedule";
import { newSession, editSession, draftOf, removeOccurrence, setDone } from "../src/core/study/planner";
import type { StudySession } from "../src/core/study/types";
import type { Moment } from "../src/core/study/dates";

interface Vector {
  name: string; snapshot: FocusSnapshot; now: Moment;
  expect: { active: boolean; label: string | null; endsAtMin: number | null; activeCount: number; nextChangeSec: number | null };
  blocks?: Record<string, boolean>; own?: string; dynamicProtected?: string[];
}
const vectors: Vector[] = JSON.parse(readFileSync(new URL("./fixtures/focus-vectors.json", import.meta.url), "utf8")).cases;

test("shared vectors: the rule gives the hand-worked answer in every case", () => {
  assert.ok(vectors.length >= 35);
  for (const v of vectors) {
    const d = evaluateSnapshot(v.snapshot, v.now);
    assert.deepEqual(d, v.expect, v.name);
    for (const [pkg, want] of Object.entries(v.blocks ?? {}))
      assert.equal(shouldBlock(v.snapshot, d, pkg, [v.own ?? "com.techverse.exam", ...(v.dynamicProtected ?? [])]), want, `${v.name} → ${pkg}`);
  }
});

// ---------------------------------------------------------------------------------------------------------- what is handed to the blocker
const session = (over: Partial<StudySession> = {}): StudySession => ({
  id: "s1", title: "Chapter 4 drill", subject: "Mathematics", notes: "private notes", date: "2026-12-07", start: 1140, end: 1230, days: [], until: null, done: [], skip: [], createdAt: 1, updatedAt: 1, ...over,
});
const apps = [{ packageName: "com.facebook.katana", label: "Facebook" }, { packageName: "com.instagram.android", label: "Instagram" }];
const now: Moment = { ymd: "2026-12-07", sec: 12 * 3600 };

test("not armed → an EMPTY snapshot: the phone keeps no study data it can't use", () => {
  const empty = emptySnapshot();
  assert.deepEqual(buildSnapshot({ enabled: false, auto: true, apps, sessions: [session()] }, now), empty);       // master switch off
  assert.deepEqual(buildSnapshot({ enabled: true, auto: false, apps, sessions: [session()] }, now), empty);       // automation off
  assert.deepEqual(buildSnapshot({ enabled: true, auto: true, apps: [], sessions: [session()] }, now), empty);    // nothing to block
  assert.deepEqual(empty, { v: 1, enabled: false, blocked: [], rules: [] });
});

test("armed → only what enforcement needs: app IDs, and per session the label, times, repeat rule and marks (never notes or titles)", () => {
  const snap = buildSnapshot({ enabled: true, auto: true, apps: [...apps, apps[0]], sessions: [session({ days: [1], until: "2027-01-01" })] }, now);
  assert.equal(snap.enabled, true); assert.deepEqual(snap.blocked, ["com.facebook.katana", "com.instagram.android"]);
  assert.equal(snap.rules.length, 1);
  assert.deepEqual(Object.keys(snap.rules[0]).sort(), ["date", "days", "done", "end", "id", "label", "skip", "start", "until"]);
  assert.equal(snap.rules[0].label, "Mathematics");
  assert.ok(!JSON.stringify(snap).includes("private notes")); assert.ok(!JSON.stringify(snap).includes("Chapter 4 drill"));
  assert.deepEqual(JSON.parse(JSON.stringify(snap)), snap);                                                       // plain data, safe to send over the bridge
});

test("the label falls back to the title and is bounded", () => {
  assert.equal(buildSnapshot({ enabled: true, auto: true, apps, sessions: [session({ subject: "  " })] }, now).rules[0].label, "Chapter 4 drill");
  assert.equal(buildSnapshot({ enabled: true, auto: true, apps, sessions: [session({ subject: "x".repeat(60) + "yyyy", title: "t" })] }, { ...now }).rules[0].label.length, 60);
});

test("sessions that can never happen again, and old marks, are left out", () => {
  const sessions = [
    session({ id: "old", date: "2026-12-01" }),                                          // one-time, last week
    session({ id: "yesterday", date: "2026-12-06" }),                                    // one-time, yesterday (kept: a time-zone change could still matter)
    session({ id: "today", date: "2026-12-07" }),
    session({ id: "weeklyOver", days: [1], date: "2026-11-02", until: "2026-12-01" }),   // series that ended
    session({ id: "weekly", days: [1], date: "2026-11-02", until: null, done: ["2026-11-09", "2026-12-06", "2026-12-07"], skip: ["2026-11-16", "2026-12-14"] }),
  ];
  const snap = buildSnapshot({ enabled: true, auto: true, apps, sessions }, now);
  assert.deepEqual(snap.rules.map((r) => r.id), ["yesterday", "today", "weekly"]);
  const weekly = snap.rules.find((r) => r.id === "weekly")!;
  assert.deepEqual(weekly.done, ["2026-12-06", "2026-12-07"]); assert.deepEqual(weekly.skip, ["2026-12-14"]);
});

test("the snapshot never carries more than the limit", () => {
  const many = Array.from({ length: MAX_RULES + 50 }, (_, i) => session({ id: `s${i}` }));
  assert.equal(buildSnapshot({ enabled: true, auto: true, apps, sessions: many }, now).rules.length, MAX_RULES);
});

// ---------------------------------------------------------------------------------------------------------- the planner and Focus as one system
const focusAt = (sessions: StudySession[], at: Moment, extra: Partial<Parameters<typeof buildSnapshot>[0]> = {}) => {
  const snap = buildSnapshot({ enabled: true, auto: true, apps, sessions, ...extra }, at);
  return { snap, d: evaluateSnapshot(snap, at) };
};
const T = (h: number, m = 0, s = 0): Moment => ({ ymd: "2026-12-07", sec: h * 3600 + m * 60 + s });

test("a study session starts → Focus becomes active by itself; it ends → released, with nobody touching anything", () => {
  const s = newSession({ title: "Maths", subject: "Mathematics", notes: "", date: "2026-12-07", start: 1140, end: 1230, days: [], until: null }, "a", 1);
  assert.equal(focusAt([s], T(18, 59, 59)).d.active, false);
  const on = focusAt([s], T(19)); assert.equal(on.d.active, true); assert.equal(on.d.label, "Mathematics"); assert.equal(on.d.endsAtMin, 1230);
  assert.equal(shouldBlock(on.snap, on.d, "com.facebook.katana"), true);
  assert.equal(shouldBlock(on.snap, on.d, "com.whatsapp"), false);                    // not chosen → stays usable
  assert.equal(focusAt([s], T(20, 29, 59)).d.active, true);
  const off = focusAt([s], T(20, 30)); assert.equal(off.d.active, false); assert.equal(shouldBlock(off.snap, off.d, "com.facebook.katana"), false);
});

test("deleting the running session releases the apps at once; so does completing it", () => {
  const s = newSession({ title: "Maths", subject: "Mathematics", notes: "", date: "2026-12-07", start: 1140, end: 1230, days: [], until: null }, "a", 1);
  assert.equal(focusAt([s], T(19, 30)).d.active, true);
  assert.equal(focusAt([], T(19, 30)).d.active, false);                               // deleted (a one-time session disappears)
  const weekly = newSession({ title: "Maths", subject: "Mathematics", notes: "", date: "2026-12-07", start: 1140, end: 1230, days: [1], until: null }, "w", 1);
  const removedToday = removeOccurrence(weekly, "2026-12-07", 2)!;
  assert.equal(focusAt([weekly], T(19, 30)).d.active, true);
  assert.equal(focusAt([removedToday], T(19, 30)).d.active, false);                   // today's occurrence deleted → released …
  assert.ok(focusAt([removedToday], T(19, 30)).d.nextChangeSec! > 500000);            // … and next week's is still planned
  assert.equal(focusAt([setDone(weekly, "2026-12-07", true, 3)], T(19, 30)).d.active, false);   // marked completed → released
});

test("editing the running session recalculates: shorter end releases, later start pauses, a moved day moves Focus", () => {
  const s = newSession({ title: "Maths", subject: "Mathematics", notes: "", date: "2026-12-07", start: 1140, end: 1230, days: [], until: null }, "a", 1);
  const base = draftOf(s);
  assert.equal(focusAt([editSession(s, { ...base, end: 1170 }, 2)], T(19, 45)).d.active, false);                // now ends 19:30
  assert.equal(focusAt([editSession(s, { ...base, end: 1170 }, 2)], T(19, 15)).d.active, true);
  assert.equal(focusAt([editSession(s, { ...base, start: 1200 }, 2)], T(19, 30)).d.active, false);              // now starts 20:00
  assert.equal(focusAt([editSession(s, { ...base, date: "2026-12-08" }, 2)], T(19, 30)).d.active, false);       // moved to tomorrow
  assert.equal(focusAt([editSession(s, { ...base, subject: "Physics" }, 2)], T(19, 30)).d.label, "Physics");
});

test("consecutive sessions keep Focus on with no gap, and overlapping ones count once", () => {
  const mk = (id: string, start: number, end: number, subject: string) => newSession({ title: subject, subject, notes: "", date: "2026-12-07", start, end, days: [], until: null }, id, 1);
  const a = mk("a", 1140, 1230, "Mathematics"), b = mk("b", 1230, 1290, "Physics");
  const seconds = [T(19), T(20), T(20, 29, 59), T(20, 30), T(20, 30, 1), T(21, 29, 59)];
  for (const at of seconds) assert.equal(focusAt([a, b], at).d.active, true, `active at ${at.sec}`);
  assert.equal(focusAt([a, b], T(21, 30)).d.active, false);
  const c = mk("c", 1200, 1260, "Chemistry");                                          // overlaps both
  assert.equal(focusAt([a, c], T(20, 10)).d.activeCount, 2); assert.equal(focusAt([a, c], T(20, 10)).d.active, true);
});

test("local time zone: the same instant is inside the session in one zone and outside it in another", () => {
  const instant = new Date("2026-12-07T13:30:00Z");
  const localMoment = (timeZone: string): Moment => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(instant).map((x) => [x.type, x.value]));
    return { ymd: `${p.year}-${p.month}-${p.day}`, sec: +p.hour * 3600 + +p.minute * 60 + +p.second };
  };
  const s = newSession({ title: "Maths", subject: "Mathematics", notes: "", date: "2026-12-07", start: 1140, end: 1230, days: [], until: null }, "a", 1);   // 07:00 PM – 08:30 PM
  const snap = buildSnapshot({ enabled: true, auto: true, apps, sessions: [s] }, localMoment("Asia/Dhaka"));
  assert.deepEqual(localMoment("Asia/Dhaka"), { ymd: "2026-12-07", sec: 70200 });                // 19:30 in Dhaka
  assert.equal(evaluateSnapshot(snap, localMoment("Asia/Dhaka")).active, true);
  assert.deepEqual(localMoment("Asia/Kolkata"), { ymd: "2026-12-07", sec: 68400 });              // 19:00:00 in Kolkata — the very second the session starts
  assert.equal(evaluateSnapshot(snap, localMoment("Asia/Kolkata")).active, true);
  assert.equal(evaluateSnapshot(snap, localMoment("Asia/Kolkata")).nextChangeSec, 5400);
  for (const tz of ["UTC", "America/Los_Angeles", "Pacific/Kiritimati", "Australia/Lord_Howe"]) assert.equal(evaluateSnapshot(snap, localMoment(tz)).active, false, tz);   // 13:30, 05:30, and already the next day (03:30 / 00:30)
});

test("a time change (clock set forward or back) changes the answer immediately, because the answer is always computed from the clock", () => {
  const s = newSession({ title: "Maths", subject: "Mathematics", notes: "", date: "2026-12-07", start: 1140, end: 1230, days: [], until: null }, "a", 1);
  const snap = buildSnapshot({ enabled: true, auto: true, apps, sessions: [s] }, T(12));
  assert.equal(evaluateSnapshot(snap, T(12)).active, false);
  assert.equal(evaluateSnapshot(snap, T(19, 10)).active, true);          // clock set forward into the session
  assert.equal(evaluateSnapshot(snap, T(21)).active, false);              // … and on past its end
  assert.equal(evaluateSnapshot(snap, T(19, 10)).active, true);          // … and set back again
});

test("rules from the snapshot keep their types (no NaN, no floats) so the native side can parse them", () => {
  const snap = buildSnapshot({ enabled: true, auto: true, apps, sessions: [session({ days: [1, 3], until: "2027-01-01" })] }, now);
  const r: NativeRule = snap.rules[0];
  for (const n of [r.start, r.end, ...r.days]) assert.ok(Number.isInteger(n));
  assert.ok(typeof r.id === "string" && typeof r.label === "string" && typeof r.date === "string");
});
