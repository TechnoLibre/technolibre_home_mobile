package ca.erplibre.home.call;

import android.content.ComponentName;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.telecom.PhoneAccount;
import android.telecom.PhoneAccountHandle;
import android.telecom.TelecomManager;
import android.util.Log;

import androidx.annotation.RequiresApi;

import com.getcapacitor.JSObject;

import java.util.Collections;

/**
 * The app's calls as self-managed Telecom calls (API 26+). The
 * PhoneAccount "erplibre-calls" (CAPABILITY_SELF_MANAGED, scheme
 * "erplibre") is registered at the first call. A call's Telecom address is
 * "erplibre:<token>", the call's random token (CallSession.token), never
 * its id. An outgoing call is placed when Telecom permits it; a ringing
 * invitation is added as an incoming call, which Telecom shows through
 * onShowIncomingCallUi. A silent invitation makes no Telecom call: only its
 * notification shows, and the answer adds the incoming call, once, and
 * answers it as soon as Telecom makes its connection. State changes of the
 * connection (activate, hold, end) run on the main looper; a route request
 * runs on the caller's thread, since it only hands the route to Telecom and
 * CallAudioEndpoints and the guard are synchronized.
 *
 * The call service starts with the outgoing call and with the answer of an
 * incoming one, while the app is visible, and is updated at each state.
 *
 * Every Android call goes through {@link Platform}: the constructor that
 * takes a Context makes nothing until the first call, so a plain JVM test
 * builds it with null.
 */
@RequiresApi(api = Build.VERSION_CODES.O)
final class CallTelecomBackend implements CallBackend {

    static final String ACCOUNT_ID = "erplibre-calls";
    static final String SCHEME = "erplibre";

    /** What the backend asks of Android; a plain JVM test gives its own. */
    interface Platform {
        /**
         * Places the outgoing call at token's address; false when Telecom is
         * absent or does not permit it. Throws SecurityException or
         * IllegalStateException when Telecom refuses it.
         */
        boolean placeCall(String token);

        /** Whether Telecom permits an incoming call now; false without Telecom. */
        boolean incomingPermitted();

        /** Adds the incoming call at token's address; throws as placeCall does when refused. */
        void addIncoming(String token);

        /** Shows the invitation s without ringing. */
        void silent(CallSession s);

        void cancelInvitation();

        void missed(CallSession s);

        /** Starts the call service for callId, or refreshes it (CallForegroundService.update). */
        void serve(String callId, boolean micLive);

        /** Shows Mute or Unmute in the ongoing notification. */
        void setMuted(boolean muted);

        void stopService();

        /** Runs r on the main looper. */
        void post(Runnable r);

        /** Answers callId's connection once Telecom makes it (CallConnections). */
        void answerWhenCreated(String callId);

        /** Drops the answer waiting for callId's connection. */
        void dropAnswer(String callId);

        /** Activates callId's connection, which answers an incoming one; false when it has none. */
        boolean activate(String callId);

        /** Holds callId's connection when it has one. */
        void hold(String callId);

        /** Ends callId's connection with cause when it has one. */
        void endConnection(String callId, String cause);

        /** Asks the route endpointId of callId's connection; false without a connection or such a route. */
        boolean requestEndpoint(String callId, String endpointId);

        /** Sends ev to the page, kept until it listens. */
        void emit(JSObject ev);

        /** Logs a refusal of Telecom; message names no call. */
        void warn(String message);
    }

    private final Context context;
    private Platform platform;
    /** The silent invitation already added to Telecom by its answer; null for none. Cleared by end. */
    private String addedSilent;

    /** A backend on Android's services, made at its first call; context may be null until then. */
    CallTelecomBackend(Context context) {
        this.context = context;
    }

    CallTelecomBackend(Platform platform) {
        this.context = null;
        this.platform = platform;
    }

    private synchronized Platform platform() {
        if (platform == null) platform = new AndroidPlatform(context);
        return platform;
    }

    /** The token of callId when it is the call held now, else null. */
    private static String tokenOf(String callId) {
        CallSession s = CallSession.current();
        return s != null && s.callId.equals(callId) ? s.token : null;
    }

    @Override
    public boolean startOutgoing(String callId) {
        String token = tokenOf(callId);
        if (token == null) return false;
        Platform p = platform();
        try {
            if (!p.placeCall(token)) return false;
        } catch (SecurityException | IllegalStateException e) {
            p.warn("placeCall refused: " + e.getClass().getSimpleName());
            return false;
        }
        p.serve(callId, false);
        return true;
    }

    @Override
    public boolean reportIncoming(String callId, boolean silent) {
        String token = tokenOf(callId);
        if (token == null) return false;
        Platform p = platform();
        try {
            if (!p.incomingPermitted()) return false;
            if (silent) {
                CallSession s = CallSession.current();
                if (s != null) p.silent(s);
                return true;
            }
            p.addIncoming(token);
            return true;
        } catch (SecurityException | IllegalStateException e) {
            p.warn("addNewIncomingCall refused: " + e.getClass().getSimpleName());
            return false;
        }
    }

    @Override
    public void setState(String callId, String state, boolean micLive) {
        if (!callId.equals(CallSession.currentId())) return;
        Platform p = platform();
        if ("connecting".equals(state) || "active".equals(state)) p.cancelInvitation();
        p.post(() -> applyState(callId, state));
        p.serve(callId, micLive);
    }

    /** On the main looper: answers, activates or holds the connection of callId. */
    private void applyState(String callId, String state) {
        Platform p = platform();
        switch (state) {
            case "connecting":
            case "active":
                if (!p.activate(callId)) answerWithoutConnection(callId);
                break;
            case "held":
                p.hold(callId);
                break;
            default:
                break;
        }
    }

