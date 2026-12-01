package ca.erplibre.home.streamdeck;

import static org.junit.Assert.*;
import org.junit.Test;

/**
 * The slot keys WriterQueue coalesces on: one slot per key, per info
 * screen, for the whole Plus LCD, and per LCD rectangle. The constructors
 * only store their arguments, so null sessions and calls do.
 */
public class WriteJobSlotTest {

    @Test
    public void a_key_image_takes_the_slot_of_its_key() {
        assertEquals("key:3", new ImageWriteJob(null, 3, new byte[0], null).slotKey());
        assertEquals("key:3", ImageWriteJob.preEncoded(null, 3, new byte[0], null).slotKey());
    }

    @Test
    public void an_info_screen_image_takes_the_slot_of_its_index() {
        assertEquals("infobar:0", new NeoInfoBarWriteJob(null, 0, new byte[0], null).slotKey());
    }

    @Test
    public void the_full_lcd_has_one_slot_and_each_region_its_own() {
        assertEquals("lcd", LcdWriteJob.fullSlot());
        assertEquals("lcd:10,0,200,100", LcdWriteJob.regionSlot(10, 0, 200, 100));
        assertNotEquals(LcdWriteJob.fullSlot(), LcdWriteJob.regionSlot(0, 0, 800, 100));
    }

    @Test
    public void an_lcd_job_keeps_the_slot_it_was_given() {
        String slot = LcdWriteJob.regionSlot(1, 2, 3, 4);
        assertEquals(slot, new LcdWriteJob(null, 1, 2, 3, 4, new byte[0], null, slot).slotKey());
    }
}
