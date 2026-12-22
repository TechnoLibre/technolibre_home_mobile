package ca.erplibre.home.call;

import android.content.Context;
import android.media.AudioManager;
import android.os.PowerManager;
import android.telecom.CallAudioState;

import com.getcapacitor.JSObject;

/**
 * The app's calls without Telecom, below Android 8 (API 24 and 25), where
 * self-managed calls do not exist. An outgoing call starts the call service
 * (CallForegroundService, no service type below API 29) with its ongoing
 * notification; an invitation rings with the plain notification of
 * CallNotifier (PRIORITY_HIGH with sound and vibration, heads-up), or
 * shows without ringing when silent, and its Answer starts the service.
 *
 * The backend owns the audio: at the first "active" state it takes
 * MODE_IN_COMMUNICATION and the transient audio focus of the voice stream,
 * and applies the route the page chose; at the end it gives the focus back,
 * turns the speakerphone off and restores the mode it found, MODE_NORMAL
 * when that mode was already MODE_IN_COMMUNICATION (the WebView takes it
 * when its microphone opens, and gives it back on its own when the stream
 * closes, before or after the end). The routes are the earpiece and the
 * speaker, switched by setSpeakerphoneOn; the route is asserted again at
 * each "active" state, after any request of the WebView. There is no hold:
 * "held" changes nothing but the notification, and no hold event is sent.
 * The proximity wake lock is held while the call is active off the speaker.
 *
 * Every Android call goes through {@link Platform}: the constructor that
 * takes a Context makes nothing until the first call, so a plain JVM test
 * builds it with null. Methods are synchronized: the plugin thread and the
 * notification buttons (main looper) both reach them.
 */
final class CallLegacyBackend implements CallBackend {

    /** What the backend asks of Android; a plain JVM test gives its own. */
    interface Platform {
        int audioMode();

        void setAudioMode(int mode);

        boolean speakerphoneOn();

        void setSpeakerphoneOn(boolean on);

        /** Asks the transient audio focus of the voice-call stream. */
        void requestAudioFocus();

        void abandonAudioFocus();

        /** Holds or releases the proximity wake lock. */
        void proximity(boolean held);

        /** Shows the invitation s: ringing, or without sound when silent. */
        void invitation(CallSession s, boolean silent);

        void cancelInvitation();

        void missed(CallSession s);

        /** Starts the call service for callId, or refreshes it (CallForegroundService.update). */
        void serve(String callId, boolean micLive);

        /** Shows Mute or Unmute in the ongoing notification. */
        void setMuted(boolean muted);

        void stopService();

        /** Sends ev to the page, not kept for a later listener. */
        void emit(JSObject ev);
    }

    static final String EARPIECE = "earpiece";
    static final String SPEAKER = "speaker";

    private final Context context;
    private Platform platform;
    /** Whether the backend holds the mode and the focus for the call. */
    private boolean engaged;
    /** The mode found when the backend took MODE_IN_COMMUNICATION. */
    private int modeBefore;
    /** The route the page chose: the speaker, else the earpiece. */
    private boolean speaker;

    /** A backend on Android's services, made at its first call; c may be null until then. */
    CallLegacyBackend(Context c) {
        this.context = c;
    }

    CallLegacyBackend(Platform platform) {
        this.context = null;
        this.platform = platform;
    }

    private Platform platform() {
        if (platform == null) platform = new AndroidPlatform(context);
        return platform;
    }

    private static boolean isCurrent(String callId) {
        return callId != null && callId.equals(CallSession.currentId());
    }

    @Override
    public synchronized boolean startOutgoing(String callId) {
        if (!isCurrent(callId)) return false;
        speaker = false;
        platform().serve(callId, false);
        return true;
    }

    @Override
    public synchronized boolean reportIncoming(String callId, boolean silent) {
        CallSession s = CallSession.current();
        if (s == null || !s.callId.equals(callId)) return false;
        speaker = false;
        platform().invitation(s, silent);
        return true;
    }

    @Override
    public synchronized void setState(String callId, String state, boolean micLive) {
        if (!isCurrent(callId)) return;
        Platform p = platform();
        if ("connecting".equals(state) || "active".equals(state)) p.cancelInvitation();
        if ("active".equals(state)) engage(p);
        p.serve(callId, micLive);
        emitRoutes(p, callId);
    }

    /** Takes the mode and the focus once, then applies the chosen route. */
    private void engage(Platform p) {
        if (!engaged) {
            engaged = true;
            modeBefore = p.audioMode();
            p.setAudioMode(AudioManager.MODE_IN_COMMUNICATION);
            p.requestAudioFocus();
        }
        applyRoute(p);
    }

