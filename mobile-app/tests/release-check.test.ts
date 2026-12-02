// scripts/release-check.mjs — the hidden "signing key + version code" record in every release's notes, and the verdict a new build gives
// about whether a phone that has the previous release will accept it as an UPDATE.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compareBuilds, formatMarker, normalizeSigner, parseMarker } from "../scripts/release-check.mjs";

const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SIGNER = "77E5F00C738B240694477D93EB022C4DD576E5008C7A5E75BE575BEBECCE60AE";

test("the record survives a round trip, whatever format the fingerprint comes in", () => {
  const colons = SIGNER.match(/../g)!.join(":");
  assert.equal(normalizeSigner(colons.toLowerCase()), SIGNER);
  const line = formatMarker({ code: 1006560, signer: colons });
  assert.equal(line, `<!-- tve-build versionCode=1006560 signer=${SIGNER} -->`);
  assert.deepEqual(parseMarker(`Debug build\n\nnotes…\n\n${line}\n`), { code: 1006560, signer: SIGNER });
  assert.equal(parseMarker("notes written by the old workflow"), null);
  assert.equal(parseMarker(undefined), null);
});

test("same key + higher version code → the phone updates", () => {
  const r = compareBuilds({ code: 1006000, signer: SIGNER }, { code: 1006560, signer: SIGNER }, "build-41");
  assert.equal(r.level, "ok"); assert.match(r.message, /Installs over build-41 as an update/); assert.match(r.message, /1006000 → 1006560/);
});

test("a different signing key is flagged: the phone would ask to uninstall", () => {
  const r = compareBuilds({ code: 1006000, signer: SIGNER }, { code: 1006560, signer: "AA".repeat(32) }, "build-41");
  assert.equal(r.level, "warn"); assert.match(r.message, /signing key CHANGED/i);
});

test("a version code that does not grow is flagged: Android refuses to go backwards", () => {
  for (const code of [1006000, 5]) {
    const r = compareBuilds({ code: 1006000, signer: SIGNER }, { code, signer: SIGNER }, "build-41");
    assert.equal(r.level, "warn", String(code)); assert.match(r.message, /not higher/);
  }
});

test("no record on the previous release (made by the old workflow) or no previous release at all → informative, never an error", () => {
  assert.equal(compareBuilds(null, { code: 1006560, signer: SIGNER }, "build-3").level, "info");
  assert.match(compareBuilds(null, { code: 1006560, signer: SIGNER }, "build-3").message, /uninstall that older copy once/);
  assert.equal(compareBuilds(null, { code: 1006560, signer: SIGNER }, "").level, "info");
});

test("when the new build's key could not be read, only the version code is compared", () => {
  const r = compareBuilds({ code: 1006000, signer: SIGNER }, { code: 1006560, signer: "" }, "build-41");
  assert.equal(r.level, "ok"); assert.match(r.message, /signing key not compared/);
});

test("command line: marker and compare print what the workflow expects", () => {
  const cli = (...a: string[]) => spawnSync(process.execPath, [join(app, "scripts", "release-check.mjs"), ...a], { encoding: "utf8" });
  const marker = cli("marker", "--code", "1006560", "--signer", SIGNER);
  assert.equal(marker.status, 0); assert.equal(marker.stdout.trim(), formatMarker({ code: 1006560, signer: SIGNER }));
  assert.notEqual(cli("marker", "--code", "abc").status, 0);
  const dir = mkdtempSync(join(tmpdir(), "tve-rc-"));
  try {
    writeFileSync(join(dir, "prev.md"), `Debug build\n\n${formatMarker({ code: 1006000, signer: SIGNER })}\n`);
    const r = cli("compare", "--prev-tag", "build-41", "--body-file", join(dir, "prev.md"), "--code", "1006560", "--signer", SIGNER);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /^level=ok$/m); assert.match(r.stdout, /^message=Installs over build-41/m);
    assert.equal(r.stdout.trim().split(/\r?\n/).length, 2, "exactly two lines (the workflow reads them with sed)");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("command line still prints its output when the script is reached through a symlinked folder", (t) => {
  // regression: the "started directly?" check compared an un-resolved path with a resolved one and then printed NOTHING,
  // so the workflow published releases without the record
  const dir = mkdtempSync(join(tmpdir(), "tve-rc-link-"));
  try {
    try { symlinkSync(join(app, "scripts"), join(dir, "scripts"), "dir"); } catch { return t.skip("symlinks are not allowed here"); }
    const r = spawnSync(process.execPath, [join(dir, "scripts", "release-check.mjs"), "marker", "--code", "7", "--signer", "AB"], { encoding: "utf8" });
    assert.equal(r.status, 0); assert.equal(r.stdout.trim(), "<!-- tve-build versionCode=7 signer=AB -->");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