    /**
     * The answer of an invitation that has no connection yet: a ringing one
     * is answered once Telecom makes its connection; a silent one also
     * becomes a Telecom incoming call, added once. A refused add ends the
     * call as busy.
     */
    private synchronized void answerWithoutConnection(String callId) {
        CallSession s = CallSession.current();
        if (s == null || !s.incoming || !callId.equals(s.callId)) return;
        Platform p = platform();
        p.answerWhenCreated(callId);
        if (!s.silent || callId.equals(addedSilent)) return;
        addedSilent = callId;
        p.cancelInvitation();
        try {
            p.addIncoming(s.token);
        } catch (SecurityException | IllegalStateException e) {
            p.warn("addNewIncomingCall refused: " + e.getClass().getSimpleName());
            p.emit(CallPlugin.event(callId, "hangup").put("cause", "busy"));
        }
    }

    @Override
    public void setMuted(String callId, boolean muted) {
        if (callId.equals(CallSession.currentId())) platform().setMuted(muted);
    }

    @Override
    public boolean requestEndpoint(String callId, String endpointId) {
        return endpointId != null && platform().requestEndpoint(callId, endpointId);
    }

    @Override
    public void end(String callId, String cause) {
        CallSession s = CallSession.current();
        if (s == null || !callId.equals(s.callId)) {
            CallRegistry.get().end(callId);
            return;
        }
        Platform p = platform();
        p.post(() -> p.endConnection(callId, cause));
        p.dropAnswer(callId);
        p.cancelInvitation();
        if ("missed".equals(cause)) p.missed(s);
        p.stopService();
        synchronized (this) {
            if (callId.equals(addedSilent)) addedSilent = null;
        }
        CallRegistry.get().end(callId);
        CallSession.drop(callId);
    }

    /** The platform on TelecomManager, CallConnectionService, CallNotifier, CallForegroundService and CallPlugin. */
    private static final class AndroidPlatform implements Platform {
        private final Context context;
        private final Handler main = new Handler(Looper.getMainLooper());
        private boolean registered;

        AndroidPlatform(Context c) {
            context = c.getApplicationContext();
        }

        private PhoneAccountHandle handle() {
            return new PhoneAccountHandle(new ComponentName(context, CallConnectionService.class), ACCOUNT_ID);
        }

        /** The TelecomManager once the PhoneAccount is registered; null when Telecom is absent. */
        private synchronized TelecomManager telecom() {
            TelecomManager tm = context.getSystemService(TelecomManager.class);
            if (tm == null) return null;
            if (!registered) {
                CallConnectionService.setContext(context);
                tm.registerPhoneAccount(PhoneAccount.builder(handle(), "ERPLibre")
                    .setCapabilities(PhoneAccount.CAPABILITY_SELF_MANAGED)
                    .setSupportedUriSchemes(Collections.singletonList(SCHEME))
                    .build());
                registered = true;
            }
            return tm;
        }

        private static Uri address(String token) {
            return Uri.fromParts(SCHEME, token, null);
        }

        @Override
        public boolean placeCall(String token) {
            TelecomManager tm = telecom();
            if (tm == null || !tm.isOutgoingCallPermitted(handle())) return false;
            Bundle extras = new Bundle();
            extras.putParcelable(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, handle());
            tm.placeCall(address(token), extras);
            return true;
        }

        @Override
        public boolean incomingPermitted() {
            TelecomManager tm = telecom();
            return tm != null && tm.isIncomingCallPermitted(handle());
        }

        @Override
        public void addIncoming(String token) {
            TelecomManager tm = telecom();
            if (tm == null) return;
            Bundle extras = new Bundle();
            extras.putParcelable(TelecomManager.EXTRA_INCOMING_CALL_ADDRESS, address(token));
            tm.addNewIncomingCall(handle(), extras);
        }

        @Override
        public void silent(CallSession s) {
            CallNotifier.silent(context, s);
        }

        @Override
        public void cancelInvitation() {
            CallNotifier.cancelIncoming(context);
        }

        @Override
        public void missed(CallSession s) {
            CallNotifier.missed(context, s);
        }

        @Override
        public void serve(String callId, boolean micLive) {
            CallForegroundService.update(context, callId, micLive);
        }

        @Override
        public void setMuted(boolean muted) {
            CallForegroundService.setMuted(context, muted);
        }

        @Override
        public void stopService() {
            CallForegroundService.stop(context);
        }

        @Override
        public void post(Runnable r) {
            main.post(r);
        }

        @Override
        public void answerWhenCreated(String callId) {
            CallConnectionService.connections.answerWhenCreated(callId);
        }

        @Override
        public void dropAnswer(String callId) {
            CallConnectionService.connections.dropAnswer(callId);
        }

        @Override
        public boolean activate(String callId) {
            CallConnection c = CallConnectionService.of(callId);
            if (c == null) return false;
            c.activate();
            return true;
        }

        @Override
        public void hold(String callId) {
            CallConnection c = CallConnectionService.of(callId);
            if (c != null) c.hold();
        }

        @Override
        public void endConnection(String callId, String cause) {
            CallConnection c = CallConnectionService.of(callId);
            if (c != null) c.end(cause);
        }

        @Override
        public boolean requestEndpoint(String callId, String endpointId) {
            CallConnection c = CallConnectionService.of(callId);
            return c != null && c.requestEndpoint(endpointId);
        }

        @Override
        public void emit(JSObject ev) {
            CallPlugin.emit(ev, true);
        }

        @Override
        public void warn(String message) {
            Log.w(CallPlugin.TAG, message);
        }
    }
}
