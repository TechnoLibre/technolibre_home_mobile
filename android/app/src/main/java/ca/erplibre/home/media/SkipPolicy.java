package ca.erplibre.home.media;

/**
 * What the player does after a file fails to play. No Android type.
 *
 * failuresInARow counts the failures since the player was last ready, the
 * current one included; count is the queue's length; hasNext is whether
 * the player has a next item (true at the last item with repeat "all").
 * Once every file has failed in a row the album is given up (GIVE_UP);
 * else without a next item the album ends there (END), so the last file
 * of an album without repeat is never tried again; else the next file is
 * played (SKIP).
 */
final class SkipPolicy {

    enum Action { SKIP, END, GIVE_UP }

    private SkipPolicy() {}

    static Action of(int failuresInARow, int count, boolean hasNext) {
        if (failuresInARow >= count) return Action.GIVE_UP;
        if (!hasNext) return Action.END;
        return Action.SKIP;
    }
}
