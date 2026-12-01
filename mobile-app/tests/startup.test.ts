// Start-up splash: first launch, slow network, authentication that never answers, reduced motion.
// (How the splash behaves in a real browser — shown once, hidden at the right moment — is covered by the e2e run.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { WAITING_TEXT, leaveDelayMs, splashTiming, waitingNotice } from "../src/core/startup";

const normal = splashTiming(false); const reduced = splashTiming(true);

test("normal motion: long enough for the logo animation, with a fade-out", () => {
  assert.ok(normal.minVisibleMs >= 700 && normal.minVisibleMs <= 1200, "premium, not slow");
  assert.ok(normal.fadeMs > 0);
  assert.ok(normal.slowAfterMs < normal.failAfterMs);
});

test("reduced motion: no fade at all and a much shorter minimum (just enough to avoid a flash)", () => {
  assert.equal(reduced.fadeMs, 0);
  assert.ok(reduced.minVisibleMs < normal.minVisibleMs && reduced.minVisibleMs > 0);
  assert.equal(reduced.slowAfterMs, normal.slowAfterMs, "the slow-start rules are the same for everyone");
});

test("first launch / normal restart: the session is restored in 120 ms, the splash still stays until the animation has had its time", () => {
  assert.equal(leaveDelayMs(120, normal), normal.minVisibleMs - 120);
  assert.equal(leaveDelayMs(0, normal), normal.minVisibleMs);
  assert.equal(leaveDelayMs(-50, normal), normal.minVisibleMs, "a clock that jumps backwards can't make the wait longer than the minimum");
});

test("slow network: when authentication is ready late the splash leaves at once (never adds delay on top)", () => {
  assert.equal(leaveDelayMs(normal.minVisibleMs, normal), 0);
  assert.equal(leaveDelayMs(8_000, normal), 0);
});

test("authentication initialization that never answers: slow notice, then a way out — the splash can't be endless", () => {
  assert.equal(waitingNotice(1_000, false, normal), "none");
  assert.equal(waitingNotice(normal.slowAfterMs, false, normal), "slow");
  assert.equal(waitingNotice(normal.failAfterMs - 1, false, normal), "slow");
  assert.equal(waitingNotice(normal.failAfterMs, false, normal), "failed");
  assert.equal(waitingNotice(60_000, false, normal), "failed");
  assert.ok(WAITING_TEXT.slow.length > 10 && WAITING_TEXT.failed.length > 10);
});

test("signed-in or signed-out start: once the app is ready there is nothing left to warn about", () => {
  for (const elapsed of [0, 7_000, 30_000]) assert.equal(waitingNotice(elapsed, true, normal), "none");
});
