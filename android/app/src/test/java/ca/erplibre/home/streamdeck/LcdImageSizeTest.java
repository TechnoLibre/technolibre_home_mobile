package ca.erplibre.home.streamdeck;

import static org.junit.Assert.*;
import org.junit.Test;

import ca.erplibre.home.streamdeck.encoder.ImageHeaderTest;

/**
 * The Plus touch strip and the Neo info screen take a JPEG as is, like a
 * JPEG key: one larger than its target is refused before it is paginated.
 */
public class LcdImageSizeTest {

    private static DeckSpec plus() { return DeckRegistry.lookup(0x0084); }
    private static DeckSpec neo()  { return DeckRegistry.lookup(0x009a); }

    @Test
    public void an_image_larger_than_the_whole_lcd_is_oversized() {
        assertEquals("image_oversized:801x100>800x100",
            LcdImageSize.full(plus(), ImageHeaderTest.jpeg(801, 100)));
        assertEquals("image_oversized:800x101>800x100",
            LcdImageSize.full(plus(), ImageHeaderTest.jpeg(800, 101)));
    }

    @Test
    public void an_image_larger_than_its_region_is_oversized() {
        assertEquals("image_oversized:201x100>200x100",
            LcdImageSize.region(200, 100, ImageHeaderTest.jpeg(201, 100)));
    }

    @Test
    public void an_image_larger_than_the_info_screen_is_oversized() {
        assertEquals("image_oversized:249x58>248x58",
            LcdImageSize.infoBar(neo(), ImageHeaderTest.jpeg(249, 58)));
        assertEquals("image_oversized:248x59>248x58",
            LcdImageSize.infoBar(neo(), ImageHeaderTest.jpeg(248, 59)));
    }

    @Test
    public void an_exact_fit_passes() {
        assertNull(LcdImageSize.full(plus(), ImageHeaderTest.jpeg(800, 100)));
        assertNull(LcdImageSize.region(200, 100, ImageHeaderTest.jpeg(200, 100)));
        assertNull(LcdImageSize.infoBar(neo(), ImageHeaderTest.jpeg(248, 58)));
    }

    /** The write job refuses what is not a JPEG with its own code. */
    @Test
    public void an_unreadable_header_is_left_to_the_write_job() {
        assertNull(LcdImageSize.full(plus(), new byte[] {1, 2, 3}));
        assertNull(LcdImageSize.infoBar(neo(), new byte[0]));
    }
}
