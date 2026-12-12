// Saved Study Planner sessions and Focus Mode settings — per-account isolation, versioning, restart, damaged / outdated / newer data, storage failures.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createAccountStore, validUid, type KeyValueStore } from "../src/core/account-store";
import { createStudyStore, sanitizeSession } from "../src/core/study/store";
import { createFocusStore, defaultPrefs, removeApp, setApps, setAuto, setEnabled } from "../src/core/focus/prefs";
import { MAX_BLOCKED_APPS } from "../src/core/focus/apps";
import { LIMITS, type StudySession } from "../src/core/study/types";

const memoryStore = (): KeyValueStore & { map: Map<string, string> } => {
  const map = new Map<string, string>();
  return { map, getItem: (k) => (map.has(k) ? map.get(k)! : null), setItem: (k, v) => { map.set(k, v); }, removeItem: (k) => { map.delete(k); } };
};
const session = (over: Partial<StudySession> = {}): StudySession => ({
  id: "s1", title: "Mathematics", subject: "Maths", notes: "Chapter 4", date: "2026-12-07", start: 1140, end: 1230, days: [], until: null, done: [], skip: [], createdAt: 10, updatedAt: 20, ...over,
});
const A = "uidAAAAAAAAAAAAAAAAAAAAAAAAAA", B = "uidBBBBBBBBBBBBBBBBBBBBBBBBBB";

// ---------------------------------------------------------------------------------------------------------- round trip, restart, isolation
test("sessions survive an app restart (a new store over the same storage) exactly as saved", () => {
  const kv = memoryStore();
  const weekly = session({ id: "w", days: [1, 3], until: "2027-03-01", done: ["2026-12-07"], skip: ["2026-12-14"] });
  assert.equal(createStudyStore(kv).save(A, [session(), weekly]), true);
  const after = createStudyStore(kv).load(A);                       // "restart": nothing is kept in memory
  assert.equal(after.status, "ok"); assert.equal(after.dropped, 0);
  assert.deepEqual(after.value, [session(), weekly]);
});

test("the data is stored under the documented, versioned, per-account key", () => {
  const kv = memoryStore(); const study = createStudyStore(kv, () => 1234);
  study.save(A, [session()]);
  assert.deepEqual([...kv.map.keys()], [`tve:study:v1:${A}`]);
  const body = JSON.parse(kv.map.get(`tve:study:v1:${A}`)!);
  assert.equal(body.v, 1); assert.equal(body.savedAt, 1234); assert.equal(body.sessions.length, 1);
  const focus = createFocusStore(kv); focus.save(A, defaultPrefs());
  assert.ok(kv.map.has(`tve:focus:v1:${A}`));
});

test("account isolation: one account never sees, changes or clears another account's planner or focus data", () => {
  const kv = memoryStore(); const study = createStudyStore(kv); const focus = createFocusStore(kv);
  study.save(A, [session({ id: "a1", title: "A's session" })]);
  focus.save(A, setApps(setEnabled(defaultPrefs(), true), [{ packageName: "com.facebook.katana", label: "Facebook" }]));
  assert.deepEqual(study.load(B), { value: [], status: "empty", dropped: 0 });
  assert.deepEqual(focus.load(B), { value: defaultPrefs(), status: "empty", dropped: 0 });
  study.save(B, [session({ id: "b1", title: "B's session" })]);
  focus.save(B, setApps(defaultPrefs(), [{ packageName: "com.instagram.android", label: "Instagram" }]));
  assert.deepEqual(study.load(A).value.map((s) => s.title), ["A's session"]); assert.deepEqual(study.load(B).value.map((s) => s.title), ["B's session"]);
  assert.deepEqual(focus.load(A).value.apps.map((a) => a.packageName), ["com.facebook.katana"]); assert.deepEqual(focus.load(B).value.apps.map((a) => a.packageName), ["com.instagram.android"]);
  assert.equal(focus.load(A).value.enabled, true); assert.equal(focus.load(B).value.enabled, false);
  assert.equal(study.clear(B), true); focus.clear(B);
  assert.equal(study.load(A).value.length, 1); assert.equal(focus.load(A).value.apps.length, 1);       // A is untouched
  assert.equal(study.load(B).status, "empty");
});

