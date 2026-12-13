// The one file that talks to the native Focus Mode plugin (plugins/tve-focus-mode, registered with Capacitor as "FocusMode").
//
// Everything the app says about the blocker is taken from the plugin's own answers. Every call is guarded: a browser, an Android build made
// without the plugin, or a phone that refuses a call gives "not available" / null — never an exception on a screen, and never a made-up "OK".

import { Capacitor, registerPlugin } from "@capacitor/core";
import type { PluginListenerHandle } from "@capacitor/core";
import { isPackageName, type InstalledApp } from "./apps";
import type { FocusSnapshot } from "./schedule";
import type { NativeStatus } from "./status";

export const PLUGIN_NAME = "FocusMode";
/** The plugin returns at most this many icons per call (see MAX_ICONS_PER_CALL in FocusModePlugin.java). */
export const ICONS_PER_CALL = 40;

// ---------------------------------------------------------------------------------------------------------------- what the plugin answers
/** The plugin's status answer, checked and with defaults for anything missing. */
export interface RawStatus {
  /** "Usage access" is on for this app in Android's settings (what Android says): the blocker may learn which app is in front. */
  usageAccess: boolean;
  /** "Display over other apps" is on for this app: the blocker may put the Focus screen in front of a blocked app. */
  overlayAllowed: boolean;
  /** Notifications are on for this app. Optional: only the small "Focus Mode is on" notice depends on it. */
  notificationsOn: boolean;
  /** The blocker service is really up right now. */
  serviceRunning: boolean;
  /** A start was requested a moment ago and has not finished yet (so "not running" would be premature). */
  serviceStarting: boolean;
  /** A study session is running AND both switches are on AND the blocker is running — so it is blocking now. */
  active: boolean;
  /** The plan it holds says: Focus on, automation on, at least one app chosen. */
  armed: boolean;
  /** How many study sessions / chosen apps the blocker holds. */
  rules: number;
  apps: number;
  /** FNV-1a of the plan text the blocker holds (see fnv1a); -1 when the plugin did not say. */
  fingerprint: number;
  /** This app's real Android package name (it can differ from com.techverse.exam when the build was made with another APP_ID). */
  ownPackage: string;
  /** Android API level of the phone. 0 when unknown. */
  sdk: number;
  /** While active: the subject shown on the blocking screen and the minute of the day at which the apps are released. */
  label?: string;
  endsAtMin?: number;
}

const finite = (x: unknown, fallback: number): number => (typeof x === "number" && Number.isFinite(x) ? x : fallback);

/** Reads the plugin's answer; anything that is not an object gives null (= "the plugin did not really answer"). */
export function parseStatus(v: unknown): RawStatus | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  return {
    usageAccess: o.usageAccess === true,
    overlayAllowed: o.overlayAllowed === true,
    notificationsOn: o.notificationsOn === true,
    serviceRunning: o.serviceRunning === true,
    serviceStarting: o.serviceStarting === true,
    active: o.active === true,
    armed: o.armed === true,
    rules: finite(o.rules, 0),
    apps: finite(o.apps, 0),
    fingerprint: finite(o.fingerprint, -1),
    ownPackage: typeof o.ownPackage === "string" ? o.ownPackage : "",
    sdk: finite(o.sdk, 0),
    label: typeof o.label === "string" ? o.label : undefined,
    endsAtMin: typeof o.endsAtMin === "number" && Number.isFinite(o.endsAtMin) ? o.endsAtMin : undefined,
  };
}

// ---------------------------------------------------------------------------------------------------------------- the plan text and its fingerprint
/** The exact text handed to the blocker. JSON.stringify keeps the key order buildSnapshot() creates, so the same plan is always the same text. */
export const serializeSnapshot = (s: FocusSnapshot): string => JSON.stringify(s);

/**
 * 32-bit FNV-1a over the UTF-16 code units of the text, as an unsigned number. FocusPolicy.fingerprint() in the native code is the same
 * function; tests/fixtures/focus-fingerprints.json (computed independently) is checked on both sides. Used only to answer "does the blocker
 * hold exactly the plan I want it to hold?" — it is not a security feature.
 */
