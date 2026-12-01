// Fingerprint Unlock — availability, prompt results, the enable rule and per-account preferences.
// Runs without a phone: the native plugin is replaced by a scripted fake that follows the plugin's documented behaviour.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AVAILABILITY_TEXT, ENABLED_MESSAGE, FAILURE_TEXT, PROMPTS, STORAGE_FAILED_MESSAGE, checkAvailability, classifyFailure, describeAvailability,
  enableFingerprintUnlock, isHardAvailability, promptFingerprint, type BiometricBackend, type BiometryInfo,
} from "../src/core/biometric";
import { createBiometricPrefs, prefKey, type KeyValueStore } from "../src/core/biometric-prefs";

const info = (over: Partial<BiometryInfo> = {}): BiometryInfo => ({ isAvailable: true, strongBiometryIsAvailable: true, deviceIsSecure: true, ...over });
class PluginError extends Error { constructor(public code: string, message = code) { super(message); } }

/** A scripted stand-in for the native plugin. `results` are consumed one per prompt: "ok" or a BiometryErrorType code. */
function fakeBackend(opts: { info?: BiometryInfo | Error; results?: string[] } = {}) {
  const log = { checks: 0, prompts: [] as unknown[] };
  const results = [...(opts.results ?? ["ok"])];
  const backend: BiometricBackend = {
    async check() { log.checks++; if (opts.info instanceof Error) throw opts.info; return opts.info ?? info(); },
    async authenticate(o) { log.prompts.push(o); const next = results.shift() ?? "ok"; if (next !== "ok") throw new PluginError(next); },
  };
  return { backend, log };
}
const memoryStore = (): KeyValueStore & { map: Map<string, string> } => {
  const map = new Map<string, string>();
  return { map, getItem: (k) => (map.has(k) ? map.get(k)! : null), setItem: (k, v) => { map.set(k, v); }, removeItem: (k) => { map.delete(k); } };
};

// ---------------------------------------------------------------------------------------------------------- 1-3: hardware / enrolment
test("supported fingerprint hardware: a strong enrolled biometry is READY, with the documented message", () => {
  const a = describeAvailability(info(), true);
  assert.equal(a.state, "ready"); assert.equal(a.ready, true);
  assert.equal(a.message, "Fingerprint authentication is available.");
  assert.deepEqual([a.sensor, a.enrolled, a.screenLock], [true, true, true]);
});

test("unsupported hardware: the phone reports biometryNotAvailable", () => {
  const a = describeAvailability(info({ isAvailable: false, strongBiometryIsAvailable: false, code: "biometryNotAvailable", strongCode: "biometryNotAvailable" }), true);
  assert.equal(a.state, "no-hardware"); assert.equal(a.ready, false);
  assert.equal(a.message, "Biometric hardware is unavailable on this device.");
  assert.equal(a.sensor, false);
});

test("no enrolled fingerprint: asks the student to configure one in device settings", () => {
  const a = describeAvailability(info({ isAvailable: false, strongBiometryIsAvailable: false, code: "biometryNotEnrolled", strongCode: "biometryNotEnrolled" }), true);
  assert.equal(a.state, "not-enrolled"); assert.equal(a.ready, false);
  assert.match(a.message, /No fingerprint has been enrolled/);
  assert.match(a.message, /configure fingerprint authentication in your device settings/i);
  assert.deepEqual([a.sensor, a.enrolled], [true, false]);
});

test("no screen lock: Android needs a PIN / pattern / password before a fingerprint can exist", () => {
  const notEnrolledNoLock = describeAvailability(info({ isAvailable: false, strongBiometryIsAvailable: false, deviceIsSecure: false, code: "biometryNotEnrolled" }), true);
  assert.equal(notEnrolledNoLock.state, "no-screen-lock"); assert.equal(notEnrolledNoLock.screenLock, false);
  const passcode = describeAvailability(info({ isAvailable: false, strongBiometryIsAvailable: false, deviceIsSecure: false, code: "passcodeNotSet" }), true);
  assert.equal(passcode.state, "no-screen-lock");
});

test("weak-only biometry (e.g. face unlock) is not accepted for a FINGERPRINT lock", () => {
  const a = describeAvailability(info({ isAvailable: true, strongBiometryIsAvailable: false }), true);
  assert.equal(a.state, "weak-only"); assert.equal(a.ready, false); assert.equal(a.enrolled, false);
});

