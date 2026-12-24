package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.nio.charset.StandardCharsets;

import org.junit.Test;

/** The arithmetic and the rules of shrinking a photo before it is sent. */
public class ReduceMathTest {

    private static final long MIB = 1024L * 1024;
    private static final long THRESHOLD = MIB;

    @Test
    public void sample_size() {
        assertEquals(1, ReduceMath.sampleSize(4000, 3000, 2048));
        assertEquals(2, ReduceMath.sampleSize(4096, 3072, 2048));
        assertEquals(2, ReduceMath.sampleSize(3072, 4096, 2048));
        assertEquals(4, ReduceMath.sampleSize(8192, 6144, 2048));
        assertEquals(4, ReduceMath.sampleSize(12000, 9000, 2048));
        assertEquals(1, ReduceMath.sampleSize(1000, 800, 2048));
        assertEquals(1, ReduceMath.sampleSize(-1, -1, 2048));
        // The decoded long side never falls below the target.
        for (int w : new int[] {2049, 4095, 4096, 9999, 20000}) {
            int s = ReduceMath.sampleSize(w, 100, 2048);
            assertTrue(w + " / " + s, w / s >= 2048);
            assertTrue(w + " / " + (s * 2), w / (s * 2) < 2048);
        }
    }

    @Test
    public void target_keeps_aspect_and_never_upscales() {
        assertArrayEquals(new int[] {2048, 1536}, ReduceMath.target(4000, 3000, 2048));
        assertArrayEquals(new int[] {1536, 2048}, ReduceMath.target(3000, 4000, 2048));
        assertArrayEquals(new int[] {1000, 800}, ReduceMath.target(1000, 800, 2048));
        assertArrayEquals(new int[] {2048, 2048}, ReduceMath.target(2048, 2048, 2048));
        assertArrayEquals(new int[] {2048, 1152}, ReduceMath.target(4032, 2268, 2048));
        // A very thin strip keeps one pixel at least.
        assertArrayEquals(new int[] {2048, 1}, ReduceMath.target(100000, 10, 2048));
    }

    @Test
    public void output_mime() {
        assertEquals("image/webp", ReduceMath.outputMime("image/webp"));
        assertEquals("image/jpeg", ReduceMath.outputMime("image/jpeg"));
        assertEquals("image/jpeg", ReduceMath.outputMime("image/png"));
        assertEquals("image/jpeg", ReduceMath.outputMime("image/heic"));
        assertEquals("image/jpeg", ReduceMath.outputMime("image/bmp"));
    }

    @Test
    public void reducible_rules() {
        assertTrue(ReduceMath.reducible("image", "image/jpeg", THRESHOLD + 1, THRESHOLD, 4000, 3000));
        assertTrue(ReduceMath.reducible("image", "image/png", 5 * MIB, THRESHOLD, 3000, 4000));
        assertFalse("GIF", ReduceMath.reducible("image", "image/gif", 5 * MIB, THRESHOLD, 4000, 3000));
        assertFalse("audio", ReduceMath.reducible("audio", "audio/mpeg", 5 * MIB, THRESHOLD, 4000, 3000));
        assertFalse("at threshold", ReduceMath.reducible("image", "image/jpeg", THRESHOLD, THRESHOLD, 4000, 3000));
        assertFalse("small side", ReduceMath.reducible("image", "image/jpeg", 5 * MIB, THRESHOLD, 2048, 1536));
        assertFalse("bounds unread", ReduceMath.reducible("image", "image/heic", 5 * MIB, THRESHOLD, -1, -1));
        assertFalse("no threshold", ReduceMath.reducible("image", "image/jpeg", 5 * MIB, -1, 4000, 3000));
    }

    @Test
    public void orientation_to_rotation_and_mirror() {
        int[] degrees = {0, 0, 0, 180, 180, 90, 90, 270, 270};
        boolean[] mirrored = {false, false, true, false, true, true, false, true, false};
        for (int o = 0; o <= 8; o++) {
            assertEquals("degrees of " + o, degrees[o], ReduceMath.degrees(o));
            assertEquals("mirror of " + o, mirrored[o], ReduceMath.mirrored(o));
        }
        assertEquals(0, ReduceMath.degrees(9));
        assertFalse(ReduceMath.mirrored(-1));
    }

    @Test
    public void animated_webp_is_seen() {
        byte[] still = webpHead("VP8 ", 0);
        byte[] extendedStill = webpHead("VP8X", 0x10);
        byte[] animated = webpHead("VP8X", 0x02);
        assertFalse(ReduceMath.animatedWebp(still));
        assertFalse(ReduceMath.animatedWebp(extendedStill));
        assertTrue(ReduceMath.animatedWebp(animated));
        assertFalse(ReduceMath.animatedWebp(new byte[] {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF}));
        assertFalse(ReduceMath.animatedWebp(new byte[0]));
        assertFalse(ReduceMath.animatedWebp(null));
    }

    @Test
    public void reduced_name_takes_the_new_extension() {
        assertEquals("Photo Exemple.jpg", ReduceMath.reducedName("Photo Exemple.png", "image/jpeg"));
        assertEquals("Photo Exemple.jpg", ReduceMath.reducedName("Photo Exemple.JPEG", "image/jpeg"));
        assertEquals("Photo Exemple.webp", ReduceMath.reducedName("Photo Exemple.webp", "image/webp"));
        assertEquals("Photo Exemple.jpg", ReduceMath.reducedName("Photo Exemple", "image/jpeg"));
        String longName = "a".repeat(200) + ".png";
        String out = ReduceMath.reducedName(longName, "image/jpeg");
        assertTrue(out, out.endsWith(".jpg"));
        assertTrue(out, out.getBytes(StandardCharsets.UTF_8).length <= TransferProtocol.MAX_NAME_BYTES);
    }

    private static byte[] webpHead(String chunk, int flags) {
        byte[] b = new byte[30];
        System.arraycopy("RIFF".getBytes(StandardCharsets.US_ASCII), 0, b, 0, 4);
        System.arraycopy("WEBP".getBytes(StandardCharsets.US_ASCII), 0, b, 8, 4);
        System.arraycopy(chunk.getBytes(StandardCharsets.US_ASCII), 0, b, 12, 4);
        b[20] = (byte) flags;
        return b;
    }
}
