package ca.erplibre.home.spike;

import android.app.Activity;
import android.app.PendingIntent;
import android.app.PictureInPictureParams;
import android.app.RemoteAction;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.telecom.PhoneAccount;
import android.telecom.PhoneAccountHandle;
import android.telecom.TelecomManager;
import android.util.Log;
import android.util.Rational;

import androidx.annotation.RequiresApi;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import ca.erplibre.home.PipAspect;
import ca.erplibre.home.R;

import java.util.Collections;

/**
 * Call probe (phase 0): places or reports a self-managed Telecom call
 * (SpikeConnectionService), starts SpikeForegroundService from the
 * visible activity, lists and switches the call's audio routes, enters
 * picture-in-picture with a « Hang up » action, holds the WebView pause
 * switch and the launch intent's spike_join channel that CallProbe keeps,
 * and reads and stores the probe's own switch (CallProbe.isOn).
 *
 * Events: "routes" {routes, current} when Telecom changes them, "ended"
 * {cause} when Telecom ends the call, "pipAction" when the PiP action is
 * pressed, "pipMode" {active} when the activity enters or leaves
 * picture-in-picture (pipModeChanged, called through CallProbe).
 */
@CapacitorPlugin(name = "SpikeCallPlugin")
public class SpikeCallPlugin extends Plugin implements SpikeConnectionService.Listener {

    private static final String ACCOUNT_ID = "erplibre-spike";
    private static final String ACTION_PIP_HANGUP = "ca.erplibre.home.spike.PIP_HANGUP";

    /**
     * True: CallProbe.onPause calls WebView.onPause() after the activity's
     * onPause, which the app never does otherwise.
     */
    public static volatile boolean pauseWebView = false;

    /** The spike_join extra of the last launch intent, until pendingJoin() takes it. */
    private static volatile String pendingJoin = null;

    /** Keeps a launch intent's spike_join extra (CallProbe.onIntent, switch on) for pendingJoin(). */
    static void takeJoin(String join) {
        pendingJoin = join;
    }

    private BroadcastReceiver pipReceiver;

    /** The loaded plugin, for pipModeChanged; null before load and after destroy. */
    private static volatile SpikeCallPlugin loaded = null;

    /**
     * Called by MainActivity's onPictureInPictureModeChanged, through
     * CallProbe: logs pip_mode {active} and sends the page "pipMode"
     * {active}, which switches the call spike page to and from its PiP
     * layout. Only logs when the plugin is not loaded.
     */
    public static void pipModeChanged(boolean active) {
        Log.i(SpikeConnectionService.TAG, "[spike] {\"kind\":\"pip_mode\",\"active\":" + active
            + ",\"t\":" + System.currentTimeMillis() + "}");
        SpikeCallPlugin plugin = loaded;
        if (plugin == null) return;
        JSObject o = new JSObject();
        o.put("active", active);
        plugin.notifyListeners("pipMode", o);
    }

