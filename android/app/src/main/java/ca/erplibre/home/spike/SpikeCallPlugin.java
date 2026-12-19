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

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.Collections;

/**
 * Throwaway call spike: places or reports a self-managed Telecom call
 * (SpikeConnectionService), starts SpikeForegroundService from the
 * visible activity, lists and switches the call's audio routes, enters
 * picture-in-picture with a « Hang up » action, and holds the two
 * switches MainActivity reads: the WebView pause and the launch intent's
 * spike_join channel.
 *
 * Events: "routes" {routes, current} when Telecom changes them, "ended"
 * {cause} when Telecom ends the call, "pipAction" when the PiP action is
 * pressed.
 */
@CapacitorPlugin(name = "SpikeCallPlugin")
public class SpikeCallPlugin extends Plugin implements SpikeConnectionService.Listener {

    private static final String ACCOUNT_ID = "erplibre-spike";
    private static final String ACTION_PIP_HANGUP = "ca.erplibre.home.spike.PIP_HANGUP";

    /** True: MainActivity calls WebView.onPause() in its onPause (the app never does otherwise). */
    public static volatile boolean pauseWebView = false;

    /** The spike_join extra of the last launch intent, until pendingJoin() takes it. */
    private static volatile String pendingJoin = null;

    /** Called by MainActivity with each launch intent: keeps its spike_join extra. */
    public static void takeIntent(Intent intent) {
        if (intent == null) return;
        String join = intent.getStringExtra("spike_join");
        if (join != null) pendingJoin = join;
    }

    private BroadcastReceiver pipReceiver;

    @Override
    public void load() {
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
        RemoteAction hangUp = new RemoteAction(
            Icon.createWithResource("android", android.R.drawable.ic_menu_close_clear_cancel),
            "Hang up", "Hang up", pi);
        PictureInPictureParams params = new PictureInPictureParams.Builder()
            .setActions(Collections.singletonList(hangUp))
            .build();
        activity.runOnUiThread(() -> {
            try {
                activity.enterPictureInPictureMode(params);
                call.resolve();
            } catch (IllegalStateException e) {
                call.reject(e.getMessage());
            }
        });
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
