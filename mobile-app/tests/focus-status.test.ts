// Focus Mode — what the settings card is allowed to say. Above all: never a "ready" / "active" message unless the native blocker really can block.
import { test } from "node:test";
import assert from "node:assert/strict";
import { focusStatus, missingSwitches, permissionView, type NativeStatus, type StatusInput } from "../src/core/focus/status";
import { defaultPrefs, type FocusPrefs } from "../src/core/focus/prefs";
import type { FocusDecision } from "../src/core/focus/schedule";
import type { Occurrence, StudySession } from "../src/core/study/types";

const apps = [{ packageName: "com.facebook.katana", label: "Facebook" }, { packageName: "com.instagram.android", label: "Instagram" }, { packageName: "com.whatsapp", label: "WhatsApp" }];
const prefs = (over: Partial<FocusPrefs> = {}): FocusPrefs => ({ ...defaultPrefs(), enabled: true, apps, ...over });
const good: NativeStatus = { available: true, usageAccess: true, overlayAllowed: true, notificationsOn: true, serviceRunning: true, starting: false, active: false, synced: true };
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
  const s = st({ native: { ...good, available: false, usageAccess: false, overlayAllowed: false, serviceRunning: false, synced: false } });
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

test("a switch is off → 'app blocking is not active', even in the middle of a session — and it names the switch that is missing", () => {
  const both = st({ native: { ...good, usageAccess: false, overlayAllowed: false, serviceRunning: false, active: false }, decision: running });
  assert.deepEqual([both.level, both.tone, both.operating], ["needs-permission", "warn", false]);
  assert.match(both.title, /not active/); assert.match(both.detail, /no app is blocked/i);
  assert.match(both.detail, /“Usage access” and “Display over other apps”/);

  const noOverlay = st({ native: { ...good, overlayAllowed: false } });
  assert.equal(noOverlay.level, "needs-permission");
  assert.match(noOverlay.detail, /Turn on “Display over other apps” for/); assert.doesNotMatch(noOverlay.detail, /Usage access/);
  const noUsage = st({ native: { ...good, usageAccess: false } });
  assert.equal(noUsage.level, "needs-permission");
  assert.match(noUsage.detail, /Turn on “Usage access” for/); assert.doesNotMatch(noUsage.detail, /Display over/);
});

test("the old Accessibility wording is gone from every message", () => {
  const all = [
    st({ native: { ...good, usageAccess: false } }), st({ native: { ...good, serviceRunning: false } }), st({ native: { ...good, serviceRunning: false, starting: true } }),
    st({ native: { ...good, synced: false } }), st(), st({ native: null }), st({ native: null, nativeError: true }),
  ];
  for (const s of all) assert.doesNotMatch(`${s.title} ${s.detail}`, /accessib/i, s.level);
});

test("both switches on but the blocker isn't running → not running (open the app again, restart, or allow it to run in the background)", () => {
  const s = st({ native: { ...good, serviceRunning: false } });
  assert.deepEqual([s.level, s.tone, s.operating], ["not-running", "warn", false]);
  assert.match(s.detail, /restart the phone/); assert.match(s.detail, /background/);
});

test("the blocker was only just asked to start → 'starting' (not a scary 'not running'), and still never a success", () => {
  const s = st({ native: { ...good, serviceRunning: false, starting: true } });
  assert.deepEqual([s.level, s.tone, s.operating], ["starting", "info", false]);
  assert.match(s.title, /Starting/);
  assert.equal(st({ native: { ...good, serviceRunning: true, starting: true } }).level, "ready", "running beats starting");
  assert.equal(st({ native: { ...good, usageAccess: false, serviceRunning: false, starting: true } }).level, "needs-permission", "a missing switch beats starting");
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
  const worst: StatusInput = { prefs: prefs({ apps: [], auto: false }), native: { available: true, usageAccess: false, overlayAllowed: false, notificationsOn: false, serviceRunning: false, starting: false, active: false, synced: false }, decision: null, next: null };
  const w = worst.native!;
  assert.equal(focusStatus(worst).level, "needs-apps");
  assert.equal(focusStatus({ ...worst, prefs: prefs({ auto: false }) }).level, "auto-off");
  assert.equal(focusStatus({ ...worst, prefs: prefs() }).level, "needs-permission");
  assert.equal(focusStatus({ ...worst, prefs: prefs(), native: { ...w, usageAccess: true } }).level, "needs-permission", "one switch is not enough");
  assert.equal(focusStatus({ ...worst, prefs: prefs(), native: { ...w, overlayAllowed: true } }).level, "needs-permission", "one switch is not enough");
  assert.equal(focusStatus({ ...worst, prefs: prefs(), native: { ...w, usageAccess: true, overlayAllowed: true } }).level, "not-running");
  assert.equal(focusStatus({ ...worst, prefs: prefs(), native: { ...w, usageAccess: true, overlayAllowed: true, starting: true } }).level, "starting");
  assert.equal(focusStatus({ ...worst, prefs: prefs(), native: { ...w, usageAccess: true, overlayAllowed: true, serviceRunning: true } }).level, "sync-failed");
});