test("temporary lockout, an OS that blocks apps, a browser, and a missing plugin each get their own state", () => {
  assert.equal(describeAvailability(info({ isAvailable: false, strongBiometryIsAvailable: false, code: "biometryLockout" }), true).state, "lockout");
  assert.equal(describeAvailability(info({ isAvailable: false, strongBiometryIsAvailable: false, code: "" }), true).state, "os-blocked");
  assert.equal(describeAvailability(info(), false).state, "not-native");
  assert.equal(describeAvailability(null, true).state, "no-plugin");
  for (const s of Object.keys(AVAILABILITY_TEXT) as (keyof typeof AVAILABILITY_TEXT)[]) assert.ok(AVAILABILITY_TEXT[s].length > 20, s);
});

test("checkAvailability: never asks the plugin outside the Android app, and a plugin that throws means 'no-plugin'", async () => {
  const web = fakeBackend();
  assert.equal((await checkAvailability(web.backend, false)).state, "not-native");
  assert.equal(web.log.checks, 0, "the plugin's web simulation must never be used to claim availability");
  const broken = fakeBackend({ info: new PluginError("UNIMPLEMENTED", "plugin is not implemented on android") });
  assert.equal((await checkAvailability(broken.backend, true)).state, "no-plugin");
  assert.equal((await checkAvailability(fakeBackend().backend, true)).state, "ready");
});

test("hard vs temporary problems", () => {
  for (const s of ["not-enrolled", "no-hardware", "weak-only", "no-screen-lock", "os-blocked", "no-plugin"] as const) assert.equal(isHardAvailability(s), true, s);
  for (const s of ["ready", "lockout", "not-native"] as const) assert.equal(isHardAvailability(s), false, s);
});

// ---------------------------------------------------------------------------------------------------------- 4-7: the prompt
test("successful authentication resolves ok — the native prompt is the only source of success", async () => {
  const { backend, log } = fakeBackend({ results: ["ok"] });
  assert.deepEqual(await promptFingerprint(backend, "unlock"), { ok: true });
  assert.deepEqual(log.prompts, [PROMPTS.unlock]);
  assert.equal(PROMPTS.unlock.cancelTitle, "Cancel");
});

test("every plugin error code maps to a kind and a message; nothing is ever treated as success", async () => {
  const table: Record<string, keyof typeof FAILURE_TEXT> = {
    authenticationFailed: "failed", userCancel: "cancelled", userFallback: "cancelled", appCancel: "cancelled", systemCancel: "cancelled",
    biometryLockout: "lockout", biometryNotEnrolled: "not-enrolled", biometryNotAvailable: "unavailable", noDeviceCredential: "unavailable",
    passcodeNotSet: "unavailable", invalidContext: "unavailable", notInteractive: "unavailable", UNIMPLEMENTED: "no-plugin", somethingNew: "error",
  };
  for (const [code, kind] of Object.entries(table)) {
    const r = await promptFingerprint(fakeBackend({ results: [code] }).backend, "unlock");
    assert.equal(r.ok, false, code);
    if (!r.ok) { assert.equal(r.kind, kind, code); assert.equal(r.message, FAILURE_TEXT[kind], code); }
  }
});

test("classifyFailure never throws on odd input and spots a missing plugin by message too", () => {
  for (const odd of [undefined, null, "boom", 42, {}, { code: 7 }, new Error("x")]) assert.equal(classifyFailure(odd), "error");
  assert.equal(classifyFailure(new Error("Failed to fetch dynamically imported module")), "no-plugin");
  assert.equal(classifyFailure({ code: "UNIMPLEMENTED" }), "no-plugin");
  assert.equal(classifyFailure(new PluginError("biometryLockout", "locked out")), "lockout");
});

// ---------------------------------------------------------------------------------------------------------- the enable rule
test("enable: availability → native prompt → ONLY THEN the setting is saved", async () => {
  const saved: string[] = [];
  const { backend, log } = fakeBackend();
  const r = await enableFingerprintUnlock({ backend, native: true, uid: "u1", save: (u) => { assert.equal(log.prompts.length, 1, "saved before the prompt finished"); saved.push(u); return true; } });
  assert.deepEqual(r, { ok: true });
  assert.deepEqual(saved, ["u1"]);
  assert.deepEqual(log.prompts, [PROMPTS.enable]);
  assert.match(ENABLED_MESSAGE, /successfully enabled/);
});

test("enable: a wrong fingerprint, a cancel and a lockout never switch the feature on", async () => {
  for (const code of ["authenticationFailed", "userCancel", "biometryLockout", "systemCancel"]) {
    const saved: string[] = [];
    const r = await enableFingerprintUnlock({ backend: fakeBackend({ results: [code] }).backend, native: true, uid: "u1", save: (u) => { saved.push(u); return true; } });
    assert.equal(r.ok, false, code); assert.deepEqual(saved, [], code);
  }
});

