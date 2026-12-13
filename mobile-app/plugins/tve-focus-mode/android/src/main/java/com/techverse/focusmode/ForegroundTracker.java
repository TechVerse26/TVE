package com.techverse.focusmode;

/**
 * Remembers which app is in front, from the "an activity came to the front" records that Android's usage log keeps. Plain Java (no Android
 * classes), so it is tested on a normal JVM together with the other rules (plugins/tve-focus-mode/jvm-tests).
 *
 * Only "came to the front" is used. A record that an app went to the background is ignored on purpose: whatever comes to the front next
 * replaces the answer, and a dialog or the lock screen that merely pauses an app must not look like "the app left" (that would uncover the
 * app behind the dialog). Records are applied by their time, so the same record seen twice — the polling windows overlap on purpose — or an
 * older record that arrives late changes nothing.
 */
final class ForegroundTracker {
    private String current;
    private long currentAt = Long.MIN_VALUE;

    /**
     * An app's activity came to the front.
     *
     * @param pkg      the app's package name
     * @param timeMs   when it happened (milliseconds since 1970, the clock of Android's usage log)
     * @param floating true for windows that sit on top of the real app (notification shade, keyboards, system dialogs): they are never "the
     *                 app in front"
     * @return true when the app in front is now a different one
     */
    boolean onResumed(String pkg, long timeMs, boolean floating) {
        if (pkg == null || pkg.isEmpty() || floating || timeMs < currentAt) return false;
        boolean changed = !pkg.equals(current);
        current = pkg;
        currentAt = timeMs;
        return changed;
    }

    /** The app that came to the front most recently, or null when nothing is known yet. */
    String current() {
        return current;
    }

    /** Forgets everything (the service starts over). */
    void reset() {
        current = null;
        currentAt = Long.MIN_VALUE;
    }
}
