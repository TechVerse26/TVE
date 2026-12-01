// "Fingerprint Unlock is on" — remembered per account on this phone. Nothing secret lives here: no password, no token,
// only a yes/no keyed by the Firebase UID, so an account can never inherit another account's choice.

export interface KeyValueStore { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }

const PREFIX = "tve:bio:v1:";
export const prefKey = (uid: string) => `${PREFIX}${uid}`;
const validUid = (uid: unknown): uid is string => typeof uid === "string" && uid.length > 0 && uid.length <= 128 && !/\s/.test(uid);

export function createBiometricPrefs(store: KeyValueStore | null) {
  const listeners = new Set<() => void>();
  const emit = () => { for (const f of [...listeners]) { try { f(); } catch { /* one bad listener must not stop the others */ } } };

  /**
   * Fail-closed: a value that exists but can't be read back (damaged, unknown version) still counts as ON — losing the lock
   * because of a corrupted byte would be the wrong way to fail. Only an explicit `on:false`, or no value, means OFF.
   */
  function isEnabled(uid: string | null | undefined): boolean {
    if (!store || !validUid(uid)) return false;
    let raw: string | null;
    try { raw = store.getItem(prefKey(uid)); } catch { return false; }   // storage itself is broken — Firebase can't restore a session either
    if (raw === null || raw === "") return false;
    try { return (JSON.parse(raw) as { on?: unknown })?.on !== false; } catch { return true; }
  }

  /** Returns false when the setting could not be stored (the caller must say so instead of pretending it worked). */
  function enable(uid: string | null | undefined, now: number = Date.now()): boolean {
    if (!store || !validUid(uid)) return false;
    try { store.setItem(prefKey(uid), JSON.stringify({ v: 1, on: true, at: now })); } catch { return false; }
    emit();
    return true;
  }

  function disable(uid: string | null | undefined): void {
    if (!store || !validUid(uid)) return;
    try { store.removeItem(prefKey(uid)); } catch { /* ignore */ }
    emit();
  }

  const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
  return { isEnabled, enable, disable, subscribe };
}

const safeLocalStorage = (): KeyValueStore | null => { try { return typeof localStorage !== "undefined" ? localStorage : null; } catch { return null; } };

/** The app-wide store (localStorage inside the app's private WebView data, the same place the theme and exam attempts live). */
export const biometricPrefs = createBiometricPrefs(safeLocalStorage());
