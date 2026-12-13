package com.techverse.focusmode;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Random;
import java.util.Set;
import java.util.TimeZone;

/**
 * Tests of the native Focus Mode rules that need no Android: Civil, FocusPolicy, MiniJson, SnapshotCodec and ForegroundTracker, on a normal JVM.
 *
 * Run by tests/native-policy.test.ts (javac + java), or by hand:
 *   javac -d /tmp/out plugins/tve-focus-mode/android/src/main/java/com/techverse/focusmode/{Civil,FocusPolicy,ForegroundTracker,MiniJson,SnapshotCodec}.java \
 *         plugins/tve-focus-mode/jvm-tests/com/techverse/focusmode/PolicyCheck.java
 *   java -cp /tmp/out com.techverse.focusmode.PolicyCheck tests/fixtures [cross-cases.json]
 * (the optional second file is the TypeScript ↔ Java comparison written by tests/native-policy.test.ts; without it that one test is left out)
 *
 * The expected values come from three places that do not share code with the rule under test: the hand-worked shared vectors
 * (tests/fixtures/focus-vectors.json, also run through the TypeScript rule), java.time, and a slow minute-by-minute simulation below.
 * Kept outside android/src, so Gradle never sees it and it never ships in the app.
 */
public final class PolicyCheck {
    private static int passed;
    private static int failed;
    /** tests/fixtures — the files both this test and the TypeScript tests read. */
    private static Path fixturesDir;

    interface Body {
        void run() throws Exception;
    }

    static void test(String name, Body body) {
        try {
            body.run();
            passed++;
            System.out.println("ok   " + name);
        } catch (Throwable t) {
            failed++;
            System.out.println("FAIL " + name + "\n       " + t);
        }
    }

    static void eq(Object expected, Object actual, String what) {
        if (!Objects.equals(expected, actual)) throw new AssertionError(what + ": expected <" + expected + "> but was <" + actual + ">");
    }

    static void ok(boolean condition, String what) {
        if (!condition) throw new AssertionError(what);
    }