export function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** What the Focus Mode card works with: the plugin's answers, plus "does the blocker hold the plan the app wants it to hold?". */
export function toNativeStatus(raw: RawStatus, wantedPlanText: string): NativeStatus {
  return {
    available: true,
    usageAccess: raw.usageAccess,
    overlayAllowed: raw.overlayAllowed,
    notificationsOn: raw.notificationsOn,
    serviceRunning: raw.serviceRunning,
    starting: raw.serviceStarting,
    active: raw.active,
    synced: raw.fingerprint === fnv1a(wantedPlanText),
  };
}

/** Browser, or an Android build without the plugin: there is no blocker, and the card says so. */
export const NOT_AVAILABLE: NativeStatus = { available: false, usageAccess: false, overlayAllowed: false, notificationsOn: false, serviceRunning: false, starting: false, active: false, synced: false };

// ---------------------------------------------------------------------------------------------------------------- the list of apps
export interface AppList {
  /** Everything launchable the phone reported (the picker hides what cannot be blocked). */
  apps: InstalledApp[];
  ownPackage: string;
  /** Extra packages the phone itself says must never be blocked: its home screens, the default dialer, Settings, the enabled keyboards. */
  protectedExtra: string[];
}
export type AppListResult = ({ ok: true } & AppList) | { ok: false; reason: "unavailable" | "failed" };

const MAX_APPS = 5000;
const MAX_PROTECTED_EXTRA = 500;

export function parseAppList(v: unknown): AppList | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!Array.isArray(o.apps)) return null;
  const seen = new Set<string>();
  const apps: InstalledApp[] = [];
  for (const item of o.apps) {
    if (apps.length >= MAX_APPS) break;
    if (!item || typeof item !== "object") continue;
    const a = item as Record<string, unknown>;
    if (!isPackageName(a.packageName) || seen.has(a.packageName)) continue;
    seen.add(a.packageName);
    apps.push({
      packageName: a.packageName,
      label: typeof a.label === "string" ? a.label.replace(/\s+/g, " ").trim().slice(0, 120) : "",
      category: typeof a.category === "string" ? a.category : "undefined",
      system: a.system === true,
      blockable: a.blockable !== false,
    });
  }
  const protectedExtra = (Array.isArray(o.protectedExtra) ? o.protectedExtra : []).filter(isPackageName).slice(0, MAX_PROTECTED_EXTRA);
  return { apps, ownPackage: typeof o.ownPackage === "string" ? o.ownPackage : "", protectedExtra };
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
/** The plugin sends icons as bare base64 PNG; anything else is dropped so nothing odd ever reaches an <img src>. */
export function iconDataUrl(base64: unknown): string | null {
  return typeof base64 === "string" && base64.length >= 16 && base64.length <= 400_000 && BASE64.test(base64) ? `data:image/png;base64,${base64}` : null;
}

// ---------------------------------------------------------------------------------------------------------------- the plugin and its wrapper
/** The plugin's methods, as FocusModePlugin.java declares them. */
export interface FocusPlugin {
  getStatus(): Promise<unknown>;
  setSnapshot(o: { json: string }): Promise<unknown>;
  clearSnapshot(): Promise<unknown>;
  listApps(): Promise<unknown>;
  getIcons(o: { packages: string[] }): Promise<unknown>;
  openUsageAccessSettings(): Promise<unknown>;
  openOverlaySettings(): Promise<unknown>;
  openNotificationSettings(): Promise<unknown>;
  openAppSettings(): Promise<unknown>;
  previewBlockScreen(): Promise<unknown>;
  addListener(event: "statusChanged", cb: (status: unknown) => void): Promise<PluginListenerHandle>;
}

