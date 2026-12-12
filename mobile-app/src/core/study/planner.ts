// The Study Planner's rules, as pure functions: which sessions happen on a day, whether a form is valid, which sessions overlap, what the
// progress numbers are, and what ticking off / removing / moving a session does. No React, no storage, no clock of its own (every
// function that needs "now" is given it), so each rule can be tested on its own.

import { MINUTES_PER_DAY, addDays, fromEpochDay, isYmd, toEpochDay, weekdayOf, weekdayOfEpochDay, type Moment, type Ymd } from "./dates";
import { LIMITS, type OccStatus, type Occurrence, type SessionDraft, type StudySession } from "./types";

// ---------------------------------------------------------------------------------------------------------- when does a session happen?
/** The part of a session that decides on which days it happens. Focus Mode's native code uses the same rule. */
export interface ScheduleRule { date: Ymd; days: readonly number[]; until: Ymd | null; skip: readonly Ymd[] }

export function occursOn(rule: ScheduleRule, ymd: Ymd): boolean {
  if (ymd < rule.date) return false;                       // YYYY-MM-DD strings sort like dates
  if (rule.skip.includes(ymd)) return false;
  if (rule.days.length === 0) return ymd === rule.date;
  if (rule.until !== null && ymd > rule.until) return false;
  return rule.days.includes(weekdayOf(ymd));
}

const cmpText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
export const compareOccurrences = (a: Occurrence, b: Occurrence): number =>
  cmpText(a.date, b.date) || a.start - b.start || a.end - b.end || cmpText(a.session.title, b.session.title) || cmpText(a.session.id, b.session.id);

const occurrenceOf = (s: StudySession, date: Ymd): Occurrence => ({ session: s, date, start: s.start, end: s.end, done: s.done.includes(date) });

/** Every session that happens on `ymd`, earliest first. */
export function occurrencesOn(sessions: readonly StudySession[], ymd: Ymd): Occurrence[] {
  const out: Occurrence[] = [];
  for (const s of sessions) if (occursOn(s, ymd)) out.push(occurrenceOf(s, ymd));
  return out.sort(compareOccurrences);
}

/** Every session on every day from `from` to `to`, both included (at most two years at a time). */
export function occurrencesBetween(sessions: readonly StudySession[], from: Ymd, to: Ymd): Occurrence[] {
  const a = toEpochDay(from), b = Math.min(toEpochDay(to), a + 731);
  const out: Occurrence[] = [];
  for (let n = a; n <= b; n++) {
    const ymd = fromEpochDay(n);
    for (const s of sessions) if (occursOn(s, ymd)) out.push(occurrenceOf(s, ymd));
  }
  return out.sort(compareOccurrences);
}

export function statusOf(o: Occurrence, now: Moment): OccStatus {
  if (o.done) return "done";
  if (o.date > now.ymd) return "upcoming";
  if (o.date < now.ymd) return "missed";
  if (now.sec < o.start * 60) return "upcoming";
  if (now.sec >= o.end * 60) return "missed";
  return "active";
}

/** A session can be ticked off once it has started (so tomorrow's can't be completed today); un-ticking is always allowed. */
export function canComplete(o: Occurrence, now: Moment): boolean {
  if (o.done) return true;
  return o.date < now.ymd || (o.date === now.ymd && now.sec >= o.start * 60);
}

/** Sessions running right now that are not ticked off, the one that ends first coming first. */
export function activeOccurrences(sessions: readonly StudySession[], now: Moment): Occurrence[] {
  return occurrencesOn(sessions, now.ymd).filter((o) => statusOf(o, now) === "active").sort((a, b) => a.end - b.end || b.start - a.start || cmpText(a.session.id, b.session.id));
}

/** The next session that has not started yet (today later, or any later day), or null if nothing is planned in the next `horizonDays` days. */
export function nextOccurrence(sessions: readonly StudySession[], now: Moment, horizonDays = 60): Occurrence | null {
  const base = toEpochDay(now.ymd);
  for (let i = 0; i <= horizonDays; i++) {
    const ymd = fromEpochDay(base + i);
    const upcoming = occurrencesOn(sessions, ymd).filter((o) => !o.done && (i > 0 || now.sec < o.start * 60));
    if (upcoming.length) return upcoming[0];
  }
  return null;
}

