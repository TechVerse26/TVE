// When is the app locked? Fingerprint Unlock is only a LOCAL gate in front of the Firebase session that Firebase already
// restored — it never signs anyone in and never replaces the password. Pure rules, no React / native imports (unit-tested).

/** How a signed-in user arrived: Firebase restored the saved session at start-up, or the person just typed the password. */
export type SignInKind = "restored" | "interactive";

/** Locked again when the app was in the background for at least this long (short trips to another app don't re-prompt). */
export const BACKGROUND_LOCK_MS = 30_000;

export interface LockMemory {
  /** The account that passed the fingerprint (or has nothing to unlock) in THIS run of the app. */
  unlockedUid: string | null;
  /** Locked again because the app stayed away longer than the grace period. */
  resumeLocked: boolean;
  /** When the app went to the background (ms); null while it is in front. */
  leftAt: number | null;
}
export const INITIAL_LOCK_MEMORY: LockMemory = Object.freeze({ unlockedUid: null, resumeLocked: false, leftAt: null });

export interface LockWho { uid: string | null; kind: SignInKind | null; enabled: boolean }

export type LockEvent =
  | { type: "background"; at: number; enabled: boolean }
  | { type: "foreground"; at: number; enabled: boolean; graceMs?: number }
  | { type: "unlock"; uid: string }
  | { type: "signed-out" };

/** A clock that moved backwards (or garbage) counts as "away long enough" — changing the phone's time must not dodge the lock. */
export function shouldRelock(leftAt: number, now: number, graceMs: number = BACKGROUND_LOCK_MS): boolean {
  const away = now - leftAt;
  return !Number.isFinite(away) || away < 0 || away >= graceMs;
}

export function lockReducer(m: LockMemory, e: LockEvent): LockMemory {
  switch (e.type) {
    case "background":
      // keep the FIRST departure time (repeated events from two listeners must not postpone the lock); nothing to protect if the lock is off
      return m.leftAt !== null || !e.enabled ? m : { ...m, leftAt: e.at };
    case "foreground": {
      if (m.leftAt === null) return m;   // a "back in front" with no recorded departure proves nothing about time away
      const relock = e.enabled && shouldRelock(m.leftAt, e.at, e.graceMs);
      return { ...m, leftAt: null, resumeLocked: m.resumeLocked || relock };
    }
    case "unlock": return { unlockedUid: e.uid, resumeLocked: false, leftAt: null };
    case "signed-out": return INITIAL_LOCK_MEMORY;
  }
}

/**
 * Protected screens stay locked when the signed-in account has Fingerprint Unlock on and either
 * (a) Firebase RESTORED its session and the fingerprint hasn't been passed yet in this run, or (b) the app was away too long.
 * A fresh password sign-in is already a strong check, so it never asks for the fingerprint on top.
 */
export function isLocked(who: LockWho, m: LockMemory): boolean {
  if (!who.uid || !who.enabled) return false;
  if (m.resumeLocked) return true;
  // anything that is not a fresh password sign-in (including an unknown kind) is treated as a restored session: when in doubt, lock
  return who.kind !== "interactive" && m.unlockedUid !== who.uid;
}

/** The screens were already visible to this person in this run, so they can stay mounted (hidden) behind the lock — an exam in progress is not reset. */
export const hasBeenUnlocked = (who: LockWho, m: LockMemory) => who.kind === "interactive" || (!!who.uid && m.unlockedUid === who.uid);

/** False only on a cold start that is still locked: then no protected screen is even created. */
export const shouldMountApp = (who: LockWho, m: LockMemory) => !isLocked(who, m) || hasBeenUnlocked(who, m);

/** While the app is away (and unlocked) a plain navy cover hides the screens, so nothing flashes on return before the decision is made. */
export const isCovered = (who: LockWho, m: LockMemory) => !!who.uid && who.enabled && m.leftAt !== null && !isLocked(who, m);

// ------------------------------------------------------------------------------------------------------------- Firebase session
/** `valid` = Firebase still accepts the session · `invalid` = expired / revoked / disabled / another account · `unverified` = couldn't tell (offline). */
export type SessionVerdict = "valid" | "invalid" | "unverified";

/** Firebase Auth error codes that mean the saved session itself is no longer good. */
const SESSION_ERROR_CODES = new Set(["auth/user-token-expired", "auth/user-disabled", "auth/user-not-found", "auth/invalid-user-token", "auth/id-token-revoked", "auth/null-user"]);
export const isSessionErrorCode = (code: unknown) => typeof code === "string" && SESSION_ERROR_CODES.has(code);

export interface SessionUser { uid: string; getIdToken(forceRefresh?: boolean): Promise<string> }

/**
 * Run AFTER a fingerprint success. A biometric success never overrides Firebase: the current user must still be the account being
 * unlocked and Firebase must still hand out a token for it (this refreshes an expired token over the network when needed).
 * Only a clear "session is gone" answer signs the person out; being offline does not lock a student out of their own phone.
 */
export async function verifySession(expectedUid: string, current: SessionUser | null | undefined): Promise<SessionVerdict> {
  if (!current || current.uid !== expectedUid) return "invalid";
  try { return (await current.getIdToken()) ? "valid" : "invalid"; }
  catch (err) { return isSessionErrorCode((err as { code?: unknown } | null)?.code) ? "invalid" : "unverified"; }
}
