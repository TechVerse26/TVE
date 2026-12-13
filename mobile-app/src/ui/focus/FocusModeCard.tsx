import { useMemo, useState } from "react";
import { alertCircleOutline, checkmarkCircle, informationCircleOutline, shieldCheckmarkOutline, shieldOutline } from "ionicons/icons";
import { Banner, Btn, Card, Chip, Ico, Switch, useConfirm, useNotify } from "../kit";
import { useStudy, type LoadIssue } from "../../state/study";
import { focusNative } from "../../core/focus/native";
import { permissionView, type PermissionKey } from "../../core/focus/status";
import { displayName } from "../../core/focus/apps";
import FocusAppPicker, { AppIcon, useAppIcons } from "./FocusAppPicker";
import FocusDisclosure from "./FocusDisclosure";

const SHOWN_APPS = 6;
const TONE_ICON = { ok: checkmarkCircle, warn: alertCircleOutline, info: informationCircleOutline, muted: shieldOutline } as const;
const PERMISSION_TONE = { granted: "ok", denied: "warn", stalled: "warn", unavailable: "", checking: "", unknown: "" } as const;
/** Where each switch lives, and what to say when Android would not open its page. */
const SWITCH_PAGES: Record<PermissionKey, { open: () => Promise<boolean>; failed: string }> = {
  usage: { open: () => focusNative.openUsageAccessSettings(), failed: "Couldn't open Android's “Usage access” page. Open Settings → Apps → Special app access → Usage access yourself." },
  overlay: { open: () => focusNative.openOverlaySettings(), failed: "Couldn't open Android's “Display over other apps” page. Open Settings → Apps → Special app access → Display over other apps yourself." },
  notifications: { open: () => focusNative.openNotificationSettings(), failed: "Couldn't open this app's notification settings. Open Settings → Apps → Tech Verse Exam → Notifications yourself." },
};

function loadNotice(load: LoadIssue): { tone: "info" | "warn" | "bad"; text: string } | null {
  switch (load.focus) {
    case "failed": return { tone: "bad", text: "Your saved Focus Mode choices couldn't be read from this phone's storage. They were not changed." };
    case "unreadable": return { tone: "warn", text: "Your saved Focus Mode choices were damaged and couldn't be read. A copy was kept, and Focus Mode starts from its defaults (off)." };
    case "newer": return { tone: "warn", text: "Your Focus Mode choices were saved by a newer version of the app, so this version can't read them. They were kept safe — update the app to use them." };
    case "repaired": return { tone: "info", text: "Some damaged entries in your Focus Mode choices were skipped." };
    default: return null;
  }
}

