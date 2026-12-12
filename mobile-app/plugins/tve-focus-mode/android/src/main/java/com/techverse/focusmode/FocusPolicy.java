package com.techverse.focusmode;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * The rules of Focus Mode, with no Android in them: "is a study session running right now?", "which apps does that block?" and "which apps
 * can never be blocked?". Being plain Java it is tested on a normal JVM (plugins/tve-focus-mode/jvm-tests, run by tests/native-policy.test.ts)
 * against the same vectors as the TypeScript rule in src/core/focus/schedule.ts, so the app's screens and the blocker can't disagree.
 *
 * Study sessions arrive as repeat RULES (not as pre-computed instants) and are checked against the phone's own wall clock, so they stay
 * right after a restart, with the app closed, and after a time-zone or daylight-saving change.
 */
final class FocusPolicy {
    private FocusPolicy() {}

    /** How many days ahead the next start / end is looked for (weekly sessions repeat within a week). Same value as LOOKAHEAD_DAYS in schedule.ts. */
    static final int LOOKAHEAD_DAYS = 8;

    // ---------------------------------------------------------------------------------------------------------- apps that are never blocked
    // Same list as PROTECTED_PACKAGES in src/core/focus/apps.ts (tests/native-policy.test.ts compares the two). To this the phone adds, at
    // run time, its own package name, the installed home screens, the default dialer, Settings and the enabled keyboards.
    // PROTECTED-BEGIN
    static final String[] PROTECTED = {
        // this app
        "com.techverse.exam",
        // Android itself, Settings (so the permission can always be turned off), permission and install dialogs, Google Play services
        "android", "com.android.systemui", "com.android.settings",
        "com.android.permissioncontroller", "com.google.android.permissioncontroller",
        "com.android.packageinstaller", "com.google.android.packageinstaller", "com.samsung.android.packageinstaller",
        "com.google.android.setupwizard", "com.google.android.gms",
        // calls and emergency functions (several phone makers ship the dialer as "contacts")
        "com.android.phone", "com.android.server.telecom", "com.android.incallui", "com.android.dialer", "com.android.contacts",
        "com.google.android.dialer", "com.samsung.android.dialer", "com.samsung.android.incallui",
        "com.android.emergency", "com.google.android.apps.safetyhub",
        "com.android.cellbroadcastreceiver", "com.android.cellbroadcastservice", "com.google.android.cellbroadcastreceiver",
        // home screens
        "com.android.launcher", "com.android.launcher2", "com.android.launcher3", "com.google.android.apps.nexuslauncher",
        "com.sec.android.app.launcher", "com.miui.home", "com.huawei.android.launcher", "com.oppo.launcher", "com.bbk.launcher2",
        "net.oneplus.launcher", "com.asus.launcher", "com.transsion.hilauncher",
        // keyboards
        "com.google.android.inputmethod.latin", "com.android.inputmethod.latin", "com.samsung.android.honeyboard",
        "com.sec.android.inputmethod", "com.touchtype.swiftkey",
        // screen readers
        "com.google.android.marvin.talkback", "com.samsung.android.accessibility.talkback",
    };
    // PROTECTED-END

    private static final Set<String> PROTECTED_SET = new HashSet<String>(Arrays.asList(PROTECTED));

    /** Windows that float above whatever app is really in front (notification shade, volume panel, lock screen, system dialogs, keyboards). */
    private static final Set<String> OVERLAYS = new HashSet<String>(Arrays.asList(
        "com.android.systemui", "android", "com.google.android.inputmethod.latin", "com.android.inputmethod.latin",
        "com.samsung.android.honeyboard", "com.sec.android.inputmethod", "com.touchtype.swiftkey"));

    /** Never blockable: the static list, this app's own package, and whatever the phone reports as protected (home screens, keyboards, dialer …). */
    static boolean isProtected(String pkg, String ownPackage, Collection<String> dynamicProtected) {
        if (pkg == null) return true;
        if (pkg.equals(ownPackage) || PROTECTED_SET.contains(pkg)) return true;
        return dynamicProtected != null && dynamicProtected.contains(pkg);
    }

    /** True for windows that sit on top of the real foreground app, so they must not change which app is considered "in front". */
    static boolean isOverlay(String pkg, Collection<String> keyboards) {
        return pkg != null && (OVERLAYS.contains(pkg) || (keyboards != null && keyboards.contains(pkg)));
    }

