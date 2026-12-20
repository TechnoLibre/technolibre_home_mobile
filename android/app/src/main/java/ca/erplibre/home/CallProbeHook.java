package ca.erplibre.home;

import android.content.Context;
import android.content.Intent;
import android.util.Log;
import android.webkit.WebView;

import com.getcapacitor.Plugin;

/**
 * What MainActivity hands the phase 0 call probe. The probe lives in
 * src/callspike/, compiled only by a `-PcallSpike` build, which also sets
 * BuildConfig.CALL_SPIKE; load() then builds its implementation by name.
 * Any other build has neither the implementation nor a reference to it,
 * and load() returns null.
 */
public interface CallProbeHook {

    /** The implementing class, in src/callspike/java. */
    String IMPLEMENTATION = "ca.erplibre.home.spike.CallProbe";

    /** The probe's Capacitor plugin, registered with the app's others. */
    Class<? extends Plugin> plugin();

    /** Each launch intent: from onCreate (created true), then from onNewIntent. */
    void onIntent(Context context, Intent intent, boolean created);

    /** The activity entered (true) or left picture-in-picture. */
    void onPipModeChanged(boolean active);

    /** After the activity's onPause: may pause the WebView, which Capacitor never does. */
    void onPause(WebView webView);

    /** After the activity's onResume: resumes the WebView onPause paused. */
    void onResume(WebView webView);

    /** The probe of a -PcallSpike build; null in any other build, or when it cannot be built. */
    static CallProbeHook load() {
        if (!BuildConfig.CALL_SPIKE) return null;
        try {
            return (CallProbeHook) Class.forName(IMPLEMENTATION).getDeclaredConstructor().newInstance();
        } catch (ReflectiveOperationException | ClassCastException e) {
            Log.w("MainActivity", "call probe not available: " + e);
            return null;
        }
    }
}
