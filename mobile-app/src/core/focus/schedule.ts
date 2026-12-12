// What Focus Mode needs to know about the study plan, and the one rule that decides "is Focus active right now?".
//
// The app hands the native blocker a SNAPSHOT: the chosen apps plus the study sessions as repeat RULES (not as pre-computed instants),
// so the phone itself works out "is a session running?" from its own clock and time zone — including after a restart, with the app closed,
// and across a time-zone or daylight-saving change. `evaluateSnapshot` below is the rule; the native code (FocusPolicy.java) implements the
// same rule, and tests/fixtures/focus-vectors.json is run through BOTH so they can't drift apart.

import { addDays, type Moment, type Ymd } from "../study/dates";
import { occursOn } from "../study/planner";
import type { StudySession } from "../study/types";
import { isProtectedPackage, type BlockedApp } from "./apps";

export const SNAPSHOT_VERSION = 1;
export const MAX_RULES = 1000;
/** How far ahead the next start / end is looked for (weekly sessions repeat within a week, so 8 days always finds the next one). */
export const LOOKAHEAD_DAYS = 8;

export interface NativeRule {
  id: string;
  /** What the blocking screen calls the session: its subject (or its title when there is no subject). */
  label: string;
  date: Ymd;
  /** Minutes since local midnight. */
  start: number;
  end: number;
  /** Weekly repeat: 0 = Sunday … 6 = Saturday. Empty = one time only. */
  days: number[];
  until: Ymd | null;
  /** Days this session was removed or moved away. */
  skip: Ymd[];
  /** Days this session was marked completed — a completed session no longer keeps Focus on. */
  done: Ymd[];
}

export interface FocusSnapshot {
  v: typeof SNAPSHOT_VERSION;
  /** Armed = Focus Mode on AND Automatic Study Schedule Integration on AND at least one app chosen. Not armed → nothing else is sent. */
  enabled: boolean;
  blocked: string[];
  rules: NativeRule[];
}

export const emptySnapshot = (): FocusSnapshot => ({ v: SNAPSHOT_VERSION, enabled: false, blocked: [], rules: [] });

export interface SnapshotInput { enabled: boolean; auto: boolean; apps: readonly BlockedApp[]; sessions: readonly StudySession[] }

/**
 * Only what enforcement needs goes to the native side — no notes, no titles beyond the one label, nothing about days long past.
 * When Focus Mode is off (or has no automation or no apps) the snapshot is empty, so the phone keeps no study data it doesn't use.
 */
export function buildSnapshot(input: SnapshotInput, now: Moment): FocusSnapshot {
  if (!input.enabled || !input.auto || input.apps.length === 0) return emptySnapshot();
  const cutoff = addDays(now.ymd, -1);
  const rules: NativeRule[] = [];
  for (const s of input.sessions) {
    if (s.days.length === 0 ? s.date < cutoff : s.until !== null && s.until < cutoff) continue;   // can never happen again
    rules.push({
      id: s.id, label: (s.subject.trim() || s.title.trim()).slice(0, 60),
      date: s.date, start: s.start, end: s.end, days: [...s.days], until: s.until,
      skip: s.skip.filter((d) => d >= cutoff), done: s.done.filter((d) => d >= cutoff),
    });
    if (rules.length >= MAX_RULES) break;
  }
  return { v: SNAPSHOT_VERSION, enabled: true, blocked: [...new Set(input.apps.map((a) => a.packageName))], rules };
}

export interface FocusDecision {
  active: boolean;
  /** The subject on the blocking screen: of the running sessions, the one that ends first (the later start wins a tie, then the smaller id). */
  label: string | null;
  /** Minutes since midnight at which the apps are released: the end of the unbroken run of sessions that contains "now". */
  endsAtMin: number | null;
  /** How many sessions are running right now. */
  activeCount: number;
  /** Seconds from now until a running session starts or ends next (null = armed but nothing planned in the next 8 days, or not armed). */
  nextChangeSec: number | null;
}

const NOT_ACTIVE: FocusDecision = { active: false, label: null, endsAtMin: null, activeCount: 0, nextChangeSec: null };
const eligibleOn = (r: NativeRule, ymd: Ymd): boolean => occursOn(r, ymd) && !r.done.includes(ymd);
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Focus is active when the snapshot is armed and at least one eligible session (not completed, not removed for that day) is running.
 * Sessions that overlap, or that follow each other with no gap, keep Focus on without a break; the apps are released at the end of the run.
 * A session never crosses midnight, so only today's sessions matter for "active".
 */
export function evaluateSnapshot(s: FocusSnapshot, now: Moment): FocusDecision {
  if (!s.enabled || s.blocked.length === 0) return NOT_ACTIVE;

  const today = s.rules.filter((r) => eligibleOn(r, now.ymd));
  const running = today.filter((r) => r.start * 60 <= now.sec && now.sec < r.end * 60);

  let nextChangeSec: number | null = null;
  for (let d = 0; d <= LOOKAHEAD_DAYS; d++) {
    const ymd = d === 0 ? now.ymd : addDays(now.ymd, d);
    for (const r of s.rules) {
      if (!eligibleOn(r, ymd)) continue;
      for (const minute of [r.start, r.end]) {
        const delta = d * 86400 + minute * 60 - now.sec;
        if (delta > 0 && (nextChangeSec === null || delta < nextChangeSec)) nextChangeSec = delta;
      }
    }
  }

  if (running.length === 0) return { ...NOT_ACTIVE, nextChangeSec };

  const primary = [...running].sort((a, b) => a.end - b.end || b.start - a.start || cmp(a.id, b.id))[0];
  let endsAt = Math.max(...running.map((r) => r.end));
  let grew = true;
  while (grew) {                                                       // follow the chain: a session starting at or before the end extends it
    grew = false;
    for (const r of today) if (r.start <= endsAt && r.end > endsAt) { endsAt = r.end; grew = true; }
  }
  return { active: true, label: primary.label, endsAtMin: endsAt, activeCount: running.length, nextChangeSec };
}

/**
 * The blocker's answer for one foreground app: blocked only while Focus is active, only if the student chose it, and never when it is
 * protected (the list in apps.ts plus what the phone reports: this app's own package, home screens, keyboards). The native blocker
 * (FocusPolicy.shouldBlock) applies the same rule; this copy documents it and lets the shared test vectors check both.
 */
export function shouldBlock(s: FocusSnapshot, d: FocusDecision, packageName: string, extraProtected?: readonly string[]): boolean {
  return d.active && s.blocked.includes(packageName) && !isProtectedPackage(packageName, extraProtected);
}
