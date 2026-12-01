// A notification tapped while the fingerprint lock is still up must open its screen after unlocking — not vanish.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRouteInbox } from "../src/core/route-inbox";

test("a tap that arrives before any screen exists is delivered once, when the first handler registers", () => {
  const inbox = createRouteInbox(); const seen: string[] = [];
  inbox.deliver("/exams/e1");                       // cold start, still locked: nobody is listening yet
  assert.deepEqual<string[]>(seen, []);
  inbox.setHandler((r) => seen.push(r));            // unlocked → the screens mount
  assert.deepEqual(seen, ["/exams/e1"]);
  inbox.setHandler((r) => seen.push(r));            // the handler is registered again (re-render): no second delivery
  assert.deepEqual(seen, ["/exams/e1"]);
});

test("with a handler in place a tap is delivered at once and nothing is kept back", () => {
  const inbox = createRouteInbox(); const seen: string[] = [];
  inbox.setHandler((r) => seen.push(r));
  inbox.deliver("/results"); inbox.deliver("/notices");
  assert.deepEqual(seen, ["/results", "/notices"]);
  inbox.setHandler((r) => seen.push("late:" + r));
  assert.deepEqual(seen, ["/results", "/notices"], "nothing replays later");
});

test("only the latest waiting tap is kept, and removing the handler goes back to waiting", () => {
  const inbox = createRouteInbox(); const seen: string[] = [];
  inbox.deliver("/a"); inbox.deliver("/b");
  inbox.setHandler((r) => seen.push(r));
  assert.deepEqual(seen, ["/b"]);
  inbox.setHandler(null); inbox.deliver("/c");
  assert.deepEqual(seen, ["/b"]);
  inbox.setHandler((r) => seen.push(r));
  assert.deepEqual(seen, ["/b", "/c"]);
});
