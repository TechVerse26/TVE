package androidx.activity;
import androidx.lifecycle.LifecycleOwner;
/** Shape of androidx.activity.OnBackPressedDispatcher. */
public final class OnBackPressedDispatcher {
    public void addCallback(OnBackPressedCallback onBackPressedCallback) {}
    public void addCallback(LifecycleOwner owner, OnBackPressedCallback onBackPressedCallback) {}
}