export interface FocusNative {
  /** true in the Android app when the blocker plugin is part of the build; false in a browser. */
  isAvailable(): boolean;
  /** The blocker's own state. null = it did not answer (or there is no blocker). */
  status(): Promise<RawStatus | null>;
  /** Hands the blocker the plan (the exact text). Resolves with its new state, or null when it refused or did not answer. */
  setPlan(text: string): Promise<RawStatus | null>;
  /** Makes the blocker forget the plan (sign-out, "clear my data"). */
  clearPlan(): Promise<RawStatus | null>;
  listApps(): Promise<AppListResult>;
  /** packageName → data: URL of the app's real icon. Apps whose icon could not be read are simply missing. */
  icons(packages: readonly string[]): Promise<Record<string, string>>;
  /** Android's "Usage access" page (this app's own switch where Android allows). */
  openUsageAccessSettings(): Promise<boolean>;
  /** Android's "Display over other apps" page (this app's own switch where Android allows). */
  openOverlaySettings(): Promise<boolean>;
  /** This app's notification settings (optional). */
  openNotificationSettings(): Promise<boolean>;
  /** This app's info page — where Android keeps "Allow restricted settings" for apps installed from outside a store. */
  openAppSettings(): Promise<boolean>;
  /** Shows the "Time to Focus!" screen with sample times for a few seconds. false = it could not be shown (for example "Display over other apps" is off). */
  previewBlockScreen(): Promise<boolean>;
  /** Called when Focus becomes active or inactive, or the blocker starts or stops. Returns the function that stops listening. */
  onStatusChanged(cb: (s: RawStatus) => void): () => void;
}

export interface FocusNativeDeps {
  plugin(): FocusPlugin;
  available(): boolean;
}

const opened = (v: unknown): boolean => !!v && typeof v === "object" && (v as { opened?: unknown }).opened === true;

export function createFocusNative(deps: FocusNativeDeps): FocusNative {
  const available = (): boolean => { try { return deps.available(); } catch { return false; } };
  /** Runs a plugin call; a missing plugin or any failure gives null. */
  const call = async <T>(fn: (p: FocusPlugin) => Promise<T>): Promise<T | null> => {
    if (!available()) return null;
    try { return await fn(deps.plugin()); } catch { return null; }
  };
  const status = async (fn: (p: FocusPlugin) => Promise<unknown>): Promise<RawStatus | null> => parseStatus(await call(fn));

  return {
    isAvailable: available,
    status: () => status((p) => p.getStatus()),
    setPlan: (text) => status((p) => p.setSnapshot({ json: text })),
    clearPlan: () => status((p) => p.clearSnapshot()),

    async listApps() {
      if (!available()) return { ok: false, reason: "unavailable" };
      const list = parseAppList(await call((p) => p.listApps()));
      return list ? { ok: true, ...list } : { ok: false, reason: "failed" };
    },

    async icons(packages) {
      const wanted = [...new Set(packages.filter(isPackageName))];
      const out: Record<string, string> = {};
      for (let i = 0; i < wanted.length; i += ICONS_PER_CALL) {
        const chunk = wanted.slice(i, i + ICONS_PER_CALL);
        const res = await call((p) => p.getIcons({ packages: chunk }));
        const icons = res && typeof res === "object" ? (res as { icons?: unknown }).icons : null;
        if (!icons || typeof icons !== "object") continue;
        for (const pkg of chunk) {
          const url = iconDataUrl((icons as Record<string, unknown>)[pkg]);
          if (url) out[pkg] = url;
        }
      }
      return out;
    },

    async openUsageAccessSettings() { return opened(await call((p) => p.openUsageAccessSettings())); },
    async openOverlaySettings() { return opened(await call((p) => p.openOverlaySettings())); },
    async openNotificationSettings() { return opened(await call((p) => p.openNotificationSettings())); },
    async openAppSettings() { return opened(await call((p) => p.openAppSettings())); },
    async previewBlockScreen() { return opened(await call((p) => p.previewBlockScreen())); },

    onStatusChanged(cb) {
      if (!available()) return () => {};
      let dead = false;
      let handle: PluginListenerHandle | null = null;
      try {
        deps.plugin().addListener("statusChanged", (v) => { const s = parseStatus(v); if (s && !dead) cb(s); })
          .then((h) => { if (dead) void h.remove(); else handle = h; })
          .catch(() => { /* no events: the periodic refresh still keeps the card right */ });
      } catch { /* same */ }
      return () => { dead = true; if (handle) void handle.remove(); };
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------- the real thing
let registered: FocusPlugin | null = null;
/** Registered on first use, so merely importing this file does nothing (and works in a browser or a unit test). */
const realPlugin = (): FocusPlugin => (registered ??= registerPlugin<FocusPlugin>(PLUGIN_NAME));

/** Android app + the plugin is part of this build. */
export function focusPluginAvailable(): boolean {
  try { return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable(PLUGIN_NAME); } catch { return false; }
}

export const focusNative: FocusNative = createFocusNative({ plugin: realPlugin, available: focusPluginAvailable });