test("enable: unavailable hardware / nothing enrolled / browser stop BEFORE any prompt is shown", async () => {
  const cases: [BiometryInfo | Error, boolean, string][] = [
    [info({ isAvailable: false, strongBiometryIsAvailable: false, code: "biometryNotAvailable" }), true, "no-hardware"],
    [info({ isAvailable: false, strongBiometryIsAvailable: false, code: "biometryNotEnrolled" }), true, "not-enrolled"],
    [info({ isAvailable: true, strongBiometryIsAvailable: false }), true, "weak-only"],
    [info(), false, "not-native"],
    [new PluginError("UNIMPLEMENTED"), true, "no-plugin"],
  ];
  for (const [i, native, reason] of cases) {
    const f = fakeBackend({ info: i }); let saved = 0;
    const r = await enableFingerprintUnlock({ backend: f.backend, native, uid: "u1", save: () => { saved++; return true; } });
    assert.equal(r.ok, false, reason); if (!r.ok) assert.equal(r.reason, reason);
    assert.equal(f.log.prompts.length, 0, `${reason}: no prompt`); assert.equal(saved, 0, reason);
  }
});

test("enable: a phone that can't store the setting says so instead of claiming success", async () => {
  const r = await enableFingerprintUnlock({ backend: fakeBackend().backend, native: true, uid: "u1", save: () => false });
  assert.deepEqual(r, { ok: false, reason: "storage", message: STORAGE_FAILED_MESSAGE });
});

// ---------------------------------------------------------------------------------------------------------- 8, 11-12: preferences
test("preferences: enable, read back, disable — and the choice is per account", () => {
  const store = memoryStore(); const prefs = createBiometricPrefs(store);
  assert.equal(prefs.isEnabled("alice"), false);
  assert.equal(prefs.enable("alice", 1_700_000_000_000), true);
  assert.equal(prefs.isEnabled("alice"), true);
  assert.equal(prefs.isEnabled("bob"), false, "another account must not inherit the setting");
  assert.deepEqual(JSON.parse(store.map.get(prefKey("alice"))!), { v: 1, on: true, at: 1_700_000_000_000 });
  prefs.enable("bob"); prefs.disable("alice");
  assert.equal(prefs.isEnabled("alice"), false); assert.equal(prefs.isEnabled("bob"), true);
  assert.equal(store.map.has(prefKey("alice")), false, "disabling removes the value");
});

test("preferences survive an app restart (same storage, new object)", () => {
  const store = memoryStore();
  createBiometricPrefs(store).enable("alice");
  assert.equal(createBiometricPrefs(store).isEnabled("alice"), true);
});

test("preferences: nothing secret is stored (no password, no token) and bad uids are ignored", () => {
  const store = memoryStore(); const prefs = createBiometricPrefs(store);
  prefs.enable("alice");
  const dump = JSON.stringify([...store.map.entries()]).toLowerCase();
  assert.doesNotMatch(dump, /password|token|secret|credential/);
  for (const bad of ["", " ", "a b", "x".repeat(200), null, undefined]) { assert.equal(prefs.enable(bad as never), false); assert.equal(prefs.isEnabled(bad as never), false); }
  assert.equal(store.map.size, 1);
});

test("preferences fail closed: a damaged value still counts as ON, only an explicit off or no value is OFF", () => {
  const store = memoryStore(); const prefs = createBiometricPrefs(store);
  store.map.set(prefKey("a"), "{not json"); assert.equal(prefs.isEnabled("a"), true);
  store.map.set(prefKey("b"), JSON.stringify({ v: 2, on: true })); assert.equal(prefs.isEnabled("b"), true);
  store.map.set(prefKey("c"), JSON.stringify({ v: 1, on: false })); assert.equal(prefs.isEnabled("c"), false);
  assert.equal(prefs.isEnabled("missing"), false);
});

test("preferences: a broken or full storage never throws; enable reports false", () => {
  const throwing: KeyValueStore = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("quota"); }, removeItem() { throw new Error("denied"); } };
  const prefs = createBiometricPrefs(throwing);
  assert.equal(prefs.isEnabled("a"), false); assert.equal(prefs.enable("a"), false); assert.doesNotThrow(() => prefs.disable("a"));
  const none = createBiometricPrefs(null);
  assert.equal(none.isEnabled("a"), false); assert.equal(none.enable("a"), false);
});

test("preferences notify subscribers on change, and one failing subscriber doesn't block the rest", () => {
  const prefs = createBiometricPrefs(memoryStore()); const seen: string[] = [];
  const off1 = prefs.subscribe(() => { throw new Error("bad listener"); });
  const off2 = prefs.subscribe(() => seen.push("changed"));
  prefs.enable("a"); prefs.disable("a");
  assert.deepEqual(seen, ["changed", "changed"]);
  off1(); off2(); prefs.enable("a"); assert.equal(seen.length, 2, "unsubscribed listeners are not called");
});
