// When is the app locked? Session restoration, background / foreground, account switching, sign-out, password fallback and the
// Firebase-session check that must always win over a fingerprint success.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BACKGROUND_LOCK_MS, INITIAL_LOCK_MEMORY, hasBeenUnlocked, isCovered, isLocked, isSessionErrorCode, lockReducer, shouldMountApp, shouldRelock,
  verifySession, type LockEvent, type LockMemory, type LockWho, type SessionUser,
} from "../src/core/biometric-lock";

const who = (over: Partial<LockWho> = {}): LockWho => ({ uid: "alice", kind: "restored", enabled: true, ...over });
const run = (events: LockEvent[], from: LockMemory = INITIAL_LOCK_MEMORY) => events.reduce(lockReducer, from);
const T0 = 1_000_000;

// ---------------------------------------------------------------------------------------------------------- session restoration
test("application restart + restored Firebase session + Fingerprint Unlock ON → locked, and NO protected screen is created", () => {
  const w = who(); const m = INITIAL_LOCK_MEMORY;
  assert.equal(isLocked(w, m), true);
  assert.equal(shouldMountApp(w, m), false, "a cold start that is still locked must not even render protected routes");
  assert.equal(hasBeenUnlocked(w, m), false);
});

test("a signed-in account whose sign-in kind is not known yet is treated as restored: when in doubt, lock", () => {
  const w = who({ kind: null });
  assert.equal(isLocked(w, INITIAL_LOCK_MEMORY), true); assert.equal(shouldMountApp(w, INITIAL_LOCK_MEMORY), false);
  assert.equal(isLocked(who({ kind: null, enabled: false }), INITIAL_LOCK_MEMORY), false);
});

test("restored session with the feature OFF → straight in (no prompt for people who never turned it on)", () => {
  assert.equal(isLocked(who({ enabled: false }), INITIAL_LOCK_MEMORY), false);
  assert.equal(shouldMountApp(who({ enabled: false }), INITIAL_LOCK_MEMORY), true);
});

test("signed out: nothing to lock, the sign-in screens are reachable", () => {
  const w = who({ uid: null, kind: null, enabled: false });
  assert.equal(isLocked(w, INITIAL_LOCK_MEMORY), false); assert.equal(shouldMountApp(w, INITIAL_LOCK_MEMORY), true);
  assert.equal(isLocked(who({ uid: null, kind: null, enabled: true }), INITIAL_LOCK_MEMORY), false, "a stray flag can't lock the sign-in screen");
});

test("a fresh password sign-in is already strong authentication: never asks for the fingerprint on top", () => {
  const w = who({ kind: "interactive" });
  assert.equal(isLocked(w, INITIAL_LOCK_MEMORY), false); assert.equal(shouldMountApp(w, INITIAL_LOCK_MEMORY), true);
});

test("successful fingerprint → unlocked, screens mount", () => {
  const m = run([{ type: "unlock", uid: "alice" }]);
  assert.equal(isLocked(who(), m), false); assert.equal(shouldMountApp(who(), m), true); assert.equal(m.unlockedUid, "alice");
});

test("failed / cancelled fingerprint changes nothing: protected screens stay locked", () => {
  // no 'unlock' event is ever produced for a failure, so the memory is simply unchanged
  const m = run([]);
  assert.equal(isLocked(who(), m), true); assert.equal(shouldMountApp(who(), m), false);
});

// ---------------------------------------------------------------------------------------------------------- password fallback
test("password fallback is the same 'unlock' event (after Firebase re-checks the password) and also clears a resume lock", () => {
  const away = run([{ type: "unlock", uid: "alice" }, { type: "background", at: T0, enabled: true }, { type: "foreground", at: T0 + 5 * 60_000, enabled: true }]);
  assert.equal(isLocked(who(), away), true);
  const back = run([{ type: "unlock", uid: "alice" }], away);
  assert.equal(isLocked(who(), back), false); assert.equal(back.resumeLocked, false);
});

// ---------------------------------------------------------------------------------------------------------- background / foreground
test("a short trip to another app (< 30 s) does not ask again", () => {
  const m = run([{ type: "unlock", uid: "alice" }, { type: "background", at: T0, enabled: true }]);
  assert.equal(isCovered(who(), m), true, "while away, a cover hides the screens");
  const back = lockReducer(m, { type: "foreground", at: T0 + BACKGROUND_LOCK_MS - 1, enabled: true });
  assert.equal(isLocked(who(), back), false); assert.equal(isCovered(who(), back), false); assert.equal(back.leftAt, null);
});

test("away for 30 s or more → locked on return; the screens stay mounted (an exam in progress is not reset)", () => {
  const m = run([{ type: "unlock", uid: "alice" }, { type: "background", at: T0, enabled: true }, { type: "foreground", at: T0 + BACKGROUND_LOCK_MS, enabled: true }]);
  assert.equal(isLocked(who(), m), true);
  assert.equal(hasBeenUnlocked(who(), m), true);
  assert.equal(shouldMountApp(who(), m), true, "hidden + inert behind the lock, not destroyed");
  assert.equal(isCovered(who(), m), false, "the lock screen itself is showing, no second cover");
});

test("a password-signed-in session is also locked after a long absence", () => {
  const w = who({ kind: "interactive" });
  const m = run([{ type: "background", at: T0, enabled: true }, { type: "foreground", at: T0 + 10 * 60_000, enabled: true }]);
  assert.equal(isLocked(w, m), true); assert.equal(shouldMountApp(w, m), true);
});

