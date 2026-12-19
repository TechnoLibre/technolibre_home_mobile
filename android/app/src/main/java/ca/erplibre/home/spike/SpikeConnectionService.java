package ca.erplibre.home.spike;

import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.telecom.CallAudioState;
import android.telecom.CallEndpoint;
import android.telecom.Connection;
import android.telecom.ConnectionRequest;
import android.telecom.ConnectionService;
import android.telecom.DisconnectCause;
import android.telecom.PhoneAccountHandle;
import android.telecom.TelecomManager;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.annotation.RequiresApi;

import java.util.ArrayList;
import java.util.List;

/**
 * Throwaway call spike: the self-managed ConnectionService of the spike's
 * PhoneAccount. Each connection is VoIP (setAudioModeIsVoip), starts
 * DIALING (outgoing) or RINGING (incoming), is made active by a message
 * posted to the main looper, and reports its audio routes to the
 * listener: the call endpoints on API 34+, the CallAudioState below.
 * One call at a time: {@link #current} is the live connection, null when
 * there is none.
 */
@RequiresApi(api = Build.VERSION_CODES.O)
public class SpikeConnectionService extends ConnectionService {

    static final String TAG = "SpikeCall";

    /** Receives the route changes and the disconnects Telecom decides. */
    interface Listener {
        void onRoutesChanged();

        void onEnded(String cause);
    }

    static volatile SpikeConnection current;
    static volatile Listener listener;

    @Override
    public Connection onCreateOutgoingConnection(PhoneAccountHandle account, ConnectionRequest request) {
        return make(request, "outgoing");
    }

    @Override
    public Connection onCreateIncomingConnection(PhoneAccountHandle account, ConnectionRequest request) {
        return make(request, "incoming");
    }

    @Override
    public void onCreateOutgoingConnectionFailed(PhoneAccountHandle account, ConnectionRequest request) {
        Log.w(TAG, "[spike] {\"kind\":\"telecom_outgoing_failed\",\"t\":" + System.currentTimeMillis() + "}");
        Listener l = listener;
        if (l != null) l.onEnded("outgoing_failed");
    }

    @Override
    public void onCreateIncomingConnectionFailed(PhoneAccountHandle account, ConnectionRequest request) {
        Log.w(TAG, "[spike] {\"kind\":\"telecom_incoming_failed\",\"t\":" + System.currentTimeMillis() + "}");
        Listener l = listener;
        if (l != null) l.onEnded("incoming_failed");
    }

    private Connection make(ConnectionRequest request, String direction) {
        SpikeConnection c = new SpikeConnection();
        c.setConnectionProperties(Connection.PROPERTY_SELF_MANAGED);
        c.setConnectionCapabilities(Connection.CAPABILITY_HOLD | Connection.CAPABILITY_SUPPORT_HOLD
            | Connection.CAPABILITY_MUTE);
        c.setAudioModeIsVoip(true);
        c.setAddress(request.getAddress(), TelecomManager.PRESENTATION_ALLOWED);
        c.setCallerDisplayName("ERPLibre spike", TelecomManager.PRESENTATION_ALLOWED);
        if ("incoming".equals(direction)) c.setRinging();
        else c.setDialing();
        current = c;
        // A state set inside the factory travels as the connection's
        // initial state, which Telecom replaces with DIALING (outgoing) or
        // RINGING (incoming) once it adds the call. The message posted to
        // the main looper runs after the ConnectionService has reported the
        // connection, so ACTIVE is the last state Telecom receives.
        new Handler(Looper.getMainLooper()).post(() -> {
            if (c.getState() == Connection.STATE_DISCONNECTED) return;
            c.setActive();
            Log.i(TAG, "[spike] {\"kind\":\"telecom_active\",\"direction\":\"" + direction
                + "\",\"t\":" + System.currentTimeMillis() + "}");
        });
        return c;
    }

    /** One audio route as the page shows it: an id setRoute takes back, a name and a type. */
    static final class Route {
        final String id;
        final String name;
        final String type;

        Route(String id, String name, String type) {
            this.id = id;
            this.name = name;
            this.type = type;
        }
    }

    static String typeOfRoute(int route) {
        switch (route) {
            case CallAudioState.ROUTE_EARPIECE: return "earpiece";
            case CallAudioState.ROUTE_BLUETOOTH: return "bluetooth";
            case CallAudioState.ROUTE_WIRED_HEADSET: return "wired";
            case CallAudioState.ROUTE_SPEAKER: return "speaker";
            default: return "other";
        }
    }

    @RequiresApi(api = 34)
    static String typeOfEndpoint(int type) {
        switch (type) {
            case CallEndpoint.TYPE_EARPIECE: return "earpiece";
            case CallEndpoint.TYPE_BLUETOOTH: return "bluetooth";
            case CallEndpoint.TYPE_WIRED_HEADSET: return "wired";
            case CallEndpoint.TYPE_SPEAKER: return "speaker";
            case CallEndpoint.TYPE_STREAMING: return "streaming";
            default: return "other";
        }
    }

    /** The live call: its endpoints (API 34+) or its audio state, and the route requests. */
    static final class SpikeConnection extends Connection {
        private List<CallEndpoint> endpoints = new ArrayList<>();
        private CallEndpoint endpoint;
        private CallAudioState audioState;