    private void applyRoute(Platform p) {
        p.setSpeakerphoneOn(speaker);
        p.proximity(!speaker);
    }

    @Override
    public synchronized void setMuted(String callId, boolean muted) {
        if (isCurrent(callId)) platform().setMuted(muted);
    }

    /** "earpiece" or "speaker"; applied now once active, else at "active". */
    @Override
    public synchronized boolean requestEndpoint(String callId, String endpointId) {
        if (!isCurrent(callId) || !(EARPIECE.equals(endpointId) || SPEAKER.equals(endpointId))) return false;
        speaker = SPEAKER.equals(endpointId);
        Platform p = platform();
        if (engaged) applyRoute(p);
        emitRoutes(p, callId);
        return true;
    }

    /** The "endpoints" event (earpiece, speaker) and the "endpoint" event of the chosen route. */
    private void emitRoutes(Platform p, String callId) {
        JSObject list = CallPlugin.event(callId, "endpoints");
        list.put("endpoints", CallRoutes.toJson(
            CallRoutes.fromMask(CallAudioState.ROUTE_EARPIECE | CallAudioState.ROUTE_SPEAKER, null)));
        p.emit(list);
        p.emit(CallPlugin.event(callId, "endpoint").put("endpoint", speaker ? SPEAKER : EARPIECE));
    }

    @Override
    public synchronized void end(String callId, String cause) {
        CallSession s = CallSession.current();
        if (s == null || callId == null || !callId.equals(s.callId)) {
            CallRegistry.get().end(callId);
            return;
        }
        Platform p = platform();
        if (engaged) {
            engaged = false;
            p.setSpeakerphoneOn(false);
            p.setAudioMode(modeBefore == AudioManager.MODE_IN_COMMUNICATION ? AudioManager.MODE_NORMAL : modeBefore);
            p.abandonAudioFocus();
        }
        speaker = false;
        p.proximity(false);
        p.cancelInvitation();
        if ("missed".equals(cause)) p.missed(s);
        p.stopService();
        CallRegistry.get().end(callId);
        CallSession.drop(callId);
    }

    /** The platform on AudioManager, PowerManager, CallNotifier, CallForegroundService and CallPlugin. */
    private static final class AndroidPlatform implements Platform {
        private final Context context;
        private final AudioManager audio;
        private final PowerManager.WakeLock proximityLock;
        private final AudioManager.OnAudioFocusChangeListener focus = change -> {
            // The call keeps its audio whatever another app asks.
        };

        AndroidPlatform(Context c) {
            context = c.getApplicationContext();
            audio = context.getSystemService(AudioManager.class);
            PowerManager pm = context.getSystemService(PowerManager.class);
            proximityLock = pm != null && pm.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK)
                ? pm.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK, "erplibre:call-proximity")
                : null;
            if (proximityLock != null) proximityLock.setReferenceCounted(false);
        }

        @Override
        public int audioMode() {
            return audio == null ? AudioManager.MODE_NORMAL : audio.getMode();
        }

        @Override
        public void setAudioMode(int mode) {
            if (audio != null) audio.setMode(mode);
        }

        @Override
        @SuppressWarnings("deprecation")
        public boolean speakerphoneOn() {
            return audio != null && audio.isSpeakerphoneOn();
        }

        @Override
        @SuppressWarnings("deprecation")
        public void setSpeakerphoneOn(boolean on) {
            if (audio != null) audio.setSpeakerphoneOn(on);
        }

        @Override
        @SuppressWarnings("deprecation")
        public void requestAudioFocus() {
            if (audio != null) {
                audio.requestAudioFocus(focus, AudioManager.STREAM_VOICE_CALL, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT);
            }
        }

        @Override
        @SuppressWarnings("deprecation")
        public void abandonAudioFocus() {
            if (audio != null) audio.abandonAudioFocus(focus);
        }

        @Override
        public void proximity(boolean held) {
            if (proximityLock == null) return;
            if (held && !proximityLock.isHeld()) proximityLock.acquire();
            else if (!held && proximityLock.isHeld()) {
                proximityLock.release(PowerManager.RELEASE_FLAG_WAIT_FOR_NO_PROXIMITY);
            }
        }

        @Override
        public void invitation(CallSession s, boolean silent) {
            if (silent) CallNotifier.silent(context, s);
            else CallNotifier.incoming(context, s);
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
        public void emit(JSObject ev) {
            CallPlugin.emit(ev, false);
        }
    }
}
