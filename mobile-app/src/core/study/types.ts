import type { Ymd } from "./dates";

/**
 * One planned study session. A session that does not repeat happens once, on `date`. A weekly session happens on every weekday in
 * `days` from `date` on (up to `until`, when given). Completion and removal are remembered per DAY (`done` / `skip`), so ticking
 * off Monday's Mathematics never ticks off next Monday's.
 *
 * The fields id, title, subject, date, start, end, days, until, skip and done are exactly what the native Focus Mode receives.
 */
export interface StudySession {
  id: string;
  title: string;
  subject: string;
  notes: string;
  date: Ymd;
  /** Minutes since local midnight, 0–1438. */
  start: number;
  /** Minutes since local midnight, 1–1439, always after `start` (a session never runs past midnight). */
  end: number;
  /** Weekly repeat: weekdays 0 (Sunday) … 6 (Saturday), ascending and unique. Empty = does not repeat. */
  days: number[];
  /** Last day a weekly session may happen (inclusive). null = no end. Always null when `days` is empty. */
  until: Ymd | null;
  /** Days on which this session was marked completed. */
  done: Ymd[];
  /** Days on which this session was removed or moved away (the rest of the series is untouched). */
  skip: Ymd[];
  createdAt: number;
  updatedAt: number;
}

/** What the Create / Edit form holds. */
export interface SessionDraft {
  title: string;
  subject: string;
  notes: string;
  date: Ymd;
  start: number;
  end: number;
  days: number[];
  until: Ymd | null;
}

/** One session on one day. */
export interface Occurrence {
  session: StudySession;
  date: Ymd;
  start: number;
  end: number;
  done: boolean;
}

/** done = ticked off · active = running right now · upcoming = starts later · missed = ended without being ticked off. */
export type OccStatus = "done" | "active" | "upcoming" | "missed";

export const LIMITS = {
  title: 80,
  subject: 60,
  notes: 500,
  /** Shortest session the planner accepts, in minutes. */
  minMinutes: 5,
  /** How many sessions one account can keep (far more than a student will ever plan). */
  maxSessions: 1000,
  /** How many completed / removed days one session remembers. */
  maxDayMarks: 1000,
  /** How far ahead overlap checks look for a weekly session, in days. */
  conflictHorizonDays: 84,
} as const;
