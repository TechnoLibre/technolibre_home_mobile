package ca.erplibre.home;

import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;

import androidx.annotation.RequiresApi;

/**
 * Routes the speaker test's earpiece sound to the built-in earpiece, the
 * small speaker held to the ear during a call, and gives the route back.
 *
 * toEarpiece puts the audio mode in MODE_IN_COMMUNICATION, where a
 * USAGE_VOICE_COMMUNICATION sound follows the communication route, then
 * picks the earpiece: setCommunicationDevice on Android 12 and later
 * (API 31, in {@link Api31}), setSpeakerphoneOn(false) below. It returns
 * a token holding the mode and speakerphone state found, or null when the
 * route cannot be taken, the mode then given back already. restore puts
 * back what the token holds. Both run on the test's thread.
 */
final class SpeakerRoute {

    /** What toEarpiece changed, for restore. */
    private static final class Saved {
        final int mode;
        final boolean speakerphone;
        final boolean device;

        Saved(int mode, boolean speakerphone, boolean device) {
            this.mode = mode;
            this.speakerphone = speakerphone;
            this.device = device;
        }
    }

    private SpeakerRoute() {}

    /** True when the phone lists a built-in earpiece among its outputs. */
    static boolean hasEarpiece(AudioManager am) {
        return earpiece(am) != null;
    }

    private static AudioDeviceInfo earpiece(AudioManager am) {
        if (am == null) return null;
        try {
            for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
                if (d.getType() == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE) return d;
            }
        } catch (RuntimeException e) {
            return null;
        }
        return null;
    }

    /** Routes voice communication to the earpiece; the restore token, or null when routing failed. */
    @SuppressWarnings("deprecation")
    static Object toEarpiece(AudioManager am) {
        AudioDeviceInfo d = earpiece(am);
        if (d == null) return null;
        Saved saved;
        try {
            saved = new Saved(am.getMode(), am.isSpeakerphoneOn(), Build.VERSION.SDK_INT >= 31);
        } catch (RuntimeException e) {
            return null;
        }
        try {
            am.setMode(AudioManager.MODE_IN_COMMUNICATION);
            boolean routed;
            if (Build.VERSION.SDK_INT >= 31) {
                routed = Api31.use(am, d);
            } else {
                am.setSpeakerphoneOn(false);
                routed = true;
            }
            if (routed) return saved;
        } catch (RuntimeException e) {
            // given back below, like a refused device
        }
        restore(am, saved);
        return null;
    }

    /** Gives back the route toEarpiece took; nothing for a null or foreign token. */
    @SuppressWarnings("deprecation")
    static void restore(AudioManager am, Object token) {
        if (am == null || !(token instanceof Saved)) return;
        Saved saved = (Saved) token;
        try {
            if (saved.device && Build.VERSION.SDK_INT >= 31) {
                Api31.clear(am);
            } else {
                am.setSpeakerphoneOn(saved.speakerphone);
            }
            am.setMode(saved.mode);
        } catch (RuntimeException ignored) {
            // Android keeps the route it has; the next call or app sets its own
        }
    }

    /** The communication device calls of Android 12 and later. */
    @RequiresApi(31)
    static final class Api31 {
        private Api31() {}

        /** Makes {@code d} the communication device; false when Android refuses it. */
        static boolean use(AudioManager am, AudioDeviceInfo d) {
            try {
                return am.setCommunicationDevice(d);
            } catch (IllegalArgumentException e) {
                return false;
            }
        }

        static void clear(AudioManager am) {
            am.clearCommunicationDevice();
        }
    }
}