test("NEVER a success unless the blocker really can block: every combination of the inputs is checked", () => {
  const bools = [false, true];
  let checked = 0;
  for (const enabled of bools) for (const auto of bools) for (const hasApps of bools) for (const nativeState of ["null", "unavailable", "available"] as const)
    for (const usageAccess of bools) for (const overlayAllowed of bools) for (const notificationsOn of bools) for (const serviceRunning of bools) for (const starting of bools)
    for (const synced of bools) for (const active of bools) for (const hasNext of bools) {
      const native: NativeStatus | null = nativeState === "null" ? null : { available: nativeState === "available", usageAccess, overlayAllowed, notificationsOn, serviceRunning, starting, synced, active };
      const s = focusStatus({ prefs: prefs({ enabled, auto, apps: hasApps ? apps : [] }), native, decision: active ? running : null, next: hasNext ? next : null });
      // both required switches AND the running service AND the latest plan — the optional notification switch never matters
      const reallyCanBlock = enabled && auto && hasApps && native !== null && native.available && native.usageAccess && native.overlayAllowed && native.serviceRunning && native.synced;
      assert.equal(s.operating, reallyCanBlock, JSON.stringify({ enabled, auto, hasApps, native }));
      if (s.level === "active" || s.level === "ready" || s.level === "idle") { assert.ok(reallyCanBlock); assert.equal(s.tone === "ok" || s.tone === "info", true); }
      if (s.level === "active") assert.ok(native!.active, "'active' needs the blocker's own word");
      if (!reallyCanBlock) assert.ok(!["active", "ready", "idle"].includes(s.level), s.level);
      assert.ok(s.title.length > 0);
      checked++;
    }
  assert.equal(checked, 2 * 2 * 2 * 3 * 2 * 2 * 2 * 2 * 2 * 2 * 2 * 2);
});

test("missingSwitches names exactly the required switches that are off (the optional notification switch is never 'missing')", () => {
  assert.deepEqual(missingSwitches(good), []);
  assert.deepEqual(missingSwitches({ ...good, notificationsOn: false }), []);
  assert.deepEqual(missingSwitches({ ...good, usageAccess: false }), ["Usage access"]);
  assert.deepEqual(missingSwitches({ ...good, overlayAllowed: false }), ["Display over other apps"]);
  assert.deepEqual(missingSwitches({ ...good, usageAccess: false, overlayAllowed: false }), ["Usage access", "Display over other apps"]);
});

test("the permission rows tell the truth about each of Android's switches and the running service", () => {
  assert.equal(permissionView(null).state, "checking");
  assert.deepEqual(permissionView(null).rows, []);
  assert.equal(permissionView({ ...good, available: false }).state, "unavailable");
  assert.deepEqual(permissionView({ ...good, available: false }).rows, []);

  const ok = permissionView(good);
  assert.deepEqual([ok.state, ok.title, ok.detail], ["granted", "Allowed", "Both switches are on and the blocker is running."]);
  assert.deepEqual(ok.rows.map((r) => [r.key, r.label, r.granted, r.required]), [["usage", "Usage access", true, true], ["overlay", "Display over other apps", true, true], ["notifications", "Notifications", true, false]]);
  assert.ok(ok.rows.every((r) => r.why.length > 10));

  assert.equal(permissionView({ ...good, serviceRunning: false }).state, "stalled");
  assert.equal(permissionView({ ...good, serviceRunning: false, starting: true }).state, "checking", "a start in progress is neither a success nor a failure");

  const none = permissionView({ ...good, usageAccess: false, overlayAllowed: false, serviceRunning: false });
  assert.deepEqual([none.state, none.title], ["denied", "Not allowed"]);
  assert.match(none.detail, /“Usage access” and “Display over other apps”/);
  const half = permissionView({ ...good, overlayAllowed: false });
  assert.deepEqual([half.state, half.title], ["denied", "1 of 2 allowed"]);
  assert.deepEqual(half.rows.map((r) => r.granted), [true, false, true]);
  assert.match(half.detail, /“Display over other apps”/); assert.doesNotMatch(half.detail, /Usage access/);
  assert.equal(permissionView({ ...good, usageAccess: false, serviceRunning: true }).state, "denied");           // never "allowed" from a running flag alone

  // the optional notification switch changes its own row only
  const quiet = permissionView({ ...good, notificationsOn: false });
  assert.equal(quiet.state, "granted");
  assert.deepEqual(quiet.rows.map((r) => r.granted), [true, true, false]);
  for (const v of [ok, none, half, quiet]) assert.doesNotMatch(`${v.title} ${v.detail} ${v.rows.map((r) => `${r.label} ${r.why}`).join(" ")}`, /accessib/i);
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
