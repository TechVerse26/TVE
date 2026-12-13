import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAuth } from "./auth";
import { watchAppState } from "../core/native";
import type { LoadStatus } from "../core/account-store";
import { defaultPrefs, focusStorage, removeApp, setApps, setAuto, setEnabled, type FocusPrefs } from "../core/focus/prefs";
import type { BlockedApp } from "../core/focus/apps";
import { NOT_AVAILABLE, focusNative, serializeSnapshot, toNativeStatus } from "../core/focus/native";
import { buildSnapshot, evaluateSnapshot, type FocusDecision } from "../core/focus/schedule";
import { focusStatus, type FocusStatus, type NativeStatus } from "../core/focus/status";
import { NOTHING_SENT, holdsPlan, shouldPush, type PushMemory } from "../core/focus/sync";
import { momentOf, type Moment, type Ymd } from "../core/study/dates";
import { newSessionId } from "../core/study/form";
import { canComplete, editSession, newSession, nextOccurrence, occursOn, removeOccurrence, rescheduleOccurrence, setDone as markDone, validateDraft, type NewSlot } from "../core/study/planner";
import { studyStorage } from "../core/study/store";
import { LIMITS, type Occurrence, type SessionDraft, type StudySession } from "../core/study/types";

/**
 * The Study Planner's sessions and the Focus Mode settings of the signed-in account, on this phone — and the glue that keeps the native
 * app blocker holding the same plan.
 *
 *  • Data is loaded per Firebase account (a different account never sees it) and every change is saved at once. If the phone refuses a
 *    write, `saveFailed` says so — screens must show it instead of pretending the change is safe.
 *  • The blocker's state is whatever the plugin says (never a guess). The plan is handed over whenever it changes, after every return to
 *    the app, and again if the blocker turns out not to hold it. Signing out makes the blocker forget the plan.
 *  • "Now" is the phone's own clock and time zone (that is what a study plan means), refreshed every minute and on return to the app.
 */

export interface LoadIssue { study: LoadStatus; focus: LoadStatus; droppedStudy: number; droppedFocus: number }
export type CreateResult = { ok: true; session: StudySession } | { ok: false; reason: "invalid" | "limit" | "signed-out" };
export interface NativeInfo { sdk: number; ownPackage: string }

export interface StudyApi {
  /** This account's data has been read from the phone. Until then the lists are empty. */
  ready: boolean;
  sessions: StudySession[];
  prefs: FocusPrefs;
  load: LoadIssue;
  /** The last change could not be written to the phone's storage (it is only in memory until the next successful save). */
  saveFailed: boolean;
  /** The phone's local date and time of day, refreshed every minute. */
  now: Moment;

  create(draft: SessionDraft): CreateResult;
  update(id: string, draft: SessionDraft): boolean;
  /** Deletes the whole session (every day of a weekly one). */
  remove(id: string): boolean;
  /** Deletes one day of a session; the rest of a weekly series stays. */
  removeDay(id: string, ymd: Ymd): boolean;
  setDone(id: string, ymd: Ymd, done: boolean): boolean;
  /** Moves one day of a session to another date / time. */
  reschedule(id: string, fromYmd: Ymd, slot: NewSlot): boolean;

  setFocusEnabled(on: boolean): void;
  setFocusAuto(on: boolean): void;
  /** Replaces the chosen apps. `extraProtected` = what the phone says must never be blocked (its home screens, keyboards, this app). */
  setBlockedApps(apps: readonly BlockedApp[], extraProtected?: readonly string[]): void;
  removeBlockedApp(packageName: string): void;

  /** What the blocker reported last (null = not asked yet, or it did not answer — see nativeError). */
  native: NativeStatus | null;
  nativeError: boolean;
  nativeInfo: NativeInfo;
  /** The Focus Mode card's message, derived from prefs + the blocker's own answers. */
  focus: FocusStatus;
  /** The app's own reading of "is a study session running?" (for the subject and end time on screen). */
  decision: FocusDecision;
  /** The next session that has not started yet. */
  next: Occurrence | null;
  /** Asks the blocker again (and hands it the plan if it doesn't hold it). */
  refreshNative(): Promise<void>;
  /** Re-reads this account's data from the phone's storage. */
  reload(): void;
  /** Deletes this account's planner and Focus data on this phone and makes the blocker forget the plan. false = the phone refused part of it. */
  clearMyData(): boolean;
}

