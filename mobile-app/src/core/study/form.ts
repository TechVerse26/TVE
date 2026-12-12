// The Create / Edit form's small rules, as pure functions on a SessionDraft (the sheet in the UI only calls these).

import { MINUTES_PER_DAY, WEEKDAYS_LONG, WEEKDAYS_SHORT, fmtDate, isYmd, weekdayOf, type Ymd } from "./dates";
import type { SessionDraft } from "./types";

/** 11:59 PM — a session can't run past midnight. */
export const LAST_MINUTE = MINUTES_PER_DAY - 1;
const DEFAULT_LENGTH = 60;

/** Length in minutes (zero or negative while the end is not after the start). */
export const lengthOf = (d: Pick<SessionDraft, "start" | "end">): number => d.end - d.start;

/** A new start time. The session keeps its length where it fits, the way a calendar does; the end never goes past 11:59 PM. */
export function withStart(d: SessionDraft, start: number): SessionDraft {
  const len = lengthOf(d) > 0 ? lengthOf(d) : DEFAULT_LENGTH;
  return { ...d, start, end: Math.min(start + len, LAST_MINUTE) };
}
export const withEnd = (d: SessionDraft, end: number): SessionDraft => ({ ...d, end });
/** One-tap length (30 / 45 / 60 / 90 / 120 minutes): moves the end, keeps the start. */
export const withDuration = (d: SessionDraft, minutes: number): SessionDraft => ({ ...d, end: Math.min(d.start + Math.max(0, minutes), LAST_MINUTE) });

/**
 * A new date. A weekly session that repeats on just the old date's weekday follows to the new date's weekday (so moving the first
 * session from a Monday to a Wednesday doesn't leave a series that starts the following Monday).
 */
export function withDate(d: SessionDraft, date: Ymd): SessionDraft {
  if (!isYmd(date)) return { ...d, date };
  if (d.days.length === 1 && isYmd(d.date) && d.days[0] === weekdayOf(d.date)) return { ...d, date, days: [weekdayOf(date)] };
  return { ...d, date };
}

/** Repeat weekly on or off. Switched on, it starts with the date's own weekday. */
export function withRepeat(d: SessionDraft, on: boolean): SessionDraft {
  if (!on) return { ...d, days: [], until: null };
  return { ...d, days: d.days.length ? d.days : [isYmd(d.date) ? weekdayOf(d.date) : new Date().getDay()], until: d.until };
}

/** Tick a weekday of a weekly session. At least one weekday always stays chosen (a weekly session with no day would not exist). */
export function toggleDay(d: SessionDraft, weekday: number): SessionDraft {
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) return d;
  const has = d.days.includes(weekday);
  if (has && d.days.length === 1) return d;
  const days = has ? d.days.filter((x) => x !== weekday) : [...d.days, weekday].sort((a, b) => a - b);
  return { ...d, days };
}

/** "Every day", "Weekdays", "Weekends", "Every Monday", "Every Mon, Wed, Fri" — and "until 31 Jan 2027" when it ends. */
export function describeRepeat(days: readonly number[], until: Ymd | null): string {
  if (days.length === 0) return "Does not repeat";
  const set = new Set(days);
  const has = (...w: number[]) => w.length === set.size && w.every((x) => set.has(x));
  let text: string;
  if (has(0, 1, 2, 3, 4, 5, 6)) text = "Every day";
  else if (has(1, 2, 3, 4, 5)) text = "Weekdays (Mon–Fri)";
  else if (has(0, 6)) text = "Weekends";
  else if (days.length === 1) text = `Every ${WEEKDAYS_LONG[days[0]]}`;
  else text = `Every ${[...days].sort((a, b) => a - b).map((w) => WEEKDAYS_SHORT[w]).join(", ")}`;
  return until ? `${text} · until ${fmtDate(until)}` : text;
}

/** A short, collision-resistant id for a new session (letters, digits and dashes only — no spaces, at most 64 characters). */
export function newSessionId(nowMs: number = Date.now(), random: () => number = Math.random): string {
  const chunk = () => Math.floor(random() * 0x100000000).toString(36).padStart(7, "0");
  const t = Number.isFinite(nowMs) ? Math.max(0, Math.floor(nowMs)) : 0;
  return `ss-${t.toString(36)}-${chunk()}${chunk()}`;
}
