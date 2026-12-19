package ca.erplibre.home.spike;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import androidx.core.content.ContextCompat;

/**
 * Throwaway call spike: keeps AudioManager's speakerphone flag in line with
 * the route Telecom reports for the live call, and logs the Bluetooth SCO
 * audio state. Every method runs on the main looper, like the Connection
 * callbacks and the receivers it registers.
 *
 * One guard per connection, numbered by {@link #id}. A guard acts only
 * while its connection is the live call ({@link Host#isLive()}):
 * ACTION_SPEAKERPHONE_STATE_CHANGED reaches every registered receiver, and
 * a guard left registered past its call would judge each broadcast
 * against the route of a call that is over, and set the flag for it. At
 * its next event, a guard whose connection is no longer live logs
 * guard_stale and stops itself.
 *
 * AudioService keeps one speakerphone request per client, keyed by the
 * binder of each AudioManager instance, and applies the newest request of
 * the process that owns the audio mode (see {@link SpeakerphonePolicy}).
 * The app's setSpeakerphoneOn wins because it is the newest, not because
 * it shares an AudioManager instance with the WebView; a later request of
 * the WebView takes over again, which the next check sees. The flag is
 * checked {@link #SETTLE_MS} after the last route Telecom reports or the
 * last ACTION_SPEAKERPHONE_STATE_CHANGED (API 29+; below, the check after
 * the route is the only one): Telecom answers the WebView's speakerphone
 * request by moving to SPEAKER, and a check before that answer would
 * undo a change Telecom is about to report. A new schedule replaces the
 * pending check, and a route change voids the pending check and the
 * pending readback (see {@link SpeakerphonePolicy}); a check reads the
 * route of the connection's latest CallAudioState
 * ({@link Host#telecomRoute()}), the route the same callback recorded in
 * the policy. After a correction the flag is read back at once and, when
 * it still differs, again {@link #READBACK_SETTLE_MS} later, since
 * AudioService applies the request through its device broker and not
 * within the call. From Android 12 on, Telecom and the WebView select the
 * device with setCommunicationDevice and the flag is only logged, never
 * set.
 *
 * Log lines, tag SpikeCall, so that the WebView console's pruning never
 * drops them; "guard" is the {@link #id} of the guard that wrote the line:
 * {"kind":"speakerphone","guard":n,"on":bool,"route":type,"by":"telecom|corrected|ineffective|limit|cleared"}
 * — telecom: the flag already matches the route; corrected: the app set it
 * and isSpeakerphoneOn(), read back right after or once settled, matches
 * the route;
 * ineffective: the app set it and the value read back once settled still
 * differs, as when the app's request is not the one AudioService applies;
 * limit: it is wrong and stays so (corrections spent, or Android 12+);
 * cleared: the app requested it off after the call, logged at the first
 * request only. "route" is the route the line was judged on. After a
 * correction "on" is the value read back, never the value requested; a
 * correction whose route Telecom left before the readback logs no line,
 * the new route's check does.
 * {"kind":"guard_stale","guard":n} when a guard stops itself because its
 * connection is no longer the live call.
 * {"kind":"sco","guard":n,"state":...,"previous":...,"initial":bool} for
 * each SCO audio state broadcast, the sticky one delivered at registration
 * included. It reports the SCO state AudioService broadcasts, which can
 * stay disconnected while the audio HAL records through a Bluetooth SCO
 * device that another client of AudioService started: a hint, not the
 * route.
 * {"kind":"route_restore","guard":n,"wanted":type,"from":type,"attempt":n}
 * and {"kind":"route_restore","guard":n,"wanted":type,"gave_up":true} for
 * the route asked again.
 */
final class SpikeAudioGuard {

    /** The guard's connection, as the guard sees it. */
    interface Host {
        /** Asks Telecom again for the route the page chose. */
        void restoreRoute();

        /**
         * The route of the latest CallAudioState Telecom delivered to the
         * connection, or NO_ROUTE before the first. Called with the
         * guard's lock held: must not take the connection's lock.
         */
        int telecomRoute();

        /**
         * Whether the connection is still the live call: the service's
         * current connection, not disconnected. Called with the guard's
         * lock held: must not take the connection's lock.
         */
        boolean isLive();
    }

    static final long SETTLE_MS = 400;
    /** Delay before the flag is read again after a correction that did not show at once. */
    static final long READBACK_SETTLE_MS = 300;
    /** Delays after the call ends at which a speakerphone flag still on is turned off. */
    private static final long[] CLEAR_DELAYS_MS = {0, 2000, 5000};

    private final Context context;
    private final AudioManager audio;
    private final Host host;
    /** Number of the guard in its log lines, the one of its connection. */
    private final int id;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final SpeakerphonePolicy policy = new SpeakerphonePolicy();
    /** The check posted last, removed when another replaces it; its ticket voids it anyway. */
    private Runnable pendingCheck;
    /** The settled readback posted last; a route change voids its ticket. */
    private Runnable pendingReadback;
    private final boolean corrects = Build.VERSION.SDK_INT < 31;
    private BroadcastReceiver speakerReceiver;
    private BroadcastReceiver scoReceiver;
    /** Set by {@link #stop()}: Telecom may still report a route after the call ends. */
    private volatile boolean stopped = false;

