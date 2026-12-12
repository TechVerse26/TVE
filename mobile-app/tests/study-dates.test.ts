// Study Planner — calendar arithmetic, week/month layout, time formatting, and the phone's local clock (run under several time zones).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  addDays, daysInMonth, diffDays, fmtDate, fmtDayLong, fmtDayShort, fmtDuration, fmtHours, fmtMonthYear, fmtTime, fmtUntil, fromEpochDay,
  hmToMinutes, isYmd, localeWeekStart, makeYmd, minutesToHm, momentOf, monthGrid, parts, shiftMonth, startOfWeek, toEpochDay, todayYmd,
  weekDates, weekStartFromFirstDay, weekdayOf, weekdayOrder, ymdOf,
} from "../src/core/study/dates";

// ---------------------------------------------------------------------------------------------------------- valid dates
test("isYmd accepts real calendar dates only, leap years included", () => {
  for (const ok of ["2026-12-07", "1970-01-01", "2199-12-31", "2024-02-29", "2000-02-29", "2026-02-28", "2026-04-30"]) assert.equal(isYmd(ok), true, ok);
  for (const bad of ["2026-02-29", "2100-02-29", "2026-02-30", "2026-04-31", "2026-13-01", "2026-00-10", "2026-12-00", "26-01-01", "2026-1-1", "2026/01/01", "2026-01-01T00:00", " 2026-01-01", "1969-12-31", "2200-01-01", "", "abcd-ef-gh"])
    assert.equal(isYmd(bad), false, bad);
  for (const notText of [null, undefined, 20260101, {}, [], true]) assert.equal(isYmd(notText), false);
});

test("daysInMonth and makeYmd", () => {
  assert.equal(daysInMonth(2024, 2), 29); assert.equal(daysInMonth(2026, 2), 28); assert.equal(daysInMonth(2100, 2), 28); assert.equal(daysInMonth(2000, 2), 29);
  assert.equal(daysInMonth(2026, 12), 31); assert.equal(daysInMonth(2026, 4), 30);
  assert.equal(makeYmd(2026, 3, 5), "2026-03-05");
  assert.deepEqual(parts("2026-03-05"), { y: 2026, m: 3, d: 5 });
});

