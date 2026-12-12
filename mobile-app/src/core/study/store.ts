// The Study Planner's saved data: the sessions of ONE account, on THIS phone. See account-store.ts for the rules every store follows.

import { createAccountStore, safeLocalStorage, type KeyValueStore } from "../account-store";
import { isYmd, type Ymd } from "./dates";
import { cleanDays, hasAnyOccurrence, oneLine } from "./planner";
import { LIMITS, type StudySession } from "./types";

export const STUDY_FORMAT = 1;

const dayList = (v: unknown): Ymd[] => (Array.isArray(v) ? [...new Set(v.filter(isYmd))].sort().slice(-LIMITS.maxDayMarks) : []);
const stamp = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);

/**
 * Makes one stored entry safe to use, or returns null when it can't be (so a single damaged entry never takes the others down).
 * Text is trimmed and bounded; days are checked against the real calendar; times must be whole minutes with end after start.
 */
export function sanitizeSession(raw: unknown): StudySession | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || r.id.length < 1 || r.id.length > 64 || /\s/.test(r.id)) return null;
  const title = oneLine(r.title, LIMITS.title);
  if (!title) return null;
  if (!isYmd(r.date)) return null;
  const { start, end } = r;
  if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
  const s = start as number, e = end as number;
  if (s < 0 || s > 1438 || e < 1 || e > 1439 || e <= s) return null;
  const days = cleanDays(r.days);
  const until = days.length && isYmd(r.until) && r.until >= r.date ? r.until : null;
  const session: StudySession = {
    id: r.id, title, subject: oneLine(r.subject, LIMITS.subject) || "General",
    notes: typeof r.notes === "string" ? r.notes.replace(/\r\n?/g, "\n").trim().slice(0, LIMITS.notes) : "",
    date: r.date, start: s, end: e, days, until, done: dayList(r.done), skip: dayList(r.skip),
    createdAt: stamp(r.createdAt), updatedAt: stamp(r.updatedAt),
  };
  return hasAnyOccurrence(session) ? session : null;   // a weekly session whose every day is gone is not worth keeping
}

export function createStudyStore(store: KeyValueStore | null, now?: () => number) {
  return createAccountStore<StudySession[]>({
    store, name: "study", version: STUDY_FORMAT, now,
    empty: () => [],
    encode: (sessions) => ({ sessions: sessions.slice(0, LIMITS.maxSessions) }),
    decode: (body) => {
      if (!Array.isArray(body.sessions)) return null;
      const seen = new Set<string>();
      const sessions: StudySession[] = [];
      let dropped = 0;
      for (const item of body.sessions) {
        const s = sanitizeSession(item);
        if (!s || seen.has(s.id) || sessions.length >= LIMITS.maxSessions) { dropped++; continue; }
        seen.add(s.id);
        sessions.push(s);
      }
      return { value: sessions, dropped };
    },
  });
}

/** The app-wide store (localStorage inside the app's private WebView data, like the theme and the exam attempts). */
export const studyStorage = createStudyStore(safeLocalStorage());