test("signing out and back in as the same account restores everything (nothing is deleted at sign-out)", () => {
  const kv = memoryStore(); const study = createStudyStore(kv);
  study.save(A, [session()]);
  study.load(B);                                                   // someone else looks around meanwhile
  assert.equal(study.load(A).value.length, 1);
});

test("no account (signed out) or an unusable UID reads nothing and writes nothing", () => {
  const kv = memoryStore(); const study = createStudyStore(kv);
  for (const bad of [null, undefined, "", "has space", "x".repeat(129), "tab\there"]) {
    assert.equal(study.save(bad as string, [session()]), false, String(bad));
    assert.equal(study.load(bad as string).status, "empty");
    assert.equal(study.clear(bad as string), false); assert.equal(study.exists(bad as string), false);
  }
  assert.equal(kv.map.size, 0);
  assert.equal(validUid("abc123"), true); assert.equal(validUid("x".repeat(128)), true); assert.equal(validUid(5), false);
});

test("without any storage (private mode, blocked) everything is inert instead of throwing", () => {
  const study = createStudyStore(null);
  assert.equal(study.save(A, [session()]), false); assert.equal(study.load(A).status, "empty"); assert.equal(study.clear(A), false);
});

// ---------------------------------------------------------------------------------------------------------- damaged, outdated and newer data
test("damaged text is never used and never destroyed: it is copied to the backup slot, the screens start empty", () => {
  const kv = memoryStore(); const study = createStudyStore(kv);
  kv.map.set(`tve:study:v1:${A}`, "{not json");
  const r = study.load(A);
  assert.deepEqual([r.status, r.value, r.dropped], ["unreadable", [], 0]);
  assert.equal(kv.map.get(`tve:study:v1:${A}:bak`), "{not json");
  study.save(A, [session()]);                                       // a later save replaces the main copy …
  assert.equal(study.load(A).status, "ok");
  assert.equal(kv.map.get(`tve:study:v1:${A}:bak`), "{not json");   // … and the damaged original is still in the backup
});

test("wrong shapes are treated as damaged", () => {
  const kv = memoryStore(); const s = createStudyStore(kv);
  for (const raw of ["[]", "123", "null", "\"text\"", `{"v":"1","sessions":[]}`, `{"v":0,"sessions":[]}`, `{"v":1.5,"sessions":[]}`, `{"sessions":[]}`, `{"v":1}`, `{"v":1,"sessions":{}}`, `{"v":1,"sessions":"x"}`]) {
    kv.map.set(`tve:study:v1:${A}`, raw);
    const r = s.load(A);
    assert.equal(r.status, "unreadable", raw); assert.deepEqual(r.value, [], raw);
  }
});

test("data written by a NEWER app version is not interpreted (and not lost): status 'newer', original kept in the backup slot", () => {
  const kv = memoryStore(); const study = createStudyStore(kv);
  const future = JSON.stringify({ v: 2, sessions: [{ shape: "unknown" }], extra: true });
  kv.map.set(`tve:study:v1:${A}`, future);
  const r = study.load(A);
  assert.deepEqual([r.status, r.value], ["newer", []]);
  assert.equal(kv.map.get(`tve:study:v1:${A}:bak`), future);
});

test("one damaged entry is dropped (and counted) without taking the good ones down; the original is kept as a backup", () => {
  const kv = memoryStore(); const study = createStudyStore(kv);
  const raw = JSON.stringify({ v: 1, sessions: [session({ id: "good" }), { id: "bad" }, "junk", null, session({ id: "good" }), { ...session({ id: "x" }), end: 5, start: 50 }, session({ id: "good2" })] });
  kv.map.set(`tve:study:v1:${A}`, raw);
  const r = study.load(A);
  assert.equal(r.status, "repaired"); assert.equal(r.dropped, 5);               // bad, junk, null, duplicate id, end before start
  assert.deepEqual(r.value.map((s) => s.id), ["good", "good2"]);
  assert.equal(kv.map.get(`tve:study:v1:${A}:bak`), raw);
});

