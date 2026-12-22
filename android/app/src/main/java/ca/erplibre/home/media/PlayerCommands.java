package ca.erplibre.home.media;

import java.io.FileNotFoundException;

/**
 * The custom commands of the player's session, who may send each, and the
 * error codes their failures answer. No Android type.
 *
 * STOP comes from the app or from any trusted controller of the system
 * (the media notification, the lock screen, a headset through the
 * system): a sound can always be stopped. PLAY_ALBUM, RESUME_LAST,
 * FORGET_ROOT, DISMISS, TAG and TAG_CANCEL come only from the app's own
 * uid. TAG carries a media tag's text as {"text": …} under KEY_JSON, read
 * by the service with MediaTag.parse whoever wrote it. TAG_CANCEL, without
 * argument, supersedes a TAG whose answer is still pending, so its album
 * never starts later; it never pauses or stops what plays. TRACK_SKIPPED
 * and POSITION_SAVED go the other way, from the service to the app's
 * controllers, and carry their payload as JSON under KEY_JSON; a failed
 * command carries its code under KEY_CODE.
 */
final class PlayerCommands {

    static final String PLAY_ALBUM = "ca.erplibre.home.media.PLAY_ALBUM";
    static final String STOP = "ca.erplibre.home.media.STOP";
    static final String RESUME_LAST = "ca.erplibre.home.media.RESUME_LAST";
    static final String FORGET_ROOT = "ca.erplibre.home.media.FORGET_ROOT";
    static final String DISMISS = "ca.erplibre.home.media.DISMISS";
    static final String TAG = "ca.erplibre.home.media.TAG";
    static final String TAG_CANCEL = "ca.erplibre.home.media.TAG_CANCEL";

    static final String TRACK_SKIPPED = "ca.erplibre.home.media.TRACK_SKIPPED";
    static final String POSITION_SAVED = "ca.erplibre.home.media.POSITION_SAVED";

    static final String KEY_JSON = "json";
    static final String KEY_CODE = "code";

    /**
     * A URI the library's guard (MediaUris) refuses: a tree not held, a
     * document outside it, a MediaStore item of a kind not granted. A
     * SecurityException, answered MediaUris.NOT_ALLOWED rather than denied.
     */
    static final class NotAllowed extends SecurityException {
        NotAllowed() {
            super(MediaUris.NOT_ALLOWED);
        }
    }

    private PlayerCommands() {}

    /** Whether a controller may send action: ownApp, it runs under the app's uid; trusted, Media3 trusts it. */
    static boolean allowed(String action, boolean ownApp, boolean trusted) {
        if (STOP.equals(action)) return ownApp || trusted;
        if (PLAY_ALBUM.equals(action) || RESUME_LAST.equals(action) || FORGET_ROOT.equals(action)
            || DISMISS.equals(action) || TAG.equals(action) || TAG_CANCEL.equals(action)) {
            return ownApp;
        }
        return false;
    }

    /** Causes read through by codeOf: a player's error wraps the provider's in a few layers. */
    private static final int MAX_CAUSES = 8;

    /**
     * The code a failure answers: uri_not_allowed, denied, not_found, or
     * failed. t and then its causes are read in turn, the first that names
     * a refusal or a missing file deciding; a plain IOException or any
     * other failure is failed.
     */
    static String codeOf(Throwable t) {
        Throwable x = t;
        for (int i = 0; x != null && i < MAX_CAUSES; i++, x = x.getCause()) {
            if (x instanceof NotAllowed) return MediaUris.NOT_ALLOWED;
            if (x instanceof SecurityException) return "denied";
            if (x instanceof FileNotFoundException || x instanceof IllegalArgumentException) return "not_found";
        }
        return "failed";
    }
}