        synchronized List<Route> routes() {
            List<Route> out = new ArrayList<>();
            if (Build.VERSION.SDK_INT >= 34) {
                for (CallEndpoint e : endpoints) {
                    out.add(new Route(e.getIdentifier().toString(), String.valueOf(e.getEndpointName()),
                        typeOfEndpoint(e.getEndpointType())));
                }
                return out;
            }
            CallAudioState s = audioState;
            if (s == null) return out;
            int[] all = {CallAudioState.ROUTE_EARPIECE, CallAudioState.ROUTE_SPEAKER,
                CallAudioState.ROUTE_WIRED_HEADSET, CallAudioState.ROUTE_BLUETOOTH};
            for (int r : all) {
                if ((s.getSupportedRouteMask() & r) == 0) continue;
                if (r == CallAudioState.ROUTE_BLUETOOTH && Build.VERSION.SDK_INT >= 28
                    && !s.getSupportedBluetoothDevices().isEmpty()) {
                    for (android.bluetooth.BluetoothDevice d : s.getSupportedBluetoothDevices()) {
                        String name;
                        try {
                            name = d.getName();
                        } catch (SecurityException ex) {
                            name = "bluetooth";
                        }
                        out.add(new Route("bt:" + d.getAddress(), String.valueOf(name), "bluetooth"));
                    }
                } else {
                    out.add(new Route("route:" + r, typeOfRoute(r), typeOfRoute(r)));
                }
            }
            return out;
        }

        synchronized String currentRoute() {
            if (Build.VERSION.SDK_INT >= 34) {
                return endpoint != null ? endpoint.getIdentifier().toString() : null;
            }
            CallAudioState s = audioState;
            if (s == null) return null;
            if (s.getRoute() == CallAudioState.ROUTE_BLUETOOTH && Build.VERSION.SDK_INT >= 28
                && s.getActiveBluetoothDevice() != null) {
                return "bt:" + s.getActiveBluetoothDevice().getAddress();
            }
            return "route:" + s.getRoute();
        }

        /** Asks Telecom for the route of the id routes() gave; false when there is none. */
        synchronized boolean requestRoute(String id) {
            if (Build.VERSION.SDK_INT >= 34) {
                for (CallEndpoint e : endpoints) {
                    if (!e.getIdentifier().toString().equals(id)) continue;
                    requestCallEndpointChange(e, Runnable::run, new android.os.OutcomeReceiver<Void,
                        android.telecom.CallEndpointException>() {
                        @Override
                        public void onResult(Void result) {
                            Log.i(TAG, "[spike] {\"kind\":\"route_changed\",\"t\":" + System.currentTimeMillis() + "}");
                        }

                        @Override
                        public void onError(@NonNull android.telecom.CallEndpointException error) {
                            Log.w(TAG, "[spike] {\"kind\":\"route_refused\",\"code\":" + error.getCode()
                                + ",\"t\":" + System.currentTimeMillis() + "}");
                        }
                    });
                    return true;
                }
                return false;
            }
            if (id.startsWith("route:")) {
                setAudioRoute(Integer.parseInt(id.substring(6)));
                return true;
            }
            CallAudioState s = audioState;
            if (id.startsWith("bt:") && s != null && Build.VERSION.SDK_INT >= 28) {
                for (android.bluetooth.BluetoothDevice d : s.getSupportedBluetoothDevices()) {
                    if (("bt:" + d.getAddress()).equals(id)) {
                        requestBluetoothAudio(d);
                        return true;
                    }
                }
            }
            return false;
        }

        @Override
        public void onAvailableCallEndpointsChanged(@NonNull List<CallEndpoint> available) {
            synchronized (this) {
                endpoints = new ArrayList<>(available);
            }
            Log.i(TAG, "[spike] {\"kind\":\"endpoints\",\"count\":" + available.size()
                + ",\"t\":" + System.currentTimeMillis() + "}");
            notifyRoutes();
        }

        @Override
        public void onCallEndpointChanged(@NonNull CallEndpoint e) {
            synchronized (this) {
                endpoint = e;
            }
            Log.i(TAG, "[spike] {\"kind\":\"endpoint\",\"type\":\"" + typeOfEndpoint(e.getEndpointType())
                + "\",\"t\":" + System.currentTimeMillis() + "}");
            notifyRoutes();
        }

        @Override
        @SuppressWarnings("deprecation")
        public void onCallAudioStateChanged(CallAudioState state) {
            synchronized (this) {
                audioState = state;
            }
            if (Build.VERSION.SDK_INT < 34) {
                Log.i(TAG, "[spike] {\"kind\":\"audio_state\",\"route\":\"" + typeOfRoute(state.getRoute())
                    + "\",\"t\":" + System.currentTimeMillis() + "}");
                notifyRoutes();
            }
        }

        private void notifyRoutes() {
            Listener l = listener;
            if (l != null) l.onRoutesChanged();
        }

        @Override
        public void onAnswer() {
            setActive();
        }

        @Override
        public void onHold() {
            setOnHold();
        }

        @Override
        public void onUnhold() {
            setActive();
        }

        @Override
        public void onDisconnect() {
            endLocally("telecom_disconnect");
        }

        @Override
        public void onAbort() {
            endLocally("telecom_abort");
        }

        @Override
        public void onReject() {
            endLocally("telecom_reject");
        }

        /** Telecom's own end (headset button, system UI): disconnects LOCAL and tells the listener. */
        private void endLocally(String cause) {
            close();
            Log.i(TAG, "[spike] {\"kind\":\"" + cause + "\",\"t\":" + System.currentTimeMillis() + "}");
            Listener l = listener;
            if (l != null) l.onEnded(cause);
        }

        /** Disconnects LOCAL and destroys the connection; idempotent. */
        void close() {
            if (getState() != STATE_DISCONNECTED) {
                setDisconnected(new DisconnectCause(DisconnectCause.LOCAL));
                destroy();
            }
            if (current == this) current = null;
        }
    }
}