    static String read(Path p) throws IOException {
        return new String(Files.readAllBytes(p), StandardCharsets.UTF_8);
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> obj(Object o) {
        return (Map<String, Object>) o;
    }

    @SuppressWarnings("unchecked")
    static List<Object> arr(Object o) {
        return (List<Object>) o;
    }

    // ---------------------------------------------------------------------------------------------------------- JSON writer (for the tests only)
    static String toJson(Object o) {
        if (o == null) return "null";
        if (o instanceof String) return quote((String) o);
        if (o instanceof Map) {
            StringBuilder b = new StringBuilder("{");
            boolean first = true;
            for (Map.Entry<?, ?> e : ((Map<?, ?>) o).entrySet()) {
                if (!first) b.append(',');
                first = false;
                b.append(quote((String) e.getKey())).append(':').append(toJson(e.getValue()));
            }
            return b.append('}').toString();
        }
        if (o instanceof List) {
            StringBuilder b = new StringBuilder("[");
            boolean first = true;
            for (Object x : (List<?>) o) {
                if (!first) b.append(',');
                first = false;
                b.append(toJson(x));
            }
            return b.append(']').toString();
        }
        return String.valueOf(o);
    }

    static String quote(String s) {
        StringBuilder b = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '"') b.append("\\\"");
            else if (c == '\\') b.append("\\\\");
            else if (c < 0x20) b.append(String.format("\\u%04x", (int) c));
            else b.append(c);
        }
        return b.append('"').toString();
    }

    // ---------------------------------------------------------------------------------------------------------- main
    public static void main(String[] args) throws Exception {
        final Path fixtures = Paths.get(args.length > 0 ? args[0] : "tests/fixtures");
        fixturesDir = fixtures;

        testMiniJson();
        testCodec();
        testCivil();
        testPolicyBasics();
        testTracker();

        test("shared vectors: every hand-worked case gives the same answer as the TypeScript rule", new Body() {
            @Override
            public void run() throws Exception {
                Map<String, Object> root = obj(MiniJson.parse(read(fixtures.resolve("focus-vectors.json"))));
                List<Object> cases = arr(root.get("cases"));
                ok(cases.size() >= 35, "enough vectors: " + cases.size());
                for (Object c : cases) {
                    Map<String, Object> v = obj(c);
                    String name = (String) v.get("name");
                    FocusPolicy.Snapshot s = SnapshotCodec.parse(toJson(v.get("snapshot")));
                    ok(s != null, name + ": the snapshot parses");
                    Map<String, Object> now = obj(v.get("now"));
                    FocusPolicy.Decision d = FocusPolicy.evaluate(s, Civil.parseYmd((String) now.get("ymd")), ((Long) now.get("sec")).intValue());
                    Map<String, Object> exp = obj(v.get("expect"));
                    eq(exp.get("active"), d.active, name + " / active");
                    eq(exp.get("label"), d.label, name + " / label");
                    eq(exp.get("endsAtMin") == null ? -1L : exp.get("endsAtMin"), (long) d.endsAtMin, name + " / endsAtMin");
                    eq((long) (Long) exp.get("activeCount"), (long) d.activeCount, name + " / activeCount");
                    eq(exp.get("nextChangeSec") == null ? -1L : exp.get("nextChangeSec"), d.nextChangeSec, name + " / nextChangeSec");
                    if (v.get("blocks") != null) {
                        String own = v.containsKey("own") ? (String) v.get("own") : "com.techverse.exam";
                        List<String> dyn = new ArrayList<String>();
                        if (v.get("dynamicProtected") != null) for (Object p : arr(v.get("dynamicProtected"))) dyn.add((String) p);
                        for (Map.Entry<String, Object> e : obj(v.get("blocks")).entrySet())
                            eq(e.getValue(), FocusPolicy.shouldBlock(s, d, e.getKey(), own, dyn), name + " → " + e.getKey());
                    }
                }
            }
        });

        test("fingerprints equal the independent (Python) values the TypeScript test checks too", new Body() {
            @Override
            public void run() throws Exception {
                Map<String, Object> root = obj(MiniJson.parse(read(fixtures.resolve("focus-fingerprints.json"))));
                for (Object c : arr(root.get("cases"))) {
                    Map<String, Object> v = obj(c);
                    eq(v.get("fingerprint"), FocusPolicy.fingerprint((String) v.get("text")), "fingerprint of " + quote((String) v.get("text")));
                }
            }
        });

        testAgainstSimulation();
        testDaylightSaving();
        if (args.length > 1) testAgainstTypeScript(Paths.get(args[1]));

        System.out.println("\n" + passed + " passed, " + failed + " failed");
        System.exit(failed == 0 ? 0 : 1);
    }

    // ---------------------------------------------------------------------------------------------------------- TypeScript ↔ Java
    /**
     * The TypeScript rule (src/core/focus/schedule.ts) and this one, on the SAME plans. tests/native-policy.test.ts builds plans with the app's own
     * buildSnapshot(), writes the exact text the app would hand to the blocker together with what evaluateSnapshot() answers at several moments;
     * this test feeds that text through SnapshotCodec + FocusPolicy.evaluate() and compares every answer. It proves the hand-over format (field
     * names, types, labels with accents and emoji) is read the way it is written — which the hand-written vectors can't, since a person typed those.
     * Only runs when a second argument (the file written by that test) is given.
     */
    static void testAgainstTypeScript(final Path file) {
        test("differential: plans built by the app (buildSnapshot) get the same answers from the TypeScript and the Java rule", new Body() {
            @Override
            public void run() throws Exception {
                Map<String, Object> root = obj(MiniJson.parse(read(file)));
                List<Object> cases = arr(root.get("cases"));
                ok(cases.size() >= 200, "enough plans: " + cases.size());
                int probes = 0, active = 0, chained = 0, nothingPlanned = 0;
                for (Object c : cases) {
                    Map<String, Object> cs = obj(c);
                    String text = (String) cs.get("text");
                    FocusPolicy.Snapshot snap = SnapshotCodec.parse(text);
                    ok(snap != null, "the plan text the app produces is accepted: " + text);
                    eq(cs.get("rules"), (long) snap.rules.size(), "no session lost in the hand-over");
                    eq(cs.get("apps"), (long) snap.blocked.size(), "no app lost in the hand-over");
                    eq(cs.get("fingerprint"), FocusPolicy.fingerprint(text), "fingerprint of the plan text");
                    for (Object p : arr(cs.get("probes"))) {
                        Map<String, Object> probe = obj(p);
                        long day = Civil.parseYmd((String) probe.get("ymd"));
                        ok(day != Civil.NONE, "a real date: " + probe.get("ymd"));
                        int sec = ((Long) probe.get("sec")).intValue();
                        FocusPolicy.Decision d = FocusPolicy.evaluate(snap, day, sec);
                        Map<String, Object> exp = obj(probe.get("expect"));
                        String where = "plan " + cs.get("n") + " at " + probe.get("ymd") + " " + sec + "s";
                        eq(exp.get("active"), d.active, where + " / active");
                        eq(exp.get("label"), d.label, where + " / label");
                        eq(exp.get("endsAtMin") == null ? -1L : exp.get("endsAtMin"), (long) d.endsAtMin, where + " / endsAtMin");
                        eq(exp.get("activeCount"), (long) d.activeCount, where + " / activeCount");
                        eq(exp.get("nextChangeSec") == null ? -1L : exp.get("nextChangeSec"), d.nextChangeSec, where + " / nextChangeSec");
                        probes++;
                        if (d.active) active++;
                        if (d.active && d.activeCount > 1) chained++;
                        if (!d.active && d.nextChangeSec < 0) nothingPlanned++;
                    }
                }
                ok(probes >= 800, "enough moments: " + probes);
                ok(active > 150, "the test really covers running sessions: " + active);
                ok(chained > 10, "…and overlapping ones: " + chained);
                ok(nothingPlanned > 5, "…and plans with nothing coming up: " + nothingPlanned);
            }
        });
    }

    // ---------------------------------------------------------------------------------------------------------- MiniJson
    static void testMiniJson() {
        test("MiniJson reads every JSON type and round-trips", new Body() {
            @Override
            public void run() {
                Object v = MiniJson.parse(" {\"a\": [1, -2, 3.5, 1e2, true, false, null, \"x\\n\\u00e9\\\"\"], \"b\": {}, \"c\": []} ");
                Map<String, Object> m = obj(v);
                List<Object> a = arr(m.get("a"));
                eq(1L, a.get(0), "int");
                eq(-2L, a.get(1), "negative int");
                eq(3.5, a.get(2), "double");
                eq(100.0, a.get(3), "exponent");
                eq(Boolean.TRUE, a.get(4), "true");
                eq(Boolean.FALSE, a.get(5), "false");
                eq(null, a.get(6), "null");
                eq("x\n\u00e9\"", a.get(7), "escapes");
                eq(new LinkedHashMap<String, Object>(), m.get("b"), "empty object");
                eq(new ArrayList<Object>(), m.get("c"), "empty array");
                eq(v, MiniJson.parse(toJson(v)), "round trip");
            }
        });
        test("MiniJson rejects text that is not exactly JSON", new Body() {
            @Override
            public void run() {
                String[] bad = {"", "   ", "{", "}", "[1,]", "[,1]", "{\"a\":}", "{\"a\" 1}", "{a:1}", "{'a':1}", "01", "-", "1.", ".5", "1e", "+1",
                    "\"abc", "\"a\\x\"", "\"\\u12\"", "\"\\uZZZZ\"", "\"tab\there\"", "nul", "truee", "[1] x", "{\"a\":1}}", "NaN", "Infinity", "[1 2]", "{\"a\":1,}"};
                for (String s : bad) {
                    boolean threw = false;
                    try {
                        MiniJson.parse(s);
                    } catch (IllegalArgumentException e) {
                        threw = true;
                    }
                    ok(threw, "should reject " + quote(s));
                }
                StringBuilder deep = new StringBuilder();
                for (int i = 0; i < 200; i++) deep.append('[');
                boolean threw = false;
                try {
                    MiniJson.parse(deep.toString());
                } catch (IllegalArgumentException e) {
                    threw = true;
                }
                ok(threw, "absurdly deep nesting is refused (no stack overflow)");
                try {
                    MiniJson.parse(null);
                    ok(false, "null should be refused");
                } catch (IllegalArgumentException expected) {
                    // fine
                }
            }
        });
    }

    // ---------------------------------------------------------------------------------------------------------- SnapshotCodec
    static String rule(String id, String date, int start, int end, String extra) {
        return "{\"id\":\"" + id + "\",\"label\":\"Maths\",\"date\":\"" + date + "\",\"start\":" + start + ",\"end\":" + end
            + ",\"days\":[],\"until\":null,\"skip\":[],\"done\":[]" + extra + "}";
    }

    static String plan(boolean enabled, String blocked, String... rules) {
        return "{\"v\":1,\"enabled\":" + enabled + ",\"blocked\":[" + blocked + "],\"rules\":[" + String.join(",", rules) + "]}";
    }

    static void testCodec() {
        test("SnapshotCodec: a good plan is read; Focus off gives the empty plan", new Body() {
            @Override
            public void run() {
                FocusPolicy.Snapshot s = SnapshotCodec.parse(plan(true, "\"com.a.b\",\"com.c.d\"", rule("1", "2026-12-07", 1140, 1230, "")));
                ok(s != null && s.enabled && s.armed(), "armed");
                eq(2, s.blocked.size(), "apps");
                eq(1, s.rules.size(), "rules");
                ok(SnapshotCodec.parse(plan(false, "\"com.a.b\"", rule("1", "2026-12-07", 1140, 1230, ""))) == FocusPolicy.Snapshot.EMPTY, "off → EMPTY");
                ok(!SnapshotCodec.parse(plan(true, "", rule("1", "2026-12-07", 1140, 1230, ""))).armed(), "no apps → not armed");
            }
        });
        test("SnapshotCodec: text that is not a plan is refused (the old plan stays), never half-read", new Body() {
            @Override
            public void run() {
                String good = rule("1", "2026-12-07", 1140, 1230, "");
                String[] bad = {null, "", "not json", "[]", "null", "{}", "{\"v\":2,\"enabled\":true,\"blocked\":[],\"rules\":[]}",
                    "{\"v\":1,\"blocked\":[],\"rules\":[]}", "{\"v\":\"1\",\"enabled\":true}", "{\"v\":1,\"enabled\":\"yes\"}",
                    "{\"v\":1,\"enabled\":true,\"blocked\":[\"com.a.b\"],\"rules\":[" + good, plan(true, "\"com.a.b\"", good) + " trailing"};
                for (String s : bad) ok(SnapshotCodec.parse(s) == null, "should refuse " + s);
                StringBuilder big = new StringBuilder("{\"v\":1,\"enabled\":true,\"blocked\":[\"com.a.b\"],\"rules\":[],\"pad\":\"");
                for (int i = 0; i < SnapshotCodec.MAX_CHARS; i++) big.append('x');
                ok(SnapshotCodec.parse(big.append("\"}").toString()) == null, "an absurdly large text is refused");
            }
        });
        test("SnapshotCodec: one damaged rule is skipped, the others work; damage can only ever mean 'blocks less'", new Body() {
            @Override
            public void run() {
                String[] damaged = {
                    rule("d1", "2026-02-30", 1140, 1230, ""),                           // not a real date
                    rule("d2", "2026-12-07", 1230, 1140, ""),                           // ends before it starts
                    rule("d3", "2026-12-07", 1140, 1140, ""),                           // empty
                    rule("d4", "2026-12-07", -5, 100, ""),
                    rule("d5", "2026-12-07", 100, 1440, ""),                            // would cross midnight
                    rule("d6", "2026-12-07", 1439, 1439, ""),
                    rule("d7", "2026-12-07", 1140, 1230, "").replace("\"days\":[]", "\"days\":[7]"),
                    rule("d8", "2026-12-07", 1140, 1230, "").replace("\"days\":[]", "\"days\":[\"mon\"]"),
                    rule("d9", "2026-12-07", 1140, 1230, "").replace("\"days\":[]", "\"days\":[1]").replace("\"until\":null", "\"until\":\"2026-12-01\""),     // ends before it begins
                    rule("d10", "2026-12-07", 1140, 1230, "").replace("\"days\":[]", "\"days\":[1]").replace("\"until\":null", "\"until\":\"garbage\""),    // must NOT become 'repeats forever'
                    rule("d11", "2026-12-07", 1140, 1230, "").replace("\"skip\":[]", "\"skip\":\"x\""),
                    rule("", "2026-12-07", 1140, 1230, ""),
                    rule("d13", "2026-12-07", 1140, 1230, "").replace("\"start\":1140", "\"start\":11.5"),
                    "42", "null", "[]", "\"rule\"",
                };
                String all = plan(true, "\"com.a.b\"", damaged) ;
                all = all.replace("\"rules\":[", "\"rules\":[" + rule("good", "2026-12-07", 1140, 1230, "") + ",");
                FocusPolicy.Snapshot s = SnapshotCodec.parse(all);
                ok(s != null, "plan still reads");
                eq(1, s.rules.size(), "only the good rule survives");
                eq("good", s.rules.get(0).id, "the good one");
            }
        });
        test("SnapshotCodec: marks that are not dates are left out; bad app names are dropped; limits hold", new Body() {
            @Override
            public void run() {
                String r = rule("a", "2026-12-07", 1140, 1230, "").replace("\"skip\":[]", "\"skip\":[\"2026-12-08\",\"nope\",5,\"2026-13-01\"]");
                FocusPolicy.Snapshot s = SnapshotCodec.parse(plan(true, "\"com.a.b\",\"bad name\",\"com..x\",5,null,\"com.a.b\",\"com.x;rm\",\"Com.Ok_1\"", r));
                eq(1, s.rules.get(0).skip.length, "one real skip date");
                eq(Civil.parseYmd("2026-12-08"), s.rules.get(0).skip[0], "the real one");
                eq(new HashSet<String>(Arrays.asList("com.a.b", "Com.Ok_1")), s.blocked, "only valid, unique package names");

                StringBuilder rules = new StringBuilder();
                for (int i = 0; i < SnapshotCodec.MAX_RULES + 50; i++) rules.append(i == 0 ? "" : ",").append(rule("r" + i, "2026-12-07", 600, 660, ""));
                eq(SnapshotCodec.MAX_RULES, SnapshotCodec.parse("{\"v\":1,\"enabled\":true,\"blocked\":[\"com.a.b\"],\"rules\":[" + rules + "]}").rules.size(), "rule limit");
                StringBuilder apps = new StringBuilder();
                for (int i = 0; i < SnapshotCodec.MAX_APPS + 50; i++) apps.append(i == 0 ? "" : ",").append("\"com.app").append(i).append("\"");
                eq(SnapshotCodec.MAX_APPS, SnapshotCodec.parse(plan(true, apps.toString())).blocked.size(), "app limit");
            }
        });
        test("SnapshotCodec: a long or untidy label is cleaned up", new Body() {
            @Override
            public void run() {
                String r = rule("a", "2026-12-07", 1140, 1230, "").replace("\"label\":\"Maths\"", "\"label\":\"  Pure \\n  Maths " + "x".repeat(100) + "\"");
                String label = SnapshotCodec.parse(plan(true, "\"com.a.b\"", r)).rules.get(0).label;
                eq(60, label.length(), "bounded");
                ok(label.startsWith("Pure Maths x"), "whitespace tidied: " + label);
            }
        });
    }

    // ---------------------------------------------------------------------------------------------------------- Civil
    static void testCivil() {
        test("Civil: dates, weekdays and the 1970–2199 range", new Body() {
            @Override
            public void run() {
                eq(0L, Civil.parseYmd("1970-01-01"), "epoch");
                eq(LocalDate.of(2026, 12, 7).toEpochDay(), Civil.parseYmd("2026-12-07"), "today");
                eq(DayOfWeek.MONDAY.getValue() % 7, Civil.weekday(Civil.parseYmd("2026-12-07")), "2026-12-07 is a Monday (1)");
                eq(0, Civil.weekday(Civil.parseYmd("2026-12-06")), "Sunday is 0");
                eq(6, Civil.weekday(Civil.parseYmd("2026-12-12")), "Saturday is 6");
                eq(4, Civil.weekday(0), "1970-01-01 was a Thursday");
                for (String bad : new String[] {null, "", "2026-1-1", "2026/12/07", "2026-13-01", "2026-00-10", "2026-02-29", "2026-04-31", "1969-12-31", "2200-01-01", "abcd-ef-gh", "2026-12-07 ", "2026-12-0x"})
                    eq(Civil.NONE, Civil.parseYmd(bad), "not a date: " + bad);
                eq(Civil.parseYmd("2028-02-29") + 1, Civil.parseYmd("2028-03-01"), "2028 is a leap year");
                eq(Civil.NONE, Civil.parseYmd("2100-02-29"), "2100 is not");
                for (long d = Civil.parseYmd("1970-01-01"); d <= Civil.parseYmd("2199-12-31"); d += 7)
                    eq(LocalDate.ofEpochDay(d).toString(), Civil.format(d), "format " + d);
                for (long d = Civil.parseYmd("1970-01-01"); d <= Civil.parseYmd("2199-12-31"); d++) {
                    LocalDate ld = LocalDate.ofEpochDay(d);
                    if (Civil.weekday(d) != ld.getDayOfWeek().getValue() % 7) throw new AssertionError("weekday of " + ld);
                    if (Civil.toEpochDay(ld.getYear(), ld.getMonthValue(), ld.getDayOfMonth()) != d) throw new AssertionError("toEpochDay of " + ld);
                }
            }
        });
        test("Civil.moment: the phone's wall clock equals java.time in many zones (half-hour zones and daylight saving included)", new Body() {
            @Override
            public void run() {
                String[] zones = {"UTC", "Asia/Dhaka", "Asia/Kolkata", "Asia/Kathmandu", "Pacific/Kiritimati", "Pacific/Pago_Pago", "America/New_York",
                    "America/St_Johns", "Europe/London", "Australia/Lord_Howe", "Pacific/Chatham", "America/Sao_Paulo"};
                Random rnd = new Random(7);
                for (String z : zones) {
                    TimeZone tz = TimeZone.getTimeZone(z);
                    ZoneId zid = ZoneId.of(z);
                    for (int i = 0; i < 3000; i++) {
                        long ms = 946684800000L + (long) (rnd.nextDouble() * 1.2e12);          // 2000 … 2038
                        ZonedDateTime t = Instant.ofEpochMilli(ms).atZone(zid);
                        Civil.Moment m = Civil.moment(tz, ms);
                        if (m.day != t.toLocalDate().toEpochDay() || m.sec != t.toLocalTime().toSecondOfDay())
                            throw new AssertionError(z + " at " + ms + ": got " + Civil.format(m.day) + " " + m.sec + "s, java.time says " + t);
                    }
                }
            }
        });
        test("Civil.moment: always the Gregorian calendar, even when the phone is set to another one", new Body() {
            @Override
            public void run() {
                Locale before = Locale.getDefault();
                try {
                    long ms = ZonedDateTime.of(2026, 12, 7, 19, 0, 5, 0, ZoneId.of("Asia/Dhaka")).toInstant().toEpochMilli();
                    for (String tag : new String[] {"th-TH-u-ca-buddhist", "ja-JP-u-ca-japanese", "ar-SA-u-ca-islamic", "fa-IR", "en-US"}) {
                        Locale.setDefault(Locale.forLanguageTag(tag));
                        Civil.Moment m = Civil.moment(TimeZone.getTimeZone("Asia/Dhaka"), ms);
                        eq(Civil.parseYmd("2026-12-07"), m.day, tag + " / day");
                        eq(19 * 3600 + 5, m.sec, tag + " / seconds");
                    }
                } finally {
                    Locale.setDefault(before);
                }
            }
        });
    }

    // ---------------------------------------------------------------------------------------------------------- FocusPolicy basics
    static void testPolicyBasics() {
        test("package names: the same valid / invalid lists as the TypeScript test (tests/fixtures/package-names.json)", new Body() {
            @Override
            public void run() throws Exception {
                Map<String, Object> root = obj(MiniJson.parse(read(fixturesDir.resolve("package-names.json"))));
                List<Object> valid = arr(root.get("valid"));
                List<Object> invalid = arr(root.get("invalid"));
                ok(valid.size() >= 5 && invalid.size() >= 10, "the lists are not empty");
                for (Object okName : valid) ok(FocusPolicy.isPackageName((String) okName), "valid: " + okName);
                for (Object bad : invalid) ok(!FocusPolicy.isPackageName((String) bad), "invalid: " + quote((String) bad));
                ok(!FocusPolicy.isPackageName(null), "null is not a name");
            }
        });
        test("protected apps: never blockable — the static list, this app's own package, and what the phone reports", new Body() {
            @Override
            public void run() {
                Set<String> uniq = new HashSet<String>(Arrays.asList(FocusPolicy.PROTECTED));
                eq(FocusPolicy.PROTECTED.length, uniq.size(), "no repeats in the protected list");
                for (String p : FocusPolicy.PROTECTED) ok(FocusPolicy.isPackageName(p), "well formed: " + p);
                String distracting = "(?i).*(facebook|instagram|tiktok|musically|snapchat|twitter|youtube|netflix|whatsapp|messenger|telegram|spotify|game|supercell|pubg|roblox).*";
                for (String p : FocusPolicy.PROTECTED) ok(!p.matches(distracting), "the protected list is not a list of distracting apps: " + p);
                for (String p : new String[] {"com.techverse.exam", "com.android.settings", "com.android.systemui", "android", "com.android.phone", "com.android.dialer",
                    "com.android.emergency", "com.google.android.dialer", "com.google.android.inputmethod.latin", "com.google.android.apps.nexuslauncher",
                    "com.android.permissioncontroller", "com.google.android.gms"})
                    ok(FocusPolicy.isProtected(p, "x.y", null), p);
                ok(!FocusPolicy.isProtected("com.facebook.katana", "x.y", null), "facebook is blockable");
                ok(FocusPolicy.isProtected("x.y", "x.y", null), "own package (whatever APP_ID is)");
                ok(FocusPolicy.isProtected("my.launcher", "x.y", Collections.singleton("my.launcher")), "reported by the phone");
                ok(FocusPolicy.isProtected(null, "x.y", null), "no package name → treated as protected");
            }
        });
        test("overlay windows (shade, keyboards, system dialogs) never count as 'the app in front'", new Body() {
            @Override
            public void run() {
                ok(FocusPolicy.isOverlay("com.android.systemui", null), "systemui");
                ok(FocusPolicy.isOverlay("android", null), "android");
                ok(FocusPolicy.isOverlay("com.google.android.inputmethod.latin", null), "gboard");
                ok(FocusPolicy.isOverlay("my.keyboard", Collections.singleton("my.keyboard")), "an enabled keyboard");
                ok(!FocusPolicy.isOverlay("com.facebook.katana", Collections.singleton("my.keyboard")), "facebook is a real app");
                ok(!FocusPolicy.isOverlay(null, null), "null");
            }
        });
        test("blocking needs all of: Focus active, app chosen, app not protected", new Body() {
            @Override
            public void run() {
                FocusPolicy.Snapshot s = SnapshotCodec.parse(plan(true, "\"com.fb\",\"com.android.settings\",\"my.own\"", rule("1", "2026-12-07", 1140, 1230, "")));
                long day = Civil.parseYmd("2026-12-07");
                FocusPolicy.Decision on = FocusPolicy.evaluate(s, day, 1150 * 60);
                FocusPolicy.Decision off = FocusPolicy.evaluate(s, day, 1239 * 60);
                ok(on.active && !off.active, "sanity");
                ok(FocusPolicy.shouldBlock(s, on, "com.fb", "my.own", null), "chosen + active");
                ok(!FocusPolicy.shouldBlock(s, off, "com.fb", "my.own", null), "not active");
                ok(!FocusPolicy.shouldBlock(s, on, "com.other", "my.own", null), "not chosen");
                ok(!FocusPolicy.shouldBlock(s, on, "com.android.settings", "my.own", null), "protected, even if it was somehow stored");
                ok(!FocusPolicy.shouldBlock(s, on, "my.own", "my.own", null), "this app itself");
                ok(!FocusPolicy.shouldBlock(s, on, null, "my.own", null), "no package");
                ok(!FocusPolicy.shouldBlock(FocusPolicy.Snapshot.EMPTY, on, "com.fb", "my.own", null), "empty plan");
            }
        });
        test("the sleep between two looks at the clock: until the next change, never past 15 minutes, never a busy loop", new Body() {
            @Override
            public void run() {
                eq(FocusPolicy.MAX_SLEEP_MS, FocusPolicy.wakeDelayMillis(-1, 0), "nothing planned");
                eq(FocusPolicy.MAX_SLEEP_MS, FocusPolicy.wakeDelayMillis(86400, 0), "far away");
                eq(1050L, FocusPolicy.wakeDelayMillis(1, 0), "1 s away");
                eq(550L, FocusPolicy.wakeDelayMillis(1, 500), "1 s away, half a second already gone");
                eq(51L, FocusPolicy.wakeDelayMillis(1, 999), "just before the next second: a short wait, never zero");
                eq(60_050L, FocusPolicy.wakeDelayMillis(60, 0), "a minute away");
                for (long s = 0; s < 4000; s += 37) for (long ms = 0; ms < 1000; ms += 111) {
                    long w = FocusPolicy.wakeDelayMillis(s, ms);
                    ok(w >= 50 && w <= FocusPolicy.MAX_SLEEP_MS, "bounds for " + s + "/" + ms);
                    if (s > 0 && w < FocusPolicy.MAX_SLEEP_MS) ok(w >= s * 1000 - ms, "never wakes before the change: " + s + "/" + ms);
                }
            }
        });
        test("text on the block screen: times and 'time left'", new Body() {
            @Override
            public void run() {
                eq("12:00 AM", FocusPolicy.formatTime(0), "midnight");
                eq("12:05 AM", FocusPolicy.formatTime(5), "");
                eq("11:59 AM", FocusPolicy.formatTime(719), "");
                eq("12:00 PM", FocusPolicy.formatTime(720), "noon");
                eq("07:30 PM", FocusPolicy.formatTime(1170), "");
                eq("08:30 PM", FocusPolicy.formatTime(1230), "");
                eq("11:59 PM", FocusPolicy.formatTime(1439), "");
                eq("less than a minute left", FocusPolicy.formatLeft(0), "");
                eq("less than a minute left", FocusPolicy.formatLeft(59), "");
                eq("1 min left", FocusPolicy.formatLeft(60), "");
                eq("2 min left", FocusPolicy.formatLeft(61), "rounds up");
                eq("59 min left", FocusPolicy.formatLeft(59 * 60), "");
                eq("1 h left", FocusPolicy.formatLeft(3600), "");
                eq("1 h 5 min left", FocusPolicy.formatLeft(3900), "");
                eq("1 h 1 min left", FocusPolicy.formatLeft(3601), "rounds up");
            }
        });
    }

    // ---------------------------------------------------------------------------------------------------------- minute-by-minute simulation
    /** A study session, as the test's own (java.time based) model — it shares no code with Civil / FocusPolicy. */
    static final class Sim {
        String id;
        String label;
        LocalDate date;
        int start;
        int end;
        Set<DayOfWeek> days = new HashSet<DayOfWeek>();
        LocalDate until;
        Set<LocalDate> skip = new HashSet<LocalDate>();
        Set<LocalDate> done = new HashSet<LocalDate>();

        boolean eligible(LocalDate d) {
            if (d.isBefore(date) || skip.contains(d) || done.contains(d)) return false;
            if (days.isEmpty()) return d.equals(date);
            if (until != null && d.isAfter(until)) return false;
            return days.contains(d.getDayOfWeek());
        }

        boolean runningAt(LocalDate d, int sec) {
            return eligible(d) && start * 60 <= sec && sec < end * 60;
        }

        String toJson() {
            StringBuilder b = new StringBuilder("{\"id\":" + quote(id) + ",\"label\":" + quote(label) + ",\"date\":\"" + date + "\",\"start\":" + start + ",\"end\":" + end + ",\"days\":[");
            boolean first = true;
            for (DayOfWeek w : days) {
                if (!first) b.append(',');
                first = false;
                b.append(w.getValue() % 7);
            }
            b.append("],\"until\":").append(until == null ? "null" : "\"" + until + "\"").append(",\"skip\":").append(dates(skip)).append(",\"done\":").append(dates(done)).append('}');
            return b.toString();
        }

        static String dates(Set<LocalDate> s) {
            StringBuilder b = new StringBuilder("[");
            boolean first = true;
            for (LocalDate d : s) {
                if (!first) b.append(',');
                first = false;
                b.append('"').append(d).append('"');
            }
            return b.append(']').toString();
        }
    }

    static Set<String> runningSet(List<Sim> rules, LocalDate day, int sec) {
        Set<String> out = new HashSet<String>();
        for (Sim r : rules) if (r.runningAt(day, sec)) out.add(r.id);
        return out;
    }

    // ---------------------------------------------------------------------------------------------------------- ForegroundTracker
    /** Which app is in front, from "an activity came to the front" records that may repeat, overlap or arrive late. */
    static void testTracker() {
        test("tracker: the app that came to the front last is in front; the same app again is no change", new Body() {
            @Override
            public void run() {
                ForegroundTracker t = new ForegroundTracker();
                eq(null, t.current(), "nothing is known at first");
                ok(t.onResumed("com.a", 100, false), "first app: a change");
                eq("com.a", t.current(), "a is in front");
                ok(!t.onResumed("com.a", 150, false), "the same app again: no change");
                ok(t.onResumed("com.b", 200, false), "another app: a change");
                eq("com.b", t.current(), "b is in front");
                ok(t.onResumed("com.a", 300, false), "back to the first app: a change");
                eq("com.a", t.current(), "a is in front again");
            }
        });

        test("tracker: windows that float above apps (notification shade, keyboard, system dialog) never become the app in front", new Body() {
            @Override
            public void run() {
                ForegroundTracker t = new ForegroundTracker();
                t.onResumed("com.a", 100, false);
                ok(!t.onResumed("com.android.systemui", 200, true), "the shade is not a change");
                ok(!t.onResumed("com.keyboard", 250, true), "a keyboard is not a change");
                eq("com.a", t.current(), "the app behind them is still in front");
                ok(t.onResumed("com.b", 300, false), "a real app after them is a change");
            }
        });

        test("tracker: a missing or empty package name is ignored", new Body() {
            @Override
            public void run() {
                ForegroundTracker t = new ForegroundTracker();
                ok(!t.onResumed(null, 100, false), "null");
                ok(!t.onResumed("", 100, false), "empty");
                eq(null, t.current(), "still nothing known");
                t.onResumed("com.a", 200, false);
                ok(!t.onResumed(null, 300, false), "null after a real app");
                eq("com.a", t.current(), "the real app stays");
            }
        });

        test("tracker: a record seen twice (overlapping windows) or arriving late changes nothing", new Body() {
            @Override
            public void run() {
                ForegroundTracker t = new ForegroundTracker();
                t.onResumed("com.a", 100, false);
                t.onResumed("com.b", 200, false);
                t.onResumed("com.a", 300, false);
                // the next question starts a little earlier and returns b@200 and a@300 again
                ok(!t.onResumed("com.b", 200, false), "an older record read again must not put b back in front");
                ok(!t.onResumed("com.a", 300, false), "the newest record read again: no change");
                eq("com.a", t.current(), "a is still in front");
                // a stale record that was written late
                ok(!t.onResumed("com.c", 250, false), "a record older than the answer is ignored");
                eq("com.a", t.current(), "a is still in front");
            }
        });

        test("tracker: records at the same millisecond — the later one wins", new Body() {
            @Override
            public void run() {
                ForegroundTracker t = new ForegroundTracker();
                t.onResumed("com.a", 100, false);
                ok(t.onResumed("com.b", 100, false), "b came to the front in the same millisecond, after a");
                eq("com.b", t.current(), "b is in front");
            }
        });

        test("tracker: reset forgets everything, including the time of the last record", new Body() {
            @Override
            public void run() {
                ForegroundTracker t = new ForegroundTracker();
                t.onResumed("com.a", 5000, false);
                t.reset();
                eq(null, t.current(), "nothing known after a reset");
                ok(t.onResumed("com.b", 10, false), "after a reset even an old time counts (the phone's clock was set back)");
                eq("com.b", t.current(), "b is in front");
            }
        });

        test("tracker: random records, delivered in order with overlaps or in any order, always end on the newest real app", new Body() {
            @Override
            public void run() {
                Random r = new Random(20261212);
                for (int round = 0; round < 2000; round++) {
                    int n = 1 + r.nextInt(14);
                    String[] pkg = new String[n];
                    boolean[] floating = new boolean[n];
                    long[] time = new long[n];
                    long at = 1000;
                    for (int i = 0; i < n; i++) {
                        at += 1 + r.nextInt(500);
                        time[i] = at;
                        pkg[i] = "com.p" + r.nextInt(4);
                        floating[i] = r.nextInt(5) == 0;
                    }
                    String expected = null;
                    for (int i = n - 1; i >= 0 && expected == null; i--) if (!floating[i]) expected = pkg[i];

                    // like the service: windows that each start a little before the previous one ended
                    ForegroundTracker overlapped = new ForegroundTracker();
                    int from = 0;
                    while (from < n) {
                        int upTo = Math.min(n, from + 1 + r.nextInt(3));
                        for (int i = Math.max(0, from - r.nextInt(4)); i < upTo; i++) overlapped.onResumed(pkg[i], time[i], floating[i]);
                        from = upTo;
                    }
                    eq(expected, overlapped.current(), "round " + round + " (overlapping windows)");

                    // records handed over in any order (distinct times): only the newest real app counts
                    List<Integer> order = new ArrayList<Integer>();
                    for (int i = 0; i < n; i++) order.add(i);
                    Collections.shuffle(order, r);
                    ForegroundTracker shuffled = new ForegroundTracker();
                    for (int i : order) shuffled.onResumed(pkg[i], time[i], floating[i]);
                    eq(expected, shuffled.current(), "round " + round + " (any order)");
                }
            }
        });
    }

    static void testAgainstSimulation() {
        test("3000 random plans: the rule equals a slow minute-by-minute simulation (active, subject, end of the run, count, next change)", new Body() {
            @Override
            public void run() {
                Random rnd = new Random(20261207L);
                LocalDate base = LocalDate.of(2026, 12, 7);
                int armedCases = 0, activeCases = 0, chainCases = 0, noChangeCases = 0;
                for (int n = 0; n < 3000; n++) {
                    List<Sim> rules = new ArrayList<Sim>();
                    int count = 1 + rnd.nextInt(6);
                    Sim prev = null;
                    for (int i = 0; i < count; i++) {
                        Sim r = new Sim();
                        r.id = "s" + rnd.nextInt(100) + "_" + i;
                        r.label = "Subject " + rnd.nextInt(5);
                        r.date = base.plusDays(rnd.nextInt(10) - 3);
                        int len = new int[] {15, 30, 45, 60, 90, 120}[rnd.nextInt(6)];
                        if (prev != null && rnd.nextInt(2) == 0) {                                  // back-to-back or overlapping with the previous one
                            r.date = prev.date;
                            r.start = rnd.nextBoolean() ? prev.end : Math.max(0, prev.end - 15 * rnd.nextInt(3));
                        } else {
                            r.start = rnd.nextInt(24) * 60 + rnd.nextInt(4) * 15;
                        }
                        if (r.start > 1430) r.start = 1430;
                        r.end = Math.min(1439, r.start + len);
                        if (r.end <= r.start) r.start = r.end - 1;
                        if (rnd.nextInt(10) < 3) {
                            for (DayOfWeek w : DayOfWeek.values()) if (rnd.nextInt(7) < 2) r.days.add(w);
                            if (!r.days.isEmpty() && rnd.nextBoolean()) r.until = r.date.plusDays(rnd.nextInt(14));
                        }
                        for (int k = 0; k < 12; k++) {
                            LocalDate d = base.minusDays(2).plusDays(k);
                            if (rnd.nextInt(14) == 0) r.skip.add(d);
                            if (rnd.nextInt(14) == 0) r.done.add(d);
                        }
                        rules.add(r);
                        prev = r;
                    }
                    boolean armed = rnd.nextInt(10) != 0;
                    StringBuilder rj = new StringBuilder();
                    for (Sim r : rules) rj.append(rj.length() == 0 ? "" : ",").append(r.toJson());
                    FocusPolicy.Snapshot snap = SnapshotCodec.parse("{\"v\":1,\"enabled\":" + armed + ",\"blocked\":[\"com.a.b\"],\"rules\":[" + rj + "]}");

                    LocalDate today = base.plusDays(rnd.nextInt(9) - 1);
                    int nowSec;
                    int pick = rnd.nextInt(10);
                    if (pick < 3) {                                                                  // exactly at, just before, or just after a boundary
                        Sim r = rules.get(rnd.nextInt(rules.size()));
                        nowSec = (rnd.nextBoolean() ? r.start : r.end) * 60 + rnd.nextInt(3) - 1;
                        nowSec = Math.max(0, Math.min(86399, nowSec));
                    } else if (pick < 7) {                                                           // somewhere inside a session that really takes place that day
                        Sim r = rules.get(rnd.nextInt(rules.size()));
                        List<LocalDate> days = new ArrayList<LocalDate>();
                        for (int k = -1; k <= 7; k++) if (r.eligible(base.plusDays(k))) days.add(base.plusDays(k));
                        if (!days.isEmpty()) today = days.get(rnd.nextInt(days.size()));
                        nowSec = r.start * 60 + rnd.nextInt((r.end - r.start) * 60);
                    } else {
                        nowSec = rnd.nextInt(86400);
                    }
                    String where = "case " + n + " (" + today + " " + nowSec + "s, armed " + armed + "): " + rj;
                    FocusPolicy.Decision d = FocusPolicy.evaluate(snap, today.toEpochDay(), nowSec);

                    if (!armed) {
                        ok(!d.active && d.nextChangeSec == -1 && d.activeCount == 0 && d.label == null && d.endsAtMin == -1, "not armed → nothing: " + where);
                        continue;
                    }
                    armedCases++;
                    Set<String> now = runningSet(rules, today, nowSec);
                    eq(!now.isEmpty(), d.active, "active / " + where);
                    eq(now.size(), d.activeCount, "activeCount / " + where);

                    long next = -1;                                                                   // first minute boundary after now at which the running set changes
                    int firstBoundary = (nowSec / 60 + 1) * 60;
                    for (int t = firstBoundary; t < 9 * 86400; t += 60) {
                        LocalDate day = today.plusDays(t / 86400);
                        if (!runningSet(rules, day, t % 86400).equals(now)) {
                            next = t - nowSec;
                            break;
                        }
                    }
                    eq(next, d.nextChangeSec, "nextChangeSec / " + where);
                    if (next == -1) noChangeCases++;

                    if (!now.isEmpty()) {
                        activeCases++;
                        List<Sim> run = new ArrayList<Sim>();
                        for (Sim r : rules) if (now.contains(r.id)) run.add(r);
                        Collections.sort(run, (a, b) -> a.end != b.end ? Integer.compare(a.end, b.end) : a.start != b.start ? Integer.compare(b.start, a.start) : a.id.compareTo(b.id));
                        eq(run.get(0).label, d.label, "subject / " + where);
                        int m = nowSec / 60;
                        while (m < 1440 && runningSet(rules, today, m * 60).size() > 0) m++;
                        eq(m, d.endsAtMin, "end of the unbroken run / " + where);
                        int maxEnd = 0;
                        for (Sim r : run) maxEnd = Math.max(maxEnd, r.end);
                        if (m > maxEnd) chainCases++;
                    } else {
                        ok(d.label == null && d.endsAtMin == -1, "idle → no subject, no end: " + where);
                    }
                }
                ok(armedCases > 2500 && activeCases > 400 && chainCases > 20 && noChangeCases > 5,
                    "the random plans are varied enough: armed " + armedCases + ", active " + activeCases + ", chained " + chainCases + ", nothing-planned " + noChangeCases);
            }
        });
    }

    // ---------------------------------------------------------------------------------------------------------- daylight saving
    static void testDaylightSaving() {
        test("daylight saving: sessions follow the wall clock — a skipped hour has no session, a repeated hour runs twice", new Body() {
            @Override
            public void run() {
                ZoneId ny = ZoneId.of("America/New_York");
                TimeZone tz = TimeZone.getTimeZone(ny);
                // 2026-03-08: clocks jump from 02:00 to 03:00. A session at 02:15–02:45 never runs; one at 03:00–04:00 runs for a full hour.
                FocusPolicy.Snapshot spring = SnapshotCodec.parse(plan(true, "\"com.a.b\"",
                    rule("skipped", "2026-03-08", 2 * 60 + 15, 2 * 60 + 45, ""), rule("after", "2026-03-08", 3 * 60, 4 * 60, "")));
                long start = LocalDate.of(2026, 3, 8).atStartOfDay(ny).toInstant().getEpochSecond();
                int skippedSeconds = 0, afterSeconds = 0;
                for (long t = start; t < start + 23 * 3600; t++) {
                    Civil.Moment m = Civil.moment(tz, t * 1000);
                    FocusPolicy.Decision d = FocusPolicy.evaluate(spring, m.day, m.sec);
                    if (d.active && "Maths".equals(d.label) && d.endsAtMin == 2 * 60 + 45) skippedSeconds++;
                    if (d.active && d.endsAtMin == 4 * 60) afterSeconds++;
                }
                eq(0, skippedSeconds, "the session inside the skipped hour never runs");
                eq(3600, afterSeconds, "the 03:00 session runs for exactly an hour");

                // 2026-11-01: clocks go back from 02:00 to 01:00, so 01:00–02:00 happens twice (a 25-hour day). A 01:00–02:00 session runs 2 hours in real time.
                FocusPolicy.Snapshot fall = SnapshotCodec.parse(plan(true, "\"com.a.b\"", rule("twice", "2026-11-01", 60, 120, "")));
                long fallStart = LocalDate.of(2026, 11, 1).atStartOfDay(ny).toInstant().getEpochSecond();
                int active = 0;
                for (long t = fallStart; t < fallStart + 25 * 3600; t++) {
                    Civil.Moment m = Civil.moment(tz, t * 1000);
                    if (FocusPolicy.evaluate(fall, m.day, m.sec).active) active++;
                }
                eq(7200, active, "the repeated hour counts twice (wall-clock rule)");
            }
        });
    }
}
