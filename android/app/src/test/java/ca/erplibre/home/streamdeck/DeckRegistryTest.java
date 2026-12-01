package ca.erplibre.home.streamdeck;

import static org.junit.Assert.*;
import org.junit.Test;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

public class DeckRegistryTest {
    @Test
    public void mk2_lookup_returns_correct_spec() {
        DeckSpec s = DeckRegistry.lookup(0x0080);
        assertNotNull(s);
        assertEquals("mk2", s.model);
        assertEquals(15, s.keyCount);
        assertEquals(72, s.keyImageW);
        assertEquals(DeckSpec.ImageFormat.JPEG, s.keyImageFormat);
        assertEquals(DeckSpec.TransportKind.V2, s.transport);
        assertTrue(s.capabilities.contains("keys"));
        assertEquals(0, s.dialCount);
    }

    @Test
    public void plus_has_dials_and_lcd() {
        DeckSpec s = DeckRegistry.lookup(0x0084);
        assertNotNull(s);
        assertEquals(4, s.dialCount);
        assertEquals(800, s.lcdW);
        assertEquals(100, s.lcdH);
        assertTrue(s.capabilities.contains("dials"));
        assertTrue(s.capabilities.contains("lcd"));
    }

    @Test
    public void neo_has_infobars_and_touchpoints() {
        DeckSpec s = DeckRegistry.lookup(0x009a);
        assertNotNull(s);
        // Neo has a single 248x58 screen — see python-elgato-streamdeck
        // StreamDeckNeo.py SCREEN_PIXEL_WIDTH/HEIGHT.
        assertEquals(1, s.infoBarCount);
        assertEquals(248, s.infoBarW);
        assertEquals(58,  s.infoBarH);
        assertEquals(2, s.touchPoints);
        assertTrue(s.capabilities.contains("infobars"));
        assertTrue(s.capabilities.contains("touchpoints"));
    }

    @Test
    public void only_the_neo_has_an_info_screen() {
        int[] pids = {0x0060, 0x0063, 0x006c, 0x006d, 0x0080, 0x0084, 0x008f};
        for (int pid : pids) {
            assertEquals("pid 0x" + Integer.toHexString(pid), 0, DeckRegistry.lookup(pid).infoBarCount);
        }
    }

    /** python-elgato-streamdeck flips JPEG keys on both axes (KEY_FLIP
     *  (True, True)) for the XL, the Original v2 / MK.2 and the Neo, which
     *  is a 180° rotation, and leaves the Plus as is (False, False). */
    @Test
    public void jpeg_key_rotation_matches_the_python_library_flip() {
        assertEquals(180, DeckRegistry.lookup(0x006c).keyImageRotation); // xl
        assertEquals(180, DeckRegistry.lookup(0x008f).keyImageRotation); // xl_v2
        assertEquals(180, DeckRegistry.lookup(0x006d).keyImageRotation); // original_v2
        assertEquals(180, DeckRegistry.lookup(0x0080).keyImageRotation); // mk2
        assertEquals(180, DeckRegistry.lookup(0x009a).keyImageRotation); // neo
        assertEquals(0,   DeckRegistry.lookup(0x0084).keyImageRotation); // plus
    }

    /** The BMP models rotate in BmpEncoder; TypeScript draws them upright. */
    @Test
    public void bmp_models_leave_rotation_to_the_encoder() {
        assertEquals(0, DeckRegistry.lookup(0x0060).keyImageRotation);
        assertEquals(0, DeckRegistry.lookup(0x0063).keyImageRotation);
    }

    @Test
    public void mini_uses_bmp_rot270() {
        DeckSpec s = DeckRegistry.lookup(0x0063);
        assertNotNull(s);
        assertEquals(DeckSpec.ImageFormat.BMP_BGR_ROT270, s.keyImageFormat);
        assertEquals(DeckSpec.TransportKind.V1, s.transport);
    }