test("more sessions than the limit: the extras are dropped and counted", () => {
  const kv = memoryStore(); const study = createStudyStore(kv);
  const many = Array.from({ length: LIMITS.maxSessions + 3 }, (_, i) => session({ id: `s${i}` }));
  kv.map.set(`tve:study:v1:${A}`, JSON.stringify({ v: 1, sessions: many }));
  const r = study.load(A);
  assert.equal(r.value.length, LIMITS.maxSessions); assert.equal(r.dropped, 3); assert.equal(r.status, "repaired");
  study.save(A, many);
  assert.equal(JSON.parse(kv.map.get(`tve:study:v1:${A}`)!).sessions.length, LIMITS.maxSessions);
});

test("sanitizeSession: every field is checked against the real rules", () => {
  assert.deepEqual(sanitizeSession(session()), session());
  for (const bad of [null, undefined, 5, "x", [], {}, { ...session(), id: "" }, { ...session(), id: "a b" }, { ...session(), id: "x".repeat(65) }, { ...session(), id: 7 },
    { ...session(), title: "   " }, { ...session(), title: 5 }, { ...session(), date: "2026-02-30" }, { ...session(), date: "" },
    { ...session(), start: 1.5 }, { ...session(), start: "600" }, { ...session(), end: undefined }, { ...session(), start: -1 }, { ...session(), start: 1439, end: 1439 },
    { ...session(), end: 1440 }, { ...session(), start: 600, end: 600 }, { ...session(), start: 700, end: 600 },
    { ...session(), days: [1], date: "2026-12-07", until: "2026-12-07", skip: ["2026-12-07"] }])
    assert.equal(sanitizeSession(bad), null, JSON.stringify(bad));
  const fixed = sanitizeSession({ ...session(), title: "  Spaced   out  ", subject: "  ", notes: 42, days: [3, 3, 1, 9, "x"], until: "bad", done: ["2026-12-07", "nope", "2026-12-07", 5], skip: "x", createdAt: -4, updatedAt: "now" })!;
  assert.deepEqual([fixed.title, fixed.subject, fixed.notes, fixed.days, fixed.until, fixed.done, fixed.skip, fixed.createdAt, fixed.updatedAt], ["Spaced out", "General", "", [1, 3], null, ["2026-12-07"], [], 0, 0]);
  assert.equal(sanitizeSession({ ...session(), days: [], until: "2027-01-01" })!.until, null);             // a one-time session has no end date
  assert.equal(sanitizeSession({ ...session(), days: [1], until: "2026-12-01" })!.until, null);              // an end date before the start is dropped
});

// ---------------------------------------------------------------------------------------------------------- storage failures
test("a phone that refuses the write is reported as a failed save, not a silent success", () => {
  const kv = memoryStore();
  const full: KeyValueStore = { ...kv, setItem: () => { throw new DOMException("quota", "QuotaExceededError"); } };
  assert.equal(createStudyStore(full).save(A, [session()]), false);
  const broken: KeyValueStore = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => { throw new Error("blocked"); } };
  const s = createStudyStore(broken);
  assert.equal(s.load(A).status, "failed"); assert.equal(s.clear(A), false); assert.equal(s.exists(A), false);
});

test("clearing removes the account's data and its backup, and reports success", () => {
  const kv = memoryStore(); const study = createStudyStore(kv);
  study.save(A, [session()]); kv.map.set(`tve:study:v1:${A}:bak`, "old");
  assert.equal(study.exists(A), true);
  assert.equal(study.clear(A), true);
  assert.equal(study.exists(A), false); assert.deepEqual([...kv.map.keys()], []);
});

// ---------------------------------------------------------------------------------------------------------- Focus Mode settings
test("Focus settings round trip, with sensible defaults", () => {
  const kv = memoryStore(); const store = createFocusStore(kv);
  assert.deepEqual(store.load(A).value, { enabled: false, auto: true, apps: [] });
  const prefs = setApps(setAuto(setEnabled(defaultPrefs(), true), false), [{ packageName: "com.facebook.katana", label: "Facebook" }, { packageName: "com.google.android.youtube", label: "YouTube" }]);
  assert.equal(store.save(A, prefs), true);
  assert.deepEqual(createFocusStore(kv).load(A), { value: prefs, status: "ok", dropped: 0 });
  assert.deepEqual(removeApp(prefs, "com.facebook.katana").apps.map((a) => a.packageName), ["com.google.android.youtube"]);
});

