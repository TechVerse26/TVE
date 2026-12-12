// Focus Mode settings of ONE account on THIS phone: the master switch, the "follow my study plan" switch, and the chosen apps.
// (The Android permission is not stored here — it is a phone setting; the app only ever asks the phone what it is.)

import { createAccountStore, safeLocalStorage, type KeyValueStore } from "../account-store";
import { sanitizeApps, type BlockedApp } from "./apps";

export const FOCUS_FORMAT = 1;

export interface FocusPrefs {
  /** Master switch. Off = the app never blocks anything. */
  enabled: boolean;
  /** Automatic Study Schedule Integration: block the chosen apps while a planned study session is running. */
  auto: boolean;
  /** The chosen apps. */
  apps: BlockedApp[];
}

export const defaultPrefs = (): FocusPrefs => ({ enabled: false, auto: true, apps: [] });

export function createFocusStore(store: KeyValueStore | null, now?: () => number) {
  return createAccountStore<FocusPrefs>({
    store, name: "focus", version: FOCUS_FORMAT, now,
    empty: defaultPrefs,
    encode: (p) => ({ enabled: p.enabled, auto: p.auto, apps: p.apps.map((a) => ({ p: a.packageName, l: a.label })) }),
    decode: (body) => {
      const raw = Array.isArray(body.apps) ? body.apps : [];
      const apps = sanitizeApps(raw.map((x) => (x && typeof x === "object" ? { packageName: (x as { p?: unknown }).p, label: (x as { l?: unknown }).l } : null)));
      // Apps that are valid but now protected are removed silently (they must never be blocked); only unreadable entries count as damage.
      const unreadable = raw.filter((x) => !x || typeof x !== "object" || typeof (x as { p?: unknown }).p !== "string").length;
      return { value: { enabled: body.enabled === true, auto: body.auto !== false, apps }, dropped: unreadable };
    },
  });
}

export const focusStorage = createFocusStore(safeLocalStorage());

// ---------------------------------------------------------------------------------------------------------------- pure changes
export const setEnabled = (p: FocusPrefs, enabled: boolean): FocusPrefs => ({ ...p, enabled });
export const setAuto = (p: FocusPrefs, auto: boolean): FocusPrefs => ({ ...p, auto });
export const setApps = (p: FocusPrefs, apps: readonly BlockedApp[], extraProtected?: ReadonlySet<string> | readonly string[]): FocusPrefs => ({ ...p, apps: sanitizeApps([...apps], extraProtected) });
export const removeApp = (p: FocusPrefs, packageName: string): FocusPrefs => ({ ...p, apps: p.apps.filter((a) => a.packageName !== packageName) });
export const hasApps = (p: FocusPrefs): boolean => p.apps.length > 0;
