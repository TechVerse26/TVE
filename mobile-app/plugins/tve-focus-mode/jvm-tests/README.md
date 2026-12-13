# jvm-tests — checking the native code without a phone

These are **developer checks**. They are not packaged into the app, and Gradle never sees them (they live outside `android/src`).

## 1. `PolicyCheck` — the rules, run on a plain JVM

The classes `Civil`, `FocusPolicy`, `ForegroundTracker`, `MiniJson` and `SnapshotCodec` use no Android API, so they can run on any JDK (17 or newer).
`PolicyCheck` runs about 27 checks on them: the plan reader (damaged and hostile input), calendar arithmetic against `java.time` in many time zones,
the never-blocked list, "blocks only when all conditions hold", wake-up timing, the shared vectors in `tests/fixtures/focus-vectors.json`, 3,000
random plans against an independent simulation, the daylight-saving days (23-hour and 25-hour days), and the foreground-app tracker (records applied
by their time, floating windows ignored, 2,000 random sequences against a simple model).

`npm test` runs it for you (`tests/native-policy.test.ts`) and adds the **TypeScript ↔ Java comparison**: plans built by the app's own
`buildSnapshot()` are handed to the Java rule and every answer must equal `evaluateSnapshot()`'s. Without a JDK that test is skipped, and the
skip message says why.

By hand, from `mobile-app/`:

```sh
SRC=plugins/tve-focus-mode/android/src/main/java/com/techverse/focusmode
javac -encoding UTF-8 -Xlint:all -d /tmp/focus-out $SRC/Civil.java $SRC/FocusPolicy.java $SRC/ForegroundTracker.java $SRC/MiniJson.java $SRC/SnapshotCodec.java \
      plugins/tve-focus-mode/jvm-tests/com/techverse/focusmode/PolicyCheck.java
java -cp /tmp/focus-out com.techverse.focusmode.PolicyCheck tests/fixtures      # prints "N passed, M failed"
```

## 2. `compile-check/` — the Android-dependent Java against the real Android API signatures

`node plugins/tve-focus-mode/jvm-tests/compile-check/run.mjs` (needs a JDK, Python 3, network access to PyPI and `npm ci` done).
The PyPI package `chaquopy-stubs-android` carries type stubs generated from `android.jar`; `pyi2java.py` projects them into Java stubs and
`javac` compiles the plugin against them. It catches typos, wrong method names or argument types, bad overrides and missing imports in
`FocusEngine`, `FocusMonitorService`, `BlockOverlay`, `FocusBootReceiver`, `FocusPermissions`, `AppCatalog` and `FocusModePlugin` — the kind of mistake
that otherwise appears only when the APK is built. (Seven deliberately injected mistakes of that kind were all caught by the first version of this check.)

## What these checks do NOT prove

* They do not run the service, show the block screen, or read Android's permission state. **Only a phone or emulator can show that.**
* They do not merge the manifest or build the APK (that needs `aapt2`/Gradle). The plugin has no resource files; the static tests in
  `tests/native-static.test.ts` check that the manifest XML is well-formed, that it asks for exactly the permissions listed in the plugin README
  (and none of the four that Google Play Protect blocks sideloaded installs for), and that every class it names exists.
* The stub generator is lossy (see its header): it cannot see every visibility or checked-exception rule of the real SDK, so a clean compile
  here is strong evidence, not a guarantee, that Gradle will compile the same code.
