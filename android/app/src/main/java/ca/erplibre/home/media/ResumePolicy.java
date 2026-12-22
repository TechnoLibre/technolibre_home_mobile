package ca.erplibre.home.media;

/**
 * Where an album resumes, from the file the player is in and the position
 * in it. No Android type.
 *
 * A negative position counts as 0. Within END_MARGIN_MS of a file's end
 * (its duration known) the album resumes at the start of the file that
 * plays next, the player's next index in play order (shuffle and repeat
 * included); when no file follows, of answers null, the album being
 * finished. Within START_MARGIN_MS of a file's start it resumes at that
 * file's start; anywhere else at the position itself. SAVE_EVERY_MS is
 * how often a playing player saves where it is.
 */
final class ResumePolicy {

    static final long START_MARGIN_MS = 3_000;
    static final long END_MARGIN_MS = 5_000;
    static final long SAVE_EVERY_MS = 10_000;

    /** The file (its index in the queue) and the position an album resumes at. */
    static final class Kept {
        final int index;
        final long positionMs;

        Kept(int index, long positionMs) {
            this.index = index;
            this.positionMs = positionMs;
        }
    }

    private ResumePolicy() {}

    /**
     * Where the album resumes; null once the file that ends is followed by
     * none. nextIndex is the index of the file that plays after index,
     * negative when none does (Media3's C.INDEX_UNSET); durationMs is
     * negative or 0 when unknown.
     */
    static Kept of(int index, int nextIndex, long positionMs, long durationMs) {
        long position = Math.max(0L, positionMs);
        if (durationMs > 0 && position >= durationMs - END_MARGIN_MS) {
            return nextIndex >= 0 ? new Kept(nextIndex, 0L) : null;
        }
        if (position < START_MARGIN_MS) return new Kept(index, 0L);
        return new Kept(index, position);
    }
}