    @Override
    public void load() {
        loaded = this;
        SpikeConnectionService.listener = this;
        pipReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                Log.i(SpikeConnectionService.TAG, "[spike] {\"kind\":\"pip_action\",\"t\":"
                    + System.currentTimeMillis() + "}");
                notifyListeners("pipAction", new JSObject());
            }
        };
        ContextCompat.registerReceiver(getContext(), pipReceiver, new IntentFilter(ACTION_PIP_HANGUP),
            ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    @Override
    protected void handleOnDestroy() {
        if (loaded == this) loaded = null;
        if (SpikeConnectionService.listener == this) SpikeConnectionService.listener = null;
        if (pipReceiver != null) {
            try {
                getContext().unregisterReceiver(pipReceiver);
            } catch (IllegalArgumentException ignored) {
                // Already unregistered
            }
        }
    }

    private PhoneAccountHandle handle() {
        return new PhoneAccountHandle(new ComponentName(getContext(), SpikeConnectionService.class), ACCOUNT_ID);
    }

    private TelecomManager registerAccount() {
        TelecomManager tm = getContext().getSystemService(TelecomManager.class);
        PhoneAccount account = PhoneAccount.builder(handle(), "ERPLibre spike")
            .setCapabilities(PhoneAccount.CAPABILITY_SELF_MANAGED)
            .setSupportedUriSchemes(Collections.singletonList("erplibre"))
            .build();
        tm.registerPhoneAccount(account);
        return tm;
    }

    private Uri address(int channelId) {
        return Uri.fromParts("erplibre", "spike/" + channelId, null);
    }

    private void startService() {
        ContextCompat.startForegroundService(getContext(), new Intent(getContext(), SpikeForegroundService.class));
    }

    @PluginMethod
    public void placeCall(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            call.reject("self-managed calls need API 26");
            return;
        }
        Integer channelId = call.getInt("channelId");
        if (channelId == null) {
            call.reject("missing_channelId");
            return;
        }
        try {
            TelecomManager tm = registerAccount();
            Bundle extras = new Bundle();
            extras.putParcelable(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, handle());
            tm.placeCall(address(channelId), extras);
            startService();
            call.resolve();
        } catch (SecurityException | IllegalStateException e) {
            call.reject(e.getClass().getSimpleName() + ": " + e.getMessage());
        }
    }

    @PluginMethod
    public void answer(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            call.reject("self-managed calls need API 26");
            return;
        }
        Integer channelId = call.getInt("channelId");
        if (channelId == null) {
            call.reject("missing_channelId");
            return;
        }
        try {
            TelecomManager tm = registerAccount();
            Bundle extras = new Bundle();
            extras.putParcelable(TelecomManager.EXTRA_INCOMING_CALL_ADDRESS, address(channelId));
            tm.addNewIncomingCall(handle(), extras);
            startService();
            call.resolve();
        } catch (SecurityException | IllegalStateException e) {
            call.reject(e.getClass().getSimpleName() + ": " + e.getMessage());
        }
    }

    private JSObject routesObject() {
        JSObject ret = new JSObject();
        JSArray list = new JSArray();
        String current = null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            SpikeConnectionService.SpikeConnection c = SpikeConnectionService.current;
            if (c != null) {
                for (SpikeConnectionService.Route r : c.routes()) {
                    JSObject o = new JSObject();
                    o.put("id", r.id);
                    o.put("name", r.name);
                    o.put("type", r.type);
                    list.put(o);
                }
                current = c.currentRoute();
            }
        }
        ret.put("routes", list);
        ret.put("current", current);
        return ret;
    }

    @PluginMethod
    public void routes(PluginCall call) {
        call.resolve(routesObject());
    }

    @PluginMethod
    public void setRoute(PluginCall call) {
        String id = call.getString("id");
        SpikeConnectionService.SpikeConnection c =
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.O ? SpikeConnectionService.current : null;
        if (id == null || c == null) {
            call.reject("no call");
            return;
        }
        if (c.requestRoute(id)) call.resolve();
        else call.reject("unknown route");
    }

    @PluginMethod
    public void end(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            SpikeConnectionService.SpikeConnection c = SpikeConnectionService.current;
            if (c != null) c.close();
        }
        getContext().stopService(new Intent(getContext(), SpikeForegroundService.class));
        call.resolve();
    }

    @PluginMethod
    public void pip(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            call.reject("picture-in-picture needs API 26");
            return;
        }
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("no activity");
            return;
        }
        Intent intent = new Intent(ACTION_PIP_HANGUP).setPackage(getContext().getPackageName());
        PendingIntent pi = PendingIntent.getBroadcast(getContext(), 0, intent,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Integer width = call.getInt("width");
        Integer height = call.getInt("height");
        PipAspect aspect = PipAspect.of(width, height);
        Log.i(SpikeConnectionService.TAG, "[spike] {\"kind\":\"pip_params\",\"width\":" + width
            + ",\"height\":" + height + ",\"aspect\":\"" + aspect + "\",\"t\":"
            + System.currentTimeMillis() + "}");
        activity.runOnUiThread(() -> enterPip(activity, pi, aspect, call));
    }

    /**
     * Enters picture-in-picture at {@code aspect} with one remote action,
     * « Hang up » under an end-call icon, that sends {@code pi}; then
     * settles the call. Runs on the UI thread. The PiP menu shows the action
     * when the user taps the PiP window. The API 26 classes stay local to
     * this method: a lambda capturing them would name them in its synthetic
     * method's signature, which Capacitor resolves below API 26 (see
     * PluginApiLevelTest).
     */
    @RequiresApi(Build.VERSION_CODES.O)
    private static void enterPip(Activity activity, PendingIntent pi, PipAspect aspect, PluginCall call) {
        RemoteAction hangUp = new RemoteAction(
            Icon.createWithResource(activity, R.drawable.ic_spike_call_end),
            "Hang up", "Hang up the call", pi);
        PictureInPictureParams params = new PictureInPictureParams.Builder()
            .setAspectRatio(new Rational(aspect.num, aspect.den))
            .setActions(Collections.singletonList(hangUp))
            .build();
        try {
            activity.enterPictureInPictureMode(params);
            call.resolve();
        } catch (IllegalStateException | IllegalArgumentException e) {
            call.reject(e.getMessage());
        }
    }

    /** {enabled}: the probe's switch, as the page's boot reads it. */
    @PluginMethod
    public void enabled(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("enabled", CallProbe.isOn(getContext()));
        call.resolve(ret);
    }

    /** Stores the probe's switch {enabled}; it takes effect at the next start of the app. */
    @PluginMethod
    public void setEnabled(PluginCall call) {
        CallProbe.setOn(getContext(), Boolean.TRUE.equals(call.getBoolean("enabled", false)));
        call.resolve();
    }

    @PluginMethod
    public void setPauseWebView(PluginCall call) {
        pauseWebView = Boolean.TRUE.equals(call.getBoolean("pause", false));
        call.resolve();
    }

    @PluginMethod
    public void pendingJoin(PluginCall call) {
        String join = pendingJoin;
        pendingJoin = null;
        JSObject ret = new JSObject();
        Integer channelId = null;
        if (join != null) {
            try {
                channelId = Integer.parseInt(join.trim());
            } catch (NumberFormatException ignored) {
                // Not a channel id
            }
        }
        ret.put("channelId", channelId);
        call.resolve(ret);
    }

    @Override
    public void onRoutesChanged() {
        notifyListeners("routes", routesObject());
    }

    @Override
    public void onEnded(String cause) {
        getContext().stopService(new Intent(getContext(), SpikeForegroundService.class));
        JSObject o = new JSObject();
        o.put("cause", cause);
        notifyListeners("ended", o);
    }
}
