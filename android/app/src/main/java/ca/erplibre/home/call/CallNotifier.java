package ca.erplibre.home.call;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;

import ca.erplibre.home.MainActivity;
import ca.erplibre.home.R;
import ca.erplibre.home.chatpush.ChatPushOpen;

import java.security.SecureRandom;

/**
 * The notifications of the app's calls. Incoming and silent invitations are
 * plain NotificationCompat notifications (CATEGORY_CALL, Answer and
 * Decline; PRIORITY_HIGH for a ringing one, PRIORITY_LOW for a silent one,
 * which matters below Android 8 only), never the incoming-call CallStyle
 * nor a full-screen intent: Android 12+ rejects an incoming CallStyle
 * without a foreground service. Only the ongoing notification is
 * CallStyle.forOngoingCall, and only CallForegroundService posts it:
 * through startForeground, and again by id while it is in the foreground.
 *
 * Answer opens MainActivity with {@link #EXTRA_ANSWER} = the call id and
 * {@link #EXTRA_KEY} = a random key made once per process: MainActivity is
 * exported, so {@link #takeAnswer} accepts only an intent carrying that key.
 * Decline, Mute and Hang up are broadcasts to CallActionReceiver, which is
 * not exported.
 */
public final class CallNotifier {

    public static final String CHANNEL_INCOMING = "chat_call_incoming";
    public static final String CHANNEL_SILENT = "chat_call_silent";
    public static final String CHANNEL_ONGOING = "chat_call_ongoing";
    public static final int ID_ONGOING = 9301;
    public static final int ID_INCOMING = 9302;
    public static final int ID_MISSED = 9303;

    static final String EXTRA_ANSWER = "call_answer";
    static final String EXTRA_KEY = "call_answer_key";
    private static final String ACTION_ANSWER = "ca.erplibre.home.call.ANSWER";

    /** The key of this process's Answer intents; an intent from an earlier process holds another. */
    private static final String KEY = newKey();

    private CallNotifier() {}

    private static String newKey() {
        byte[] b = new byte[16];
        new SecureRandom().nextBytes(b);
        StringBuilder sb = new StringBuilder();
        for (byte x : b) sb.append(String.format(java.util.Locale.ROOT, "%02x", x & 0xff));
        return sb.toString();
    }

