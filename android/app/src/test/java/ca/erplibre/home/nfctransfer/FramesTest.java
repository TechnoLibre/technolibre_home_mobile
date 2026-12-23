package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import org.junit.Test;

public class FramesTest {

    private static final String NAME = "Téléphone Exemple";

    private static byte[] filled(int n, int value) {
        byte[] b = new byte[n];
        Arrays.fill(b, (byte) value);
        return b;
    }

    private static byte[] pub() {
        byte[] p = filled(TransferProtocol.PUB_BYTES, 0x22);
        p[0] = 0x04;
        return p;
    }

    private static String repeat(String s, int n) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < n; i++) b.append(s);
        return b.toString();
    }

    private static byte[] hex(String s) {
        String t = s.replace(" ", "");
        byte[] out = new byte[t.length() / 2];
        for (int i = 0; i < out.length; i++) {
            out[i] = (byte) Integer.parseInt(t.substring(2 * i, 2 * i + 2), 16);
        }
        return out;
    }

    private static int codeOf(ThrowingRunnable r) {
        try {
            r.run();
        } catch (FrameException e) {
            return e.code;
        }
        fail("no FrameException");
        return -1;
    }

    private interface ThrowingRunnable {
        void run() throws FrameException;
    }

    private interface Decoder {
        void decode(byte[] frame) throws FrameException;
    }

    /** A sealed frame of the given type and index, with a ciphertext of n bytes plus a fake tag. */
    private static byte[] sealedFrame(int type, long index, int n) {
        byte[] header = Frames.header(type, index);
        byte[] out = Arrays.copyOf(header, header.length + n + TransferProtocol.GCM_TAG_BYTES);
        for (int i = header.length; i < out.length; i++) out[i] = (byte) (i * 7);
        return out;
    }

    private static Frames.OfferBody offer(String name, String mime) {
        return new Frames.OfferBody(name, mime, 1_000_000L, 230, 4348L, filled(32, 0x44));
    }

    @Test
    public void round_trips_every_plain_frame() throws FrameException {
        Frames.Probe probe = Frames.Probe.decode(new Frames.Probe(TransferProtocol.LARGE_FRAME).encode());
        assertEquals(TransferProtocol.LARGE_FRAME, probe.n);

        byte[] probeR = new Frames.ProbeR(TransferProtocol.LARGE_FRAME).encode();
        assertEquals(TransferProtocol.LARGE_FRAME, probeR.length);
        assertEquals(TransferProtocol.LARGE_FRAME, Frames.ProbeR.decode(probeR).n);

        Frames.HelloR h = Frames.HelloR.decode(new Frames.HelloR(1, 1, TransferProtocol.F_WIFI_CAPABLE,
            TransferProtocol.SHORT_FRAME, filled(32, 0x11), "Téléphone 🎵", null).encode());
        assertEquals(1, h.minVer);
        assertEquals(1, h.maxVer);
        assertEquals(TransferProtocol.F_WIFI_CAPABLE, h.flags);
        assertEquals(TransferProtocol.SHORT_FRAME, h.maxFrame);
        assertArrayEquals(filled(32, 0x11), h.commit);
        assertEquals("Téléphone 🎵", h.name);
        assertNull(h.sessionId);
        assertFalse(h.resume());

        Frames.HelloR hr = Frames.HelloR.decode(new Frames.HelloR(1, 1,
            TransferProtocol.F_RESUME | TransferProtocol.F_WIFI_CAPABLE, TransferProtocol.LARGE_FRAME,
            filled(32, 0x12), NAME, filled(16, 0x55)).encode());
        assertTrue(hr.resume());
        assertEquals(TransferProtocol.LARGE_FRAME, hr.maxFrame);
        assertArrayEquals(filled(16, 0x55), hr.sessionId);
        assertEquals(NAME, hr.name);

        Frames.HelloS s = Frames.HelloS.decode(new Frames.HelloS(1,
            TransferProtocol.F_VERIFY | TransferProtocol.F_WIFI_OFFERED, filled(16, 0x66), pub(), "").encode());
        assertEquals(1, s.version);
        assertEquals(TransferProtocol.F_VERIFY | TransferProtocol.F_WIFI_OFFERED, s.flags);
        assertArrayEquals(filled(16, 0x66), s.sessionId);
        assertArrayEquals(pub(), s.pub);
        assertEquals("", s.name);

        Frames.KeyR k = Frames.KeyR.decode(new Frames.KeyR(pub(), filled(16, 0x33)).encode());
        assertArrayEquals(pub(), k.pub);
        assertArrayEquals(filled(16, 0x33), k.nonce);

        Frames.GetOffer.decode(new Frames.GetOffer().encode());
        Frames.Ok.decode(new Frames.Ok().encode());
        Frames.GetWifi.decode(new Frames.GetWifi().encode());

        assertEquals(0xFFFFFFFFL, Frames.Req.decode(new Frames.Req(0xFFFFFFFFL).encode()).index);
        Frames.ReqPart rp = Frames.ReqPart.decode(new Frames.ReqPart(7L, 246).encode());
        assertEquals(7L, rp.index);
        assertEquals(246, rp.offset);

        byte[] chunk = filled(100, 0x77);
        Frames.DataPart dp = Frames.DataPart.decode(new Frames.DataPart(9L, 246, 346, chunk).encode());
        assertEquals(9L, dp.index);
        assertEquals(246, dp.offset);
        assertEquals(346, dp.total);
        assertArrayEquals(chunk, dp.chunk);

        assertEquals(TransferProtocol.WAIT_WIFI_STARTING,
            Frames.Wait.decode(new Frames.Wait(TransferProtocol.WAIT_WIFI_STARTING).encode()).reason);
        assertEquals(TransferProtocol.PING_JOINING_WIFI,
            Frames.Ping.decode(new Frames.Ping(TransferProtocol.PING_JOINING_WIFI).encode()).phase);
        assertEquals(TransferProtocol.PONG_CANCELLED,
            Frames.Pong.decode(new Frames.Pong(TransferProtocol.PONG_CANCELLED).encode()).phase);
        assertEquals(TransferProtocol.E_FRAME_TOO_SMALL,
            Frames.Error.decode(new Frames.Error(TransferProtocol.E_FRAME_TOO_SMALL).encode()).code);
        assertEquals(1234L, Frames.Ack.decode(new Frames.Ack(1234L).encode()).next);
        assertEquals(5L, Frames.Nak.decode(new Frames.Nak(5L).encode()).index);

        Frames.OfferBody o = Frames.OfferBody.decode(offer("Chanson Exemple 🎶.mp3", "audio/mpeg").encode());
        assertEquals("Chanson Exemple 🎶.mp3", o.name);
        assertEquals("audio/mpeg", o.mime);
        assertEquals(1_000_000L, o.size);
        assertEquals(230, o.segmentSize);
        assertEquals(4348L, o.segmentCount);
        assertArrayEquals(filled(32, 0x44), o.sha256);

        Frames.WifiBody w = Frames.WifiBody.decode(new Frames.WifiBody("DIRECT-EL-ab12", "Ab3dEf7hIj9kLm1n", 40123).encode());
        assertEquals("DIRECT-EL-ab12", w.ssid);
        assertEquals("Ab3dEf7hIj9kLm1n", w.pass);
        assertEquals(40123, w.port);

        Frames.Sealed sealed = Frames.Sealed.split(sealedFrame(TransferProtocol.T_DATA, 42L, 10));
        assertEquals(TransferProtocol.T_DATA, sealed.type);
        assertEquals(42L, sealed.index);
        assertArrayEquals(Frames.header(TransferProtocol.T_DATA, 42L), sealed.header);
        assertEquals(10 + TransferProtocol.GCM_TAG_BYTES, sealed.body.length);
    }

    @Test
    public void hello_r_layout_is_byte_exact() {
        byte[] f = new Frames.HelloR(1, 1, TransferProtocol.F_WIFI_CAPABLE, 256, filled(32, 0x11), NAME, null).encode();
        assertEquals(1 + 1 + 1 + 1 + 1 + 2 + 32 + 1 + 19, f.length);
        assertEquals(59, f.length);
        byte[] head = hex("01 01 01 01 02 01 00");
        assertArrayEquals(head, Arrays.copyOfRange(f, 0, 7));
        assertArrayEquals(filled(32, 0x11), Arrays.copyOfRange(f, 7, 39));
        assertEquals(0x13, f[39]);
        assertArrayEquals(hex("54 C3 A9 6C C3 A9"), Arrays.copyOfRange(f, 40, 46));
        assertArrayEquals(NAME.getBytes(StandardCharsets.UTF_8), Arrays.copyOfRange(f, 40, 59));

        byte[] largest = new Frames.HelloR(1, 1, TransferProtocol.F_RESUME, TransferProtocol.LARGE_FRAME,
            filled(32, 0x11), repeat("a", TransferProtocol.MAX_DEVICE_BYTES), filled(16, 0x55)).encode();
        assertEquals(96, largest.length);
    }

    @Test
    public void key_r_layout() {
        byte[] f = new Frames.KeyR(pub(), filled(16, 0x33)).encode();
        assertEquals(83, f.length);
        assertEquals(0x01, f[0]);
        assertEquals(0x18, f[1]);
        assertArrayEquals(pub(), Arrays.copyOfRange(f, 2, 67));
        assertArrayEquals(filled(16, 0x33), Arrays.copyOfRange(f, 67, 83));

        byte[] shortPub = Arrays.copyOf(f, 82);
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.KeyR.decode(shortPub)));
        try {
            new Frames.KeyR(Arrays.copyOf(pub(), 64), filled(16, 0x33)).encode();
            fail("a 64-byte key is encoded");
        } catch (IllegalArgumentException expected) {
            // an encoder never writes a frame its decoder refuses
        }
        try {
            new Frames.KeyR(pub(), filled(15, 0x33)).encode();
            fail("a 15-byte nonce is encoded");
        } catch (IllegalArgumentException expected) {
            // same
        }
        // A 64-byte key followed by the 16-byte nonce is one byte short: refused as a whole.
        byte[] pub64 = new byte[2 + 64 + 16];
        pub64[0] = 1;
        pub64[1] = 0x18;
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.KeyR.decode(pub64)));
        byte[] nonce15 = Arrays.copyOf(f, 2 + 65 + 15);
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.KeyR.decode(nonce15)));
    }

    @Test
    public void data_part_bounds() {
        byte[] full = new Frames.DataPart(0L, 0, 2000, filled(TransferProtocol.SHORT_FRAME - TransferProtocol.PART_OVERHEAD, 1)).encode();
        assertEquals(TransferProtocol.SHORT_FRAME, full.length);
        assertEquals(246, TransferProtocol.SHORT_FRAME - TransferProtocol.PART_OVERHEAD);

        // offset + chunk (100 + 50) past total (120)
        byte[] past = rawDataPart(3L, 100, 120, 50);
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.DataPart.decode(past)));
        // total above the largest frame
        byte[] huge = rawDataPart(3L, 0, TransferProtocol.LARGE_FRAME + 1, 50);
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.DataPart.decode(huge)));
        // empty chunk
        byte[] empty = rawDataPart(3L, 0, 100, 0);
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.DataPart.decode(empty)));
        // exactly reaching total is fine
        byte[] exact = rawDataPart(3L, 70, 120, 50);
        try {
            assertEquals(50, Frames.DataPart.decode(exact).chunk.length);
        } catch (FrameException e) {
            fail("exact slice refused: " + e.code);
        }
    }

    private static byte[] rawDataPart(long index, int offset, int total, int n) {
        byte[] f = new byte[TransferProtocol.PART_OVERHEAD + n];
        f[0] = 1;
        f[1] = (byte) TransferProtocol.T_DATA_PART;
        f[2] = (byte) (index >>> 24);
        f[3] = (byte) (index >>> 16);
        f[4] = (byte) (index >>> 8);
        f[5] = (byte) index;
        f[6] = (byte) (offset >>> 8);
        f[7] = (byte) offset;
        f[8] = (byte) (total >>> 8);
        f[9] = (byte) total;
        return f;
    }

    @Test
    public void offer_body_layout_and_max_size() throws FrameException {
        byte[] body = offer(repeat("n", 96), repeat("m", 64)).encode();
        assertEquals(1 + 96 + 1 + 64 + 8 + 2 + 4 + 32, body.length);
        assertEquals(208, body.length);
        int sealed = TransferProtocol.HEADER_BYTES + body.length + TransferProtocol.GCM_TAG_BYTES;
        assertEquals(230, sealed);
        assertTrue(sealed <= TransferProtocol.SHORT_FRAME);
        // A name of 48 two-byte letters is 96 bytes: at the bound, kept.
        assertEquals(repeat("é", 48), Frames.OfferBody.decode(offer(repeat("é", 48), "image/png").encode()).name);
    }

    /**
     * Every plain and sealed frame the decoders read, each with its decoder
     * and whether one more byte is a trailing byte (a PROBE_R or a sealed
     * frame one byte longer is a valid frame of another length). DATA_PART,
     * whose chunk runs to the end, is checked in data_part_bounds and below.
     */
    private static List<Object[]> samples() {
        List<Object[]> s = new ArrayList<>();
        s.add(new Object[] {new Frames.Probe(256).encode(), (Decoder) Frames.Probe::decode, true});
        s.add(new Object[] {new Frames.ProbeR(64).encode(), (Decoder) Frames.ProbeR::decode, false});
        s.add(new Object[] {new Frames.HelloR(1, 1, 0, 256, filled(32, 1), NAME, null).encode(), (Decoder) Frames.HelloR::decode, true});
        s.add(new Object[] {new Frames.HelloR(1, 1, TransferProtocol.F_RESUME, 256, filled(32, 1), NAME, filled(16, 2)).encode(), (Decoder) Frames.HelloR::decode, true});
        s.add(new Object[] {new Frames.HelloS(1, 0, filled(16, 3), pub(), NAME).encode(), (Decoder) Frames.HelloS::decode, true});
        s.add(new Object[] {new Frames.KeyR(pub(), filled(16, 4)).encode(), (Decoder) Frames.KeyR::decode, true});
        s.add(new Object[] {new Frames.GetOffer().encode(), (Decoder) Frames.GetOffer::decode, true});
        s.add(new Object[] {new Frames.Ok().encode(), (Decoder) Frames.Ok::decode, true});
        s.add(new Object[] {new Frames.GetWifi().encode(), (Decoder) Frames.GetWifi::decode, true});
        s.add(new Object[] {new Frames.Req(5L).encode(), (Decoder) Frames.Req::decode, true});
        s.add(new Object[] {new Frames.ReqPart(5L, 10).encode(), (Decoder) Frames.ReqPart::decode, true});
        s.add(new Object[] {new Frames.Wait(TransferProtocol.WAIT_CHECKING_CODE).encode(), (Decoder) Frames.Wait::decode, true});
        s.add(new Object[] {new Frames.Ping(TransferProtocol.PING_DECIDING).encode(), (Decoder) Frames.Ping::decode, true});
        s.add(new Object[] {new Frames.Pong(TransferProtocol.PONG_READY).encode(), (Decoder) Frames.Pong::decode, true});
        s.add(new Object[] {new Frames.Error(TransferProtocol.E_BUSY).encode(), (Decoder) Frames.Error::decode, true});
        s.add(new Object[] {new Frames.Ack(5L).encode(), (Decoder) Frames.Ack::decode, true});
        s.add(new Object[] {new Frames.Nak(5L).encode(), (Decoder) Frames.Nak::decode, true});
        s.add(new Object[] {sealedFrame(TransferProtocol.T_OFFER, 0L, 0), (Decoder) Frames.Sealed::split, false});
        return s;
    }

    @Test
    public void rejects_truncated_and_trailing() throws FrameException {
        for (Object[] sample : samples()) {
            byte[] f = (byte[]) sample[0];
            Decoder d = (Decoder) sample[1];
            d.decode(f);
            byte[] cut = Arrays.copyOf(f, f.length - 1);
            assertEquals("cut " + Arrays.toString(f), TransferProtocol.E_BAD_FRAME, codeOf(() -> d.decode(cut)));
            if ((Boolean) sample[2]) {
                byte[] longer = Arrays.copyOf(f, f.length + 1);
                assertEquals("trailing " + f[1], TransferProtocol.E_BAD_FRAME, codeOf(() -> d.decode(longer)));
            }
        }
        // A DATA_PART cut inside its fixed fields.
        byte[] part = new Frames.DataPart(5L, 0, 40, filled(20, 9)).encode();
        for (int n = 2; n <= TransferProtocol.PART_OVERHEAD; n++) {
            byte[] head = Arrays.copyOf(part, n);
            assertEquals("DATA_PART of " + n, TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.DataPart.decode(head)));
        }
        // A PROBE_R one byte longer is another size, not a trailing byte; past LARGE_FRAME it is refused.
        byte[] tooLong = new byte[TransferProtocol.LARGE_FRAME + 1];
        tooLong[0] = 1;
        tooLong[1] = (byte) TransferProtocol.T_PROBE_R;
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.ProbeR.decode(tooLong)));
        byte[] nonZero = new Frames.ProbeR(64).encode();
        nonZero[10] = 1;
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.ProbeR.decode(nonZero)));

        // Every body cut by one byte, or one byte longer.
        List<Object[]> bodies = new ArrayList<>();
        bodies.add(new Object[] {offer(NAME, "image/jpeg").encode(), (Decoder) Frames.OfferBody::decode, true});
        bodies.add(new Object[] {new Frames.WifiBody("DIRECT-EL-ab12", "Ab3dEf7hIj9kLm1n", 40123).encode(), (Decoder) Frames.WifiBody::decode, true});
        for (Object[] sample : bodies) {
            byte[] b = (byte[]) sample[0];
            Decoder d = (Decoder) sample[1];
            assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> d.decode(Arrays.copyOf(b, b.length - 1))));
            assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> d.decode(Arrays.copyOf(b, b.length + 1))));
        }

        // A str8 length that runs past the end of the frame.
        byte[] hello = new Frames.HelloR(1, 1, 0, 256, filled(32, 1), "ab", null).encode();
        hello[39] = 3;
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.HelloR.decode(hello)));
        byte[] body = offer("ab", "image/png").encode();
        body[0] = (byte) 0xFF;
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.OfferBody.decode(body)));

        // Invalid UTF-8 (C3 28) in a name.
        byte[] bad = new Frames.HelloR(1, 1, 0, 256, filled(32, 1), "ab", null).encode();
        bad[40] = (byte) 0xC3;
        bad[41] = 0x28;
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.HelloR.decode(bad)));
        byte[] badOffer = offer("ab", "image/png").encode();
        badOffer[1] = (byte) 0xC3;
        badOffer[2] = 0x28;
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.OfferBody.decode(badOffer)));

        // A sealed frame shorter than its header and tag, and a fixed-index frame with another index.
        byte[] noTag = Arrays.copyOf(Frames.header(TransferProtocol.T_DATA, 1L), TransferProtocol.HEADER_BYTES + 15);
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.Sealed.split(noTag)));
        byte[] offerAt1 = sealedFrame(TransferProtocol.T_OFFER, 0L, 4);
        offerAt1[5] = 1;
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.Sealed.split(offerAt1)));
        byte[] plainType = new byte[TransferProtocol.HEADER_BYTES + 4 + TransferProtocol.GCM_TAG_BYTES];
        plainType[0] = 1;
        plainType[1] = (byte) TransferProtocol.T_REQ;
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.Sealed.split(plainType)));
        assertEncodeRefused(() -> Frames.header(TransferProtocol.T_REQ, 0L));
        assertEncodeRefused(() -> Frames.header(TransferProtocol.T_OFFER, 1L));
        // A HELLO_R whose RESUME flag and session id disagree.
        byte[] resumeNoId = new Frames.HelloR(1, 1, 0, 256, filled(32, 1), NAME, null).encode();
        resumeNoId[4] = (byte) TransferProtocol.F_RESUME;
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.HelloR.decode(resumeNoId)));
        // A frame of another type given to a decoder.
        byte[] ok = new Frames.Ok().encode();
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.GetOffer.decode(ok)));
        // Empty and one-byte frames.
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.type(new byte[0])));
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.type(new byte[] {1})));
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.type(null)));
    }

    @Test
    public void rejects_out_of_bound_fields() {
        String name41 = repeat("a", 41);
        byte[] helloR = rawHelloR(name41);
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.HelloR.decode(helloR)));
        byte[] helloS = rawHelloS(name41);
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.HelloS.decode(helloS)));

        byte[] name97 = rawOffer(repeat("n", 97), "image/png");
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.OfferBody.decode(name97)));
        byte[] mime65 = rawOffer("a", repeat("m", 65));
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.OfferBody.decode(mime65)));
        byte[] negativeSize = offer("a", "image/png").encode();
        negativeSize[1 + 1 + 1 + 9] = (byte) 0x80;
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.OfferBody.decode(negativeSize)));

        for (int n : new int[] {63, 2049, 0}) {
            byte[] probe = {1, (byte) TransferProtocol.T_PROBE, (byte) (n >>> 8), (byte) n};
            assertEquals("probe " + n, TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.Probe.decode(probe)));
        }
        byte[] shortProbeR = new byte[63];
        shortProbeR[0] = 1;
        shortProbeR[1] = (byte) TransferProtocol.T_PROBE_R;
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.ProbeR.decode(shortProbeR)));

        byte[] ssid33 = rawWifi(repeat("s", 33), "Ab3dEf7hIj9kLm1n", 40123);
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.WifiBody.decode(ssid33)));
        byte[] ssid0 = rawWifi("", "Ab3dEf7hIj9kLm1n", 40123);
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.WifiBody.decode(ssid0)));
        byte[] pass7 = rawWifi("DIRECT-EL-ab12", repeat("p", 7), 40123);
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.WifiBody.decode(pass7)));
        byte[] pass64 = rawWifi("DIRECT-EL-ab12", repeat("p", 64), 40123);
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.WifiBody.decode(pass64)));
        byte[] port0 = rawWifi("DIRECT-EL-ab12", "Ab3dEf7hIj9kLm1n", 0);
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.WifiBody.decode(port0)));

        // maxFrame outside [SHORT_FRAME, LARGE_FRAME], and a version range upside down.
        for (int maxFrame : new int[] {255, 2049}) {
            byte[] h = new Frames.HelloR(1, 1, 0, 256, filled(32, 1), NAME, null).encode();
            h[5] = (byte) (maxFrame >>> 8);
            h[6] = (byte) maxFrame;
            assertEquals("maxFrame " + maxFrame, TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.HelloR.decode(h)));
        }
        byte[] upside = new Frames.HelloR(1, 1, 0, 256, filled(32, 1), NAME, null).encode();
        upside[2] = 2;
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.HelloR.decode(upside)));
        byte[] zeroMin = new Frames.HelloR(1, 1, 0, 256, filled(32, 1), NAME, null).encode();
        zeroMin[2] = 0;
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.HelloR.decode(zeroMin)));
        // A HELLO_S naming a version this side does not speak.
        byte[] helloS2 = new Frames.HelloS(1, 0, filled(16, 3), pub(), NAME).encode();
        helloS2[2] = 2;
        assertEquals(TransferProtocol.E_VERSION, codeOf(() -> Frames.HelloS.decode(helloS2)));

        // Enumerated values outside their list.
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.Ping.decode(new byte[] {1, (byte) TransferProtocol.T_PING, 0})));
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.Ping.decode(new byte[] {1, (byte) TransferProtocol.T_PING, 4})));
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.Pong.decode(new byte[] {1, (byte) TransferProtocol.T_PONG, 3})));
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.Wait.decode(new byte[] {1, (byte) TransferProtocol.T_WAIT, 0})));
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.Wait.decode(new byte[] {1, (byte) TransferProtocol.T_WAIT, 3})));
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.Error.decode(new byte[] {1, (byte) TransferProtocol.T_ERROR, 0})));
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.Error.decode(new byte[] {1, (byte) TransferProtocol.T_ERROR, 12})));
        // REQ_PART offset at or past the largest frame.
        byte[] reqPart = new Frames.ReqPart(1L, 0).encode();
        reqPart[6] = (byte) (TransferProtocol.LARGE_FRAME >>> 8);
        reqPart[7] = (byte) TransferProtocol.LARGE_FRAME;
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.ReqPart.decode(reqPart)));

        // The encoders refuse what the decoders refuse.
        assertEncodeRefused(() -> new Frames.HelloR(1, 1, 0, 256, filled(32, 1), name41, null).encode());
        assertEncodeRefused(() -> new Frames.HelloS(1, 0, filled(16, 1), pub(), name41).encode());
        assertEncodeRefused(() -> offer(repeat("n", 97), "image/png").encode());
        assertEncodeRefused(() -> offer("a", repeat("m", 65)).encode());
        assertEncodeRefused(() -> new Frames.Probe(63).encode());
        assertEncodeRefused(() -> new Frames.WifiBody(repeat("s", 33), "Ab3dEf7hIj9kLm1n", 1).encode());
        assertEncodeRefused(() -> new Frames.WifiBody("DIRECT-EL-ab12", repeat("p", 7), 1).encode());
        assertEncodeRefused(() -> new Frames.Req(-1L).encode());
        assertEncodeRefused(() -> new Frames.Req(0x1_0000_0000L).encode());
    }

    private static void assertEncodeRefused(Runnable r) {
        try {
            r.run();
            fail("encoded");
        } catch (IllegalArgumentException expected) {
            // an encoder never writes a frame its decoder refuses
        }
    }

    private static byte[] str8(String s) {
        byte[] b = s.getBytes(StandardCharsets.UTF_8);
        byte[] out = new byte[1 + b.length];
        out[0] = (byte) b.length;
        System.arraycopy(b, 0, out, 1, b.length);
        return out;
    }

    private static byte[] concat(byte[]... parts) {
        int n = 0;
        for (byte[] p : parts) n += p.length;
        byte[] out = new byte[n];
        int at = 0;
        for (byte[] p : parts) {
            System.arraycopy(p, 0, out, at, p.length);
            at += p.length;
        }
        return out;
    }

    private static byte[] rawHelloR(String name) {
        return concat(hex("01 01 01 01 00 01 00"), filled(32, 1), str8(name));
    }

    private static byte[] rawHelloS(String name) {
        return concat(hex("01 02 01 00"), filled(16, 3), pub(), str8(name));
    }

    private static byte[] rawOffer(String name, String mime) {
        return concat(str8(name), str8(mime), hex("00 00 00 00 00 00 00 01"), hex("00 E6"), hex("00 00 00 01"), filled(32, 1));
    }

    private static byte[] rawWifi(String ssid, String pass, int port) {
        return concat(str8(ssid), str8(pass), new byte[] {(byte) (port >>> 8), (byte) port});
    }

    @Test
    public void version_checked_first() {
        byte[] v2 = new Frames.Ok().encode();
        v2[0] = 2;
        assertEquals(TransferProtocol.E_VERSION, codeOf(() -> Frames.type(v2)));
        assertEquals(TransferProtocol.E_VERSION, codeOf(() -> Frames.Ok.decode(v2)));
        // The version is checked before the length: a one-byte frame of version 2.
        assertEquals(TransferProtocol.E_VERSION, codeOf(() -> Frames.type(new byte[] {2})));
        byte[] v0 = new Frames.Ok().encode();
        v0[0] = 0;
        assertEquals(TransferProtocol.E_VERSION, codeOf(() -> Frames.type(v0)));
        // A version-2 frame with an unknown type is still a version error.
        assertEquals(TransferProtocol.E_VERSION, codeOf(() -> Frames.type(new byte[] {2, 0x7F})));
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.type(new byte[] {1, 0x7F})));
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.type(new byte[] {1, 0x00})));
        // A frame longer than the largest frame.
        byte[] huge = new byte[TransferProtocol.LARGE_FRAME + 1];
        huge[0] = 1;
        huge[1] = (byte) TransferProtocol.T_DATA;
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.type(huge)));
        try {
            assertEquals(TransferProtocol.T_DATA_PART, Frames.type(new byte[] {1, 0x1A}));
            assertEquals(TransferProtocol.T_HELLO_R, Frames.type(new byte[] {1, 0x01}));
        } catch (FrameException e) {
            fail("known type refused");
        }
    }

    @Test
    public void data_crc_detects_a_flipped_bit() throws FrameException {
        byte[] x = sealedFrame(TransferProtocol.T_DATA, 3L, TransferProtocol.SHORT_FRAME - TransferProtocol.DATA_OVERHEAD);
        byte[] withCrc = Frames.dataTrailer(x);
        assertEquals(x.length + 4, withCrc.length);
        assertEquals(TransferProtocol.SHORT_FRAME, withCrc.length);
        assertArrayEquals(x, Frames.checkData(withCrc));
        for (int bit = 0; bit < withCrc.length * 8; bit++) {
            byte[] flipped = withCrc.clone();
            flipped[bit / 8] ^= (byte) (1 << (bit % 8));
            assertEquals("bit " + bit, TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.checkData(flipped)));
        }
        // A CRC that matches over a frame that is not a DATA.
        byte[] offerWithCrc = Frames.dataTrailer(sealedFrame(TransferProtocol.T_OFFER, 0L, 4));
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.checkData(offerWithCrc)));
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.checkData(new byte[3])));
    }

    @Test
    public void select_response_flags() throws FrameException {
        assertArrayEquals(hex("45 4C 01 01 01"), Frames.selectResponse(true));
        assertArrayEquals(hex("45 4C 01 01 00"), Frames.selectResponse(false));
        Frames.Select armed = Frames.decodeSelect(Frames.selectResponse(true));
        assertEquals(1, armed.minVer);
        assertEquals(1, armed.maxVer);
        assertTrue(armed.armed);
        assertFalse(Frames.decodeSelect(Frames.selectResponse(false)).armed);
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.decodeSelect(hex("45 4C 01 01"))));
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.decodeSelect(hex("45 4D 01 01 01"))));
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.decodeSelect(hex("45 4C 02 01 01"))));
        assertEquals(TransferProtocol.E_BAD_FRAME, codeOf(() -> Frames.decodeSelect(null)));
    }
}
