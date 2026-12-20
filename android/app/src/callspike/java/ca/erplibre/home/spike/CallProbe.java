package ca.erplibre.home.spike;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.util.Log;
import android.webkit.WebView;

import com.getcapacitor.Plugin;

import ca.erplibre.home.BuildConfig;
import ca.erplibre.home.CallProbeHook;

/**
 * The call probe's side of MainActivity (CallProbeHook), built by name.
 *
 * The probe runs only while its switch is on: Options › Call probe (bench),
 * stored here in SharedPreferences so that the launch intent, read before
 * the page loads, sees the same value as the page's boot. A launch
 * intent's spike_join extra is kept only by a debuggable build with the
 * switch on (CallProbeIntents); otherwise it is dropped with one
 * `join_ignored` line. Off, nothing else is logged and the page starts no
 * probe either.
 *
 * Developer mode, which hides the switch's row, is not read here: the page
 * keeps it in its secure storage, or a development build sets it. The page
 * turns this switch off instead, when the mode is turned off and at each
 * boot that finds it off, so a launch intent that follows is refused here.
 */
public class CallProbe implements CallProbeHook {

    private static final String PREFS = "call_probe";
    private static final String KEY_ENABLED = "enabled";

    /** True while onPause paused the WebView for the probe's switch, until onResume. */
    private boolean webViewPaused = false;

    /** Whether the probe's switch is on; off until the user turns it on. */
    public static boolean isOn(Context context) {
        return prefs(context).getBoolean(KEY_ENABLED, false);
    }

    /** Stores the probe's switch; the page's boot reads it at the next start. */
    public static void setOn(Context context, boolean on) {
        prefs(context).edit().putBoolean(KEY_ENABLED, on).apply();
    }

    /** One `[spike]` logcat line of the given kind; extra is "" or `,"field":value…`. */
    private static void log(String kind, String extra) {
        Log.i(SpikeConnectionService.TAG, "[spike] {\"kind\":\"" + kind + "\"" + extra
            + ",\"t\":" + System.currentTimeMillis() + "}");
    }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    @Override
    public Class<? extends Plugin> plugin() {
        return SpikeCallPlugin.class;
    }

    /**
     * Keeps the intent's spike_join extra for the page (SpikeCallPlugin.pendingJoin)
     * when CallProbeIntents accepts it: a debuggable build (BuildConfig.DEBUG)
     * with the switch on. Logs activity_create for the activity's creation
     * while the switch is on; a dropped spike_join logs `join_ignored` with
     * its reason. The extras come from any app (the activity is exported):
     * a read that throws counts as no extra.
     */
    @Override
    public void onIntent(Context context, Intent intent, boolean created) {
        boolean on = isOn(context);
        if (on && created) log("activity_create", "");
        String join;
        try {
            join = intent == null ? null : intent.getStringExtra("spike_join");
        } catch (RuntimeException e) {
            join = null;
        }
        if (join == null) return;
        String keep = CallProbeIntents.joinToKeep(BuildConfig.DEBUG, on, join);
        if (keep != null) {
            SpikeCallPlugin.takeJoin(keep);
        } else {
            log("join_ignored", ",\"reason\":\""
                + CallProbeIntents.ignoreReason(BuildConfig.DEBUG, on) + "\"");
        }
    }

    @Override
    public void onPipModeChanged(boolean active) {
        SpikeCallPlugin.pipModeChanged(active);
    }

    /**
     * Capacitor's KeepRunning defaults to true, so the activity's onPause
     * never pauses the WebView; the probe's switch (SpikeCallPlugin.pauseWebView)
     * pauses it here so a run can compare a paused WebView with the default.
     */
    @Override
    public void onPause(WebView webView) {
        if (!SpikeCallPlugin.pauseWebView) return;
        webView.onPause();
        webViewPaused = true;
        log("webview_pause", "");
    }

    @Override
    public void onResume(WebView webView) {
        if (!webViewPaused) return;
        webViewPaused = false;
        webView.onResume();
        log("webview_resume", "");
    }
}