test("Focus settings: missing or odd values fall back safely (off, automatic on)", () => {
  const kv = memoryStore(); const store = createFocusStore(kv);
  kv.map.set(`tve:focus:v1:${A}`, JSON.stringify({ v: 1 }));
  assert.deepEqual(store.load(A).value, { enabled: false, auto: true, apps: [] });
  kv.map.set(`tve:focus:v1:${A}`, JSON.stringify({ v: 1, enabled: "yes", auto: 0, apps: "none" }));
  assert.deepEqual(store.load(A).value, { enabled: false, auto: true, apps: [] });             // only an exact `true` turns Focus Mode on; only an exact `false` turns automation off
  kv.map.set(`tve:focus:v1:${A}`, JSON.stringify({ v: 1, enabled: true, auto: false, apps: [] }));
  assert.deepEqual(store.load(A).value, { enabled: true, auto: false, apps: [] });
});

test("Focus settings: protected apps, repeats, bad package names and the size limit are cleaned out", () => {
  const kv = memoryStore(); const store = createFocusStore(kv);
  const apps = [
    { p: "com.facebook.katana", l: "Facebook" }, { p: "com.facebook.katana", l: "Facebook again" },
    { p: "com.android.settings", l: "Settings" }, { p: "com.techverse.exam", l: "Tech Verse" }, { p: "com.android.dialer", l: "Phone" },
    { p: "not a package", l: "x" }, { p: 5 }, null, "text", { l: "no id" },
    { p: "com.instagram.android", l: "  " + "x".repeat(120) },
  ];
  kv.map.set(`tve:focus:v1:${A}`, JSON.stringify({ v: 1, enabled: true, auto: true, apps }));
  const r = store.load(A);
  assert.deepEqual(r.value.apps.map((a) => a.packageName), ["com.facebook.katana", "com.instagram.android"]);
  assert.equal(r.value.apps[0].label, "Facebook"); assert.equal(r.value.apps[1].label.length, 80);
  assert.equal(r.status, "repaired"); assert.equal(r.dropped, 4);                               // {p:5}, null, "text", {l:…} are unreadable; protected / repeated / invalid names are just cleaned
  const lots = Array.from({ length: MAX_BLOCKED_APPS + 20 }, (_, i) => ({ p: `com.example.app${i}`, l: `App ${i}` }));
  kv.map.set(`tve:focus:v1:${B}`, JSON.stringify({ v: 1, enabled: true, auto: true, apps: lots }));
  assert.equal(store.load(B).value.apps.length, MAX_BLOCKED_APPS);
});

test("a protected app can never be put into the selection", () => {
  const p = setApps(defaultPrefs(), [{ packageName: "com.android.settings", label: "Settings" }, { packageName: "com.example.game", label: "Game" }, { packageName: "my.launcher", label: "Home" }], ["my.launcher"]);
  assert.deepEqual(p.apps.map((a) => a.packageName), ["com.example.game"]);
});

test("account-store: the format number and the injected clock are honoured", () => {
  const kv = memoryStore();
  const s = createAccountStore<number>({ store: kv, name: "demo", version: 3, empty: () => 0, encode: (n) => ({ n }), decode: (b) => (typeof b.n === "number" ? { value: b.n, dropped: 0 } : null), now: () => 99 });
  s.save(A, 7);
  assert.deepEqual(JSON.parse(kv.map.get(`tve:demo:v1:${A}`)!), { v: 3, n: 7, savedAt: 99 });
  assert.equal(s.load(A).value, 7);
  kv.map.set(`tve:demo:v1:${A}`, JSON.stringify({ v: 2, n: 5 }));                             // an OLDER format is still readable (the code can migrate it)
  assert.equal(s.load(A).value, 5);
  kv.map.set(`tve:demo:v1:${A}`, JSON.stringify({ v: 4, n: 5 }));
  assert.equal(s.load(A).status, "newer");
});