    @Test
    public void original_v1_uses_bmp_rot180() {
        DeckSpec s = DeckRegistry.lookup(0x0060);
        assertNotNull(s);
        assertEquals(DeckSpec.ImageFormat.BMP_BGR_ROT180, s.keyImageFormat);
        assertEquals(DeckSpec.TransportKind.V1, s.transport);
    }

    @Test
    public void unknown_pid_returns_null() {
        assertNull(DeckRegistry.lookup(0xDEAD));
    }

    @Test
    public void all_eight_models_present() {
        int[] pids = {0x0060, 0x0063, 0x006c, 0x006d, 0x0080, 0x0084, 0x008f, 0x009a};
        for (int pid : pids) {
            assertNotNull("missing pid 0x" + Integer.toHexString(pid), DeckRegistry.lookup(pid));
        }
    }

    /** One row per product id: the reference spec of every model, as the
     *  TypeScript side and python-elgato-streamdeck know it. */
    private static final Object[][] REFERENCE = {
        // pid,   model,         rows, cols, keys, keyW, keyH, transport
        {0x0060, "original_v1",  3, 5, 15,  72,  72, DeckSpec.TransportKind.V1},
        {0x0063, "mini",         2, 3,  6,  80,  80, DeckSpec.TransportKind.V1},
        {0x006d, "original_v2",  3, 5, 15,  72,  72, DeckSpec.TransportKind.V2},
        {0x006c, "xl",           4, 8, 32,  96,  96, DeckSpec.TransportKind.V2},
        {0x0080, "mk2",          3, 5, 15,  72,  72, DeckSpec.TransportKind.V2},
        {0x0084, "plus",         2, 4,  8, 120, 120, DeckSpec.TransportKind.V2},
        {0x009a, "neo",          2, 4,  8,  96,  96, DeckSpec.TransportKind.V2},
        {0x008f, "xl_v2",        4, 8, 32,  96,  96, DeckSpec.TransportKind.V2},
    };

    private static final Set<String> KNOWN_CAPABILITIES = new HashSet<>(
        Arrays.asList("keys", "dials", "lcd", "infobars", "touchpoints"));

    @Test
    public void every_model_matches_its_reference_spec() {
        assertEquals(REFERENCE.length, DeckRegistry.productIds().size());
        for (Object[] row : REFERENCE) {
            int pid = (Integer) row[0];
            String at = "pid 0x" + Integer.toHexString(pid);
            DeckSpec s = DeckRegistry.lookup(pid);
            assertNotNull(at, s);
            assertEquals(at, pid, s.productId);
            assertEquals(at, row[1], s.model);
            assertEquals(at, row[2], s.rows);
            assertEquals(at, row[3], s.cols);
            assertEquals(at, row[4], s.keyCount);
            assertEquals(at, row[5], s.keyImageW);
            assertEquals(at, row[6], s.keyImageH);
            assertEquals(at, row[7], s.transport);
            assertTrue(at + " capabilities " + s.capabilities,
                KNOWN_CAPABILITIES.containsAll(s.capabilities));
            assertTrue(at + " has keys", s.capabilities.contains("keys"));
        }
    }

    /** The XL v2 is a hardware revision of the XL: same grid, key size,
     *  image format, rotation and wire protocol. */
    @Test
    public void xl_v2_is_the_xl_under_another_product_id() {
        DeckSpec xl = DeckRegistry.lookup(0x006c);
        DeckSpec v2 = DeckRegistry.lookup(0x008f);
        assertEquals(xl.rows, v2.rows);
        assertEquals(xl.cols, v2.cols);
        assertEquals(xl.keyImageW, v2.keyImageW);
        assertEquals(xl.keyImageH, v2.keyImageH);
        assertEquals(xl.keyImageFormat, v2.keyImageFormat);
        assertEquals(xl.keyImageRotation, v2.keyImageRotation);
        assertEquals(xl.transport, v2.transport);
        assertEquals(xl.capabilities, v2.capabilities);
    }
}
