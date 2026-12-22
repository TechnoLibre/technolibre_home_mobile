package ca.erplibre.home.media;

/**
 * What a media tag that could not act says, from the code the player or
 * the tag's reading answered. Each code names a PlayerStrings key:
 * not_found, ambiguous, invalid_arguments (an unreadable tag), denied and
 * uri_not_allowed (the album's folder access withdrawn), nothing_playing,
 * and tag_failed for any other code. superseded says nothing: a later tag
 * or TAG_CANCEL replaced this one, and the activity that sent the cancel
 * says its own failure. No Android type.
 *
 * nothing_playing is a short message (toast), the others a notification
 * that opens the app. The app asks the notification permission only for
 * its reminders, so a person who only plays music may have refused it:
 * asToast then turns any notice into a message, which needs no
 * permission.
 */
final class TagNotice {

    /** A notice: its PlayerStrings key, and whether it is a message rather than a notification. */
    static final class Notice {
        final String key;
        final boolean toast;

        Notice(String key, boolean toast) {
            this.key = key;
            this.toast = toast;
        }
    }

    /** The notice of any failure without a text of its own, a timeout included. */
    static final Notice FAILED = new Notice("tag_failed", false);

    /** The placeholder of the album name in the mirrored texts. */
    static final String NAME = "{name}";

    private TagNotice() {}

    /** The notice of code, FAILED for an unknown or null code; null for superseded. */
    static Notice of(String code) {
        if (code == null) return FAILED;
        switch (code) {
            case "superseded":
                return null;
            case "not_found":
                return new Notice("tag_not_found", false);
            case "ambiguous":
                return new Notice("tag_ambiguous", false);
            case "invalid_arguments":
                return new Notice("tag_unreadable", false);
            case "denied":
            case MediaUris.NOT_ALLOWED:
                return new Notice("tag_denied", false);
            case "nothing_playing":
                return new Notice("tag_nothing", true);
            default:
                return FAILED;
        }
    }

    /** The text of key, its first NAME replaced by name, or by "" when name is null. */
    static String text(PlayerStrings strings, String key, String name) {
        String text = strings.get(key);
        int at = text.indexOf(NAME);
        if (at < 0) return text;
        return text.substring(0, at) + (name == null ? "" : name) + text.substring(at + NAME.length());
    }

    /** Whether n shows as a message: a toast notice, or any notice when the app may not post notifications. */
    static boolean asToast(Notice n, boolean notificationsEnabled) {
        return n.toast || !notificationsEnabled;
    }
}
