package ca.erplibre.home.media;

import android.app.ForegroundServiceStartNotAllowedException;
import android.content.Context;
import android.content.Intent;

import androidx.annotation.OptIn;
import androidx.annotation.RequiresApi;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.session.MediaButtonReceiver;

/**
 * Media3's media button receiver, which starts MediaPlaybackService for a
 * headset's Play with the app closed, so the service resumes the last
 * queue.
 *
 * A service started this way must go to the foreground within seconds or
 * Android ends it with an error, and only a queue that plays puts it
 * there. shouldStartForegroundService therefore starts nothing without a
 * last session, and nothing when the last session's root is no longer
 * open to the app (grant or permission withdrawn), which it says with
 * PlayerNotice.resumeFailed. A resume that still fails once the service
 * runs (a folder moved or emptied) is the service's to say.
 *
 * On Android 12 and later the system may refuse the foreground start (the
 * app long in the background); Media3 then only logs it, and this receiver
 * posts PlayerNotice.resumeFailed instead, in the mirrored language, so the
 * button press is not lost in silence.
 *
 * Main thread: reads the player's prefs and the app's grants, both local.
 */
@OptIn(markerClass = UnstableApi.class)
public class PlayerButtonReceiver extends MediaButtonReceiver {

    @Override
    protected boolean shouldStartForegroundService(Context context, Intent intent) {
        PlayerPrefs.Backing prefs = PlayerPrefs.of(context);
        LastSession last = new ResumeStore(prefs).last();
        if (last == null) return false;
        if (AlbumLoader.reachable(context, last.album)) return true;
        PlayerNotice.resumeFailed(context, PlayerStrings.read(prefs));
        return false;
    }

    @RequiresApi(31)
    @Override
    protected void onForegroundServiceStartNotAllowedException(Context context, Intent intent,
                                                               ForegroundServiceStartNotAllowedException e) {
        PlayerNotice.resumeFailed(context, PlayerStrings.read(PlayerPrefs.of(context)));
    }
}
