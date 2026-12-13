// What the Focus Mode card says about itself. The rule that matters most: a "ready" or "active" message appears ONLY when the native
// blocker really is allowed, running and holding the latest plan — never because a toggle is on. Everything else says what is missing.

import { fmtDayShort, fmtTime } from "../study/dates";
import type { Occurrence } from "../study/types";
import { summarizeApps } from "./apps";
import type { FocusPrefs } from "./prefs";
import type { FocusDecision } from "./schedule";

/** What the native plugin reports about the blocker (its own answers, not the app's beliefs). */
export interface NativeStatus {
  /** The plugin answered: this is the Android app and the blocker code is part of it. */
  available: boolean;
  /** "Usage access" is on for Tech Verse in Android's settings (lets the blocker learn which app is in front). */
  usageAccess: boolean;
  /** "Display over other apps" is on for Tech Verse (lets the blocker show the Focus screen in front of a blocked app). */
  overlayAllowed: boolean;
  /** Notifications are on for Tech Verse. Optional: only the small "Focus Mode is on" notice needs them. */
  notificationsOn: boolean;
  /** Android has actually started the blocker service (it is running right now). */
  serviceRunning: boolean;
  /** The blocker was asked to start a moment ago and is not up yet (so "not running" would be premature). */
  starting: boolean;
  /** The blocker says a study session is running and it is blocking right now. */
  active: boolean;
  /** The blocker holds the latest plan (the last update was accepted). */
  synced: boolean;
}

export type FocusLevel = "off" | "checking" | "check-failed" | "unavailable" | "needs-apps" | "auto-off" | "needs-permission" | "starting" | "not-running" | "sync-failed" | "active" | "ready" | "idle";
export type Tone = "ok" | "warn" | "info" | "muted";
export interface FocusStatus { level: FocusLevel; tone: Tone; title: string; detail: string; /** true only when the blocker can really block */ operating: boolean }

export interface StatusInput {
  prefs: FocusPrefs;
  /** null = the blocker has not been asked yet (or did not answer: see `nativeError`) */
  native: NativeStatus | null;
  /** The blocker is part of this build but its last answer never came. Without this, a silent blocker would read "Checking…" for ever. */
  nativeError?: boolean;
  /** The app's own reading of the same plan (used only for the subject and end time shown while active). */
  decision: FocusDecision | null;
  /** The next study session that has not started (for the "ready" message). */
  next: Occurrence | null;
}

/** The required switches that are still off, named the way Android's Settings names them. */
export function missingSwitches(native: NativeStatus): string[] {
  const out: string[] = [];
  if (!native.usageAccess) out.push("Usage access");
  if (!native.overlayAllowed) out.push("Display over other apps");
  return out;
}
const andList = (xs: readonly string[]): string => xs.map((x) => `“${x}”`).join(" and ");

