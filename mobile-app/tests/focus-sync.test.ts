// When the app hands the blocker a plan, and the icon cache the app picker uses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY_PLAN_TEXT, NOTHING_SENT, RETRY_AFTER_MS, holdsPlan, shouldPush } from "../src/core/focus/sync";
import { fnv1a, serializeSnapshot } from "../src/core/focus/native";
import { buildSnapshot, emptySnapshot } from "../src/core/focus/schedule";
import { createIconCache } from "../src/core/focus/icons";
import { newSession } from "../src/core/study/planner";

const session = newSession({ title: "Maths", subject: "Mathematics", notes: "", date: "2026-12-07", start: 1140, end: 1230, days: [], until: null }, "s1", 1);
const armed = serializeSnapshot(buildSnapshot({ enabled: true, auto: true, apps: [{ packageName: "com.facebook.katana", label: "Facebook" }], sessions: [session] }, { ymd: "2026-12-07", sec: 0 }));
const held = (text: string) => ({ fingerprint: fnv1a(text) });

test("the empty plan is exactly what buildSnapshot makes when Focus is off, automation is off or no app is chosen", () => {
  const off = serializeSnapshot(buildSnapshot({ enabled: false, auto: true, apps: [{ packageName: "a.b", label: "" }], sessions: [session] }, { ymd: "2026-12-07", sec: 0 }));
  const noAuto = serializeSnapshot(buildSnapshot({ enabled: true, auto: false, apps: [{ packageName: "a.b", label: "" }], sessions: [session] }, { ymd: "2026-12-07", sec: 0 }));
  const noApps = serializeSnapshot(buildSnapshot({ enabled: true, auto: true, apps: [], sessions: [session] }, { ymd: "2026-12-07", sec: 0 }));
  assert.equal(off, EMPTY_PLAN_TEXT); assert.equal(noAuto, EMPTY_PLAN_TEXT); assert.equal(noApps, EMPTY_PLAN_TEXT);
  assert.equal(EMPTY_PLAN_TEXT, serializeSnapshot(emptySnapshot()));
});

test("holdsPlan: only the blocker's own fingerprint counts", () => {
  assert.equal(holdsPlan(held(armed), armed), true);
  assert.equal(holdsPlan(held(armed + " "), armed), false, "a different plan");
  assert.equal(holdsPlan({ fingerprint: -1 }, armed), false, "the blocker did not say");
  assert.equal(holdsPlan({ fingerprint: Number.NaN }, armed), false);
  // "no plan at all" and "the empty plan" both block nothing
  assert.equal(holdsPlan(held(""), EMPTY_PLAN_TEXT), true);
  assert.equal(holdsPlan(held(EMPTY_PLAN_TEXT), EMPTY_PLAN_TEXT), true);
  assert.equal(holdsPlan(held(""), armed), false, "no plan at all is NOT the armed plan");
});

test("shouldPush: first time → send; already held → don't; refused → retry, but not in a tight loop", () => {
  const t0 = 1_000_000;
  assert.equal(shouldPush(armed, null, NOTHING_SENT, t0), true, "never sent");
  assert.equal(shouldPush(armed, held(armed), NOTHING_SENT, t0), false, "the blocker already holds it");
  assert.equal(shouldPush(armed, held(""), NOTHING_SENT, t0), true, "the blocker holds nothing");
  const sent = { text: armed, at: t0 };
  assert.equal(shouldPush(armed, held("old"), sent, t0 + 1), false, "just sent: give it a moment");
  assert.equal(shouldPush(armed, null, sent, t0 + RETRY_AFTER_MS - 1), false);
  assert.equal(shouldPush(armed, held("old"), sent, t0 + RETRY_AFTER_MS), true, "still not held after the wait: try again");
  assert.equal(shouldPush(armed, null, sent, t0 + RETRY_AFTER_MS), true, "no answer after the wait: try again");
  assert.equal(shouldPush(armed, held("old"), sent, t0 - 5000), true, "the clock went backwards: don't wait for a time that may not come");
  assert.equal(shouldPush(armed + " ", held(armed), sent, t0 + 1), true, "a NEW plan is sent at once, whatever was sent before");
  assert.equal(shouldPush(EMPTY_PLAN_TEXT, held(""), NOTHING_SENT, t0), false, "nothing to block and nothing held: no pointless write at sign-out");
});

test("icon cache: remembers, refreshes use, drops the oldest-used when full", () => {
  const c = createIconCache(3);
  c.set("a", "A"); c.set("b", "B"); c.set("c", "C");
  assert.equal(c.get("a"), "A");                          // a is now the most recently used
  c.set("d", "D");                                          // b is the oldest-used → gone
  assert.equal(c.has("b"), false); assert.equal(c.has("a"), true); assert.equal(c.size(), 3);
  c.set("a", "A2"); assert.equal(c.get("a"), "A2"); assert.equal(c.size(), 3);
  assert.equal(c.get("zzz"), undefined);
  c.clear(); assert.equal(c.size(), 0);
});
