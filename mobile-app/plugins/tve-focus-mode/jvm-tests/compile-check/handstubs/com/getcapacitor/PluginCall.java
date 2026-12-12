package com.getcapacitor;
import androidx.annotation.Nullable;
/** The public methods of the real PluginCall (Capacitor 7) that plugins use; signatures copied from PluginCall.java. */
public class PluginCall {
    public void resolve(JSObject data) {}
    public void resolve() {}
    public void reject(String msg, String code, Exception ex, JSObject data) {}
    public void reject(String msg, Exception ex, JSObject data) {}
    public void reject(String msg, String code, JSObject data) {}
    public void reject(String msg, String code, Exception ex) {}
    public void reject(String msg, JSObject data) {}
    public void reject(String msg, Exception ex) {}
    public void reject(String msg, String code) {}
    public void reject(String msg) {}
    public void unimplemented() {}
    public void unavailable() {}
    public JSObject getData() { return null; }
    public String getString(String name) { return null; }
    public String getString(String name, @Nullable String defaultValue) { return null; }
    public Integer getInt(String name) { return null; }
    public Boolean getBoolean(String name) { return null; }
    public JSObject getObject(String name) { return null; }
    public JSArray getArray(String name) { return null; }
    public boolean hasOption(String name) { return false; }
}
