package ca.erplibre.home.call;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;
import java.util.List;

/**
 * ErplibreCall: the native side of the app's calls (callPlugin.ts). One
 * call at a time across all accounts (CallRegistry); its name, texts and
 * account session are kept in memory (CallSession) for the call's life.
 * The platform work is the backend's (CallBackend.shared): this class names
 * no Android class newer than API 24 in a member or a lambda, since
 * Capacitor resolves every member signature at registration
 * (PluginApiLevelTest). Telecom carries the call from API 26
 * (CallTelecomBackend); below, the app's own audio and notifications do
 * (CallLegacyBackend), without hold.
 *
 * Events: "callEvent" {callId, type, ...} (CallNativeEvent). An event of the
 * user's choice (answer, reject, hangup, hold, unhold) is kept until the
 * page listens, the plugin not loaded yet included; route, mute and silence
 * events are only sent to current listeners.
 *
 * BLUETOOTH_CONNECT (Android 12+) is asked when the user first chooses a
 * Bluetooth route (CallRoutes.asksBluetooth), never before: on Android 12
 * and 13 it names the headset in the route list, from Android 14 Telecom
 * names it without the permission. The route is requested whatever the
 * answer.
 */
@CapacitorPlugin(
    name = "ErplibreCall",
    permissions = {
        @Permission(alias = CallPlugin.BLUETOOTH, strings = { Manifest.permission.BLUETOOTH_CONNECT }),
    }
)
public class CallPlugin extends Plugin {

    /** Permission alias of BLUETOOTH_CONNECT. */
    static final String BLUETOOTH = "bluetooth";

    /** The log tag of the call code. */
    public static final String TAG = "ErplibreCall";
    static final String EVENT = "callEvent";

    private static volatile CallPlugin loaded;
    /** Kept events emitted while no plugin is loaded, in order. */
    private static final List<JSObject> waiting = new ArrayList<>();

    @Override
    public void load() {
        CallNotifier.ensureChannels(getContext());
        List<JSObject> pending;
        synchronized (waiting) {
            loaded = this;
            pending = new ArrayList<>(waiting);
            waiting.clear();
        }
        for (JSObject ev : pending) notifyListeners(EVENT, ev, true);
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (waiting) {
            if (loaded == this) loaded = null;
        }
    }

    /** A call event {callId, type}. */
    public static JSObject event(String callId, String type) {
        JSObject ev = new JSObject();
        ev.put("callId", callId);
        ev.put("type", type);
        return ev;
    }

    /** Sends ev to the page; keep holds it until the page listens. */
    public static void emit(JSObject ev, boolean keep) {
        CallPlugin p;
        synchronized (waiting) {
            p = loaded;
            if (p == null) {
                if (keep) waiting.add(ev);
                return;
            }
        }
        p.notifyListeners(EVENT, ev, keep);
    }

    /** Whether a loaded plugin has a page listening to its events. */
    static boolean listening() {
        CallPlugin p = loaded;
        return p != null && p.hasListeners(EVENT);
    }

    /**
     * Turns an Answer of a call notification into the "answer" event, kept
     * until the page listens. Called by MainActivity for each launch
     * intent, after its first guarded read of the extras; an intent that is
     * not an Answer of the call held now changes nothing.
     */
    public static void takeAnswer(Context c, Intent intent) {
        String callId = CallNotifier.takeAnswer(intent);
        if (callId == null || !callId.equals(CallSession.currentId())) return;
        CallNotifier.cancelIncoming(c);
        emit(event(callId, "answer"), true);
    }

    private CallBackend backend() {
        return CallBackend.shared(getContext());
    }

    @PluginMethod
    public void startOutgoing(PluginCall call) {
        begin(call, false);
    }

    @PluginMethod
    public void reportIncoming(PluginCall call) {
        begin(call, true);
    }

    /**
     * Claims the line for the call and hands it to the backend; {ok: false}
     * when another call holds the line, there is no backend, or the
     * platform refuses the call. A begin for the call that already holds
     * the line (a page reloaded while it rings or runs) answers {ok: true}
     * and touches neither its session nor the backend: Telecom refuses a
     * second ringing call, and a refusal would roll back the live one.
     * Only a begin that claimed the line rolls it back.
     */
    private void begin(PluginCall call, boolean incoming) {
        String callId = call.getString("callId");
        if (callId == null) {
            call.reject("missing callId");
            return;
        }
        CallBackend b = backend();
        JSObject ret = new JSObject();
        if (b == null || !CallRegistry.get().begin(callId)) {
            ret.put("ok", b != null && callId.equals(CallRegistry.get().current()));
            call.resolve(ret);
            return;
        }
        boolean silent = incoming && Boolean.TRUE.equals(call.getBoolean("silent", false));
        JSObject session = call.getObject("session");
        CallSession.hold(callId, call.getString("name", ""), CallLabels.from(call.getObject("labels")),
            incoming, silent,
            session == null ? null : session.getString("odooUrl"),
            session == null ? null : session.getString("database"),
            session == null ? null : session.getString("sessionId"));
        boolean ok;
        try {
            ok = incoming ? b.reportIncoming(callId, silent) : b.startOutgoing(callId);
        } catch (RuntimeException e) {
            ok = false;
        }
        if (!ok) {
            CallSession.drop(callId);
            CallRegistry.get().end(callId);
        }
        ret.put("ok", ok);
        call.resolve(ret);
    }

    @PluginMethod
    public void setState(PluginCall call) {
        String callId = call.getString("callId");
        String state = call.getString("state");
        if (callId == null || !isState(state)) {
            call.reject("bad state");
            return;
        }
        CallBackend b = backend();
        if (b != null) b.setState(callId, state, Boolean.TRUE.equals(call.getBoolean("micLive", false)));
        call.resolve();
    }

    private static boolean isState(String s) {
        return "dialing".equals(s) || "connecting".equals(s) || "active".equals(s) || "held".equals(s);
    }

    @PluginMethod
    public void setMuted(PluginCall call) {
        String callId = call.getString("callId");
        CallBackend b = backend();
        if (callId != null && b != null) b.setMuted(callId, Boolean.TRUE.equals(call.getBoolean("muted", false)));
        call.resolve();
    }

    @PluginMethod
    public void requestEndpoint(PluginCall call) {
        boolean neverAsked = getPermissionState(BLUETOOTH) == PermissionState.PROMPT;
        if (CallRoutes.asksBluetooth(Build.VERSION.SDK_INT, call.getString("endpointId"), neverAsked)) {
            requestPermissionForAlias(BLUETOOTH, call, "bluetoothAnswered");
            return;
        }
        switchEndpoint(call);
    }

    /** The answer to BLUETOOTH_CONNECT, granted or not: the Bluetooth route is requested all the same. */
    @PermissionCallback
    private void bluetoothAnswered(PluginCall call) {
        switchEndpoint(call);
    }

    private void switchEndpoint(PluginCall call) {
        String callId = call.getString("callId");
        String endpointId = call.getString("endpointId");
        CallBackend b = backend();
        if (callId == null || endpointId == null || b == null || !b.requestEndpoint(callId, endpointId)) {
            call.reject("unknown endpoint");
            return;
        }
        call.resolve();
    }

    @PluginMethod
    public void end(PluginCall call) {
        String callId = call.getString("callId");
        if (callId == null) {
            call.reject("missing callId");
            return;
        }
        String cause = call.getString("cause");
        CallBackend b = backend();
        if (b != null) b.end(callId, CallCauses.isKnown(cause) ? cause : "error");
        else {
            CallSession.drop(callId);
            CallRegistry.get().end(callId);
        }
        call.resolve();
    }
}
