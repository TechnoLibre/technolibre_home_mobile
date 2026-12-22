package ca.erplibre.home.media;

/**
 * Tells a picture-in-picture window the person closed from one expanded
 * back to the app. Closing the window ends the PiP and stops the
 * activity; Android does not report the two in the same order on every
 * version, so dismissed() is true once both happened, in either order,
 * with no resumed() between. Expanding the window resumes the activity,
 * so a stop that follows (Home) is not a close. A stop while the window
 * still shows (the screen turned off) is undone by the resumed() its
 * return brings. Plain Java, read on the main looper by VideoOverlay.
 */
final class PipExit {

    /** Whether the activity is in PiP now. */
    private boolean inPip;
    /** Whether a PiP ended since the last resume. */
    private boolean ended;
    /** Whether the activity stopped since the last resume. */
    private boolean stopped;

    /** The activity entered PiP (active) or left it. */
    void pip(boolean active) {
        if (active) {
            inPip = true;
            ended = false;
        } else if (inPip) {
            inPip = false;
            ended = true;
        }
    }

    /** The activity stopped. */
    void stopped() {
        stopped = true;
    }

    /** The activity is visible again: what happened before is no close. */
    void resumed() {
        ended = false;
        stopped = false;
    }

    /** Whether the PiP was closed; true once per close, then reset. */
    boolean dismissed() {
        if (!ended || !stopped) return false;
        ended = false;
        stopped = false;
        return true;
    }
}
