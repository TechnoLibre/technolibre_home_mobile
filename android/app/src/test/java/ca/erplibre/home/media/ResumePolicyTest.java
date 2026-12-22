package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

/**
 * Where an album resumes: the second it stopped at, the start of the file
 * in its first seconds, the file that plays next in its last ones, and
 * nowhere once no file follows. The next index is the player's, in play
 * order, -1 (Media3's C.INDEX_UNSET) when none follows.
 */
public class ResumePolicyTest {

    private static final int NONE = -1;

    private static void kept(int index, long positionMs, ResumePolicy.Kept k) {
        assertEquals(index, k.index);
        assertEquals(positionMs, k.positionMs);
    }

    @Test
    public void the_second_is_kept() {
        kept(2, 61_000, ResumePolicy.of(2, 3, 61_000, 200_000));
        kept(9, 194_999, ResumePolicy.of(9, NONE, 194_999, 200_000));
    }

    @Test
    public void the_first_seconds_start_the_file_over() {
        kept(2, 0, ResumePolicy.of(2, 3, 2_999, 200_000));
        kept(4, 0, ResumePolicy.of(4, 5, -5, 200_000));
    }

    @Test
    public void the_last_seconds_move_to_the_next_file() {
        kept(3, 0, ResumePolicy.of(2, 3, 195_000, 200_000));
    }

    @Test
    public void the_end_of_the_last_file_finishes_the_album() {
        assertNull(ResumePolicy.of(9, NONE, 195_000, 200_000));
    }

    @Test
    public void a_shuffled_queue_moves_to_the_file_played_next() {
        // The last file of the queue plays first in a shuffled order: what follows is file 4, not the end.
        kept(4, 0, ResumePolicy.of(9, 4, 195_000, 200_000));
        // The last file played, whatever its place in the queue, finishes the album.
        assertNull(ResumePolicy.of(3, NONE, 195_000, 200_000));
    }

    @Test
    public void an_unknown_duration_keeps_the_file() {
        kept(0, 0, ResumePolicy.of(0, NONE, 1_000, -9223372036854775807L));
    }

    @Test
    public void margins() {
        assertEquals(3_000, ResumePolicy.START_MARGIN_MS);
        assertEquals(5_000, ResumePolicy.END_MARGIN_MS);
        assertEquals(10_000, ResumePolicy.SAVE_EVERY_MS);
    }
}
