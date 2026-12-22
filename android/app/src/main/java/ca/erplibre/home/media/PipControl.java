package ca.erplibre.home.media;

import android.app.Activity;
import android.app.PictureInPictureParams;
import android.os.Build;
import android.util.Log;
import android.util.Rational;

import ca.erplibre.home.PipAspect;

/**
 * The picture-in-picture window of the media player's video, kept out of
 * MediaPlayerPlugin so the plugin's members name no class newer than its
 * minSdk: PictureInPictureParams and Rational (API 26) are built only
 * here, behind Build.VERSION_CODES checks.
 *
 * wants is pure: a video item that plays and shows in some mode. From
 * API 31, update gives the activity params whose auto-enter follows
 * wants, and Android enters PiP itself when the person leaves the app;
 * from API 26 to 30, the plugin calls enter from the activity's
 * onUserLeaveHint. Below API 26 both do nothing. A refused call (the
 * activity finishing, or not allowed PiP) is logged, never thrown.
 */
final class PipControl {

    private static final String TAG = "PipControl";

    private PipControl() {
    }

    /** Whether leaving the app should keep the video in PiP: a video, playing, in a mode other than none. */
    static boolean wants(boolean isVideo, boolean playing, String mode) {
        return isVideo && playing && mode != null && !VideoOverlay.NONE.equals(mode);
    }

    /** API 31+: sets the activity's PiP params, auto-enter on exactly when wants; a no-op below. */
    static void update(Activity activity, boolean wants, PipAspect aspect) {
        if (activity == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return;
        try {
            activity.setPictureInPictureParams(new PictureInPictureParams.Builder()
                .setAspectRatio(new Rational(aspect.num, aspect.den))
                .setAutoEnterEnabled(wants)
                .build());
        } catch (IllegalArgumentException | IllegalStateException e) {
            Log.w(TAG, "PiP params refused: " + e.getMessage());
        }
    }

    /** API 26+: enters PiP at the aspect; false below API 26 or when Android refuses. */
    static boolean enter(Activity activity, PipAspect aspect) {
        if (activity == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false;
        try {
            return activity.enterPictureInPictureMode(new PictureInPictureParams.Builder()
                .setAspectRatio(new Rational(aspect.num, aspect.den))
                .build());
        } catch (IllegalArgumentException | IllegalStateException e) {
            Log.w(TAG, "PiP refused: " + e.getMessage());
            return false;
        }
    }
}
