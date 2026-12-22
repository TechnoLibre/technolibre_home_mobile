package ca.erplibre.home.call;

import android.app.Notification;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.Log;

import androidx.core.content.ContextCompat;

import ca.erplibre.home.chatpush.ChatPushRuntime;

/**
 * The foreground service of the app's call, type phoneCall|microphone: it
 * holds no work of its own and keeps the process and the microphone in the
 * foreground while the WebView carries the call. It shows the ongoing
 * notification (CallNotifier.ongoing): type phoneCall, plus microphone
 * while the page says the microphone is live.
 *
 * The service is started again only when its call or its types change; a
 * new state or Mute with the same types only posts the notification again.
 * Android refuses to start it, or to add the microphone type, while the
 * app is in the background: the call goes on without it, and the refusal
 * is logged. A service already in the foreground keeps the types it holds
 * when Android refuses new ones.
 *
 * Every startForegroundService owes a startForeground: stopService is
 * never called while a start is pending, the pending onStartCommand then
 * enters the foreground with a bare notification and stops the service.
 * {@link CallServiceSlot} holds that state and decides.
 *
 * Swiping the app away from Recents ends the call natively (onTaskRemoved):
 * leave_call with the session the call keeps in memory, the Telecom call
 * disconnected LOCAL, then the service stops once leave_call has
 * answered or failed.
 */
public class CallForegroundService extends Service {

    private static final String EXTRA_CALL_ID = "callId";
    static final CallServiceSlot slot = new CallServiceSlot();

    /**
     * Starts the service for callId, with the microphone type while mic is
     * live; a service already in the foreground for callId with the same
     * types only shows the notification again.
     */
    static void update(Context c, String callId, boolean mic) {
        if (callId == null) return;
        if (slot.want(callId, mic)) start(c, callId);
        else refresh(c);
    }

    /** Shows Mute or Unmute after the page's state. */
    static void setMuted(Context c, boolean value) {
        slot.setMuted(value);
        refresh(c);
    }

    /**
     * Posts the ongoing notification again while the service is in the
     * foreground for the call, under the slot's lock: a refresh never races
     * a stop.
     */
    private static void refresh(Context c) {
        CallSession s = CallSession.current();
        if (s == null) return;
        slot.whileServing(s.callId, () ->
            CallNotifier.post(c, CallNotifier.ID_ONGOING, CallNotifier.ongoing(c, s, slot.muted())));
    }

    /** startForegroundService for callId, whose start want() counted as owed. */
    private static void start(Context c, String callId) {
        Intent i = new Intent(c, CallForegroundService.class).putExtra(EXTRA_CALL_ID, callId);
        try {
            ContextCompat.startForegroundService(c, i);
        } catch (RuntimeException e) {
            slot.startRefused();
            // Android 12+ refuses a foreground service started from the background.
            Log.w(CallPlugin.TAG, "call service not started: " + e.getClass().getSimpleName());
        }
    }

    /** Stops the service, now or at its pending start, unless a native leave_call is on its way. */
    static void stop(Context c) {
        if (slot.stop()) stopService(c);
    }

    private static void stopService(Context c) {
        c.stopService(new Intent(c, CallForegroundService.class));
    }

    /**
     * Ends the call natively: leave_call on its session (on a thread),
     * then the backend's end with cause "local". The service stops when
     * leave_call is over. Nothing happens without a call.
     */
    static void leaveAndEnd(Context c) {
        CallSession s = CallSession.current();
        if (s == null) return;
        Context app = c.getApplicationContext();
        Handler main = new Handler(Looper.getMainLooper());
        slot.leaveStarted();
        Runnable done = () -> main.post(() -> {
            if (slot.leaveDone()) stopService(app);
        });
        try {
            ChatPushRuntime.get(app).leaveCallAsync(s.configId, s.channelId, CallSession.live(), done);
        } catch (RuntimeException e) {
            Log.w(CallPlugin.TAG, "leave_call not sent: " + e.getClass().getSimpleName());
            done.run();
        }
        CallBackend b = CallBackend.shared(app);
        if (b != null) b.end(s.callId, "local");
        else CallSession.drop(s.callId);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String callId = intent == null ? null : intent.getStringExtra(EXTRA_CALL_ID);
        CallSession s = CallSession.current();
        boolean live = slot.wants(callId) && s != null && callId.equals(s.callId);
        // startForeground is owed to startForegroundService, even for a call that is over.
        boolean foreground;
        if (live) {
            Notification n = CallNotifier.ongoing(this, s, slot.muted());
            foreground = slot.enter(s.callId, mic -> enterForeground(n, mic));
        } else {
            foreground = enterForeground(CallNotifier.ended(this), false);
        }
        switch (slot.served(callId, live && foreground)) {
            case KEEP:
            case WAIT_FOR_LEAVE:
                return START_NOT_STICKY;
            default:
                // The call is over, was stopped meanwhile, or Android refused the foreground.
                stopForeground(STOP_FOREGROUND_REMOVE);
                // A newer pending start keeps the service: its own onStartCommand decides.
                stopSelf(startId);
                return START_NOT_STICKY;
        }
    }

    /** startForeground with phoneCall, plus microphone when mic; false when Android refuses it. */
    private boolean enterForeground(Notification n, boolean mic) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                int types = ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL
                    | (mic ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE : 0);
                startForeground(CallNotifier.ID_ONGOING, n, types);
            } else {
                startForeground(CallNotifier.ID_ONGOING, n);
            }
            return true;
        } catch (RuntimeException e) {
            Log.w(CallPlugin.TAG, "call service refused" + (mic ? " with the microphone: " : ": ")
                + e.getClass().getSimpleName());
            return false;
        }
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        super.onTaskRemoved(rootIntent);
        leaveAndEnd(this);
    }

    @Override
    public void onDestroy() {
        slot.destroyed();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
