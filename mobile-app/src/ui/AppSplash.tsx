import { useEffect, useRef, useState } from "react";
import { useAuth } from "../state/auth";
import { useStartup } from "../state/startup";
import { usePrefersReducedMotion } from "../state/hooks";
import { hideSplash, releaseStatusBar } from "../core/native";
import { WAITING_TEXT, leaveDelayMs, splashTiming, waitingNotice, type WaitingNotice } from "../core/startup";

/**
 * The branded start-up screen, shown once per launch (never on in-app navigation).
 *  1. The native Android splash (navy + logo) is on screen while the WebView loads.
 *  2. This screen mounts underneath it in the same navy; after its first painted frame the native splash fades away — no blank frame.
 *  3. The logo fades + scales in, then the name and a thin loader. Authentication restore runs in the meantime.
 *  4. When the session is known (and the animation has had its moment) it fades out onto the right screen — the lock screen, sign-in or Home.
 * Reduced motion: no animation and no fade, only a very short hold. If authentication never answers, the person gets a message and "Try again".
 */
export default function AppSplash() {
  const { ready } = useAuth();
  const { done, finish } = useStartup();
  const reduced = usePrefersReducedMotion();
  const { minVisibleMs, slowAfterMs, failAfterMs, fadeMs } = splashTiming(reduced);
  const shownAt = useRef(Date.now());
  const [leaving, setLeaving] = useState(false);
  const [notice, setNotice] = useState<WaitingNotice>("none");

  // First painted frame → the native splash can go.
  useEffect(() => {
    let a = 0; let b = 0;
    a = requestAnimationFrame(() => { b = requestAnimationFrame(() => { void hideSplash(fadeMs ? 250 : 0); }); });
    return () => { cancelAnimationFrame(a); cancelAnimationFrame(b); };
  }, [fadeMs]);

  // Slow start / authentication that never answers.
  useEffect(() => {
    if (ready || done) return;
    const t = { minVisibleMs, slowAfterMs, failAfterMs, fadeMs };
    // a timer can fire a hair early: never let that skip a notice
    const at = (min: number) => () => setNotice(waitingNotice(Math.max(Date.now() - shownAt.current, min), false, t));
    const slow = setTimeout(at(slowAfterMs), slowAfterMs); const fail = setTimeout(at(failAfterMs), failAfterMs);
    return () => { clearTimeout(slow); clearTimeout(fail); };
  }, [ready, done, minVisibleMs, slowAfterMs, failAfterMs, fadeMs]);

  // Session known → leave once the animation has had its minimum time.
  useEffect(() => {
    if (!ready || done || leaving) return;
    const wait = leaveDelayMs(Date.now() - shownAt.current, { minVisibleMs, slowAfterMs, failAfterMs, fadeMs });
    const id = setTimeout(() => { setLeaving(true); void releaseStatusBar(); }, wait);
    return () => clearTimeout(id);
  }, [ready, done, leaving, minVisibleMs, slowAfterMs, failAfterMs, fadeMs]);

  useEffect(() => {
    if (!leaving) return;
    const id = setTimeout(finish, fadeMs);
    return () => clearTimeout(id);
  }, [leaving, finish, fadeMs]);

  if (done) return null;
  return (
    <div className={`appsplash ${leaving ? "leaving" : ""}`} role="status" aria-live="polite" aria-label="Tech Verse Exam is starting">
      <div className="appsplash-core">
        <img className="appsplash-logo" src="/logo-white.png" alt="" width={512} height={418} decoding="async" />
        <p className="appsplash-name">Tech Verse Exam</p>
        <div className="appsplash-bar" aria-hidden="true"><i /></div>
        <p className="appsplash-note">{notice === "none" ? "\u00A0" : WAITING_TEXT[notice]}</p>
        {notice === "failed" && <button type="button" className="appsplash-btn" onClick={() => window.location.reload()}>Try again</button>}
      </div>
    </div>
  );
}
