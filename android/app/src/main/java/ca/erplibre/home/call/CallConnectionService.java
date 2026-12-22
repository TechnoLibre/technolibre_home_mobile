package ca.erplibre.home.call;

import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.telecom.Connection;
import android.telecom.ConnectionRequest;
import android.telecom.ConnectionService;
import android.telecom.PhoneAccountHandle;
import android.telecom.TelecomManager;

import androidx.annotation.RequiresApi;

/**
 * The self-managed ConnectionService of the app's PhoneAccount
 * ("erplibre-calls"). The address's scheme-specific part is the call's
 * token (CallSession.token), mapped back to the call id of the call held
 * now; a token of no held call has no call id. One call at a time
 * ({@link CallConnections}): a connection made while another is live closes
 * it (disconnected LOCAL, its guard stopped) before it becomes current. A
 * connection for a call the app no longer holds (CallRegistry) is
 * disconnected at once.
 *
 * A state set inside the factory travels as the connection's initial state,
 * which Telecom replaces with DIALING or RINGING once it adds the call: an
 * answer asked before the connection exists (the Answer of a silent
 * invitation) is posted to the main looper, so ACTIVE is the last state
 * Telecom receives, unless the connection is disconnected by then.
 */
@RequiresApi(api = Build.VERSION_CODES.O)
public class CallConnectionService extends ConnectionService {

    static final CallConnections<CallConnection> connections = new CallConnections<>();
    private static volatile Context appContext;

    /** The application context, known once any part of the call code has run. */
    static Context context() {
        return appContext;
    }

    static void setContext(Context c) {
        appContext = c.getApplicationContext();
    }

    /** The live connection, or null. */
    static CallConnection current() {
        return connections.current();
    }

    /** The current connection when it is callId's, else null. */
    static CallConnection of(String callId) {
        return connections.of(callId);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        setContext(this);
    }

    @Override
    public Connection onCreateOutgoingConnection(PhoneAccountHandle account, ConnectionRequest request) {
        return make(request, false);
    }

    @Override
    public Connection onCreateIncomingConnection(PhoneAccountHandle account, ConnectionRequest request) {
        return make(request, true);
    }

    @Override
    public void onCreateOutgoingConnectionFailed(PhoneAccountHandle account, ConnectionRequest request) {
        failed(request);
    }

    @Override
    public void onCreateIncomingConnectionFailed(PhoneAccountHandle account, ConnectionRequest request) {
        failed(request);
    }

    /** Telecom refused the call (another call holds the line): the page ends it as busy. */
    private static void failed(ConnectionRequest request) {
        String callId = callIdOf(request);
        if (callId == null) return;
        CallPlugin.emit(CallPlugin.event(callId, "hangup").put("cause", "busy"), true);
    }

    /** The call id of the request's address, or null when its token names no call held now. */
    static String callIdOf(ConnectionRequest request) {
        Uri address = request == null ? null : request.getAddress();
        return address == null ? null : CallSession.callIdOfToken(address.getSchemeSpecificPart());
    }

    private Connection make(ConnectionRequest request, boolean incoming) {
        String callId = callIdOf(request);
        CallConnection c = new CallConnection(this, callId == null ? "" : callId, incoming);
        c.setConnectionProperties(Connection.PROPERTY_SELF_MANAGED);
        c.setConnectionCapabilities(Connection.CAPABILITY_HOLD | Connection.CAPABILITY_SUPPORT_HOLD
            | Connection.CAPABILITY_MUTE);
        c.setAudioModeIsVoip(true);
        c.setAddress(request.getAddress(), TelecomManager.PRESENTATION_ALLOWED);
        CallSession s = CallSession.current();
        if (s != null && s.callId.equals(callId) && !s.name.isEmpty()) {
            c.setCallerDisplayName(s.name, TelecomManager.PRESENTATION_ALLOWED);
        }
        if (incoming) c.setRinging();
        else c.setDialing();
        CallConnections.Made<CallConnection> made = connections.made(callId, CallRegistry.get().current(), c);
        if (made.ended) {
            // The app ended this call before Telecom made its connection.
            c.end("local");
            return c;
        }
        if (made.previous != null) made.previous.end("local");
        if (made.answer) new Handler(Looper.getMainLooper()).post(c::activate);
        return c;
    }
}
