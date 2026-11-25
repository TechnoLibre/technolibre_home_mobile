package ca.erplibre.home.streamdeck;

import static org.junit.Assert.*;
import org.junit.Test;

/**
 * Timings of DeckSession. They are compile-time constants, inlined here,
 * so DeckSession itself never loads.
 */
public class DeckSessionConstantsTest {

    /** A bulk OUT page that takes longer counts as a failed transfer. */
    @Test
    public void a_bulk_write_times_out_after_500_ms() {
        assertEquals(500, DeckSession.BULK_WRITE_TIMEOUT_MS);
    }

    /** Below the time the USB bus takes to enter selective suspend. */
    @Test
    public void the_heartbeat_runs_every_700_ms() {
        assertEquals(700L, DeckSession.HEARTBEAT_MS);
    }
}
