package ca.erplibre.home.call;

import android.content.Context;
import android.os.Build;
import android.os.PowerManager;
import android.telecom.CallAudioState;
import android.telecom.CallEndpoint;
import android.telecom.Connection;
import android.telecom.DisconnectCause;

import androidx.annotation.NonNull;
import androidx.annotation.RequiresApi;

import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * The app's self-managed Telecom call: VoIP audio, hold and mute
 * capabilities, made DIALING (outgoing) or RINGING (incoming) by
 * CallConnectionService. Telecom's callbacks become call events for the
 * page (CallPlugin.emit); the audio routes go through
 * {@link CallAudioEndpoints}. The connection owns one
 * {@link CallSpeakerGuard}, started at the first {@link #activate()} and
 * stopped at the end, and holds the proximity wake lock while the call is
 * active on the earpiece. Each connection carries a number, the "guard" of
 * its guard's log lines.
 */
@RequiresApi(api = Build.VERSION_CODES.O)
final class CallConnection extends Connection {

    /** Last number given to a connection, counted from 1 in the app's process. */
    private static final AtomicInteger lastId = new AtomicInteger();

    final String callId;
    final boolean incoming;
    final int id = lastId.incrementAndGet();
    private final CallAudioEndpoints endpoints;
    private final CallSpeakerGuard guard;
    private final PowerManager.WakeLock proximity;
    /** The route id the user asked for last, below API 34; null before any request. */
    private volatile String wanted;
    private volatile int telecomRoute = CallSpeakerPolicy.NO_ROUTE;
    private boolean guardStarted;

    CallConnection(Context context, String callId, boolean incoming) {
        this.callId = callId;
        this.incoming = incoming;
        this.endpoints = new CallAudioEndpoints(this, callId);
        this.guard = new CallSpeakerGuard(new CallSpeakerHost(context) {
            @Override
            public boolean isLive() {
                return CallConnectionService.current() == CallConnection.this && getState() != STATE_DISCONNECTED;
            }

            @Override
            public int telecomRoute() {
                return telecomRoute;
            }

            @Override
            public void restoreRoute() {
                endpoints.restore(wanted);
            }

            @Override
            public boolean anyCallLive() {
                CallConnection c = CallConnectionService.current();
                return c != null && c.getState() != STATE_DISCONNECTED;
            }
        }, id, Build.VERSION.SDK_INT);
        PowerManager pm = context.getSystemService(PowerManager.class);
        proximity = pm != null && pm.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK)
            ? pm.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK, "erplibre:call-proximity")
            : null;
        if (proximity != null) proximity.setReferenceCounted(false);
    }

    /** Makes the call active (answers it when incoming) and starts the guard; nothing once disconnected. */
    synchronized void activate() {
        if (getState() == STATE_DISCONNECTED) return;
        if (getState() != STATE_ACTIVE) setActive();
        if (!guardStarted) {
            guardStarted = true;
            guard.start();
        }
        updateProximity();
    }

    synchronized void hold() {
        if (getState() == STATE_ACTIVE) setOnHold();
        updateProximity();
    }

    /** Asks for the route of id; false when the call has no such route. */
    boolean requestEndpoint(String id) {
        if (!endpoints.request(id)) return false;
        if (Build.VERSION.SDK_INT < 34) {
            wanted = id;
            guard.requested(CallRoutes.routeOfId(id));
        }
        return true;
    }

    /** Ends the call with Telecom's code for cause; idempotent. */
    void end(String cause) {
        guard.stop();
        synchronized (this) {
            if (getState() != STATE_DISCONNECTED) {
                setDisconnected(new DisconnectCause(CallCauses.disconnectCode(cause)));
                destroy();
            }
            if (proximity != null && proximity.isHeld()) proximity.release();
        }
        CallConnectionService.connections.forget(this, callId);
    }

    /** The proximity wake lock: held while the call is active on the earpiece. */
    private synchronized void updateProximity() {
        if (proximity == null) return;
        boolean want = getState() == STATE_ACTIVE && telecomRoute == CallAudioState.ROUTE_EARPIECE;
        if (want && !proximity.isHeld()) proximity.acquire();
        else if (!want && proximity.isHeld()) proximity.release(PowerManager.RELEASE_FLAG_WAIT_FOR_NO_PROXIMITY);
    }

    private void emit(String type) {
        CallPlugin.emit(CallPlugin.event(callId, type), true);
    }

    /** Rings with the incoming notification; a silent invitation already shows its own. */
    @Override
    public void onShowIncomingCallUi() {
        CallSession s = CallSession.current();
        if (s != null && callId.equals(s.callId) && !s.silent) {
            CallNotifier.incoming(CallConnectionService.context(), s);
        }
    }

    @Override
    public void onAnswer() {
        emit("answer");
    }

    /**
     * Telecom rejects the invitation: the page is told; with no page
     * listening, the invitation ends natively as rejected, as
     * CallActionReceiver's Decline does.
     */
    @Override
    public void onReject() {
        Context c = CallConnectionService.context();
        CallNotifier.cancelIncoming(c);
        if (CallPlugin.listening()) emit("reject");
        else if (callId.equals(CallSession.currentId())) CallBackend.shared(c).end(callId, "rejected");
    }

    @Override
    public void onDisconnect() {
        hangUp();
    }

    @Override
    public void onAbort() {
        hangUp();
    }

    /**
     * Telecom ends the call (system UI, a Bluetooth headset): the page is
     * told; with no page listening, the call is left natively as
     * CallActionReceiver's Hang up does, so the service and the call's
     * session do not outlive it.
     */
    private void hangUp() {
        end("local");
        if (CallPlugin.listening()) emit("hangup");
        else if (callId.equals(CallSession.currentId())) CallForegroundService.leaveAndEnd(CallConnectionService.context());
    }

    @Override
    public void onHold() {
        emit("hold");
    }

    @Override
    public void onUnhold() {
        emit("unhold");
    }

    @Override
    public void onSilence() {
        CallSession s = CallSession.current();
        if (s != null && callId.equals(s.callId) && getState() == STATE_RINGING) {
            CallNotifier.cancelIncoming(CallConnectionService.context());
            CallNotifier.silent(CallConnectionService.context(), s);
        }
        CallPlugin.emit(CallPlugin.event(callId, "silence"), false);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onCallAudioStateChanged(CallAudioState state) {
        telecomRoute = state.getRoute();
        endpoints.onAudioState(state);
        guard.onAudioState(state.getRoute(), state.getSupportedRouteMask());
        updateProximity();
    }

    @Override
    @RequiresApi(api = 34)
    public void onAvailableCallEndpointsChanged(@NonNull List<CallEndpoint> available) {
        endpoints.onAvailable(available);
    }

    @Override
    @RequiresApi(api = 34)
    public void onCallEndpointChanged(@NonNull CallEndpoint endpoint) {
        endpoints.onCurrent(endpoint);
    }

    @Override
    @RequiresApi(api = 34)
    public void onMuteStateChanged(boolean muted) {
        CallPlugin.emit(CallPlugin.event(callId, "mute").put("muted", muted), false);
    }
}