/** Settings → Study & Productivity → Focus Mode. */
export default function FocusModeCard() {
  const study = useStudy();
  const notify = useNotify();
  const confirm = useConfirm();
  const { prefs, native, nativeError, nativeInfo, focus, load } = study;
  const [picker, setPicker] = useState(false);
  /** The switch the person asked for while the disclosure is on screen (null = the disclosure is closed). */
  const [disclosure, setDisclosure] = useState<PermissionKey | null>(null);
  /** The disclosure was agreed to during this visit to the screen, so the second switch does not ask again. */
  const [agreed, setAgreed] = useState(false);

  const unavailable = native !== null && !native.available;
  const perm = permissionView(native, nativeError);
  const chosen = prefs.apps;
  const preview = useMemo(() => chosen.slice(0, SHOWN_APPS), [chosen]);
  const icons = useAppIcons(useMemo(() => preview.map((a) => a.packageName), [preview]));
  const notice = loadNotice(load);

  function changeEnabled(next: boolean) {
    study.setFocusEnabled(next);
    if (!next) { notify("Focus Mode is off. Nothing will be blocked.", "info"); return; }
    if (chosen.length === 0) setPicker(true);                       // first time: choose the apps right away
    else notify("Focus Mode is on.", "ok");
  }
  async function openSwitch(key: PermissionKey) {
    if (!(await SWITCH_PAGES[key].open())) notify(SWITCH_PAGES[key].failed, "bad");
  }
  /** "Turn on": the first of the two special-access switches is explained first; the notification switch is ordinary and opens at once. */
  function turnOn(key: PermissionKey) {
    if (key !== "notifications" && !agreed) { setDisclosure(key); return; }
    void openSwitch(key);
  }
  async function agree() {
    const key = disclosure;
    setDisclosure(null);
    setAgreed(true);
    if (key) await openSwitch(key);
  }
  async function showPreview() {
    if (await focusNative.previewBlockScreen()) return;
    notify(native && !native.overlayAllowed ? "Turn on “Display over other apps” first, then try again." : "Couldn't show the Focus screen.", "bad");
  }
  async function clearData() {
    const yes = await confirm({ title: "Clear study & Focus data?", message: "This deletes your study sessions and Focus Mode choices from this phone, for this account, and stops all blocking. It can't be undone.", ok: "Clear data" });
    if (!yes) return;
    const ok = study.clearMyData();
    notify(ok ? "Your study and Focus data was deleted from this phone." : "Some of your data couldn't be deleted. Try again.", ok ? "ok" : "bad");
  }

  return (
    <>
    <Card><div className="stack" data-focus-card>
      <div className="row">
        <div className="secico"><Ico n={shieldCheckmarkOutline} /></div>
        <div className="grow">
          <div className="strong">Focus Mode</div>
          <p className="small muted">Block distracting apps while you study.</p>
        </div>
        <Switch checked={prefs.enabled} onChange={changeEnabled} label="Focus Mode" disabled={unavailable} />
      </div>

      {unavailable && <Banner tone="info">Focus Mode needs the Android app — a web browser can't block other apps.</Banner>}
      {notice && <Banner tone={notice.tone}>{notice.text}</Banner>}
      {study.saveFailed && <Banner tone="bad">This phone couldn't save your latest change (its storage may be full).</Banner>}

      <div className={`fm-status ${focus.tone === "muted" ? "" : focus.tone}`} data-focus-level={focus.level} role="status">
        <Ico n={TONE_ICON[focus.tone]} />
        <div><div className="strong">{focus.title}</div>{focus.detail && <p>{focus.detail}</p>}</div>
      </div>

      {prefs.enabled && (
        <>
          <hr className="divider" />
          <div className="row">
            <div className="grow">
              <div className="strong">Automatic Study Schedule Integration</div>
              <p className="small muted">Start Focus by itself when a session from your Study Planner begins, and release it when the session ends.</p>
            </div>
            <Switch checked={prefs.auto} onChange={(v) => study.setFocusAuto(v)} label="Automatic Study Schedule Integration" />
          </div>

          <hr className="divider" />
          <div className="stack-s">
            <div className="row between"><span className="strong">Blocked apps</span><Chip tone={chosen.length ? "info" : ""}>{chosen.length} selected</Chip></div>
            {chosen.length > 0 ? (
              <div className="fm-chosen" data-chosen>
                {preview.map((a) => <span className="fm-pill" key={a.packageName}><AppIcon app={a} icons={icons} /><span>{displayName(a)}</span></span>)}
                {chosen.length > preview.length && <span className="fm-pill"><span>+{chosen.length - preview.length} more</span></span>}
              </div>
            ) : <p className="small muted">No apps chosen yet. Focus Mode has nothing to block until you pick some.</p>}
            <Btn kind="soft" onClick={() => setPicker(true)} data-manage>{chosen.length ? "Manage Blocked Apps" : "Choose apps to block"}</Btn>
          </div>

          <hr className="divider" />
          <div className="stack-s" data-permission={perm.state}>
            <div className="row between"><span className="strong">Android permissions</span><Chip tone={PERMISSION_TONE[perm.state]}>{perm.title}</Chip></div>
            {perm.detail && <p className="small muted">{perm.detail}</p>}
            {perm.rows.length > 0 && (
              <ul className="fm-perms">
                {perm.rows.map((r) => (
                  <li className="fm-perm" key={r.key} data-perm={r.key} data-granted={r.granted ? "true" : "false"}>
                    <div className="grow">
                      <div className="strong small">{r.label}{!r.required && <span className="muted"> · optional</span>}</div>
                      <p className="tiny muted">{r.why}</p>
                    </div>
                    {r.granted ? <Chip tone="ok">On</Chip> : <Btn kind="soft" className="small" onClick={() => turnOn(r.key)} data-allow={r.key}>Turn on</Btn>}
                  </li>
                ))}
              </ul>
            )}
            {perm.state === "denied" && nativeInfo.sdk >= 33 && (
              <Banner tone="info">
                <div className="stack-s">
                  <span>If a switch is greyed out, or Android says “Restricted setting”: apps installed from outside Google Play need one extra step. Open the app's info page, tap ⋮ (top right), choose <b>Allow restricted settings</b>, then turn the switch on. (On some phones this choice only appears after you have tried to turn the switch on once.)</span>
                  <Btn kind="soft" className="small" onClick={() => void focusNative.openAppSettings()} data-app-info>Open app info</Btn>
                </div>
              </Banner>
            )}
            {(perm.state === "stalled" || perm.state === "unknown") && <Btn kind="ghost" className="small" onClick={() => void study.refreshNative()} data-recheck>Check again</Btn>}
          </div>
        </>
      )}

      <hr className="divider" />
      <div className="stack-s">
        <div className="strong">How Focus Mode works</div>
        <p className="small muted">When a study session from your Study Planner is running, the apps you chose are blocked and you see a “Time to Focus!” screen instead. When the session ends they are released automatically; sessions that follow each other keep Focus on without a gap. Outside your study sessions nothing is blocked.</p>
        <p className="small muted">Focus Mode is a helper, not a lock: you can turn it off here or in Android's settings at any time, and some phones stop background apps to save battery. While it works, Android shows a small “Focus Mode is on” notice.</p>
        {native?.available && <Btn kind="ghost" className="small" onClick={() => void showPreview()} data-preview>Preview the Focus screen</Btn>}
      </div>

      <hr className="divider" />
      <div className="stack-s">
        <div className="strong">Study &amp; Focus data on this phone</div>
        <p className="tiny muted">Your study sessions and Focus choices are saved on this phone, for this account only. They are not synced to the website or to other devices, and they come back when you sign in to this account again on this phone.</p>
        <Btn kind="dangerghost" className="small" onClick={() => void clearData()} data-clear-data>Clear my study &amp; Focus data</Btn>
      </div>
    </div></Card>
    <FocusAppPicker open={picker} onClose={() => setPicker(false)} />
    <FocusDisclosure open={disclosure !== null} onAgree={() => void agree()} onClose={() => setDisclosure(null)} />
    </>
  );
}