// ---------------------------------------------------------------------------------------------------------------- the phone's clock
/**
 * The phone's local date and time of day. Refreshed at every minute change, and when the app comes back to the front
 * (`onResume` runs then too, so the whole provider needs just one app-state listener).
 */
export function useLocalMoment(onResume?: () => void): Moment {
  const [moment, setMoment] = useState<Moment>(() => momentOf(new Date()));
  const resume = useRef(onResume);
  resume.current = onResume;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => setMoment(momentOf(new Date()));
    const arm = () => {
      const d = new Date();
      timer = setTimeout(() => { tick(); arm(); }, 60_000 - (d.getSeconds() * 1000 + d.getMilliseconds()) + 200);
    };
    arm();
    const stop = watchAppState((active) => { if (active) { tick(); resume.current?.(); } });
    return () => { if (timer) clearTimeout(timer); stop(); };
  }, []);
  return moment;
}

// ---------------------------------------------------------------------------------------------------------------- state
const EMPTY_SESSIONS: StudySession[] = [];
const DEFAULT_PREFS: FocusPrefs = defaultPrefs();
const NO_NEXT_DECISION: FocusDecision = { active: false, label: null, endsAtMin: null, activeCount: 0, nextChangeSec: null };

interface Data extends LoadIssue { uid: string | null; sessions: StudySession[]; prefs: FocusPrefs }
const NO_DATA: Data = { uid: null, sessions: EMPTY_SESSIONS, prefs: DEFAULT_PREFS, study: "empty", focus: "empty", droppedStudy: 0, droppedFocus: 0 };

function loadFor(uid: string): Data {
  const s = studyStorage.load(uid), f = focusStorage.load(uid);
  return { uid, sessions: s.value, prefs: f.value, study: s.status, focus: f.status, droppedStudy: s.dropped, droppedFocus: f.dropped };
}

const INERT: StudyApi = {
  ready: false, sessions: EMPTY_SESSIONS, prefs: DEFAULT_PREFS, load: { study: "empty", focus: "empty", droppedStudy: 0, droppedFocus: 0 }, saveFailed: false,
  now: { ymd: "1970-01-01", sec: 0 },
  create: () => ({ ok: false, reason: "signed-out" }), update: () => false, remove: () => false, removeDay: () => false, setDone: () => false, reschedule: () => false,
  setFocusEnabled: () => {}, setFocusAuto: () => {}, setBlockedApps: () => {}, removeBlockedApp: () => {},
  native: null, nativeError: false, nativeInfo: { sdk: 0, ownPackage: "" },
  focus: { level: "off", tone: "muted", title: "Focus Mode is off", detail: "Your apps are never blocked.", operating: false },
  decision: NO_NEXT_DECISION, next: null, refreshNative: async () => {}, reload: () => {}, clearMyData: () => false,
};
const Ctx = createContext<StudyApi>(INERT);
export const useStudy = () => useContext(Ctx);

