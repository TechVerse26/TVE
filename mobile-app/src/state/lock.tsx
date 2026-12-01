import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "./auth";
import { biometricPrefs } from "../core/biometric-prefs";
import { INITIAL_LOCK_MEMORY, isCovered, isLocked, lockReducer, shouldMountApp, type LockWho } from "../core/biometric-lock";
import { watchAppState } from "../core/native";
import LockScreen, { PrivacyCover } from "../ui/LockScreen";

interface LockApi {
  /** Protected screens are locked (the fingerprint screen is showing). */
  locked: boolean;
  /** Fingerprint Unlock is on for the signed-in account. */
  enabled: boolean;
  /** Marks the signed-in account as unlocked for this run (after a fingerprint, a password re-check, or turning the feature on). */
  unlock: () => void;
}
const Ctx = createContext<LockApi>({ locked: false, enabled: false, unlock: () => {} });
export const useLock = () => useContext(Ctx);

/** Re-renders when the account's Fingerprint Unlock setting changes (Settings toggle, auto-off after a password unlock). */
export function useBiometricEnabled(uid: string | null | undefined): boolean {
  return useSyncExternalStore(biometricPrefs.subscribe, () => biometricPrefs.isEnabled(uid), () => false);
}

/** If the app has been away this long while covered and the page is visible again but no "foreground" event arrived, decide anyway. */
const COVER_FAILSAFE_MS = 3000;

/**
 * Sits between the auth state and the screens.
 *  • Cold start with a RESTORED Firebase session and Fingerprint Unlock on → the screens are not even created until the fingerprint passes.
 *  • Coming back after ≥ 30 s away → the lock screen covers the app; the screens stay mounted but hidden + inert, so an exam keeps its
 *    state and its timer rules exactly as before.
 *  • The decision is derived from (account, how it signed in, setting, memory) — never from a flag that could be forgotten.
 */
export function LockProvider({ children }: { children: ReactNode }) {
  const { user, signInKind } = useAuth();
  const uid = user?.uid ?? null;
  const enabled = useBiometricEnabled(uid);
  const [mem, dispatch] = useReducer(lockReducer, INITIAL_LOCK_MEMORY);
  const who = useMemo<LockWho>(() => ({ uid, kind: signInKind, enabled }), [uid, signInKind, enabled]);

  const locked = isLocked(who, mem);
  const covered = isCovered(who, mem);
  const mountApp = shouldMountApp(who, mem);
  const enabledRef = useRef(enabled); enabledRef.current = enabled;

  // Signed out → forget everything, so the next account starts clean and can never inherit an unlocked state.
  useEffect(() => { if (!uid) dispatch({ type: "signed-out" }); }, [uid]);
  // Nothing to unlock for an account that has the feature off: remember that, so switching it on later (in Settings) doesn't lock the screen the person is on.
  useEffect(() => { if (uid && !enabled && mem.unlockedUid !== uid) dispatch({ type: "unlock", uid }); }, [uid, enabled, mem.unlockedUid]);

  // Leaving / returning to the app.
  useEffect(() => {
    if (!uid) return;
    return watchAppState((active) => dispatch({ type: active ? "foreground" : "background", at: Date.now(), enabled: enabledRef.current }));
  }, [uid]);
  // Backup: if the cover is still up while the page is visible (a missed foreground event), make the decision now. Never leaves a stuck cover.
  useEffect(() => {
    if (!covered) return;
    const id = setTimeout(() => { if (document.visibilityState === "visible") dispatch({ type: "foreground", at: Date.now(), enabled: enabledRef.current }); }, COVER_FAILSAFE_MS);
    return () => clearTimeout(id);
  }, [covered]);

  // While locked, everything inside the Ionic app (screens AND any open dialog) is hidden from sight, touch and screen readers.
  useEffect(() => {
    const app = document.querySelector("ion-app, #ionapp");
    if (!app) return;
    if (locked) { app.setAttribute("inert", ""); app.setAttribute("aria-hidden", "true"); app.setAttribute("data-locked", "true"); }
    else { app.removeAttribute("inert"); app.removeAttribute("aria-hidden"); app.removeAttribute("data-locked"); }
    return () => { app.removeAttribute("inert"); app.removeAttribute("aria-hidden"); app.removeAttribute("data-locked"); };
  }, [locked]);

  const unlock = useCallback(() => { if (uid) dispatch({ type: "unlock", uid }); }, [uid]);
  const value = useMemo<LockApi>(() => ({ locked, enabled, unlock }), [locked, enabled, unlock]);

  return (
    <Ctx.Provider value={value}>
      {mountApp ? children : null}
      {createPortal(locked ? <LockScreen onUnlock={unlock} /> : covered ? <PrivacyCover /> : null, document.body)}
    </Ctx.Provider>
  );
}
