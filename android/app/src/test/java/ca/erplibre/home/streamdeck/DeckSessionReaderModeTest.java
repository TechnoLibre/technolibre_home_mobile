package ca.erplibre.home.streamdeck;

import static org.junit.Assert.*;
import org.junit.After;
import org.junit.Test;

/**
 * The reader mode switch, a static of DeckSession read when a session
 * opens. Setting it touches no Android API, so DeckSession loads here.
 */
public class DeckSessionReaderModeTest {

    @After
    public void back_to_the_default() {
        DeckSession.setReaderMode(DeckSession.READER_MODE_USEREQUEST);
    }

    @Test
    public void the_three_modes_are_accepted() {
        for (String mode : new String[] {"userequest", "bulk", "polled"}) {
            DeckSession.setReaderMode(mode);
            assertEquals(mode, DeckSession.getReaderMode());
        }
    }

    @Test
    public void anything_else_leaves_the_mode_unchanged() {
        DeckSession.setReaderMode("polled");
        for (String bad : new String[] {null, "", "POLLED", "interrupt", "bulk "}) {
            DeckSession.setReaderMode(bad);
            assertEquals("after " + bad, "polled", DeckSession.getReaderMode());
        }
    }

    @Test
    public void the_old_boolean_maps_to_bulk_or_userequest() {
        DeckSession.setReaderUseBulk(true);
        assertEquals("bulk", DeckSession.getReaderMode());
        assertTrue(DeckSession.getReaderUseBulk());
        DeckSession.setReaderUseBulk(false);
        assertEquals("userequest", DeckSession.getReaderMode());
        assertFalse(DeckSession.getReaderUseBulk());
        DeckSession.setReaderMode("polled");
        assertFalse(DeckSession.getReaderUseBulk());
    }
}