// ---------------------------------------------------------------------------------------------------------- day numbers
test("toEpochDay / fromEpochDay agree with an independent calendar (Date.UTC) for every day 1970–2100", () => {
  let n = 0;
  for (let t = Date.UTC(1970, 0, 1); t <= Date.UTC(2100, 11, 31); t += 86400000, n++) {
    const d = new Date(t);
    const ymd = `${String(d.getUTCFullYear()).padStart(4, "0")}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
    assert.equal(toEpochDay(ymd), n, `toEpochDay(${ymd})`);
    assert.equal(fromEpochDay(n), ymd, `fromEpochDay(${n})`);
    assert.equal(weekdayOf(ymd), d.getUTCDay(), `weekday of ${ymd}`);
  }
  assert.ok(n > 47000);
});

test("addDays / diffDays cross month ends, year ends and leap days", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2027-01-01", -1), "2026-12-31");
  assert.equal(addDays("2024-02-28", 1), "2024-02-29");
  assert.equal(addDays("2024-02-29", 1), "2024-03-01");
  assert.equal(addDays("2026-02-28", 1), "2026-03-01");
  assert.equal(addDays("2026-12-07", 0), "2026-12-07");
  assert.equal(addDays("2026-12-07", 400), "2028-01-11");
  assert.equal(diffDays("2026-12-07", "2026-12-14"), 7);
  assert.equal(diffDays("2026-12-14", "2026-12-07"), -7);
  assert.equal(diffDays("2026-01-01", "2027-01-01"), 365);
  assert.equal(diffDays("2024-01-01", "2025-01-01"), 366);
  assert.throws(() => toEpochDay("nonsense"), RangeError);
});

test("weekdays: 0 = Sunday … 6 = Saturday", () => {
  assert.equal(weekdayOf("1970-01-01"), 4);   // Thursday
  assert.equal(weekdayOf("2026-12-07"), 1);   // Monday
  assert.equal(weekdayOf("2026-12-06"), 0);   // Sunday
  assert.equal(weekdayOf("2026-12-12"), 6);   // Saturday
  assert.equal(weekdayOf("2000-02-29"), 2);   // Tuesday
});

// ---------------------------------------------------------------------------------------------------------- weeks and months
test("weeks start on the chosen weekday", () => {
  assert.equal(startOfWeek("2026-12-07", 0), "2026-12-06");   // Monday → the Sunday before
  assert.equal(startOfWeek("2026-12-07", 1), "2026-12-07");
  assert.equal(startOfWeek("2026-12-07", 6), "2026-12-05");   // Saturday-first weeks
  assert.equal(startOfWeek("2026-12-06", 0), "2026-12-06");   // a Sunday is its own week start
  assert.equal(startOfWeek("2026-12-06", 1), "2026-11-30");
  assert.deepEqual(weekDates("2026-12-09", 1), ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"]);
  assert.equal(weekDates("2026-12-09", 0)[0], "2026-12-06");
  assert.deepEqual(weekdayOrder(0), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(weekdayOrder(1), [1, 2, 3, 4, 5, 6, 0]);
  assert.deepEqual(weekdayOrder(6), [6, 0, 1, 2, 3, 4, 5]);
});

test("Intl week info: 1 = Monday … 7 = Sunday; anything else falls back to Sunday", () => {
  assert.equal(weekStartFromFirstDay(1), 1); assert.equal(weekStartFromFirstDay(7), 0); assert.equal(weekStartFromFirstDay(6), 6);
  for (const bad of [0, 8, -1, 1.5, "1", null, undefined, NaN]) assert.equal(weekStartFromFirstDay(bad), 0);
  const L = new Intl.Locale("de-DE") as unknown as { getWeekInfo?: () => unknown; weekInfo?: unknown };
  if (typeof L.getWeekInfo === "function" || L.weekInfo) { assert.equal(localeWeekStart("de-DE"), 1); assert.equal(localeWeekStart("en-US"), 0); }
  assert.ok([0, 1, 6].includes(localeWeekStart("not a locale")) );   // never throws
});

test("monthGrid is always 6 × 7 and flags the days of the month", () => {
  const g = monthGrid(2026, 12, 0);
  assert.equal(g.length, 6); assert.ok(g.every((r) => r.length === 7));
  assert.equal(g[0][0].ymd, "2026-11-29"); assert.equal(g[0][0].inMonth, false);          // 1 Dec 2026 is a Tuesday
  assert.equal(g[0][2].ymd, "2026-12-01"); assert.equal(g[0][2].inMonth, true);
  assert.equal(g[5][6].ymd, "2027-01-09");
  assert.equal(g.flat().filter((c) => c.inMonth).length, 31);
  const feb = monthGrid(2024, 2, 1);                                                        // leap February, weeks start Monday
  assert.equal(feb[0][0].ymd, "2024-01-29");
  assert.equal(feb.flat().filter((c) => c.inMonth).length, 29);
  assert.equal(monthGrid(2026, 2, 0).flat().filter((c) => c.inMonth).length, 28);
  // every cell is the day after the previous one
  const flat = g.flat(); for (let i = 1; i < flat.length; i++) assert.equal(diffDays(flat[i - 1].ymd, flat[i].ymd), 1);
});

test("shiftMonth wraps over year ends", () => {
  assert.deepEqual(shiftMonth(2026, 12, 1), { y: 2027, m: 1 });
  assert.deepEqual(shiftMonth(2026, 1, -1), { y: 2025, m: 12 });
  assert.deepEqual(shiftMonth(2026, 6, 0), { y: 2026, m: 6 });
  assert.deepEqual(shiftMonth(2026, 11, 14), { y: 2028, m: 1 });
  assert.deepEqual(shiftMonth(2026, 3, -15), { y: 2024, m: 12 });
});

// ---------------------------------------------------------------------------------------------------------- times
test("hmToMinutes / minutesToHm", () => {
  assert.equal(hmToMinutes("07:00"), 420); assert.equal(hmToMinutes("7:05"), 425); assert.equal(hmToMinutes("00:00"), 0); assert.equal(hmToMinutes("23:59"), 1439);
  assert.equal(hmToMinutes(" 19:30 "), 1170);
  for (const bad of ["24:00", "12:60", "-1:00", "ab:cd", "7", "07:5", "", null, undefined, 730]) assert.equal(hmToMinutes(bad), null, String(bad));
  assert.equal(minutesToHm(1170), "19:30"); assert.equal(minutesToHm(0), "00:00"); assert.equal(minutesToHm(425), "07:05");
});

test("fmtTime uses the 12-hour clock the planner and the blocking screen show", () => {
  assert.equal(fmtTime(0), "12:00 AM"); assert.equal(fmtTime(5), "12:05 AM"); assert.equal(fmtTime(719), "11:59 AM"); assert.equal(fmtTime(720), "12:00 PM");
  assert.equal(fmtTime(1170), "07:30 PM"); assert.equal(fmtTime(1260), "09:00 PM"); assert.equal(fmtTime(1439), "11:59 PM"); assert.equal(fmtTime(420), "07:00 AM");
});

test("durations and totals read naturally", () => {
  assert.equal(fmtDuration(90), "1 h 30 min"); assert.equal(fmtDuration(45), "45 min"); assert.equal(fmtDuration(120), "2 h"); assert.equal(fmtDuration(0), "0 min"); assert.equal(fmtDuration(-5), "0 min");
  assert.equal(fmtHours(150), "2.5 h"); assert.equal(fmtHours(120), "2 h"); assert.equal(fmtHours(0), "0 h"); assert.equal(fmtHours(80), "1.3 h"); assert.equal(fmtHours(-10), "0 h");
});

test("date labels", () => {
  assert.equal(fmtDayShort("2026-12-07"), "Mon 7 Dec");
  assert.equal(fmtDayLong("2026-12-07"), "Monday, 7 December 2026");
  assert.equal(fmtDate("2026-12-07"), "7 Dec 2026");
  assert.equal(fmtMonthYear(2026, 12), "December 2026");
});

test("fmtUntil: countdown wording", () => {
  assert.equal(fmtUntil(0), "in under a minute"); assert.equal(fmtUntil(59), "in under a minute");
  assert.equal(fmtUntil(61), "in 2 min"); assert.equal(fmtUntil(1800), "in 30 min");
  assert.equal(fmtUntil(3600), "in 1 h"); assert.equal(fmtUntil(5400), "in 1 h 30 min");
  assert.equal(fmtUntil(90000), "in 1 day"); assert.equal(fmtUntil(300000), "in 3 days"); assert.equal(fmtUntil(-30), "in under a minute");
});

// ---------------------------------------------------------------------------------------------------------- the phone's clock
test("momentOf / ymdOf / todayYmd read the LOCAL wall clock", () => {
  const d = new Date(2026, 11, 7, 19, 30, 15);          // built from local parts, so this holds in every time zone
  assert.deepEqual(momentOf(d), { ymd: "2026-12-07", sec: 19 * 3600 + 30 * 60 + 15 });
  assert.equal(ymdOf(new Date(2026, 0, 1, 0, 0, 0)), "2026-01-01");
  assert.equal(ymdOf(new Date(2026, 11, 31, 23, 59, 59)), "2026-12-31");
  assert.equal(todayYmd(new Date(2026, 5, 15, 12).getTime()), "2026-06-15");
});

test("a broken phone clock can never produce a date the planner refuses (the planner sits above every screen of the app)", () => {
  const edge = (d: Date) => { const m = momentOf(d); assert.ok(isYmd(m.ymd), `${String(d)} → ${m.ymd}`); assert.ok(Number.isInteger(m.sec) && m.sec >= 0 && m.sec < 86400, String(m.sec)); return m; };
  assert.deepEqual(edge(new Date(NaN)), { ymd: "1970-01-01", sec: 0 });                              // not a time at all
  assert.equal(edge(new Date(-1e13)).ymd, "1970-01-01");                                              // year 1653
  assert.equal(edge(new Date(8.64e15)).ymd, "2199-12-31");                                            // year 275760
  assert.equal(edge(new Date(2200, 0, 1)).ymd, "2199-12-31");
  assert.equal(edge(new Date(2199, 11, 31, 23, 59, 59)).ymd, "2199-12-31");
  assert.equal(edge(new Date(1970, 0, 1, 0, 0, 1)).ymd, "1970-01-01");
  assert.equal(ymdOf(new Date(NaN)), "1970-01-01"); assert.equal(todayYmd(Number.NaN), "1970-01-01");
  // …and the arithmetic the provider does with "now" works at both edges
  for (const edgeDay of ["1970-01-01", "2199-12-31"]) { assert.doesNotThrow(() => addDays(edgeDay, -1)); assert.doesNotThrow(() => addDays(edgeDay, 8)); assert.doesNotThrow(() => weekdayOf(edgeDay)); }
});

test("the same instant is a different local moment in different time zones (checked in child processes with TZ set)", () => {
  const script = `
    import { momentOf } from ${JSON.stringify(new URL("../src/core/study/dates.ts", import.meta.url).href)};
    const at = (iso) => JSON.stringify(momentOf(new Date(iso)));
    console.log(JSON.stringify({ tz: Intl.DateTimeFormat().resolvedOptions().timeZone, main: JSON.parse(at("2026-12-07T13:30:00Z")),
      beforeJump: JSON.parse(at("2026-03-08T06:59:59Z")), afterJump: JSON.parse(at("2026-03-08T07:00:00Z")),
      beforeBack: JSON.parse(at("2026-11-01T05:59:59Z")), afterBack: JSON.parse(at("2026-11-01T06:00:00Z")) }));`;
  const run = (tz: string) => JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], { env: { ...process.env, TZ: tz }, encoding: "utf8" }));
  const sec = (h: number, m = 0, s = 0) => h * 3600 + m * 60 + s;
  const expected: Record<string, { ymd: string; sec: number }> = {
    "UTC": { ymd: "2026-12-07", sec: sec(13, 30) },
    "Asia/Dhaka": { ymd: "2026-12-07", sec: sec(19, 30) },                // UTC+6 — the app's home
    "Asia/Kolkata": { ymd: "2026-12-07", sec: sec(19) },                   // UTC+5:30
    "America/Los_Angeles": { ymd: "2026-12-07", sec: sec(5, 30) },
    "Pacific/Pago_Pago": { ymd: "2026-12-07", sec: sec(2, 30) },           // UTC−11
    "Pacific/Kiritimati": { ymd: "2026-12-08", sec: sec(3, 30) },          // UTC+14: already the next day
    "Australia/Lord_Howe": { ymd: "2026-12-08", sec: sec(0, 30) },         // UTC+11 (30-minute daylight saving)
  };
  for (const [tz, want] of Object.entries(expected)) assert.deepEqual(run(tz).main, want, tz);   // (ICU may report a zone under its older alias, e.g. Asia/Calcutta — the moment is what matters)
  // Daylight saving is a jump of the wall clock, not of the day: 01:59:59 → 03:00:00 in spring, 01:59:59 → 01:00:00 in autumn (New York).
  const ny = run("America/New_York");
  assert.deepEqual(ny.beforeJump, { ymd: "2026-03-08", sec: sec(1, 59, 59) }); assert.deepEqual(ny.afterJump, { ymd: "2026-03-08", sec: sec(3) });
  assert.deepEqual(ny.beforeBack, { ymd: "2026-11-01", sec: sec(1, 59, 59) }); assert.deepEqual(ny.afterBack, { ymd: "2026-11-01", sec: sec(1) });
});