test("changing the phone's clock backwards can't dodge the lock", () => {
  assert.equal(shouldRelock(T0, T0 - 1), true);
  assert.equal(shouldRelock(T0, Number.NaN), true);
  assert.equal(shouldRelock(T0, T0 + 1_000), false);
  assert.equal(shouldRelock(T0, T0 + 99, 100), false); assert.equal(shouldRelock(T0, T0 + 100, 100), true);
});

test("two listeners reporting the same departure don't postpone the lock; a stray 'foreground' proves nothing", () => {
  let m = run([{ type: "unlock", uid: "alice" }, { type: "background", at: T0, enabled: true }]);
  m = lockReducer(m, { type: "background", at: T0 + 20_000, enabled: true });
  assert.equal(m.leftAt, T0, "the FIRST departure time is kept");
  const stray = lockReducer(run([{ type: "unlock", uid: "alice" }]), { type: "foreground", at: T0, enabled: true });
  assert.equal(isLocked(who(), stray), false);
  // the same foreground twice (Capacitor + visibilitychange) is harmless
  const once = lockReducer(m, { type: "foreground", at: T0 + 60_000, enabled: true });
  assert.deepEqual(lockReducer(once, { type: "foreground", at: T0 + 61_000, enabled: true }), once);
});

test("lock OFF → leaving the app never records a departure and never locks", () => {
  const m = run([{ type: "background", at: T0, enabled: false }, { type: "foreground", at: T0 + 3_600_000, enabled: false }]);
  assert.equal(isLocked(who({ enabled: false }), m), false); assert.equal(m.leftAt, null);
});

test("already locked on a cold start: going away and back keeps it locked, and unlocking clears everything", () => {
  const m = run([{ type: "background", at: T0, enabled: true }, { type: "foreground", at: T0 + 1_000, enabled: true }]);
  assert.equal(isLocked(who(), m), true);
  const u = lockReducer(m, { type: "unlock", uid: "alice" });
  assert.deepEqual(u, { unlockedUid: "alice", resumeLocked: false, leftAt: null });
});

// ---------------------------------------------------------------------------------------------------------- account switching / sign-out
test("an unlock belongs to ONE account: it never opens another account's lock", () => {
  const aliceUnlocked = run([{ type: "unlock", uid: "alice" }]);
  assert.equal(isLocked(who({ uid: "bob", kind: "restored", enabled: true }), aliceUnlocked), true);
  assert.equal(shouldMountApp(who({ uid: "bob", kind: "restored", enabled: true }), aliceUnlocked), false);
  // and Bob having the feature OFF while Alice has it ON never locks Bob
  assert.equal(isLocked(who({ uid: "bob", kind: "restored", enabled: false }), aliceUnlocked), false);
});

test("sign-out forgets everything, so the next account starts from a clean state", () => {
  const m = run([{ type: "unlock", uid: "alice" }, { type: "background", at: T0, enabled: true }, { type: "signed-out" }]);
  assert.deepEqual(m, INITIAL_LOCK_MEMORY);
  // Alice signs in again with her password → interactive → not locked, and nothing stale from the earlier run is inherited
  assert.equal(isLocked(who({ kind: "interactive" }), m), false);
});

test("turning the lock ON later (after an unlocked start) must not lock the person out of the Settings screen they are in", () => {
  // 'unlock' is recorded for accounts with nothing to unlock, so enabling afterwards doesn't flip the screen to locked
  const m = run([{ type: "unlock", uid: "alice" }]);
  assert.equal(isLocked(who({ enabled: true, kind: "restored" }), m), false);
});

test("the initial memory is frozen: nobody can mutate the shared default", () => {
  assert.throws(() => { (INITIAL_LOCK_MEMORY as { unlockedUid: string | null }).unlockedUid = "mallory"; }, TypeError);
});

// ---------------------------------------------------------------------------------------------------------- Firebase session check
const sessionUser = (uid: string, token: () => Promise<string>): SessionUser => ({ uid, getIdToken: token });
const firebaseError = (code: string) => Object.assign(new Error(code), { code });

test("a valid Firebase session → valid", async () => {
  assert.equal(await verifySession("alice", sessionUser("alice", async () => "tok")), "valid");
});

test("session belongs to someone else, or there is no session → invalid (a fingerprint can't unlock another account)", async () => {
  assert.equal(await verifySession("alice", sessionUser("bob", async () => "tok")), "invalid");
  assert.equal(await verifySession("alice", null), "invalid");
  assert.equal(await verifySession("alice", undefined), "invalid");
});

test("expired / revoked / disabled / deleted session → invalid, even though the fingerprint matched", async () => {
  for (const code of ["auth/user-token-expired", "auth/user-disabled", "auth/user-not-found", "auth/invalid-user-token", "auth/id-token-revoked", "auth/null-user"]) {
    assert.equal(await verifySession("alice", sessionUser("alice", async () => { throw firebaseError(code); })), "invalid", code);
    assert.equal(isSessionErrorCode(code), true, code);
  }
  assert.equal(await verifySession("alice", sessionUser("alice", async () => "")), "invalid", "an empty token is not a session");
});

test("offline / unknown errors → unverified: the phone stays usable, Firestore rules still decide what the server allows", async () => {
  for (const code of ["auth/network-request-failed", "auth/too-many-requests", "auth/internal-error", ""]) {
    assert.equal(await verifySession("alice", sessionUser("alice", async () => { throw firebaseError(code); })), "unverified", code);
  }
  assert.equal(await verifySession("alice", sessionUser("alice", async () => { throw "boom"; })), "unverified");
  for (const code of ["auth/wrong-password", "auth/network-request-failed", undefined, 5]) assert.equal(isSessionErrorCode(code), false);
});
