// Calendar arithmetic for the Study Planner.
//
// A study date is a plain "YYYY-MM-DD" string and a time is "minutes since midnight". Nothing in here uses a Date object, a time-zone
// offset or a day length of 24 h, so "07:00 PM on 7 December" means exactly that, wherever the phone is and on a daylight-saving day too.
// Only `ymdOf` / `momentOf` read a Date, and they read it in the phone's own local time (getFullYear / getHours …, never UTC).
// The native Focus Mode code (plugins/tve-focus-mode … Civil.java) does the same arithmetic with the same algorithm.

export type Ymd = string;
/** "Now" as the phone's wall clock shows it: the local calendar date and the seconds since local midnight. */
export interface Moment { ymd: Ymd; sec: number }

export const MINUTES_PER_DAY = 1440;
export const WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export const WEEKDAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export const WEEKDAY_INITIALS = ["S", "M", "T", "W", "T", "F", "S"] as const;
export const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
export const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;

const pad2 = (n: number) => String(n).padStart(2, "0");
const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
export const daysInMonth = (year: number, month1: number): number => [31, isLeap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month1 - 1];

/** A real calendar date in 1970-01-01 … 2199-12-31 written as YYYY-MM-DD (so "2026-02-30" is not accepted). */
export function isYmd(v: unknown): v is Ymd {
  if (typeof v !== "string") return false;
  const m = YMD_RE.exec(v);
  if (!m) return false;
  const y = +m[1], mo = +m[2], d = +m[3];
  return y >= 1970 && y <= 2199 && mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo);
}

export const makeYmd = (y: number, m1: number, d: number): Ymd => `${String(y).padStart(4, "0")}-${pad2(m1)}-${pad2(d)}`;

