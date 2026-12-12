// Focus Mode — what the settings card is allowed to say. Above all: never a "ready" / "active" message unless the native blocker really can block.
import { test } from "node:test";
import assert from "node:assert/strict";
import { focusStatus, permissionView, type NativeStatus, type StatusInput } from "../src/core/focus/status";
import { defaultPrefs, type FocusPrefs } from "../src/core/focus/prefs";
import type { FocusDecision } from "../src/core/focus/schedule";
import type { Occurrence, StudySession } from "../src/core/study/types";

const apps = [{ packageName: "com.facebook.katana", label: "Facebook" }, { packageName: "com.instagram.android", label: "Instagram" }, { packageName: "com.whatsapp", label: "WhatsApp" }];
const prefs = (over: Partial<FocusPrefs> = {}): FocusPrefs => ({ ...defaultPrefs(), enabled: true, apps, ...over });
const good: NativeStatus = { available: true, permissionEnabled: true, serviceRunning: true, active: false, synced: true };
const session: StudySession = { id: "s", title: "Maths drill", subject: "Mathematics", notes: "", date: "2026-12-07", start: 1140, end: 1230, days: [], until: null, done: [], skip: [], createdAt: 1, updatedAt: 1 };
const next: Occurrence = { session, date: "2026-12-07", start: 1140, end: 1230, done: false };
const running: FocusDecision = { active: true, label: "Mathematics", endsAtMin: 1230, activeCount: 1, nextChangeSec: 600 };
const st = (over: Partial<StatusInput> = {}) => focusStatus({ prefs: prefs(), native: good, decision: null, next, ...over });

test("Focus Mode off → says so, whatever else is true", () => {
  const s = st({ prefs: prefs({ enabled: false }), native: { ...good, active: true } });
  assert.deepEqual([s.level, s.tone, s.operating], ["off", "muted", false]);
  assert.match(s.detail, /never blocked/);
});

test("the blocker hasn't answered yet → 'checking', never a success", () => {
  const s = st({ native: null });
  assert.deepEqual([s.level, s.operating], ["checking", false]);
});

test("not the Android app (browser) → unavailable", () => {
  const s = st({ native: { ...good, available: false, permissionEnabled: false, serviceRunning: false, synced: false } });
  assert.deepEqual([s.level, s.tone, s.operating], ["unavailable", "warn", false]);
});

test("Focus on but no apps chosen → a clear setup message", () => {
  const s = st({ prefs: prefs({ apps: [] }) });
  assert.deepEqual([s.level, s.operating], ["needs-apps", false]);
  assert.match(s.title, /Choose the apps to block/); assert.match(s.detail, /nothing to block/);
});

test("automation off → apps are not blocked automatically, and it says what to do", () => {
  const s = st({ prefs: prefs({ auto: false }) });
  assert.deepEqual([s.level, s.operating], ["auto-off", false]);
  assert.match(s.detail, /Automatic Study Schedule Integration/);
});

test("permission off → 'app blocking is not active', even in the middle of a session", () => {
  const s = st({ native: { ...good, permissionEnabled: false, serviceRunning: false, active: false }, decision: running });
  assert.deepEqual([s.level, s.tone, s.operating], ["needs-permission", "warn", false]);
  assert.match(s.title, /not active/); assert.match(s.detail, /no app is blocked/i);
});

test("permission on but the blocker isn't running → not running (a restart or a toggle is needed)", () => {
  const s = st({ native: { ...good, serviceRunning: false } });
  assert.deepEqual([s.level, s.tone, s.operating], ["not-running", "warn", false]);
  assert.match(s.detail, /off and on again/);
});

test("the blocker doesn't have the latest plan → a warning, not a success", () => {
  const s = st({ native: { ...good, synced: false } });
  assert.deepEqual([s.level, s.tone, s.operating], ["sync-failed", "warn", false]);
});

test("all set and a session is running → Focus is active, with the number of apps, the end time and the subject", () => {
  const s = st({ native: { ...good, active: true }, decision: running });
  assert.deepEqual([s.level, s.tone, s.operating], ["active", "ok", true]);
  assert.equal(s.detail, "Blocking 3 apps until 08:30 PM · Mathematics.");
  assert.equal(st({ prefs: prefs({ apps: apps.slice(0, 1) }), native: { ...good, active: true }, decision: running }).detail, "Blocking 1 app until 08:30 PM · Mathematics.");
  assert.equal(st({ native: { ...good, active: true }, decision: null }).detail, "Blocking 3 apps.");                  // the blocker says active, details unknown
});

