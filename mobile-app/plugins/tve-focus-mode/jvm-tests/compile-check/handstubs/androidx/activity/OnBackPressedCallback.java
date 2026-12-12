package androidx.activity;
/** Shape of androidx.activity.OnBackPressedCallback (activity 1.8): abstract class, enabled flag, handleOnBackPressed(). */
public abstract class OnBackPressedCallback {
    public OnBackPressedCallback(boolean enabled) {}
    public abstract void handleOnBackPressed();
    public final void setEnabled(boolean enabled) {}
    public final boolean isEnabled() { return true; }
    public final void remove() {}
}
