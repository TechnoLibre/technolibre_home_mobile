package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** The flags asked of the tree picker, taken from its answer and given back. */
public class TreeGrantTest {

    @Test
    public void ask_reads_writes_persists_and_covers_the_tree() {
        // read 1 | write 2 | persistable 64 | prefix 128
        assertEquals(195, TreeGrant.ASK);
    }

    @Test
    public void to_take_keeps_read_and_write_only() {
        assertEquals(3, TreeGrant.toTake(195));
        assertEquals(1, TreeGrant.toTake(0x41));
        assertEquals(0, TreeGrant.toTake(0x40));
    }

    @Test
    public void writable_needs_the_write_flag() {
        assertTrue(TreeGrant.writable(3));
        assertFalse(TreeGrant.writable(1));
        assertFalse(TreeGrant.readable(2));
        assertTrue(TreeGrant.readable(1));
    }

    @Test
    public void release_gives_back_both_modes() {
        assertEquals(3, TreeGrant.RELEASE);
    }
}