export function StudyProvider({ children }: { children: ReactNode }) {
  const { ready: authReady, user } = useAuth();
  const uid = user?.uid ?? null;
  const onResume = useRef<() => void>(() => {});
  const now = useLocalMoment(() => onResume.current());

  const [data, setData] = useState<Data>(NO_DATA);
  const dataRef = useRef<Data>(NO_DATA);                       // always the newest data, so two quick taps never work from stale state
  const [saveFailed, setSaveFailed] = useState(false);
  const [native, setNative] = useState<NativeStatus | null>(null);
  const [nativeError, setNativeError] = useState(false);
  const [nativeInfo, setNativeInfo] = useState<NativeInfo>({ sdk: 0, ownPackage: "" });
  const pushed = useRef<PushMemory>(NOTHING_SENT);             // what the blocker was last handed
  const wanted = useRef<string | null>(null);                  // the plan the blocker should hold (null = nothing to hand over yet)
  const latest = useRef(0);                                    // answers of older refreshes are ignored

  // ---- this account's data ----
  const install = useCallback((d: Data) => { dataRef.current = d; setData(d); setSaveFailed(false); }, []);
  useEffect(() => { install(uid ? loadFor(uid) : NO_DATA); }, [uid, install]);
  const reload = useCallback(() => { const u = dataRef.current.uid; if (u) install(loadFor(u)); }, [install]);

  const ready = uid !== null && data.uid === uid;
  const sessions = ready ? data.sessions : EMPTY_SESSIONS;
  const prefs = ready ? data.prefs : DEFAULT_PREFS;

  // ---- what the blocker should hold ----
  const day = now.ymd;
  const snapshot = useMemo(
    () => buildSnapshot({ enabled: prefs.enabled, auto: prefs.auto, apps: prefs.apps, sessions }, { ymd: day, sec: 0 }),
    [prefs, sessions, day],
  );
  const planText = useMemo(() => serializeSnapshot(snapshot), [snapshot]);
  // Data that could not even be read must not become an "empty plan" that switches a working blocker off.
  const canHand = ready && data.study !== "failed" && data.focus !== "failed";
  wanted.current = canHand ? planText : null;

  const decision = useMemo(() => evaluateSnapshot(snapshot, now), [snapshot, now]);
  const next = useMemo(() => nextOccurrence(sessions, now), [sessions, now]);

  // ---- talking to the blocker ----
  const refreshNative = useCallback(async () => {
    const mine = ++latest.current;
    if (!focusNative.isAvailable()) { setNative(NOT_AVAILABLE); setNativeError(false); return; }
    const forUid = dataRef.current.uid;
    let raw = await focusNative.status();
    const plan = wanted.current;                                // read AFTER the wait: a newer plan may have arrived meanwhile
    if (plan !== null && shouldPush(plan, raw, pushed.current, Date.now())) {
      pushed.current = { text: plan, at: Date.now() };
      raw = (await focusNative.setPlan(plan)) ?? raw;
    }
    if (mine !== latest.current || dataRef.current.uid !== forUid) return;
    if (!raw) { setNative(null); setNativeError(true); return; }
    const answer = toNativeStatus(raw, plan ?? "");
    setNative(plan === null ? { ...answer, synced: false } : { ...answer, synced: holdsPlan(raw, plan) });
    setNativeError(false);
    setNativeInfo((p) => (p.sdk === raw.sdk && p.ownPackage === raw.ownPackage ? p : { sdk: raw.sdk, ownPackage: raw.ownPackage }));
  }, []);

  const minute = `${now.ymd}:${Math.floor(now.sec / 60)}`;
  // On start, whenever the plan changes, and every minute (a session may have started or ended).
  useEffect(() => { if (ready) void refreshNative(); }, [ready, planText, canHand, minute, refreshNative]);
  // Back in the app (for example from Android's "Usage access" settings): ask again at once.
  useEffect(() => { onResume.current = ready ? () => { void refreshNative(); } : () => {}; return () => { onResume.current = () => {}; }; }, [ready, refreshNative]);
  // The blocker tells us when Focus starts or stops.
  useEffect(() => { if (!ready) return; return focusNative.onStatusChanged(() => { void refreshNative(); }); }, [ready, refreshNative]);

  // Definitely signed out (not merely "not known yet"): the blocker forgets the plan, so a different account never inherits it.
  useEffect(() => {
    if (!authReady || uid) return;
    latest.current++;
    pushed.current = NOTHING_SENT;
    setNative(null); setNativeError(false);
    void focusNative.clearPlan();
  }, [authReady, uid]);

  // ---- changes ----
  const mutateSessions = useCallback((change: (cur: StudySession[], nowMs: number) => StudySession[] | null): boolean => {
    const cur = dataRef.current;
    if (!cur.uid) return false;
    const next = change(cur.sessions, Date.now());
    if (next === null) return false;
    const kept = next.slice(0, LIMITS.maxSessions);
    const d = { ...cur, sessions: kept };
    dataRef.current = d; setData(d);
    setSaveFailed(!studyStorage.save(cur.uid, kept));
    return true;
  }, []);

  const mutatePrefs = useCallback((change: (p: FocusPrefs) => FocusPrefs): void => {
    const cur = dataRef.current;
    if (!cur.uid) return;
    const nextPrefs = change(cur.prefs);
    const d = { ...cur, prefs: nextPrefs };
    dataRef.current = d; setData(d);
    setSaveFailed(!focusStorage.save(cur.uid, nextPrefs));
  }, []);

  const create = useCallback((draft: SessionDraft): CreateResult => {
    if (!dataRef.current.uid) return { ok: false, reason: "signed-out" };
    if (validateDraft(draft).length > 0) return { ok: false, reason: "invalid" };
    if (dataRef.current.sessions.length >= LIMITS.maxSessions) return { ok: false, reason: "limit" };
    const ms = Date.now();
    const made = newSession(draft, newSessionId(ms), ms);
    return mutateSessions((cur) => [...cur, made]) ? { ok: true, session: made } : { ok: false, reason: "signed-out" };
  }, [mutateSessions]);

  const update = useCallback((id: string, draft: SessionDraft): boolean => {
    if (validateDraft(draft).length > 0) return false;
    return mutateSessions((cur, ms) => (cur.some((s) => s.id === id) ? cur.map((s) => (s.id === id ? editSession(s, draft, ms) : s)) : null));
  }, [mutateSessions]);

  const remove = useCallback((id: string): boolean => mutateSessions((cur) => (cur.some((s) => s.id === id) ? cur.filter((s) => s.id !== id) : null)), [mutateSessions]);

  const removeDay = useCallback((id: string, ymd: Ymd): boolean => mutateSessions((cur, ms) => {
    const s = cur.find((x) => x.id === id);
    if (!s || !occursOn(s, ymd)) return null;
    const rest = removeOccurrence(s, ymd, ms);
    return rest ? cur.map((x) => (x.id === id ? rest : x)) : cur.filter((x) => x.id !== id);
  }), [mutateSessions]);

  const setDone = useCallback((id: string, ymd: Ymd, done: boolean): boolean => mutateSessions((cur, ms) => {
    const s = cur.find((x) => x.id === id);
    if (!s || !occursOn(s, ymd)) return null;
    if (done) {
      const occ: Occurrence = { session: s, date: ymd, start: s.start, end: s.end, done: false };
      if (!canComplete(occ, momentOf(new Date()))) return null;       // a session that hasn't started can't be ticked off
    }
    return cur.map((x) => (x.id === id ? markDone(x, ymd, done, ms) : x));
  }), [mutateSessions]);

  const reschedule = useCallback((id: string, fromYmd: Ymd, slot: NewSlot): boolean => {
    if (validateDraft({ title: "x", subject: "x", notes: "", date: slot.date, start: slot.start, end: slot.end, days: [], until: null }).length > 0) return false;
    return mutateSessions((cur, ms) => rescheduleOccurrence(cur, id, fromYmd, slot, () => newSessionId(ms), ms));
  }, [mutateSessions]);

  const setFocusEnabled = useCallback((on: boolean) => mutatePrefs((p) => setEnabled(p, on)), [mutatePrefs]);
  const setFocusAuto = useCallback((on: boolean) => mutatePrefs((p) => setAuto(p, on)), [mutatePrefs]);
  const setBlockedApps = useCallback((apps: readonly BlockedApp[], extraProtected?: readonly string[]) => mutatePrefs((p) => setApps(p, apps, extraProtected)), [mutatePrefs]);
  const removeBlockedApp = useCallback((packageName: string) => mutatePrefs((p) => removeApp(p, packageName)), [mutatePrefs]);

  const clearMyData = useCallback((): boolean => {
    const cur = dataRef.current;
    if (!cur.uid) return false;
    const a = studyStorage.clear(cur.uid), b = focusStorage.clear(cur.uid);
    install({ ...NO_DATA, uid: cur.uid });
    pushed.current = NOTHING_SENT;
    void focusNative.clearPlan().then(() => refreshNative());
    return a && b;
  }, [install, refreshNative]);

  const focus = useMemo(() => focusStatus({ prefs, native, nativeError, decision, next }), [prefs, native, nativeError, decision, next]);
  const load = useMemo<LoadIssue>(() => ({ study: data.study, focus: data.focus, droppedStudy: data.droppedStudy, droppedFocus: data.droppedFocus }), [data.study, data.focus, data.droppedStudy, data.droppedFocus]);

  const value = useMemo<StudyApi>(() => ({
    ready, sessions, prefs, load, saveFailed, now,
    create, update, remove, removeDay, setDone, reschedule,
    setFocusEnabled, setFocusAuto, setBlockedApps, removeBlockedApp,
    native, nativeError, nativeInfo, focus, decision, next, refreshNative, reload, clearMyData,
  }), [ready, sessions, prefs, load, saveFailed, now, create, update, remove, removeDay, setDone, reschedule, setFocusEnabled, setFocusAuto, setBlockedApps, removeBlockedApp, native, nativeError, nativeInfo, focus, decision, next, refreshNative, reload, clearMyData]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
