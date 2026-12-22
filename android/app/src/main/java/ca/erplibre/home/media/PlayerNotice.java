package ca.erplibre.home.media;

import android.app.NotificationManager;
import android.content.Context;

import androidx.annotation.OptIn;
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
 */
final class PlayerNotice {

    static final int ID = 9401;
    static final String CHANNEL_ID = "erplibre_media";

    private PlayerNotice() {}

    static ForegroundNotice.Channel channel(String name) {
        return new ForegroundNotice.Channel(CHANNEL_ID, name, null, NotificationManager.IMPORTANCE_LOW);
    }

    /** title when it holds more than blanks, else displayTitle when it does, else "". */
    static CharSequence title(CharSequence title, CharSequence displayTitle) {
        if (title != null && !title.toString().trim().isEmpty()) return title;
        if (displayTitle != null && !displayTitle.toString().trim().isEmpty()) return displayTitle;
        return "";
    }

    /** Media3's provider under ID and CHANNEL_ID, titled by title(). */
    @OptIn(markerClass = UnstableApi.class)
    static final class Provider extends DefaultMediaNotificationProvider {

        Provider(Context c) {
            super(c, session -> ID, CHANNEL_ID, R.string.media_channel_name);
        }

        @Override
        protected CharSequence getNotificationContentTitle(MediaMetadata m) {
            return title(m.title, m.displayTitle);
        }
    }
}
