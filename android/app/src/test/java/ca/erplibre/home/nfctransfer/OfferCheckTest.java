package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class OfferCheckTest {

    private static final long MAX = 52_428_800L;
    private static final int FRAME = TransferProtocol.SHORT_FRAME;
    private static final int SEG = FRAME - TransferProtocol.DATA_OVERHEAD;

    private static long count(long size, int segment) {
        return (size + segment - 1) / segment;
    }

    private static Frames.OfferBody offer(String name, String mime, long size, int segment, long count) {
        return new Frames.OfferBody(name, mime, size, segment, count, new byte[TransferProtocol.SHA256_BYTES]);
    }

    private static Frames.OfferBody offer(String name, String mime, long size) {
        return offer(name, mime, size, SEG, count(size, SEG));
    }

    private static String check(Frames.OfferBody o) {
        return OfferCheck.check(o, MAX, FRAME);
    }

    private static String repeat(String s, int n) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < n; i++) b.append(s);
        return b.toString();
    }

    @Test
    public void a_plain_offer_passes() {
        assertNull(check(offer("Photo Exemple.jpg", "image/jpeg", 5_000)));
        assertNull(check(offer("Chanson Exemple.mp3", "audio/mpeg", 4_000_000)));
        assertNull(check(offer("x.heic", "image/heic", 1)));
    }

    @Test
    public void name() {
        assertEquals("name", check(offer("\u0000\u0001‮", "image/jpeg", 5_000)));
        assertEquals("name", check(offer("", "image/jpeg", 5_000)));
        assertEquals("name", check(offer(" ./.. ", "image/jpeg", 5_000)));
        assertEquals("name", check(offer(null, "image/jpeg", 5_000)));
    }

    @Test
    public void mime() {
        assertEquals("mime", check(offer("a.html", "text/html", 5_000)));
        assertEquals("mime", check(offer("a.pdf", "application/pdf", 5_000)));
        assertEquals("mime", check(offer("a.jpg", "IMAGE/JPEG", 5_000)));
        assertEquals("mime", check(offer("a.jpg", "image/" + repeat("j", 59), 5_000)));
        assertEquals("mime", check(offer("a.jpg", "image/", 5_000)));
        assertEquals("mime", check(offer("a.jpg", "image/-jpeg", 5_000)));
        assertEquals("mime", check(offer("a.jpg", "image/jpeg\n", 5_000)));
        assertEquals("mime", check(offer("a.jpg", "image/jpeg; x=1", 5_000)));
        assertEquals("mime", check(offer("a.jpg", "video/mp4", 5_000)));
        assertEquals("mime", check(offer("a.jpg", null, 5_000)));
        // Passes here by design: the content check refuses it (ContentSniffTest.svg_and_video_are_not_media).
        assertNull(check(offer("a.svg", "image/svg+xml", 5_000)));
        assertNull(check(offer("a.jpg", "image/" + repeat("j", 50), 5_000)));
        assertEquals("mime", check(offer("a.jpg", "image/" + repeat("j", 51), 5_000)));
    }

    @Test
    public void size() {
        assertEquals("size", check(offer("a.jpg", "image/jpeg", 0, SEG, 0)));
        long over = TransferProtocol.MAX_FILE_BYTES + 1;
        int large = TransferProtocol.MAX_SEGMENT;
        assertEquals("size", OfferCheck.check(offer("a.jpg", "image/jpeg", over, large, count(over, large)),
                                              Long.MAX_VALUE, TransferProtocol.LARGE_FRAME));
        assertEquals("size", check(offer("a.jpg", "image/jpeg", -1, SEG, 0)));
    }

    @Test
    public void segments() {
        long size = 5_000;
        long n = count(size, SEG);
        assertEquals("segments", check(offer("a.jpg", "image/jpeg", size, SEG, n + 1)));
        assertEquals("segments", check(offer("a.jpg", "image/jpeg", size, SEG, n - 1)));
        assertEquals("segments", check(offer("a.jpg", "image/jpeg", size, 63, count(size, 63))));
        assertEquals("segments", check(offer("a.jpg", "image/jpeg", size, 231, count(size, 231))));
        assertEquals("segments", check(offer("a.jpg", "image/jpeg", size, 0, 0)));
        // A segment size that only the large frame allows, offered on a session that negotiated short frames.
        int large = TransferProtocol.MAX_SEGMENT;
        assertEquals("segments", check(offer("a.jpg", "image/jpeg", size, large, count(size, large))));
        assertNull(OfferCheck.check(offer("a.jpg", "image/jpeg", size, large, count(size, large)),
                                    MAX, TransferProtocol.LARGE_FRAME));
        // A frame above LARGE_FRAME never widens the segment beyond MAX_SEGMENT.
        assertEquals("segments", OfferCheck.check(offer("a.jpg", "image/jpeg", size, large + 1,
                                                        count(size, large + 1)), MAX, 4096));
    }

    @Test
    public void segment_count_above_max() {
        long size = TransferProtocol.MAX_FILE_BYTES;
        int seg = TransferProtocol.MIN_SEGMENT;
        long n = count(size, seg);
        assertEquals(TransferProtocol.MAX_SEGMENTS, n);
        assertNull(OfferCheck.check(offer("a.jpg", "image/jpeg", size, seg, n), Long.MAX_VALUE, FRAME));
    }

    @Test
    public void too_large() {
        assertEquals("too_large", check(offer("a.jpg", "image/jpeg", 52_428_801)));
        assertNull(check(offer("a.jpg", "image/jpeg", 52_428_800)));
    }

    @Test
    public void reasons_come_in_order() {
        // A hostile offer is named by its first fault, and too_large only for an otherwise sound one.
        assertEquals("name", check(offer("", "text/html", 0, SEG, 0)));
        assertEquals("mime", check(offer("a.jpg", "text/html", 0, SEG, 0)));
        assertEquals("size", check(offer("a.jpg", "image/jpeg", 0, 0, 7)));
        assertEquals("segments", check(offer("a.jpg", "image/jpeg", 60_000_000, 63, 1)));
    }

    @Test
    public void exact_boundaries_pass() {
        int seg = FRAME - 26;
        long size = 2L * seg + 1;
        assertNull(OfferCheck.check(offer("a.jpg", "image/jpeg", size, seg, 3), size, FRAME));
        assertNull(check(offer("a.jpg", "image/jpeg", MAX, SEG, count(MAX, SEG))));
        assertNull(check(offer("a.jpg", "image/jpeg", 100, TransferProtocol.MIN_SEGMENT, 2)));
        long top = TransferProtocol.MAX_FILE_BYTES;
        int large = TransferProtocol.MAX_SEGMENT;
        assertNull(OfferCheck.check(offer("a.jpg", "image/jpeg", top, large, count(top, large)),
                                    top, TransferProtocol.LARGE_FRAME));
        assertNull(check(offer(repeat("n", 96), "audio/" + repeat("a", 50), 1)));
    }

    @Test
    public void family() {
        assertEquals("image", OfferCheck.family("image/jpeg"));
        assertEquals("audio", OfferCheck.family("audio/mpeg"));
        assertNull(OfferCheck.family("video/mp4"));
        assertNull(OfferCheck.family("imagejpeg"));
        assertNull(OfferCheck.family(null));
    }
}
