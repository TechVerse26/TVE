import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { fingerPrint } from "ionicons/icons";
import { Banner, Btn, Field, Ico, PasswordInput } from "./kit";
import { useAuth } from "../state/auth";
import { useStartup } from "../state/startup";
import { pluginBackend } from "../core/biometric-plugin";
import { checkAvailability, isHardAvailability, promptFingerprint, type FailureKind } from "../core/biometric";
import { biometricPrefs } from "../core/biometric-prefs";
import { AuthFailure, checkSessionFor, confirmPassword, endInvalidSession, logout } from "../core/auth";
import { isSessionErrorCode } from "../core/biometric-lock";
import { isAndroidApp, minimizeApp, watchAppState } from "../core/native";

type View = "main" | "password" | "signout";
const HARD_FAILURES: FailureKind[] = ["not-enrolled", "unavailable", "no-plugin"];

/** Plain navy cover shown while the app is away, so nothing from the exam or profile flashes on return before the lock decision is made. */
export function PrivacyCover() {
  return <div className="lockcover" aria-hidden="true"><img src="/logo-white.png" alt="" width={512} height={418} /></div>;
}

/**
 * The fingerprint screen. It never signs anyone in: it only decides whether to open the screens of the Firebase session that is
 * already there. A fingerprint success is followed by a Firebase session check; the password path re-checks the password with Firebase.
 */
export default function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const { user } = useAuth();
  const { done: splashDone } = useStartup();
  const hasPassword = !!user?.providerData.some((p) => p.providerId === "password");
  const [view, setView] = useState<View>("main");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [hard, setHard] = useState(false);          // the fingerprint can't work on this phone right now → lead with the password
  const [tried, setTried] = useState(false);
  const [pw, setPw] = useState("");
  const [pwErr, setPwErr] = useState("");
  const busyRef = useRef(false);
  const autoPrompted = useRef(false);

  const expire = useCallback(async () => { try { await endInvalidSession(); } catch { /* the auth listener moves the app to sign-in either way */ } }, []);

  const runFingerprint = useCallback(async () => {
    if (busyRef.current || !user) return;
    busyRef.current = true; setBusy(true); setMessage(""); setTried(true);
    try {
      const result = await promptFingerprint(pluginBackend, "unlock");
      if (!result.ok) { setMessage(result.message); setHard(HARD_FAILURES.includes(result.kind)); return; }
      // A fingerprint success never overrides Firebase: the session must still be this account's and still be accepted.
      if ((await checkSessionFor(user.uid)) === "invalid") { await expire(); return; }
      setHard(false); onUnlock();
    } finally { busyRef.current = false; setBusy(false); }
  }, [user, onUnlock, expire]);

  // Once the start-up splash has handed over, the system fingerprint dialog opens by itself — once per lock.
  useEffect(() => {
    if (!splashDone || autoPrompted.current || view !== "main") return;
    autoPrompted.current = true; void runFingerprint();
  }, [splashDone, view, runFingerprint]);

  // Coming back to the app while still locked (the dialog was closed because the app went away) → ask again, calmly.
  // Only after a real departure: Android also reports "active" after dialogs that never left the app, and that must never start a prompt loop.
  const again = useRef(() => {}); again.current = () => { if (!busyRef.current && view === "main" && !hard) void runFingerprint(); };
  const wentAway = useRef(false);
  useEffect(() => watchAppState((active) => {
    if (!active) { wentAway.current = true; return; }
    if (wentAway.current) { wentAway.current = false; again.current(); }
  }), []);

  // Android Back on the lock screen leaves the app; it must never walk back through the hidden screens.
  useEffect(() => {
    const onBack = (ev: Event) => { (ev as CustomEvent).detail?.register?.(1000, () => { void minimizeApp(); }); };
    document.addEventListener("ionBackButton", onBack);
    return () => document.removeEventListener("ionBackButton", onBack);
  }, []);

  async function submitPassword(e: FormEvent) {
    e.preventDefault();
    if (!user || busyRef.current) return;
    if (!pw) return setPwErr("Enter your password.");
    busyRef.current = true; setBusy(true); setPwErr("");
    try {
      await confirmPassword(user, pw);
      setPw("");
      // If the fingerprint can no longer work on this phone (removed / changed in device settings), switch the lock off now instead of asking for it forever.
      const availability = await checkAvailability(pluginBackend, isAndroidApp());
      if (isHardAvailability(availability.state)) biometricPrefs.disable(user.uid);
      onUnlock();
    } catch (err) {
      const failure = err as AuthFailure;
      if (isSessionErrorCode(failure?.code)) { await expire(); return; }
      setPwErr(failure?.message || "Couldn't check your password. Try again.");
    } finally { busyRef.current = false; setBusy(false); }
  }

  async function signOut() {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true);
    try { await logout(); } catch { setMessage("Couldn't sign out. Try again."); setView("main"); }
    finally { busyRef.current = false; setBusy(false); }
  }

  return (
    <div className="lockscreen" role="dialog" aria-modal="true" aria-labelledby="lock-title">
      <div className="lock-body">
        <img className="lock-logo" src="/logo-white.png" alt="Tech Verse Exam" width={512} height={418} />
        <h1 id="lock-title">Welcome Back</h1>
        <p className="lock-sub">{view === "main" ? "Unlock with Fingerprint" : view === "password" ? "Use your password" : "Sign out"}</p>

        {view === "main" && (
          <>
            <button type="button" className={`lock-fp ${busy ? "busy" : ""}`} onClick={() => void runFingerprint()} disabled={busy} aria-label="Unlock with fingerprint"><Ico n={fingerPrint} /></button>
            <div className={`lock-msg ${message ? "warn" : ""}`} role="status" aria-live="polite">{message}</div>
            <div className="lock-actions">
              {!hard && <Btn block loading={busy} onClick={() => void runFingerprint()}>{tried ? "Try again" : "Unlock with Fingerprint"}</Btn>}
              {hasPassword
                ? <Btn kind="ghost" block onClick={() => { setMessage(""); setView("password"); }}>Use password instead</Btn>
                : null}
              <button type="button" className="link" onClick={() => setView("signout")}>Sign out</button>
            </div>
          </>
        )}

        {view === "password" && (
          <form className="lock-card stack" onSubmit={submitPassword} noValidate>
            <p className="small muted">Enter your account password. Your fingerprint isn't needed.</p>
            {pwErr && <Banner tone="bad">{pwErr}</Banner>}
            <Field label="Password" htmlFor="lock-pw"><PasswordInput id="lock-pw" value={pw} onChange={setPw} autoComplete="current-password" invalid={!!pwErr} /></Field>
            <Btn type="submit" block loading={busy}>Unlock</Btn>
            <button type="button" className="link" onClick={() => { setPw(""); setPwErr(""); setView("main"); }}>Back</button>
          </form>
        )}

        {view === "signout" && (
          <div className="lock-card stack">
            <p>Sign out of this account?</p>
            <p className="small muted">Any exam you started but haven't submitted yet is removed from this phone when you sign out. Your account and past results are not affected.</p>
            <Btn kind="danger" block loading={busy} onClick={() => void signOut()}>Sign out</Btn>
            <button type="button" className="link" onClick={() => setView("main")}>Cancel</button>
          </div>
        )}
      </div>
    </div>
  );
}