/** Days since 1970-01-01 (negative before). Proleptic Gregorian, integer arithmetic only. */
export function toEpochDay(ymd: Ymd): number {
  const m = YMD_RE.exec(ymd);
  if (!m) throw new RangeError(`Not a date: ${String(ymd)}`);
  let y = +m[1]; const mo = +m[2], d = +m[3];
  y -= mo <= 2 ? 1 : 0;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (mo + (mo > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

export function fromEpochDay(day: number): Ymd {
  const z = day + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  return makeYmd(yoe + era * 400 + (m <= 2 ? 1 : 0), m, d);
}

/** 0 = Sunday … 6 = Saturday (the same numbering as Date#getDay). 1970-01-01 was a Thursday. */
export const weekdayOfEpochDay = (day: number): number => (((day + 4) % 7) + 7) % 7;
export const weekdayOf = (ymd: Ymd): number => weekdayOfEpochDay(toEpochDay(ymd));
export const addDays = (ymd: Ymd, n: number): Ymd => fromEpochDay(toEpochDay(ymd) + n);
/** b − a in whole days. */
export const diffDays = (a: Ymd, b: Ymd): number => toEpochDay(b) - toEpochDay(a);
export const parts = (ymd: Ymd): { y: number; m: number; d: number } => { const m = YMD_RE.exec(ymd)!; return { y: +m[1], m: +m[2], d: +m[3] }; };

// ---------------------------------------------------------------------------------------------------------- the phone's clock
/**
 * The local calendar date of a Date. A Date that is not a time at all, or a clock outside the planner's calendar (1970 … 2199), is pinned to the
 * nearest edge instead of producing a date the rest of this file would refuse: the Study Planner sits above every screen of the app, so a
 * broken phone clock must never be able to stop the app from opening.
 */
export function ymdOf(d: Date): Ymd {
  const y = d.getFullYear();                                           // NaN for an invalid Date
  if (!(y >= 1970)) return "1970-01-01";
  if (y > 2199) return "2199-12-31";
  return makeYmd(y, d.getMonth() + 1, d.getDate());
}
export function momentOf(d: Date): Moment {
  const sec = d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
  return { ymd: ymdOf(d), sec: Number.isFinite(sec) ? sec : 0 };
}
export const todayYmd = (now: number = Date.now()): Ymd => ymdOf(new Date(now));

// ---------------------------------------------------------------------------------------------------------- weeks and months
/** Which weekday a week starts on, from Intl's week info (1 = Monday … 7 = Sunday). Unknown → Sunday, the usual choice in Bangladesh and the US. */
export function weekStartFromFirstDay(firstDay: unknown): number {
  return typeof firstDay === "number" && Number.isInteger(firstDay) && firstDay >= 1 && firstDay <= 7 ? firstDay % 7 : 0;
}
export function localeWeekStart(locale?: string): number {
  try {
    const L = (Intl as unknown as { Locale?: new (tag: string) => { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } } }).Locale;
    if (!L) return 0;
    const loc = new L(locale || (typeof navigator !== "undefined" ? navigator.language : "") || "en-US");
    const info = typeof loc.getWeekInfo === "function" ? loc.getWeekInfo() : loc.weekInfo;
    return weekStartFromFirstDay(info?.firstDay);
  } catch { return 0; }
}

/** The first day of the week that contains `ymd`. */
export function startOfWeek(ymd: Ymd, weekStartsOn: number): Ymd {
  const back = (weekdayOf(ymd) - weekStartsOn + 7) % 7;
  return addDays(ymd, -back);
}
/** The seven dates of the week that contains `ymd`, in order. */
export function weekDates(ymd: Ymd, weekStartsOn: number): Ymd[] {
  const first = startOfWeek(ymd, weekStartsOn);
  return Array.from({ length: 7 }, (_, i) => addDays(first, i));
}
/** Weekday numbers in the order a week shows them (e.g. start 6 → 6,0,1,2,3,4,5). */
export const weekdayOrder = (weekStartsOn: number): number[] => Array.from({ length: 7 }, (_, i) => (weekStartsOn + i) % 7);

export interface MonthCell { ymd: Ymd; inMonth: boolean }
/** A 6-row month grid (always 42 cells, so the sheet never jumps in height). `month1` is 1–12. */
export function monthGrid(year: number, month1: number, weekStartsOn: number): MonthCell[][] {
  const first = makeYmd(year, month1, 1);
  const gridStart = startOfWeek(first, weekStartsOn);
  const rows: MonthCell[][] = [];
  for (let r = 0; r < 6; r++) {
    rows.push(Array.from({ length: 7 }, (_, c) => { const ymd = addDays(gridStart, r * 7 + c); return { ymd, inMonth: parts(ymd).m === month1 }; }));
  }
  return rows;
}
/** The month before / after (`delta` ±1) as { y, m }. */
export function shiftMonth(year: number, month1: number, delta: number): { y: number; m: number } {
  const idx = year * 12 + (month1 - 1) + delta;
  return { y: Math.floor(idx / 12), m: (idx % 12 + 12) % 12 + 1 };
}

// ---------------------------------------------------------------------------------------------------------- time of day
/** "19:30" ↔ 1170. Anything that isn't a clock time gives null. */
export function hmToMinutes(hm: unknown): number | null {
  if (typeof hm !== "string") return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(hm.trim());
  if (!m) return null;
  const h = +m[1], mi = +m[2];
  return h >= 0 && h <= 23 && mi >= 0 && mi <= 59 ? h * 60 + mi : null;
}
export const minutesToHm = (min: number): string => `${pad2(Math.floor(min / 60))}:${pad2(min % 60)}`;
/** 1170 → "07:30 PM" (the 12-hour style the planner and the blocking screen use). */
export function fmtTime(min: number): string {
  const h24 = Math.floor(min / 60) % 24, m = min % 60;
  return `${pad2(h24 % 12 || 12)}:${pad2(m)} ${h24 < 12 ? "AM" : "PM"}`;
}
/** 90 → "1 h 30 min", 45 → "45 min", 120 → "2 h". */
export function fmtDuration(min: number): string {
  const t = Math.max(0, Math.round(min));
  const h = Math.floor(t / 60), m = t % 60;
  if (h && m) return `${h} h ${m} min`;
  return h ? `${h} h` : `${m} min`;
}
/** 150 → "2.5 h" for totals (one decimal, no trailing ".0"). */
export function fmtHours(min: number): string {
  const h = Math.round((Math.max(0, min) / 60) * 10) / 10;
  return `${Number.isInteger(h) ? h : h.toFixed(1)} h`;
}
/** "Mon 7 Dec" */
export function fmtDayShort(ymd: Ymd): string { const p = parts(ymd); return `${WEEKDAYS_SHORT[weekdayOf(ymd)]} ${p.d} ${MONTHS_SHORT[p.m - 1]}`; }
/** "Monday, 7 December 2026" */
export function fmtDayLong(ymd: Ymd): string { const p = parts(ymd); return `${WEEKDAYS_LONG[weekdayOf(ymd)]}, ${p.d} ${MONTHS_LONG[p.m - 1]} ${p.y}`; }
/** "7 Dec 2026" */
export function fmtDate(ymd: Ymd): string { const p = parts(ymd); return `${p.d} ${MONTHS_SHORT[p.m - 1]} ${p.y}`; }
/** "December 2026" */
export const fmtMonthYear = (year: number, month1: number): string => `${MONTHS_LONG[month1 - 1]} ${year}`;
/** "in 2 h 5 min" / "in 40 min" / "in 1 day" for the Home card and the planner banner. */
export function fmtUntil(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return "in under a minute";
  const min = Math.ceil(s / 60);
  if (min < 60) return `in ${min} min`;
  if (min < 1440) { const h = Math.floor(min / 60), m = min % 60; return m ? `in ${h} h ${m} min` : `in ${h} h`; }
  const d = Math.floor(min / 1440);
  return `in ${d} day${d === 1 ? "" : "s"}`;
}
