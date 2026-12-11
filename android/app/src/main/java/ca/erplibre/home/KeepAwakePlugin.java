package ca.erplibre.home;

import android.app.Activity;
import android.view.WindowManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Toggles FLAG_KEEP_SCREEN_ON on the main activity's window. While
 * enabled, Android leaves the screen on indefinitely (and by extension
 * the USB host stack at full power), which is what users want when the
 * phone drives a connected Stream Deck and they don't want it to dim
 * the LCDs whenever the phone screen times out.
 *
 * setBrightness({ level }) sets the window's screenBrightness: level
 * clamped to [0, 1], or BRIGHTNESS_OVERRIDE_NONE for null, which gives the
 * screen back the system brightness. It applies to this window only, so
 * leaving the app also leaves the brightness to the system.
 *
 * Window changes run through getActivity().runOnUiThread(): WindowManager
 * rejects updates from other threads, whatever thread Capacitor delivers
 * the call on.
 */
@CapacitorPlugin(name = "KeepAwakePlugin")
public class KeepAwakePlugin extends Plugin {

    private volatile boolean enabled = false;

    @PluginMethod
    public void setEnabled(PluginCall call) {
        Boolean want = call.getBoolean("enabled");
        if (want == null) {
            call.reject("missing_enabled");
            return;
        }
        applyFlag(want);
        JSObject ret = new JSObject();
        ret.put("enabled", enabled);
        call.resolve(ret);
    }

    @PluginMethod
    public void isEnabled(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("enabled", enabled);
        call.resolve(ret);
    }

    @PluginMethod
    public void setBrightness(PluginCall call) {
        if (!call.getData().has("level")) {
            call.reject("missing_level");
            return;
        }
        Double level = call.getDouble("level");
        float value = level == null
            ? WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
            : (float) Math.max(0d, Math.min(1d, level));
        Activity act = getActivity();
        if (act == null) {
            call.reject("no_activity");
            return;
        }
        act.runOnUiThread(() -> {
            WindowManager.LayoutParams attrs = act.getWindow().getAttributes();
            attrs.screenBrightness = value;
            act.getWindow().setAttributes(attrs);
            call.resolve();
        });
    }

    private void applyFlag(boolean want) {
        Activity act = getActivity();
        if (act == null) return;
        act.runOnUiThread(() -> {
            if (want) {
                act.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            } else {
                act.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
            enabled = want;
        });
    }
}