    SpikeAudioGuard(Context context, Host host, int id) {
        this.context = context.getApplicationContext();
        this.audio = this.context.getSystemService(AudioManager.class);
        this.host = host;
        this.id = id;
    }

    /** Registers the speakerphone and SCO receivers; called once per call. */
    void start() {
        if (Build.VERSION.SDK_INT >= 29) {
            speakerReceiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context c, Intent intent) {
                    scheduleCheck();
                }
            };
            ContextCompat.registerReceiver(context, speakerReceiver,
                new IntentFilter(AudioManager.ACTION_SPEAKERPHONE_STATE_CHANGED),
                ContextCompat.RECEIVER_NOT_EXPORTED);
        }
        scoReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent intent) {
                int state = intent.getIntExtra(AudioManager.EXTRA_SCO_AUDIO_STATE, Integer.MIN_VALUE);
                int previous = intent.getIntExtra(AudioManager.EXTRA_SCO_AUDIO_PREVIOUS_STATE, Integer.MIN_VALUE);
                Log.i(SpikeConnectionService.TAG, "[spike] {\"kind\":\"sco\",\"guard\":" + id
                    + ",\"state\":\"" + scoState(state)
                    + "\",\"previous\":\"" + scoState(previous) + "\",\"initial\":" + isInitialStickyBroadcast()
                    + ",\"t\":" + System.currentTimeMillis() + "}");
            }
        };
        // Exported: ACTION_SCO_AUDIO_STATE_UPDATED is a protected broadcast,
        // only the system sends it. Below API 33, RECEIVER_NOT_EXPORTED
        // registers with a permission the sender must hold, and the sticky
        // copy replayed at registration has no sender to hold it, so it
        // never arrives; RECEIVER_EXPORTED registers without a permission
        // there, and with the flag from API 33 on.
        ContextCompat.registerReceiver(context, scoReceiver,
            new IntentFilter(AudioManager.ACTION_SCO_AUDIO_STATE_UPDATED), ContextCompat.RECEIVER_EXPORTED);
    }

    static String scoState(int state) {
        switch (state) {
            case AudioManager.SCO_AUDIO_STATE_DISCONNECTED: return "disconnected";
            case AudioManager.SCO_AUDIO_STATE_CONNECTED: return "connected";
            case AudioManager.SCO_AUDIO_STATE_CONNECTING: return "connecting";
            case AudioManager.SCO_AUDIO_STATE_ERROR: return "error";
            case Integer.MIN_VALUE: return "none";
            default: return String.valueOf(state);
        }
    }

    /** The page asked for this CallAudioState route. */
    synchronized void requested(int route) {
        policy.requested(route);
    }

    /**
     * Telecom reports a new audio state: asks the wanted route again when
     * Telecom left it for SPEAKER, and checks the speakerphone flag once
     * the routes settle.
     */
    synchronized void onAudioState(int route, int supportedMask) {
        if (!acts()) return;
        int wanted = policy.wanted();
        switch (policy.onRoute(route, supportedMask, System.currentTimeMillis())) {
            case REQUEST:
                Log.i(SpikeConnectionService.TAG, "[spike] {\"kind\":\"route_restore\",\"guard\":" + id
                    + ",\"wanted\":\""
                    + SpikeConnectionService.typeOfRoute(wanted) + "\",\"from\":\""
                    + SpikeConnectionService.typeOfRoute(route) + "\",\"attempt\":" + policy.restoreAttempts()
                    + ",\"t\":" + System.currentTimeMillis() + "}");
                host.restoreRoute();
                break;
            case GIVE_UP:
                Log.w(SpikeConnectionService.TAG, "[spike] {\"kind\":\"route_restore\",\"guard\":" + id
                    + ",\"wanted\":\""
                    + SpikeConnectionService.typeOfRoute(wanted) + "\",\"gave_up\":true,\"t\":"
                    + System.currentTimeMillis() + "}");
                break;
            default:
                break;
        }
        scheduleCheck();
    }

    /**
     * Whether the guard still acts: not stopped, and its connection is the
     * live call. A guard whose connection is no longer live logs
     * guard_stale and stops itself, which unregisters its receivers and
     * drops its pending check and readback.
     */
    private synchronized boolean acts() {
        if (stopped) return false;
        if (host.isLive()) return true;
        Log.w(SpikeConnectionService.TAG, staleLine(id, System.currentTimeMillis()));
        stop();
        return false;
    }

    /** Runs {@link #checkSpeakerphone} {@link #SETTLE_MS} from now, replacing a pending check. */
    private synchronized void scheduleCheck() {
        if (!acts()) return;
        if (pendingCheck != null) handler.removeCallbacks(pendingCheck);
        int ticket = policy.scheduleCheck();
        pendingCheck = () -> checkSpeakerphone(ticket);
        handler.postDelayed(pendingCheck, SETTLE_MS);
    }

    /**
     * One debounced check, while the guard acts: drops the check when its
     * ticket is void or the connection's route is not the one recorded,
     * and corrects or logs the flag against that route.
     */
    @SuppressWarnings("deprecation")
    private synchronized void checkSpeakerphone(int ticket) {
        if (!acts() || audio == null) return;
        int route = host.telecomRoute();
        if (!policy.checkStands(ticket, route)) return;
        boolean on = audio.isSpeakerphoneOn();
        SpeakerphonePolicy.Speaker decision;
        if (corrects) decision = policy.check(on, System.currentTimeMillis());
        else if (on == SpeakerphonePolicy.wantedSpeakerphone(route)) decision = SpeakerphonePolicy.Speaker.MATCH;
        else decision = SpeakerphonePolicy.Speaker.LIMIT;
        if (decision == SpeakerphonePolicy.Speaker.CORRECT) {
            audio.setSpeakerphoneOn(SpeakerphonePolicy.wantedSpeakerphone(route));
            readBack(policy.correctionTicket(), false);
            return;
        }
        logSpeakerphone(on, route, decision == SpeakerphonePolicy.Speaker.LIMIT ? "limit" : "telecom");
    }

    /**
     * Reads the flag and Telecom's route after a correction, while the
     * guard acts: logs "corrected" or "ineffective" for that route, posts
     * the settled read when the first one still differs, and logs nothing
     * once Telecom has reported another route.
     */
    @SuppressWarnings("deprecation")
    private synchronized void readBack(int ticket, boolean settled) {
        if (!acts()) return;
        int route = host.telecomRoute();
        boolean on = audio.isSpeakerphoneOn();
        switch (policy.readBack(ticket, route, on, settled)) {
            case CORRECTED:
                logSpeakerphone(on, route, "corrected");
                break;
            case INEFFECTIVE:
                logSpeakerphone(on, route, "ineffective");
                break;
            case SETTLE:
                if (pendingReadback != null) handler.removeCallbacks(pendingReadback);
                pendingReadback = () -> readBack(ticket, true);
                handler.postDelayed(pendingReadback, READBACK_SETTLE_MS);
                break;
            default:
                break;
        }
    }

    private void logSpeakerphone(boolean on, int route, String by) {
        Log.i(SpikeConnectionService.TAG, speakerphoneLine(id, on, SpikeConnectionService.typeOfRoute(route), by,
            System.currentTimeMillis()));
    }

    /** The speakerphone log line of guard {@code guard} (see the class comment), {@code t} in epoch ms. */
    static String speakerphoneLine(int guard, boolean on, String route, String by, long t) {
        return "[spike] {\"kind\":\"speakerphone\",\"guard\":" + guard + ",\"on\":" + on + ",\"route\":\""
            + route + "\",\"by\":\"" + by + "\",\"t\":" + t + "}";
    }

    /** The log line of guard {@code guard} stopping itself, its connection no longer live. */
    static String staleLine(int guard, long t) {
        return "[spike] {\"kind\":\"guard_stale\",\"guard\":" + guard + ",\"t\":" + t + "}";
    }

    /**
     * The call ended: unregisters the receivers and requests the
     * speakerphone off now and at {@link #CLEAR_DELAYS_MS}, while no other
     * call has started (see {@link SpeakerphonePolicy#afterCall}). The
     * WebView restores the flag it saved when its microphone stream closes,
     * after the call; without this, the app's stored request "on" makes the
     * next call start on the loudspeaker whatever Telecom routes. While the
     * app's process does not own the audio mode, or the app's request is not
     * that process's newest, the request "off" changes no routing and sends
     * no broadcast. Also called by {@link #acts()} when the connection is
     * no longer the live call. Idempotent.
     */
    synchronized void stop() {
        if (stopped) return;
        stopped = true;
        if (pendingCheck != null) handler.removeCallbacks(pendingCheck);
        if (pendingReadback != null) handler.removeCallbacks(pendingReadback);
        pendingCheck = null;
        pendingReadback = null;
        unregister(speakerReceiver);
        unregister(scoReceiver);
        speakerReceiver = null;
        scoReceiver = null;
        if (!corrects || audio == null) return;
        for (long delay : CLEAR_DELAYS_MS) {
            handler.postDelayed(this::clearAfterCall, delay);
        }
    }

    /** One check after the call: requests the speakerphone off unless a call is live. */
    @SuppressWarnings("deprecation")
    private synchronized void clearAfterCall() {
        SpeakerphonePolicy.Clear decision = policy.afterCall(SpikeConnectionService.current != null);
        if (decision == SpeakerphonePolicy.Clear.SKIP) return;
        audio.setSpeakerphoneOn(false);
        if (decision != SpeakerphonePolicy.Clear.SEND_LOGGED) return;
        Log.i(SpikeConnectionService.TAG, speakerphoneLine(id, false, "none", "cleared", System.currentTimeMillis()));
    }

    private void unregister(BroadcastReceiver receiver) {
        if (receiver == null) return;
        try {
            context.unregisterReceiver(receiver);
        } catch (IllegalArgumentException ignored) {
            // Already unregistered
        }
    }
}
