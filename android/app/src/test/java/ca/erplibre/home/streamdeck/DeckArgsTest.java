package ca.erplibre.home.streamdeck;

import static org.junit.Assert.*;
import org.junit.Test;

/** Guards of setInfoBar, setLcdImage and setLcdRegion, per model. */
public class DeckArgsTest {

    private static final int[] ALL_PIDS = {
        0x0060, 0x0063, 0x006c, 0x008f, 0x006d, 0x0080, 0x0084, 0x009a,
    };

    private static DeckSpec mk2()  { return DeckRegistry.lookup(0x0080); }
    private static DeckSpec neo()  { return DeckRegistry.lookup(0x009a); }
    private static DeckSpec plus() { return DeckRegistry.lookup(0x0084); }

    @Test
    public void a_deck_without_info_screen_refuses_set_info_bar() {
        assertEquals("unsupported:no_infobar", DeckArgs.infoBar(mk2(), 0));
        assertEquals("unsupported:no_infobar", DeckArgs.infoBar(plus(), null));
    }

    @Test
    public void the_neo_needs_an_index_within_its_single_screen() {
        assertEquals("missing:index", DeckArgs.infoBar(neo(), null));
        assertEquals("invalid_index:1", DeckArgs.infoBar(neo(), 1));
        assertEquals("invalid_index:-1", DeckArgs.infoBar(neo(), -1));
        assertNull(DeckArgs.infoBar(neo(), 0));
    }

    @Test
    public void only_the_plus_has_an_lcd() {
        for (int pid : ALL_PIDS) {
            DeckSpec s = DeckRegistry.lookup(pid);
            if (pid == 0x0084) assertNull(s.model, DeckArgs.lcd(s));
            else assertEquals(s.model, "unsupported:no_lcd", DeckArgs.lcd(s));
        }
    }

    @Test
    public void an_lcd_region_needs_all_four_sides() {
        assertNull(DeckArgs.lcdRegion(plus(), 0, 0, 200, 100));
        assertEquals("missing:x_y_w_h", DeckArgs.lcdRegion(plus(), null, 0, 200, 100));
        assertEquals("missing:x_y_w_h", DeckArgs.lcdRegion(plus(), 0, 0, 200, null));
        assertEquals("unsupported:no_lcd", DeckArgs.lcdRegion(mk2(), 0, 0, 200, 100));
    }
}
