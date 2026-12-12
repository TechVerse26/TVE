package com.techverse.focusmode;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Reads the plan the app hands over (FocusSnapshot in src/core/focus/schedule.ts) into {@link FocusPolicy.Snapshot}.
 * Careful by design: a text that is not a plan returns null (and the previous plan stays); a single damaged rule is skipped, so one bad
 * entry can never take the others down — and a damaged rule can only ever mean "blocks nothing", never "blocks more".
 */
final class SnapshotCodec {
    static final int FORMAT = 1;
    static final int MAX_CHARS = 2_000_000;
    static final int MAX_RULES = 1000;
    static final int MAX_APPS = 300;
    static final int MAX_MARKS = 2000;

    private SnapshotCodec() {}

    /** @return the plan, or null when the text is not a usable plan. */
    static FocusPolicy.Snapshot parse(String json) {
        if (json == null || json.length() > MAX_CHARS) return null;
        Object root;
        try {
            root = MiniJson.parse(json);
        } catch (IllegalArgumentException e) {
            return null;
        }
        if (!(root instanceof Map)) return null;
        Map<?, ?> m = (Map<?, ?>) root;
        Object v = m.get("v");
        if (!(v instanceof Long) || ((Long) v).longValue() != FORMAT) return null;
        Object enabled = m.get("enabled");
        if (!(enabled instanceof Boolean)) return null;
        if (!((Boolean) enabled).booleanValue()) return FocusPolicy.Snapshot.EMPTY;

        Set<String> blocked = new LinkedHashSet<String>();
        Object apps = m.get("blocked");
        if (apps instanceof List) {
            for (Object o : (List<?>) apps) {
                if (blocked.size() >= MAX_APPS) break;
                if (o instanceof String && FocusPolicy.isPackageName((String) o)) blocked.add((String) o);
            }
        }
        List<FocusPolicy.Rule> rules = new ArrayList<FocusPolicy.Rule>();
        Object list = m.get("rules");
        if (list instanceof List) {
            for (Object o : (List<?>) list) {
                if (rules.size() >= MAX_RULES) break;
                FocusPolicy.Rule r = rule(o);
                if (r != null) rules.add(r);
            }
        }
        return new FocusPolicy.Snapshot(true, blocked, rules);
    }

    private static FocusPolicy.Rule rule(Object o) {
        if (!(o instanceof Map)) return null;
        Map<?, ?> m = (Map<?, ?>) o;
        Object id = m.get("id");
        if (!(id instanceof String) || ((String) id).isEmpty() || ((String) id).length() > 64) return null;
        long date = date(m.get("date"));
        if (date == Civil.NONE) return null;
        int start = minute(m.get("start")), end = minute(m.get("end"));
        if (start < 0 || end < 0 || end <= start || start > 1438 || end < 1) return null;

        int days = 0;
        Object dayList = m.get("days");
        if (dayList != null) {
            if (!(dayList instanceof List)) return null;
            for (Object d : (List<?>) dayList) {
                if (!(d instanceof Long) || ((Long) d).longValue() < 0 || ((Long) d).longValue() > 6) return null;
                days |= 1 << ((Long) d).intValue();
            }
        }
        long until = Long.MAX_VALUE;
        Object u = m.get("until");
        if (u != null) {
            until = date(u);
            if (until == Civil.NONE || until < date) return null;           // a damaged end date must not turn into "repeats forever"
            if (days == 0) until = Long.MAX_VALUE;                          // a one-time session has no end date
        }
        long[] skip = dates(m.get("skip")), done = dates(m.get("done"));
        if (skip == null || done == null) return null;

        String label = m.get("label") instanceof String ? clean((String) m.get("label")) : "";
        return new FocusPolicy.Rule((String) id, label, date, start, end, days, until, skip, done);
    }

    private static String clean(String s) {
        String t = s.replaceAll("\\s+", " ").trim();
        return t.length() > 60 ? t.substring(0, 60) : t;
    }

    private static long date(Object v) {
        return v instanceof String ? Civil.parseYmd((String) v) : Civil.NONE;
    }

    private static int minute(Object v) {
        if (!(v instanceof Long)) return -1;
        long n = ((Long) v).longValue();
        return n >= 0 && n <= 1439 ? (int) n : -1;
    }

    /** A list of dates; null when the field is not a list. Entries that are not real dates are left out. */
    private static long[] dates(Object v) {
        if (v == null) return new long[0];
        if (!(v instanceof List)) return null;
        List<?> list = (List<?>) v;
        long[] tmp = new long[Math.min(list.size(), MAX_MARKS)];
        int n = 0;
        for (Object o : list) {
            if (n >= tmp.length) break;
            long d = date(o);
            if (d != Civil.NONE) tmp[n++] = d;
        }
        return java.util.Arrays.copyOf(tmp, n);
    }
}