test("all set, nothing running yet → ready for the next session, naming it", () => {
  const s = st();
  assert.deepEqual([s.level, s.tone, s.operating], ["ready", "ok", true]);
  assert.match(s.detail, /Facebook, Instagram and WhatsApp will all be blocked from 07:00 PM on Mon 7 Dec \(Mathematics\)/);
  assert.match(st({ prefs: prefs({ apps: apps.slice(0, 1) }) }).detail, /^Facebook will be blocked/);
});

test("all set but no study session planned → ready, with a pointer to the planner", () => {
  const s = st({ next: null });
  assert.deepEqual([s.level, s.tone, s.operating], ["idle", "info", true]);
  assert.match(s.detail, /Study Planner/);
});

test("PRIORITY: the first missing requirement wins, in the order the app explains them", () => {
  const worst: StatusInput = { prefs: prefs({ apps: [], auto: false }), native: { available: true, permissionEnabled: false, serviceRunning: false, active: false, synced: false }, decision: null, next: null };
  assert.equal(focusStatus(worst).level, "needs-apps");
  assert.equal(focusStatus({ ...worst, prefs: prefs({ auto: false }) }).level, "auto-off");
  assert.equal(focusStatus({ ...worst, prefs: prefs() }).level, "needs-permission");
  assert.equal(focusStatus({ ...worst, prefs: prefs(), native: { ...worst.native!, permissionEnabled: true } }).level, "not-running");
  assert.equal(focusStatus({ ...worst, prefs: prefs(), native: { ...worst.native!, permissionEnabled: true, serviceRunning: true } }).level, "sync-failed");
});

test("NEVER a success unless the blocker really can block: every combination of the inputs is checked", () => {
  const bools = [false, true];
  let checked = 0;
  for (const enabled of bools) for (const auto of bools) for (const hasApps of bools) for (const nativeState of ["null", "unavailable", "available"] as const)
    for (const permissionEnabled of bools) for (const serviceRunning of bools) for (const synced of bools) for (const active of bools) for (const hasNext of bools) {
      const native: NativeStatus | null = nativeState === "null" ? null : { available: nativeState === "available", permissionEnabled, serviceRunning, synced, active };
      const s = focusStatus({ prefs: prefs({ enabled, auto, apps: hasApps ? apps : [] }), native, decision: active ? running : null, next: hasNext ? next : null });
      const reallyCanBlock = enabled && auto && hasApps && native !== null && native.available && native.permissionEnabled && native.serviceRunning && native.synced;
      assert.equal(s.operating, reallyCanBlock, JSON.stringify({ enabled, auto, hasApps, native }));
      if (s.level === "active" || s.level === "ready" || s.level === "idle") { assert.ok(reallyCanBlock); assert.equal(s.tone === "ok" || s.tone === "info", true); }
      if (s.level === "active") assert.ok(native!.active, "'active' needs the blocker's own word");
      if (!reallyCanBlock) assert.ok(!["active", "ready", "idle"].includes(s.level), s.level);
      assert.ok(s.title.length > 0);
      checked++;
    }
  assert.equal(checked, 2 * 2 * 2 * 3 * 2 * 2 * 2 * 2 * 2);
});

test("the permission row tells the truth about Android's setting and the running service", () => {
  assert.deepEqual(permissionView(null).state, "checking");
  assert.deepEqual(permissionView({ ...good, available: false }).state, "unavailable");
  assert.deepEqual(permissionView(good), { state: "granted", title: "Allowed", detail: "The Accessibility service is on and running." });
  assert.equal(permissionView({ ...good, serviceRunning: false }).state, "stalled");
  assert.equal(permissionView({ ...good, permissionEnabled: false, serviceRunning: false }).state, "denied");
  assert.equal(permissionView({ ...good, permissionEnabled: false, serviceRunning: true }).state, "denied");           // never "allowed" from a running flag alone
});

test("the blocker is part of this build but never answered → 'couldn't check' (a warning), not 'checking…' for ever and never a success", () => {
  const s = st({ native: null, nativeError: true });
  assert.deepEqual([s.level, s.tone, s.operating], ["check-failed", "warn", false]);
  assert.match(s.title, /Couldn't check/);
  assert.equal(st({ native: null, nativeError: false }).level, "checking");
  assert.equal(st({ native: null }).level, "checking");
  assert.equal(st({ prefs: prefs({ enabled: false }), native: null, nativeError: true }).level, "off", "switched off wins: nothing is blocked, so nothing to check");
  assert.equal(st({ native: good, nativeError: true }).level, "ready", "an answer in hand beats an old error flag");
  const p = permissionView(null, true);
  assert.deepEqual([p.state, p.title], ["unknown", "Couldn't check"]);
  assert.equal(permissionView(null, false).state, "checking");
  assert.equal(permissionView(good, true).state, "granted");
});
