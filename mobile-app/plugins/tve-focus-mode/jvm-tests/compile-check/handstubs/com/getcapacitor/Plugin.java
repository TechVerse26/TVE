package com.getcapacitor;
import android.content.Context;
import androidx.appcompat.app.AppCompatActivity;
/** The members of the real Plugin (Capacitor 7) that plugins use; signatures copied from Plugin.java. */
public class Plugin {
    public Plugin() {}
    public void load() {}
    public Context getContext() { return null; }
    public AppCompatActivity getActivity() { return null; }
    protected void notifyListeners(String eventName, JSObject data, boolean retainUntilConsumed) {}
    protected void notifyListeners(String eventName, JSObject data) {}
    protected void handleOnStart() {}
    protected void handleOnResume() {}
    protected void handleOnPause() {}
    protected void handleOnStop() {}
    protected void handleOnDestroy() {}
}
