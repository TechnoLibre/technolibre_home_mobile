package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/** An unreadable file is skipped, an album of unreadable files is given up, the last file ends it. */
public class SkipPolicyTest {

    @Test
    public void skips_until_every_file_has_failed() {
        assertEquals(SkipPolicy.Action.SKIP, SkipPolicy.of(1, 3, true));
        assertEquals(SkipPolicy.Action.SKIP, SkipPolicy.of(2, 3, true));
        assertEquals(SkipPolicy.Action.GIVE_UP, SkipPolicy.of(3, 3, true));
        assertEquals(SkipPolicy.Action.GIVE_UP, SkipPolicy.of(1, 1, false));
    }

    @Test
    public void the_last_item_without_repeat_ends_the_album() {
        assertEquals(SkipPolicy.Action.END, SkipPolicy.of(1, 20, false));
    }
}
