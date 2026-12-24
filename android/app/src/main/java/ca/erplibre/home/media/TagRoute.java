package ca.erplibre.home.media;

/**
 * Where a media tag's action goes, for the activity that reads a tag with
 * the app closed and for MediaPlayerPlugin.tagAction alike. No Android
 * type.
 *
 * Volume down and up step Android's music stream directly (DOWN, UP),
 * without the player's service: the volume needs no queue, and binding
 * the service for it would start a player that has nothing to play. Next
 * and previous with no service running have nothing to move (NOTHING).
 * Play/pause and an album go to the session (SESSION), which resumes the
 * last queue or loads the album, starting the service when it does not
 * run.
 */
final class TagRoute {

    enum Kind { UP, DOWN, NOTHING, SESSION }

    private TagRoute() {}

    /** The route of action, serviceRunning telling whether MediaPlaybackService runs. */
    static Kind of(MediaTag.Action action, boolean serviceRunning) {
        if (action == MediaTag.Action.VOLUME_UP) return Kind.UP;
        if (action == MediaTag.Action.VOLUME_DOWN) return Kind.DOWN;
        if ((action == MediaTag.Action.NEXT || action == MediaTag.Action.PREVIOUS) && !serviceRunning) {
            return Kind.NOTHING;
        }
        return Kind.SESSION;
    }
}