/** Seconds from `now` until the session starts (negative once it has started). */
export const secondsUntilStart = (o: Occurrence, now: Moment): number => (toEpochDay(o.date) - toEpochDay(now.ymd)) * 86400 + o.start * 60 - now.sec;
/** Seconds from `now` until the session ends. */
export const secondsUntilEnd = (o: Occurrence, now: Moment): number => (toEpochDay(o.date) - toEpochDay(now.ymd)) * 86400 + o.end * 60 - now.sec;

// ---------------------------------------------------------------------------------------------------------- the Create / Edit form
export interface DraftIssue { field: "title" | "subject" | "date" | "time" | "days" | "until"; message: string }

export const cleanDays = (days: unknown): number[] =>
  Array.isArray(days) ? [...new Set(days.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b) : [];
export const oneLine = (s: unknown, max: number) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Trims and bounds what the person typed. Validation runs on the cleaned draft, and the cleaned draft is what gets saved. */
export function sanitizeDraft(d: SessionDraft): SessionDraft {
  const days = cleanDays(d.days);
  return {
    title: oneLine(d.title, LIMITS.title),
    subject: oneLine(d.subject, LIMITS.subject),
    notes: typeof d.notes === "string" ? d.notes.replace(/\r\n?/g, "\n").trim().slice(0, LIMITS.notes) : "",
    date: d.date,
    start: d.start,
    end: d.end,
    days,
    until: days.length ? d.until : null,
  };
}

/** The first day a weekly session really happens on (its start date may itself not be one of the chosen weekdays). */
export function firstOccurrenceDate(date: Ymd, days: readonly number[]): Ymd {
  if (!days.length) return date;
  for (let i = 0; i < 7; i++) { const d = addDays(date, i); if (days.includes(weekdayOf(d))) return d; }
  return date;
}

const isMinute = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= MINUTES_PER_DAY - 1;

/** Everything that is wrong with the draft, in the order the form shows its fields. Empty = valid. */
export function validateDraft(raw: SessionDraft): DraftIssue[] {
  const d = sanitizeDraft(raw);
  const issues: DraftIssue[] = [];
  if (!d.title) issues.push({ field: "title", message: "Enter a study title." });
  if (!d.subject) issues.push({ field: "subject", message: "Choose a subject or topic." });
  if (!isYmd(d.date)) issues.push({ field: "date", message: "Pick a study date." });
  if (!isMinute(d.start) || !isMinute(d.end)) issues.push({ field: "time", message: "Set a start time and an end time." });
  else if (d.end <= d.start) issues.push({ field: "time", message: "The end time must be after the start time. A session can't run past midnight — split it into two sessions." });
  else if (d.end - d.start < LIMITS.minMinutes) issues.push({ field: "time", message: `A session must be at least ${LIMITS.minMinutes} minutes long.` });
  if (d.days.length && isYmd(d.date)) {
    if (d.until !== null) {
      if (!isYmd(d.until) || d.until < d.date) issues.push({ field: "until", message: "The repeat end date can't be before the first study date." });
      else if (d.until < firstOccurrenceDate(d.date, d.days)) issues.push({ field: "until", message: "None of the chosen weekdays falls on or before the end date." });
    }
  }
  return issues;
}

export function draftOf(s: StudySession): SessionDraft {
  return { title: s.title, subject: s.subject, notes: s.notes, date: s.date, start: s.start, end: s.end, days: [...s.days], until: s.until };
}

/** A sensible starting point for a new session on `date`: the next half hour today, 9:00 AM on other days, one hour long. */
export function defaultDraft(date: Ymd, now: Moment): SessionDraft {
  let start = date === now.ymd ? (Math.floor(now.sec / 60) + 1 + 29 - ((Math.floor(now.sec / 60) + 1 + 29) % 30)) : 9 * 60;
  start = Math.min(start, 22 * 60);
  return { title: "", subject: "", notes: "", date, start, end: Math.min(start + 60, MINUTES_PER_DAY - 1), days: [], until: null };
}

export const QUICK_DURATIONS = [30, 45, 60, 90, 120] as const;

/** The subjects used before, most recently used first — offered as one-tap choices in the form. */
export function recentSubjects(sessions: readonly StudySession[], limit = 8): string[] {
  const seen = new Set<string>(); const out: string[] = [];
  for (const s of [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)) {
    const key = s.subject.toLowerCase();
    if (!seen.has(key)) { seen.add(key); out.push(s.subject); if (out.length >= limit) break; }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------- overlaps
export interface Conflict { other: StudySession; date: Ymd; start: number; end: number }

/** The days a draft happens on that are worth checking: just its date, or — for a weekly one — each chosen weekday over the next 12 weeks. */
export function draftDates(d: Pick<SessionDraft, "date" | "days" | "until">, horizonDays: number = LIMITS.conflictHorizonDays): Ymd[] {
  if (!isYmd(d.date)) return [];
  if (!d.days.length) return [d.date];
  const first = toEpochDay(d.date);
  let last = first + horizonDays;
  if (d.until !== null && isYmd(d.until)) last = Math.min(last, toEpochDay(d.until));
  const out: Ymd[] = [];
  for (let n = first; n <= last; n++) if (d.days.includes(weekdayOfEpochDay(n))) out.push(fromEpochDay(n));
  return out;
}

/**
 * The other sessions this draft overlaps (sessions that merely touch — one ends at 9:00, the next starts at 9:00 — do not overlap).
 * `ignoreId` leaves out the session being edited; `ignoreOccurrence` leaves out the one day being moved. Earliest first, at most `limit`.
 */
export function findConflicts(
  sessions: readonly StudySession[], draft: Pick<SessionDraft, "date" | "start" | "end" | "days" | "until">,
  opts: { ignoreId?: string; ignoreOccurrence?: { id: string; date: Ymd }; limit?: number } = {},
): Conflict[] {
  const limit = opts.limit ?? 3;
  const out: Conflict[] = [];
  for (const date of draftDates(draft)) {
    for (const s of sessions) {
      if (s.id === opts.ignoreId) continue;
      if (opts.ignoreOccurrence && s.id === opts.ignoreOccurrence.id && date === opts.ignoreOccurrence.date) continue;
      if (occursOn(s, date) && draft.start < s.end && s.start < draft.end) out.push({ other: s, date, start: s.start, end: s.end });
    }
  }
  return out.sort((a, b) => cmpText(a.date, b.date) || a.start - b.start).slice(0, limit);
}

/** The earliest start at or after `fromMin` (5-minute steps) where a session of `durationMin` fits on `date` without overlapping anything. */
export function suggestFreeSlot(
  sessions: readonly StudySession[], date: Ymd, durationMin: number, fromMin: number,
  opts: { ignoreId?: string; ignoreOccurrence?: { id: string; date: Ymd } } = {},
): { start: number; end: number } | null {
  const busy = occurrencesOn(sessions, date).filter((o) => o.session.id !== opts.ignoreId && !(opts.ignoreOccurrence && o.session.id === opts.ignoreOccurrence.id && o.date === opts.ignoreOccurrence.date));
  for (let start = Math.ceil(Math.max(0, fromMin) / 5) * 5; start + durationMin <= MINUTES_PER_DAY - 1; start += 5) {
    const end = start + durationMin;
    if (!busy.some((b) => start < b.end && b.start < end)) return { start, end };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------- progress
export interface Stats {
  plannedMin: number; doneMin: number; remainingMin: number;
  plannedCount: number; doneCount: number; pendingCount: number; missedCount: number;
  /** Completed share of the planned time, 0–100 — null when nothing is planned (so the screen shows "—", never an invented 0 % or 100 %). */
  percent: number | null;
}

/** All numbers come from the sessions given; nothing is estimated. "Pending" = not ticked off yet (including ones whose time has passed = "missed"). */
export function statsFor(occs: readonly Occurrence[], now: Moment): Stats {
  let plannedMin = 0, doneMin = 0, doneCount = 0, missedCount = 0;
  for (const o of occs) {
    const len = o.end - o.start;
    plannedMin += len;
    if (o.done) { doneMin += len; doneCount++; } else if (statusOf(o, now) === "missed") missedCount++;
  }
  return {
    plannedMin, doneMin, remainingMin: plannedMin - doneMin,
    plannedCount: occs.length, doneCount, pendingCount: occs.length - doneCount, missedCount,
    percent: plannedMin > 0 ? Math.round((doneMin / plannedMin) * 100) : null,
  };
}

export interface DayBar { ymd: Ymd; plannedMin: number; doneMin: number; count: number }
/** Planned vs. completed minutes for each of the given days (the little bars of the weekly progress). */
export function dayBars(sessions: readonly StudySession[], dates: readonly Ymd[]): DayBar[] {
  return dates.map((ymd) => {
    const occ = occurrencesOn(sessions, ymd);
    return { ymd, count: occ.length, plannedMin: occ.reduce((t, o) => t + (o.end - o.start), 0), doneMin: occ.reduce((t, o) => t + (o.done ? o.end - o.start : 0), 0) };
  });
}

// ---------------------------------------------------------------------------------------------------------- changing sessions
const uniqueSorted = (list: Ymd[], keep = LIMITS.maxDayMarks): Ymd[] => [...new Set(list)].sort().slice(-keep);
/** After the pattern of a session changed: keep the done/skip marks of days it still happens on, drop the rest. */
const pruneMarks = (s: StudySession): StudySession => {
  const plain: ScheduleRule = { date: s.date, days: s.days, until: s.until, skip: [] };
  return { ...s, done: s.done.filter((d) => occursOn(plain, d)), skip: s.skip.filter((d) => occursOn(plain, d)) };
};

export function newSession(draft: SessionDraft, id: string, nowMs: number): StudySession {
  const d = sanitizeDraft(draft);
  return { id, ...d, done: [], skip: [], createdAt: nowMs, updatedAt: nowMs };
}

/** Edit: the whole session, i.e. every day of a weekly one. Marks of days that no longer exist are dropped (moving a one-off to another day makes it "not done" again). */
export function editSession(s: StudySession, draft: SessionDraft, nowMs: number): StudySession {
  const d = sanitizeDraft(draft);
  return pruneMarks({ ...s, ...d, updatedAt: nowMs });
}

/** Does the session still happen on any day? (A weekly one that ran out its `until` date with every day removed does not.) */
export function hasAnyOccurrence(s: StudySession): boolean {
  if (!s.days.length) return !s.skip.includes(s.date);
  if (s.until === null) return true;
  const last = Math.min(toEpochDay(s.until), toEpochDay(s.date) + 3 * 366);
  for (let n = toEpochDay(s.date); n <= last; n++) { const ymd = fromEpochDay(n); if (occursOn(s, ymd)) return true; }
  return false;
}

/** Delete one day of a session. Returns null when that was the only day (the session disappears). */
export function removeOccurrence(s: StudySession, ymd: Ymd, nowMs: number): StudySession | null {
  if (!s.days.length) return null;
  const next = { ...s, skip: uniqueSorted([...s.skip, ymd]), done: s.done.filter((d) => d !== ymd), updatedAt: nowMs };
  return hasAnyOccurrence(next) ? next : null;
}

/** Tick a day off (or take the tick back). The caller decides whether the day may be ticked (`canComplete`). */
export function setDone(s: StudySession, ymd: Ymd, done: boolean, nowMs: number): StudySession {
  const without = s.done.filter((d) => d !== ymd);
  return { ...s, done: done ? uniqueSorted([...without, ymd]) : without, updatedAt: nowMs };
}

export interface NewSlot { date: Ymd; start: number; end: number }
/**
 * Move one day of a session. A session that does not repeat simply moves. For a weekly one only THAT day moves: the day is removed
 * from the series and a one-time session takes its place — the rest of the series is untouched.
 */
export function rescheduleOccurrence(
  sessions: readonly StudySession[], id: string, fromDate: Ymd, to: NewSlot, makeId: () => string, nowMs: number,
): StudySession[] | null {
  const s = sessions.find((x) => x.id === id);
  if (!s || !occursOn(s, fromDate)) return null;
  if (!s.days.length) return sessions.map((x) => (x.id === id ? editSession(x, { ...draftOf(x), ...to }, nowMs) : x));
  const moved = newSession({ title: s.title, subject: s.subject, notes: s.notes, date: to.date, start: to.start, end: to.end, days: [], until: null }, makeId(), nowMs);
  const rest = removeOccurrence(s, fromDate, nowMs);
  return [...sessions.filter((x) => x.id !== id), ...(rest ? [rest] : []), moved];
}
