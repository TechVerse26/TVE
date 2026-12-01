import { useCallback, useEffect, useState } from "react";
import { fingerPrint } from "ionicons/icons";
import { Banner, Card, Chip, Ico, Switch, useNotify } from "./kit";
import { useAuth } from "../state/auth";
import { useBiometricEnabled, useLock } from "../state/lock";
import { pluginBackend } from "../core/biometric-plugin";
import { ENABLED_MESSAGE, checkAvailability, enableFingerprintUnlock, type Availability } from "../core/biometric";
import { biometricPrefs } from "../core/biometric-prefs";
import { BACKGROUND_LOCK_MS } from "../core/biometric-lock";
import { isAndroidApp, watchAppState } from "../core/native";

const yesNo = (v: boolean | null, yes: string, no: string) => v === null ? <Chip>Unknown</Chip> : v ? <Chip tone="ok">{yes}</Chip> : <Chip tone="warn">{no}</Chip>;

/** Settings → Security & Authentication → Fingerprint Unlock. Turning it on needs a real fingerprint check; nothing here can fake one. */
export default function BiometricCard() {
  const { user } = useAuth();
  const lock = useLock();
  const notify = useNotify();
  const uid = user?.uid ?? null;
  const enabled = useBiometricEnabled(uid);
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const refresh = useCallback(async () => { setAvailability(await checkAvailability(pluginBackend, isAndroidApp())); }, []);
  // Check on open, and again when the student comes back from Android Settings after adding a fingerprint.
  useEffect(() => { void refresh(); return watchAppState((active) => { if (active) void refresh(); }); }, [refresh]);

  async function change(next: boolean) {
    if (!uid || busy) return;
    setProblem("");
    if (!next) { biometricPrefs.disable(uid); notify("Fingerprint Unlock is off.", "info"); return; }   // turning it off never needs the sensor, so it always works
    setBusy(true);
    try {
      const result = await enableFingerprintUnlock({
        backend: pluginBackend, native: isAndroidApp(), uid,
        // They just passed the fingerprint: record that before the setting flips, so the screen they are on isn't locked underneath them.
        save: (id) => { lock.unlock(); return biometricPrefs.enable(id); },
      });
      if (result.ok) notify(ENABLED_MESSAGE, "ok"); else setProblem(result.message);
    } finally { setBusy(false); void refresh(); }
  }

  const native = availability?.state !== "not-native";
  const brokenWhileOn = enabled && availability && !availability.ready && availability.state !== "not-native";
  return (
    <Card><div className="stack">
      <div className="row">
        <div className="secico"><Ico n={fingerPrint} /></div>
        <div className="grow">
          <div className="strong" id="fp-title">Fingerprint Unlock</div>
          <p className="small muted" id="fp-desc">Open the app with your fingerprint instead of typing your password.</p>
        </div>
        <Switch checked={enabled} onChange={(v) => void change(v)} label="Fingerprint Unlock" busy={busy} disabled={!native} />
      </div>

      {availability === null ? <Chip>Checking this phone…</Chip>
        : <Banner tone={availability.ready ? "ok" : availability.state === "not-native" ? "info" : "warn"}>{availability.message}</Banner>}
      {problem && <Banner tone="bad">{problem}</Banner>}
      {brokenWhileOn && <Banner tone="warn">Fingerprint Unlock is on, but it can't be used on this phone right now. You'll sign in with your password until that's fixed — or turn it off here.</Banner>}

      {availability && native && (
        <>
          <hr className="divider" />
          <div className="stack-s small" aria-label="Device authentication">
            <div className="row between"><span className="muted">Fingerprint sensor</span>{yesNo(availability.sensor, "Found", "Not found")}</div>
            <div className="row between"><span className="muted">Fingerprint saved on this phone</span>{yesNo(availability.enrolled, "Yes", "None saved")}</div>
            <div className="row between"><span className="muted">Screen lock (PIN, pattern or password)</span>{yesNo(availability.screenLock, "Set", "Not set")}</div>
            <div className="row between"><span className="muted">Locks again after you leave the app for</span><b style={{ whiteSpace: "nowrap" }}>{Math.round(BACKGROUND_LOCK_MS / 1000)} seconds</b></div>
          </div>
        </>
      )}
      <p className="tiny muted">Uses your phone's own fingerprint check. Anyone whose fingerprint is saved on this phone can open the app. Your password is never stored, and you can always use it instead.</p>
    </div></Card>
  );
}
