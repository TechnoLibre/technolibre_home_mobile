package ca.erplibre.home.media;

import android.media.AudioManager;

/**
 * The step of AudioManager.adjustStreamVolume that a volume button names:
 * "up" raises, "down" lowers. Only AudioManager's constants, inlined at
 * compile time, so the class runs without Android.
 */
final class VolumeStep {

    private VolumeStep() {}

    /** ADJUST_RAISE for "up", ADJUST_LOWER for "down"; IllegalArgumentException("invalid_arguments") otherwise. */
    static int adjustOf(String direction) {
        if ("up".equals(direction)) return AudioManager.ADJUST_RAISE;
        if ("down".equals(direction)) return AudioManager.ADJUST_LOWER;
        throw AlbumRef.invalid();
    }
}
