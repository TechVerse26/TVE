// When the app hands the native blocker a new plan, and how it knows the blocker holds the plan it wants it to hold.
// Pure rules (no React, no plugin calls) so they can be tested on their own; state/study.tsx does the calling.

import { emptySnapshot } from "./schedule";
import { fnv1a, serializeSnapshot, type RawStatus } from "./native";

/** After handing over a plan the blocker does not hold, wait at least this long before trying the same plan again (no tight loop). */
export const RETRY_AFTER_MS = 15_000;

/** The plan that means "block nothing" (Focus off, automation off, or no apps chosen). */
export const EMPTY_PLAN_TEXT: string = serializeSnapshot(emptySnapshot());

/** What the app last sent, and when. */
export interface PushMemory { text: string | null; at: number }
export const NOTHING_SENT: PushMemory = { text: null, at: 0 };

type Held = Pick<RawStatus, "fingerprint">;

/**
 * Does the blocker act on exactly the plan the app wants? The fingerprint is the blocker's own answer (a hash of the plan text it holds).
 * "No plan at all" (what a fresh install or a sign-out leaves) and "the empty plan" both mean nothing is blocked, so they count as the same.
 * A blocker that did not report a fingerprint (-1) is never assumed to hold anything.
 */
export function holdsPlan(raw: Held, wanted: string): boolean {
  if (!Number.isFinite(raw.fingerprint) || raw.fingerprint < 0) return false;
  return raw.fingerprint === fnv1a(wanted) || (wanted === EMPTY_PLAN_TEXT && raw.fingerprint === fnv1a(""));
}

/**
 * Should the app send `wanted` to the blocker now?
 *  • it already holds it → no;
 *  • this exact plan was never sent → yes;
 *  • it was sent but the blocker still doesn't hold it (a refused or lost update) → yes, but not more often than every RETRY_AFTER_MS.
 */
export function shouldPush(wanted: string, raw: Held | null, mem: PushMemory, nowMs: number): boolean {
  if (raw && holdsPlan(raw, wanted)) return false;
  if (mem.text !== wanted) return true;
  if (nowMs < mem.at) return true;                       // the phone's clock went backwards: don't wait on a time that may never come
  return nowMs - mem.at >= RETRY_AFTER_MS;
}