    /** A valid Android package name: letters, digits, underscores and single dots; starts with a letter; at most 255 characters. Same rule as isPackageName() in apps.ts. */
    static boolean isPackageName(String s) {
        if (s == null || s.isEmpty() || s.length() > 255 || !isLetter(s.charAt(0))) return false;
        for (int i = 1; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '.') {
                if (i == s.length() - 1 || s.charAt(i - 1) == '.') return false;     // no trailing dot, no ".."
            } else if (!isLetter(c) && !(c >= '0' && c <= '9') && c != '_') {
                return false;
            }
        }
        return true;
    }

    private static boolean isLetter(char c) {
        return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
    }

    // ---------------------------------------------------------------------------------------------------------- the plan
    /** One study session as a repeat rule (see StudySession in src/core/study/types.ts). */
    static final class Rule {
        final String id;
        final String label;
        /** First possible day. */
        final long dateDay;
        /** Minutes since local midnight; always 0 <= start < end <= 1439. */
        final int start;
        final int end;
        /** Weekdays as a bit mask: bit 0 = Sunday … bit 6 = Saturday. 0 = happens once, on dateDay. */
        final int days;
        /** Last day of a weekly rule, or Long.MAX_VALUE for no end. */
        final long untilDay;
        final long[] skip;
        final long[] done;

        Rule(String id, String label, long dateDay, int start, int end, int days, long untilDay, long[] skip, long[] done) {
            this.id = id;
            this.label = label;
            this.dateDay = dateDay;
            this.start = start;
            this.end = end;
            this.days = days;
            this.untilDay = untilDay;
            this.skip = sorted(skip);
            this.done = sorted(done);
        }

        private static long[] sorted(long[] in) {
            long[] c = Arrays.copyOf(in, in.length);
            Arrays.sort(c);
            return c;
        }

        /** Same rule as occursOn() in planner.ts. */
        boolean occursOn(long day) {
            if (day < dateDay) return false;
            if (Arrays.binarySearch(skip, day) >= 0) return false;
            if (days == 0) return day == dateDay;
            if (untilDay != Long.MAX_VALUE && day > untilDay) return false;
            return (days & (1 << Civil.weekday(day))) != 0;
        }

        /** The day counts for Focus: the session happens, and was not marked completed. */
        boolean eligibleOn(long day) {
            return occursOn(day) && Arrays.binarySearch(done, day) < 0;
        }
    }

    /** What the app handed over: the apps to block, and the sessions. Not "enabled" (or no apps) = never blocks anything. */
    static final class Snapshot {
        static final Snapshot EMPTY = new Snapshot(false, Collections.<String>emptySet(), Collections.<Rule>emptyList());

        final boolean enabled;
        final Set<String> blocked;
        final List<Rule> rules;

        Snapshot(boolean enabled, Set<String> blocked, List<Rule> rules) {
            this.enabled = enabled;
            this.blocked = blocked;
            this.rules = rules;
        }

        boolean armed() {
            return enabled && !blocked.isEmpty();
        }
    }

    /** The answer to "is Focus active right now?". Same fields as FocusDecision in schedule.ts (−1 stands for null). */
    static final class Decision {
        final boolean active;
        /** The subject on the blocking screen; null when not active. */
        final String label;
        /** Minutes since midnight when the apps are released; −1 when not active. */
        final int endsAtMin;
        final int activeCount;
        /** Seconds until a session next starts or ends; −1 = nothing planned in the next 8 days (or not armed). */
        final long nextChangeSec;

        Decision(boolean active, String label, int endsAtMin, int activeCount, long nextChangeSec) {
            this.active = active;
            this.label = label;
            this.endsAtMin = endsAtMin;
            this.activeCount = activeCount;
            this.nextChangeSec = nextChangeSec;
        }

        /** Same on screen? (the countdown to the next change is not part of it) */
        boolean sameAs(Decision o) {
            return o != null && active == o.active && endsAtMin == o.endsAtMin && activeCount == o.activeCount
                && (label == null ? o.label == null : label.equals(o.label));
        }
    }

    static final Decision NOT_ACTIVE = new Decision(false, null, -1, 0, -1);

    /**
     * Focus is active when the snapshot is armed and at least one eligible session (not completed, not removed for that day) is running.
     * Sessions that overlap, or follow each other with no gap, keep Focus on without a break; the apps are released at the end of the run.
     * A session never crosses midnight, so only today's sessions matter for "active".
     *
     * @param today   today's date as days since 1970-01-01, on the phone's local calendar
     * @param nowSec  seconds since local midnight
     */
    static Decision evaluate(Snapshot s, long today, int nowSec) {
        if (s == null || !s.armed()) return NOT_ACTIVE;

        List<Rule> todays = new ArrayList<Rule>();
        List<Rule> running = new ArrayList<Rule>();
        for (Rule r : s.rules) {
            if (!r.eligibleOn(today)) continue;
            todays.add(r);
            if (r.start * 60 <= nowSec && nowSec < r.end * 60) running.add(r);
        }

        long next = -1;
        for (int d = 0; d <= LOOKAHEAD_DAYS; d++) {
            long day = today + d;
            for (Rule r : s.rules) {
                if (!r.eligibleOn(day)) continue;
                next = soonest(next, d * 86400L + r.start * 60L - nowSec);
                next = soonest(next, d * 86400L + r.end * 60L - nowSec);
            }
        }
        if (running.isEmpty()) return new Decision(false, null, -1, 0, next);

        Rule primary = running.get(0);
        int endsAt = primary.end;
        for (Rule r : running) {
            if (r.end > endsAt) endsAt = r.end;
            if (before(r, primary)) primary = r;
        }
        boolean grew = true;
        while (grew) {                                   // follow the chain: a session starting at or before the end extends it
            grew = false;
            for (Rule r : todays) {
                if (r.start <= endsAt && r.end > endsAt) {
                    endsAt = r.end;
                    grew = true;
                }
            }
        }
        return new Decision(true, primary.label, endsAt, running.size(), next);
    }

    private static long soonest(long best, long candidate) {
        return candidate > 0 && (best < 0 || candidate < best) ? candidate : best;
    }

    /** Which running session names the screen: the one that ends first; then the later start; then the smaller id. */
    private static boolean before(Rule a, Rule b) {
        if (a.end != b.end) return a.end < b.end;
        if (a.start != b.start) return a.start > b.start;
        return a.id.compareTo(b.id) < 0;
    }

    /** Cheap first check: Focus is active and the student chose this app. (Protection is checked after, because it needs the phone.) */
    static boolean isCandidate(Snapshot s, Decision d, String pkg) {
        return d.active && pkg != null && s.blocked.contains(pkg);
    }

    /** The blocker's answer for one foreground app. Same rule as shouldBlock() in schedule.ts. */
    static boolean shouldBlock(Snapshot s, Decision d, String pkg, String ownPackage, Collection<String> dynamicProtected) {
        return isCandidate(s, d, pkg) && !isProtected(pkg, ownPackage, dynamicProtected);
    }

    // ---------------------------------------------------------------------------------------------------------- timing and fingerprint
    /** The longest the blocker waits between two looks at the clock. */
    static final long MAX_SLEEP_MS = 15 * 60 * 1000L;

    /**
     * How long to wait before looking at the clock again: until the next session start or end (a moment after it, so the clock has surely
     * passed it), and never longer than {@link #MAX_SLEEP_MS} — so a clock change that no broadcast announced can't go unnoticed for long.
     *
     * @param nextChangeSec    seconds until the next start or end ({@link Decision#nextChangeSec}; −1 = nothing planned)
     * @param millisIntoSecond how much of the current second has already passed (0–999); the schedule is worked out in whole seconds
     */
    static long wakeDelayMillis(long nextChangeSec, long millisIntoSecond) {
        if (nextChangeSec < 0) return MAX_SLEEP_MS;
        long ms = nextChangeSec * 1000L - millisIntoSecond + 50L;
        return Math.max(50L, Math.min(MAX_SLEEP_MS, ms));
    }

    /**
     * 32-bit FNV-1a over the UTF-16 code units of {@code s}, as an unsigned number. The app computes the same fingerprint of the plan text it
     * sends (fnv1a() in src/core/focus/native.ts), so it can tell for certain which plan the blocker holds.
     */
    static long fingerprint(String s) {
        int h = 0x811c9dc5;
        for (int i = 0; i < s.length(); i++) {
            h ^= s.charAt(i);
            h *= 0x01000193;
        }
        return h & 0xffffffffL;
    }

    // ---------------------------------------------------------------------------------------------------------- text for the blocking screen
    /** 1170 → "07:30 PM" (same as fmtTime in dates.ts). */
    static String formatTime(int minutes) {
        int h24 = (minutes / 60) % 24;
        int m = minutes % 60;
        int h12 = h24 % 12 == 0 ? 12 : h24 % 12;
        return String.format(Locale.US, "%02d:%02d %s", h12, m, h24 < 12 ? "AM" : "PM");
    }

    /** "42 min left", "1 h 5 min left", "less than a minute left". */
    static String formatLeft(long seconds) {
        if (seconds < 60) return "less than a minute left";
        long min = (seconds + 59) / 60;
        if (min < 60) return min + " min left";
        long h = min / 60, m = min % 60;
        return m == 0 ? h + " h left" : h + " h " + m + " min left";
    }
}
