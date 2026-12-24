package ca.erplibre.home.media;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;

import androidx.annotation.OptIn;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.session.DefaultMediaNotificationProvider;

import ca.erplibre.home.ForegroundNotice;
import ca.erplibre.home.R;

/**
 * The player's media notification: its own id, apart from the call, SMS,
 * chat, track and download notices, and its own LOW channel, silent and
 * without heads-up. The service names the channel with the mirrored
 * "channel" text before Media3 looks for it; Media3 then finds it and
 * keeps that name, R.string.media_channel_name being only its fallback.
 *
 * The notification is titled by the file's tag title, else by its
 * displayTitle, the file name without its extension; the stream's own
 * tag reaches the title when the index gave none.
 *
 * resumeFailed posts, under RESUME_FAILED_ID, the notice that a resume
 * from a headset or the media card could not start (Android 12 and later
 * refuse a foreground start to an app long in the background): one tap
 * opens the app, where the person resumes by hand. resumeFailedNotice
 * builds that notice alone, for a service that must show it in the
 * foreground before it stops.
 *
 * tagFailed posts, under TAG_FAILED_ID, what a media tag touched with the
 * app closed could not do (album not found, folder access withdrawn…),
 * on the same channel; one tap opens the app.
 */
final class PlayerNotice {

    static final int ID = 9401;
    static final int RESUME_FAILED_ID = 9402;
    static final int TAG_FAILED_ID = 9403;
    static final String CHANNEL_ID = "erplibre_media";

    private PlayerNotice() {}

    static ForegroundNotice.Channel channel(String name) {
        return new ForegroundNotice.Channel(CHANNEL_ID, name, null, NotificationManager.IMPORTANCE_LOW);
    }

    /**
     * Says on the player's channel that a resume could not start, when the
     * app may post notifications; the notice opens the app and goes away
     * once touched. Any thread.
     */
    static void resumeFailed(Context c, PlayerStrings strings) {
        NotificationManagerCompat manager = NotificationManagerCompat.from(c);
        if (!manager.areNotificationsEnabled()) return;
        try {
            manager.notify(RESUME_FAILED_ID, resumeFailedNotice(c, strings));
        } catch (SecurityException e) {
            // The notification permission was withdrawn after the check: nothing to say it with.
        }
    }

    /**
     * The notice that a resume could not start, on CHANNEL_ID (made first,
     * in the mirrored language), shown at once even as a foreground
     * service's notification; a tap opens the app and removes it.
     */
    static Notification resumeFailedNotice(Context c, PlayerStrings strings) {
        ForegroundNotice.ensureChannel(c, channel(strings.get("channel")));
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentText(strings.get("resume_failed"))
            .setStyle(new NotificationCompat.BigTextStyle().bigText(strings.get("resume_failed")))
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_ERROR)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE);
        Intent launch = c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
        if (launch != null) {
            b.setContentIntent(PendingIntent.getActivity(c, RESUME_FAILED_ID, launch,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        }
        return b.build();
    }

    /**
     * Says text on the player's channel (made first, in the mirrored
     * language) under TAG_FAILED_ID, when the app may post notifications:
     * a later tag's notice replaces an earlier one. The notice opens the
     * app and goes away once touched. Any thread.
     */
    static void tagFailed(Context c, PlayerStrings strings, String text) {
        NotificationManagerCompat manager = NotificationManagerCompat.from(c);
        if (!manager.areNotificationsEnabled()) return;
        ForegroundNotice.ensureChannel(c, channel(strings.get("channel")));
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentText(text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_ERROR)
            .setPriority(NotificationCompat.PRIORITY_LOW);
        Intent launch = c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
        if (launch != null) {
            b.setContentIntent(PendingIntent.getActivity(c, TAG_FAILED_ID, launch,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        }
        try {
            manager.notify(TAG_FAILED_ID, b.build());
        } catch (SecurityException e) {
            // The notification permission was withdrawn after the check: nothing to say it with.
        }
    }

    /** Media3's provider under ID and CHANNEL_ID, titled by AlbumQueue.title. */
    @OptIn(markerClass = UnstableApi.class)
    static final class Provider extends DefaultMediaNotificationProvider {

        Provider(Context c) {
            super(c, session -> ID, CHANNEL_ID, R.string.media_channel_name);
        }

        @Override
        protected CharSequence getNotificationContentTitle(MediaMetadata m) {
            return AlbumQueue.title(m.title, m.displayTitle);
        }
    }
}
