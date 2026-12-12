package com.techverse.focusmode;

/**
 * Calendar arithmetic with whole days and minutes only — no time zones, no 24-hour days, no java.time (which needs a newer Android).
 * It is the same algorithm as src/core/study/dates.ts, so "07:00 PM on 7 December" means the same thing in the app and in the blocker,
 * wherever the phone is and on a daylight-saving day too. Dates are days since 1970-01-01 (negative before).
 */
final class Civil {
    /** Returned by {@link #parseYmd(String)} for anything that is not a real date. */
    static final long NONE = Long.MIN_VALUE;

    private Civil() {}

    static boolean isLeap(int y) {
        return (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    }

    static int daysInMonth(int y, int m) {
        switch (m) {
            case 2: return isLeap(y) ? 29 : 28;
            case 4: case 6: case 9: case 11: return 30;
            default: return 31;
        }
    }

    /** "YYYY-MM-DD", a real calendar date from 1970-01-01 to 2199-12-31 → days since 1970-01-01; anything else → {@link #NONE}. */
    static long parseYmd(String s) {
        if (s == null || s.length() != 10 || s.charAt(4) != '-' || s.charAt(7) != '-') return NONE;
        int y = digits(s, 0, 4), m = digits(s, 5, 2), d = digits(s, 8, 2);
        if (y < 1970 || y > 2199 || m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return NONE;
        return toEpochDay(y, m, d);
    }

    private static int digits(String s, int from, int count) {
        int v = 0;
        for (int i = from; i < from + count; i++) {
            char c = s.charAt(i);
            if (c < '0' || c > '9') return -1;
            v = v * 10 + (c - '0');
        }
        return v;
    }

    /** Proleptic Gregorian, integer arithmetic only (Howard Hinnant's civil-days algorithm). {@code month} is 1–12. */
    static long toEpochDay(int year, int month, int day) {
        long y = year - (month <= 2 ? 1 : 0);
        long era = floorDiv(y, 400L);
        long yoe = y - era * 400;
        long doy = (153L * (month + (month > 2 ? -3 : 9)) + 2) / 5 + day - 1;
        long doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        return era * 146097 + doe - 719468;
    }

    /** Division rounding towards minus infinity. (Math.floorDiv only exists from Android 7; the app supports Android 6.) */
    private static long floorDiv(long a, long b) {
        long q = a / b;
        return (a % b != 0 && ((a < 0) != (b < 0))) ? q - 1 : q;
    }

    /** 0 = Sunday … 6 = Saturday. 1970-01-01 was a Thursday. */
    static int weekday(long epochDay) {
        return (int) (((epochDay + 4) % 7 + 7) % 7);
    }

    /** What the phone's wall clock shows: the local calendar day and the seconds since local midnight. */
    static final class Moment {
        final long day;
        final int sec;

        Moment(long day, int sec) {
            this.day = day;
            this.sec = sec;
        }
    }

    /**
     * The wall-clock reading of {@code zone} at {@code epochMillis}. Always the Gregorian calendar — a phone set to Thai or Japanese-era
     * calendars must still mean the same day as the app (Locale.US pins that down).
     */
    static Moment moment(java.util.TimeZone zone, long epochMillis) {
        java.util.Calendar c = java.util.Calendar.getInstance(zone, java.util.Locale.US);
        c.setTimeInMillis(epochMillis);
        long day = toEpochDay(c.get(java.util.Calendar.YEAR), c.get(java.util.Calendar.MONTH) + 1, c.get(java.util.Calendar.DAY_OF_MONTH));
        int sec = c.get(java.util.Calendar.HOUR_OF_DAY) * 3600 + c.get(java.util.Calendar.MINUTE) * 60 + c.get(java.util.Calendar.SECOND);
        return new Moment(day, sec);
    }

    /** Back to "YYYY-MM-DD" (used by tests and logs). */
    static String format(long epochDay) {
        long z = epochDay + 719468;
        long era = floorDiv(z, 146097L);
        long doe = z - era * 146097;
        long yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
        long doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        long mp = (5 * doy + 2) / 153;
        long d = doy - (153 * mp + 2) / 5 + 1;
        long m = mp + (mp < 10 ? 3 : -9);
        long y = yoe + era * 400 + (m <= 2 ? 1 : 0);
        return String.format(java.util.Locale.US, "%04d-%02d-%02d", y, m, d);
    }
}
