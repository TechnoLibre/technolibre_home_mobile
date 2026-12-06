package ca.erplibre.home.chatpush;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import androidx.core.app.NotificationCompat;
import ca.erplibre.home.ForegroundNotice;

/**
 * The foreground notification of the chat realtime service (levels 1 and
 * 2): its own id and its own channel, apart from the SMS gateway's. The
 * channel's name is the mirrored channel_realtime string, renamed at the
 * service's next start after the app's language changes; its importance
 * (LOW) is fixed at creation.
 *
 * The channel id starts with neither "chat." nor "inbox.", the prefixes of
 * the per-server channels ChatNotifier.syncChannels deletes once their
 * server is gone.
 */
public final class RealtimeNotice {

    public static final int ID = 9103;
    static final String CHANNEL_ID = "erplibre_chat_realtime";

    private RealtimeNotice() {}

    /** The channel named name: LOW, so it shows in the status bar without sound or heads-up. */
    static ForegroundNotice.Channel channel(String name) {
        return new ForegroundNotice.Channel(CHANNEL_ID, name, null, NotificationManager.IMPORTANCE_LOW);
    }

    /** The channel named by the mirrored strings, French before the app ever ran. */
    public static ForegroundNotice.Channel channel(Context c) {
        return channel(strings(c).get("channel_realtime"));
    }

    /**
     * The notification for line, the listening state: titled with the
     * channel's name, silent, opening the app when tapped. An empty line
     * (a first start, before the runtime knows the state) shows the title
     * alone.
     */
    public static Notification build(Context c, String line) {
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL_ID)
                .setContentTitle(strings(c).get("channel_realtime"))
                .setContentText(line == null ? "" : line)
                .setSmallIcon(android.R.drawable.stat_notify_chat)
                .setOngoing(true)
                .setSilent(true)
                .setShowWhen(false)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .setPriority(NotificationCompat.PRIORITY_LOW);
        Intent launch = c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
        if (launch != null) {
            b.setContentIntent(PendingIntent.getActivity(c, ID, launch,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        }
        return b.build();
    }

    private static PushStrings strings(Context c) {
        return new PushSettingsStore(new PrefsKeyValue(c, ChatPushRuntime.SETTINGS_FILE)).strings();
    }
}