    /** Creates the three call channels; API 26+, a no-op below. Existing channels get their name again. */
    public static void ensureChannels(Context c) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel incoming = new NotificationChannel(CHANNEL_INCOMING,
            c.getString(R.string.call_channel_incoming), NotificationManager.IMPORTANCE_HIGH);
        incoming.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE), new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build());
        incoming.enableVibration(true);
        nm.createNotificationChannel(incoming);
        NotificationChannel silent = new NotificationChannel(CHANNEL_SILENT,
            c.getString(R.string.call_channel_silent), NotificationManager.IMPORTANCE_LOW);
        silent.setSound(null, null);
        silent.enableVibration(false);
        nm.createNotificationChannel(silent);
        NotificationChannel ongoing = new NotificationChannel(CHANNEL_ONGOING,
            c.getString(R.string.call_channel_ongoing), NotificationManager.IMPORTANCE_LOW);
        ongoing.setSound(null, null);
        ongoing.setShowBadge(false);
        nm.createNotificationChannel(ongoing);
    }

    /** Rings for the invitation s: insistent ringtone and vibration on {@link #CHANNEL_INCOMING}. */
    public static void incoming(Context c, CallSession s) {
        post(c, ID_INCOMING, invitation(c, s, CHANNEL_INCOMING, true));
    }

    /** Shows the invitation s without sound nor vibration, on {@link #CHANNEL_SILENT}. */
    public static void silent(Context c, CallSession s) {
        post(c, ID_INCOMING, invitation(c, s, CHANNEL_SILENT, false));
    }

    /** Removes the invitation's notification, its ringing with it. */
    public static void cancelIncoming(Context c) {
        NotificationManagerCompat.from(c).cancel(ID_INCOMING);
    }

    private static Notification invitation(Context c, CallSession s, String channel, boolean ring) {
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, channel)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setContentTitle(s.name)
            .setContentText(s.labels.incoming)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(ring ? NotificationCompat.PRIORITY_HIGH : NotificationCompat.PRIORITY_LOW)
            .setOngoing(true)
            .setAutoCancel(false)
            .setContentIntent(ChatPushOpen.channel(c, s.configId, s.channelId))
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, s.labels.decline,
                CallActionReceiver.intent(c, CallActionReceiver.ACTION_DECLINE, s.callId, false))
            .addAction(android.R.drawable.sym_action_call, s.labels.answer, answerIntent(c, s.callId));
        if (ring && Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            b.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE), AudioManager.STREAM_RING);
            b.setDefaults(Notification.DEFAULT_VIBRATE);
        }
        if (!ring) b.setSilent(true);
        Notification n = b.build();
        if (ring) n.flags |= Notification.FLAG_INSISTENT;
        return n;
    }

    private static PendingIntent answerIntent(Context c, String callId) {
        Intent i = new Intent(c, MainActivity.class)
            .setAction(ACTION_ANSWER)
            .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(EXTRA_ANSWER, callId)
            .putExtra(EXTRA_KEY, KEY);
        return PendingIntent.getActivity(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /**
     * The call id an Answer intent asks to answer, or null: no extra, a
     * relaunch from Recents, or a key that is not this process's. Both
     * extras are removed whatever the answer, so one intent answers once.
     * An intent whose extras cannot be read is null.
     */
    public static String takeAnswer(Intent i) {
        if (i == null) return null;
        try {
            if (!i.hasExtra(EXTRA_ANSWER)) return null;
            String callId = i.getStringExtra(EXTRA_ANSWER);
            String key = i.getStringExtra(EXTRA_KEY);
            i.removeExtra(EXTRA_ANSWER);
            i.removeExtra(EXTRA_KEY);
            return answerOf(callId, key, (i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0);
        } catch (RuntimeException e) {
            return null;
        }
    }

    /**
     * The call id an Answer asks to answer, from its extras: callId when
     * key is this process's key and the launch is not a relaunch from
     * Recents (fromHistory), else null.
     */
    static String answerOf(String callId, String key, boolean fromHistory) {
        return !fromHistory && KEY.equals(key) ? callId : null;
    }

    /** This process's key, for the tests. */
    static String key() {
        return KEY;
    }

    /**
     * The ongoing notification of the call s: CallStyle.forOngoingCall with
     * Hang up, plus Mute or Unmute after muted; a tap opens the call's
     * conversation. Posted by CallForegroundService, through startForeground
     * or again by its id.
     */
    static Notification ongoing(Context c, CallSession s, boolean muted) {
        // CallStyle refuses a person without a name.
        String who = !s.name.isEmpty() ? s.name : !s.labels.ongoing.isEmpty() ? s.labels.ongoing : "ERPLibre";
        Person caller = new Person.Builder().setName(who).build();
        NotificationCompat.CallStyle style = NotificationCompat.CallStyle.forOngoingCall(caller,
            CallActionReceiver.intent(c, CallActionReceiver.ACTION_HANGUP, s.callId, false));
        return new NotificationCompat.Builder(c, CHANNEL_ONGOING)
            .setSmallIcon(android.R.drawable.sym_action_call)
            .setContentTitle(s.name)
            .setContentText(s.labels.ongoing)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setStyle(style)
            .setContentIntent(ChatPushOpen.channel(c, s.configId, s.channelId))
            .addAction(muted ? android.R.drawable.ic_lock_silent_mode_off : android.R.drawable.ic_lock_silent_mode,
                muted ? s.labels.unmute : s.labels.mute,
                CallActionReceiver.intent(c, CallActionReceiver.ACTION_MUTE, s.callId, !muted))
            .build();
    }

    /** A bare notification of the ongoing channel, for a start of the call service after its call ended. */
    static Notification ended(Context c) {
        return new NotificationCompat.Builder(c, CHANNEL_ONGOING)
            .setSmallIcon(android.R.drawable.sym_action_call)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setSilent(true)
            .build();
    }

    /** The missed call s: a notification on the silent channel whose tap opens the conversation. */
    static void missed(Context c, CallSession s) {
        Notification n = new NotificationCompat.Builder(c, CHANNEL_SILENT)
            .setSmallIcon(android.R.drawable.stat_notify_missed_call)
            .setContentTitle(s.name)
            .setContentText(s.labels.missed)
            .setCategory(NotificationCompat.CATEGORY_MISSED_CALL)
            .setAutoCancel(true)
            .setContentIntent(ChatPushOpen.channel(c, s.configId, s.channelId))
            .build();
        post(c, ID_MISSED, n);
    }

    /** Posts n; without the notification permission Android drops it, and so does this. */
    static void post(Context c, int id, Notification n) {
        try {
            NotificationManagerCompat.from(c).notify(id, n);
        } catch (SecurityException e) {
            // POST_NOTIFICATIONS refused (API 33+): nothing is shown.
        }
    }
}
