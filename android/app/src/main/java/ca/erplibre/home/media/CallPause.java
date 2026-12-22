package ca.erplibre.home.media;

/**
 * Pauses the player during a call that takes no audio focus, such as a
 * WebRTC call in the WebView, which only the audio mode shows. No Android
 * type: the service reads AudioManager.getMode() every POLL_MS, and at
 * once on API 31+ when the mode changes, and feeds it here with whether
 * the player plays.
 *
 * onMode answers PAUSE when a call starts while the player plays, then
 * RESUME once no call remains, and only if that pause still stands.
 * onCommand, called with the audio mode for each command of the person
 * (play, pause, seek, next, previous, a new album, a resume, Stop,
 * putting the queue away), drops that pause and, during a call, lets the
 * person's choice stand until the call ends: a play during the call keeps
 * playing, a pause stays paused after it. A call that starts while the
 * player is paused pauses and resumes nothing. cancelResume, called when
 * the headphones go or another app takes the audio focus for good, drops
 * that pause alone: the end of the call resumes nothing, and the person's
 * choice during the call is left as it was.
 */
final class CallPause {

    enum Action { NONE, PAUSE, RESUME }

    /** Delay between two reads of the audio mode. */
    static final long POLL_MS = 1_000;

    /** Whether the player stands paused by a call. */
    private boolean paused;
    /** Whether the person acted during the call under way, which then pauses nothing more. */
    private boolean overridden;

    /**
     * Whether mode is a call: MODE_IN_CALL (2), MODE_IN_COMMUNICATION (3),
     * MODE_CALL_SCREENING (4), MODE_CALL_REDIRECT (5) and
     * MODE_COMMUNICATION_REDIRECT (6); the last two are API 33 constants,
     * hence the literals.
     */
    static boolean isCall(int mode) {
        return mode >= 2 && mode <= 6;
    }

    /** What the player does for mode, the audio mode just read, while it plays or not. */
    Action onMode(int mode, boolean playing) {
        boolean call = isCall(mode);
        if (!call) overridden = false;
        if (call && playing && !paused && !overridden) {
            paused = true;
            return Action.PAUSE;
        }
        if (!call && paused) {
            paused = false;
            return Action.RESUME;
        }
        return Action.NONE;
    }

    /**
     * A command of the person, mode being the audio mode at that moment:
     * the end of the call resumes nothing, and the rest of a call under
     * way pauses nothing.
     */
    void onCommand(int mode) {
        paused = false;
        overridden = isCall(mode);
    }

    /**
     * The player has to stay paused whatever the call does (headphones
     * gone, audio focus lost for good): the end of the call resumes
     * nothing. overridden is kept, so a gesture of the person during the
     * call still stands until it ends.
     */
    void cancelResume() {
        paused = false;
    }

    boolean pausedByCall() {
        return paused;
    }

    /**
     * Whether the audio mode still needs reading while the player does not
     * play: to resume after the call, or to see the end of a call during
     * which the person acted, so that the next call pauses again.
     */
    boolean watching() {
        return paused || overridden;
    }
}