export function focusStatus({ prefs, native, nativeError = false, decision, next }: StatusInput): FocusStatus {
  const st = (level: FocusLevel, tone: Tone, title: string, detail: string): FocusStatus => ({ level, tone, title, detail, operating: level === "active" || level === "ready" || level === "idle" });
  const n = prefs.apps.length;

  if (!prefs.enabled) return st("off", "muted", "Focus Mode is off", "Your apps are never blocked.");
  if (native === null) {
    return nativeError
      ? st("check-failed", "warn", "Couldn't check the app blocker", "The blocker did not answer, so Tech Verse can't tell whether your apps will be blocked. Reopen the app. If this keeps happening, restart your phone.")
      : st("checking", "muted", "Checking the app blocker…", "");
  }
  if (!native.available) return st("unavailable", "warn", "App blocking isn't available here", "Focus Mode blocks apps through the Android app. It can't block anything in a browser.");
  if (n === 0) return st("needs-apps", "info", "Choose the apps to block", "No apps are selected yet, so there is nothing to block. Pick the apps that distract you.");
  if (!prefs.auto) return st("auto-off", "info", "Automatic blocking is off", "Your apps are not blocked during study sessions. Turn on Automatic Study Schedule Integration to block them automatically.");
  const missing = missingSwitches(native);
  if (missing.length) return st("needs-permission", "warn", "App blocking is not active", `Turn on ${andList(missing)} for Tech Verse Exam in Android's settings. Until then no app is blocked — not even during a study session.`);
  if (!native.serviceRunning) {
    if (native.starting) return st("starting", "info", "Starting the app blocker…", "Focus Mode is starting. This takes a few seconds.");
    return st("not-running", "warn", "App blocking is not running", "Both switches are on, but the blocker is not running. Open Tech Verse Exam again, or restart the phone. Some phones stop background apps to save battery — allow Tech Verse Exam to keep running in the background.");
  }
  if (!native.synced) return st("sync-failed", "warn", "Couldn't update the app blocker", "Your latest study plan could not be handed to the blocker, so it may block at the wrong times. Reopen the app, or switch Focus Mode off and on.");

  if (native.active) {
    const until = decision?.active && decision.endsAtMin !== null ? ` until ${fmtTime(decision.endsAtMin)}` : "";
    const what = decision?.active && decision.label ? ` · ${decision.label}` : "";
    return st("active", "ok", "Focus is active", `Blocking ${n === 1 ? "1 app" : `${n} apps`}${until}${what}.`);
  }
  if (next) {
    return st("ready", "ok", "Ready for your next study session",
      `${summarizeApps(prefs.apps)} ${n === 1 ? "will" : "will all"} be blocked from ${fmtTime(next.start)} on ${fmtDayShort(next.date)} (${next.session.subject || next.session.title}).`);
  }
  return st("idle", "info", "Ready — no study session planned", "Create a study session in the Study Planner and Focus Mode starts by itself when it begins.");
}

// ---------------------------------------------------------------------------------------------------------------- the permission rows
export type PermissionKey = "usage" | "overlay" | "notifications";
export interface PermissionRow {
  key: PermissionKey;
  /** The name Android's Settings uses. */
  label: string;
  /** Why Focus Mode needs it, in one line. */
  why: string;
  granted: boolean;
  /** false = optional: blocking works without it. */
  required: boolean;
}
export interface PermissionView {
  state: "granted" | "denied" | "stalled" | "unavailable" | "checking" | "unknown";
  title: string;
  detail: string;
  /** One row per switch; empty until the phone has answered. */
  rows: PermissionRow[];
}

export function permissionView(native: NativeStatus | null, nativeError = false): PermissionView {
  if (native === null) {
    return nativeError
      ? { state: "unknown", title: "Couldn't check", detail: "The phone did not answer. Reopen the app to try again.", rows: [] }
      : { state: "checking", title: "Checking…", detail: "", rows: [] };
  }
  if (!native.available) return { state: "unavailable", title: "Not available", detail: "These permissions only exist in the Android app.", rows: [] };

  const rows: PermissionRow[] = [
    { key: "usage", label: "Usage access", why: "Lets Focus Mode see which app you opened (only the app's name).", granted: native.usageAccess, required: true },
    { key: "overlay", label: "Display over other apps", why: "Lets Focus Mode show the “Time to Focus!” screen in front of a blocked app.", granted: native.overlayAllowed, required: true },
    { key: "notifications", label: "Notifications", why: "Shows a small “Focus Mode is on” notice while Focus Mode is working. Blocking works without it.", granted: native.notificationsOn, required: false },
  ];
  const missing = missingSwitches(native);
  if (missing.length === 0) {
    if (native.serviceRunning) return { state: "granted", title: "Allowed", detail: "Both switches are on and the blocker is running.", rows };
    if (native.starting) return { state: "checking", title: "Starting…", detail: "Both switches are on. The blocker is starting.", rows };
    return { state: "stalled", title: "On, but not running", detail: "Both switches are on, but Android has not started the blocker. Open Tech Verse Exam again, or restart the phone.", rows };
  }
  const required = rows.filter((r) => r.required);
  const title = missing.length === required.length ? "Not allowed" : `${required.length - missing.length} of ${required.length} allowed`;
  return { state: "denied", title, detail: `Turn on ${andList(missing)} so Focus Mode can block the apps you chose.`, rows };
}
