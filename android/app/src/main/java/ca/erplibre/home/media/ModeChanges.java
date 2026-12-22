package ca.erplibre.home.media;

import android.media.AudioManager;

import androidx.annotation.RequiresApi;

import java.util.concurrent.Executor;

/**
 * Runs onChange on executor each time the audio mode changes, through
 * AudioManager.OnModeChangedListener (API 31), so a call that takes no
 * audio focus pauses the player as it starts instead of at the next read
 * of MediaPlaybackService's CallPause.POLL_MS poll, which stays the
 * guarantee at every API level. The only class that names the API 31
 * listener type: the service creates it behind a Build.VERSION.SDK_INT
 * check and keeps no API 31 type in its own members.
 */
@RequiresApi(31)
final class ModeChanges {

    private final AudioManager audio;
    private final AudioManager.OnModeChangedListener listener;

    /** Registers the listener at once; stop() removes it. */
    ModeChanges(AudioManager audio, Executor executor, Runnable onChange) {
        this.audio = audio;
        this.listener = mode -> onChange.run();
        audio.addOnModeChangedListener(executor, listener);
    }

    void stop() {
        audio.removeOnModeChangedListener(listener);
    }
}
