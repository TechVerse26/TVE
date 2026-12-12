// Versioned, per-account storage on this phone for the Study Planner and Focus Mode.
//
//  • One key per Firebase UID — "tve:<name>:v1:<uid>" — so one account can never read another account's data (same rule as Fingerprint Unlock).
//  • The stored text is JSON with a format number `v`. Text that cannot be read (damaged, or written by a NEWER app version) is never
//    silently destroyed: it is copied to "<key>:bak" before anything new is saved, and the screens start empty instead of crashing.
//  • Everything lives in the app's private WebView storage: nothing is sent anywhere, nothing is synced to the website or other devices.

import type { KeyValueStore } from "./biometric-prefs";
export type { KeyValueStore };

export const validUid = (uid: unknown): uid is string => typeof uid === "string" && uid.length > 0 && uid.length <= 128 && !/\s/.test(uid);
export const safeLocalStorage = (): KeyValueStore | null => { try { return typeof localStorage !== "undefined" ? localStorage : null; } catch { return null; } };

/**
 * empty      nothing stored yet
 * ok         stored data read in full
 * repaired   some entries were unusable and left out (the original text is kept in the ":bak" copy)
 * unreadable the stored text is damaged — nothing could be used (kept in ":bak")
 * newer      written by a newer version of the app — nothing was used (kept in ":bak")
 * failed     the phone's storage could not be read at all
 */
export type LoadStatus = "empty" | "ok" | "repaired" | "unreadable" | "newer" | "failed";
export interface Loaded<T> { value: T; status: LoadStatus; dropped: number }

export interface AccountStoreOptions<T> {
  store: KeyValueStore | null;
  /** Key name, e.g. "study" → "tve:study:v1:<uid>". */
  name: string;
  /** The newest format this code understands (stored as `v` inside the text). */
  version: number;
  empty: () => T;
  /** Turns the stored object into a value. `dropped` = entries that had to be thrown away. null = the object is unusable. */
  decode: (body: Record<string, unknown>) => { value: T; dropped: number } | null;
  encode: (value: T) => Record<string, unknown>;
  now?: () => number;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function createAccountStore<T>(o: AccountStoreOptions<T>) {
  const prefix = `tve:${o.name}:v1:`;
  const keyOf = (uid: string) => `${prefix}${uid}`;
  const backupKeyOf = (uid: string) => `${prefix}${uid}:bak`;
  const now = o.now ?? Date.now;
  const none = (status: LoadStatus): Loaded<T> => ({ value: o.empty(), status, dropped: 0 });

  function quarantine(uid: string, raw: string): void {
    try { if (o.store && o.store.getItem(backupKeyOf(uid)) !== raw) o.store.setItem(backupKeyOf(uid), raw); } catch { /* best effort — storage may be full */ }
  }

  function load(uid: string | null | undefined): Loaded<T> {
    const st = o.store;
    if (!st || !validUid(uid)) return none("empty");
    let raw: string | null;
    try { raw = st.getItem(keyOf(uid)); } catch { return none("failed"); }
    if (raw === null || raw === "") return none("empty");
    let body: unknown;
    try { body = JSON.parse(raw); } catch { quarantine(uid, raw); return none("unreadable"); }
    if (!isRecord(body) || typeof body.v !== "number" || !Number.isInteger(body.v) || body.v < 1) { quarantine(uid, raw); return none("unreadable"); }
    if (body.v > o.version) { quarantine(uid, raw); return none("newer"); }
    let decoded: { value: T; dropped: number } | null = null;
    try { decoded = o.decode(body); } catch { decoded = null; }
    if (!decoded) { quarantine(uid, raw); return none("unreadable"); }
    if (decoded.dropped > 0) { quarantine(uid, raw); return { value: decoded.value, status: "repaired", dropped: decoded.dropped }; }
    return { value: decoded.value, status: "ok", dropped: 0 };
  }

  /** false = the phone refused the write (storage full or blocked). The caller must say so instead of pretending it was saved. */
  function save(uid: string | null | undefined, value: T): boolean {
    if (!o.store || !validUid(uid)) return false;
    try { o.store.setItem(keyOf(uid), JSON.stringify({ v: o.version, ...o.encode(value), savedAt: now() })); return true; } catch { return false; }
  }

  /** Removes this account's data (and its ":bak" copy). false = storage refused. */
  function clear(uid: string | null | undefined): boolean {
    if (!o.store || !validUid(uid)) return false;
    try { o.store.removeItem(keyOf(uid)); o.store.removeItem(backupKeyOf(uid)); return true; } catch { return false; }
  }

  function exists(uid: string | null | undefined): boolean {
    if (!o.store || !validUid(uid)) return false;
    try { return o.store.getItem(keyOf(uid)) !== null; } catch { return false; }
  }

  return { load, save, clear, exists, keyOf, backupKeyOf };
}
