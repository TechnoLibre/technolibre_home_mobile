package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.security.KeyPair;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.interfaces.ECPublicKey;
import java.util.Arrays;
import java.util.Random;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class TransferSenderTest {

    private static final SecureRandom RANDOM = new SecureRandom();
    private static final String PEER = "Téléphone Exemple";
    private static final String OWN = "Tablette Exemple";
    private static final int SIZE = 1000;

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private ManualClock clock;
    private RecordingSenderListener events;
    private byte[] content;
    private SendFile file;

    @Before
    public void setUp() throws Exception {
        clock = new ManualClock(1_000_000L);
        events = new RecordingSenderListener();
        content = new byte[SIZE];
        RANDOM.nextBytes(content);
        content[0] = (byte) 0xFF;
        content[1] = (byte) 0xD8;
        content[2] = (byte) 0xFF;
        file = sendFile("a1", content);
    }

    private SendFile sendFile(String id, byte[] bytes) throws IOException {
        File f = tmp.newFile(id + ".bin");
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(bytes);
        }
        return new SendFile(id, f, "Photo Exemple.jpg", "image/jpeg", bytes.length, sha256(bytes));
    }

    private TransferSender sender(boolean verify) {
        return new TransferSender(file, verify, OWN, false, RANDOM, clock, events);
    }

    // ------------------------------------------------------------------
    // A receiver built from Frames and TransferCrypto, driving onFrame.

    private static final class Receiver {
        final TransferSender s;
        final KeyPair kp = TransferCrypto.newKeyPair(RANDOM);
        final byte[] pub = TransferCrypto.encodePublic((ECPublicKey) kp.getPublic());
        final byte[] nonce = random(TransferProtocol.NONCE_R_BYTES);
        final byte[] commit = TransferCrypto.commit(pub, nonce);
        byte[] helloR;
        byte[] helloSBytes;
        Frames.HelloS helloS;
        SessionKeys keys;

        Receiver(TransferSender s) {
            this.s = s;
        }

        byte[] send(byte[] frame) {
            return s.onFrame(frame);
        }

        byte[] hello(int maxFrame) throws FrameException {
            helloR = new Frames.HelloR(1, 1, 0, maxFrame, commit, PEER, null).encode();
            byte[] a = send(helloR);
            if (Frames.type(a) == TransferProtocol.T_HELLO_S) {
                helloSBytes = a;
                helloS = Frames.HelloS.decode(a);
            }
            return a;
        }

        byte[] resume(int maxFrame) {
            return send(new Frames.HelloR(1, 1, TransferProtocol.F_RESUME, maxFrame, commit, PEER,
                helloS.sessionId).encode());
        }

        byte[] keyR() throws FrameException {
            byte[] keyR = new Frames.KeyR(pub, nonce).encode();
            byte[] a = send(keyR);
            if (Frames.type(a) == TransferProtocol.T_OK) {
                ECPublicKey peer = TransferCrypto.decodePublic(helloS.pub, TransferCrypto.params(kp));
                byte[] secret = TransferCrypto.sharedSecret(kp.getPrivate(), peer);
                keys = TransferCrypto.derive(helloS.sessionId,
                    TransferCrypto.transcript(helloR, helloSBytes, keyR), secret);
            }
            return a;
        }

        void connect(int maxFrame) throws FrameException {
            assertEquals(TransferProtocol.T_HELLO_S, Frames.type(hello(maxFrame)));
            assertEquals(TransferProtocol.T_OK, Frames.type(keyR()));
        }

        Frames.OfferBody offer() throws Exception {
            byte[] a = send(new Frames.GetOffer().encode());
            return Frames.OfferBody.decode(
                TransferCrypto.open(keys.s2r, TransferCrypto.DIR_S2R, helloS.sessionId, a, TransferProtocol.T_OFFER, 0));
        }

        byte[] sealed(int type, byte[] plain) {
            return TransferCrypto.seal(keys.r2s, TransferCrypto.DIR_R2S, type, 0, helloS.sessionId, plain);
        }

        byte[] accept() {
            return send(sealed(TransferProtocol.T_ACCEPT, new byte[] {(byte) TransferProtocol.LINK_NFC, 0}));
        }

        /** HELLO, KEY_R, OFFER and ACCEPT on one contact. */
        void accepted(int maxFrame) throws Exception {
            connect(maxFrame);
            offer();
            assertEquals(TransferProtocol.T_OK, Frames.type(accept()));
        }

        byte[] req(long i) {
            return send(new Frames.Req(i).encode());
        }

        byte[] ping(int phase) {
            return send(new Frames.Ping(phase).encode());
        }

        /** The plaintext of a DATA answer for index i. */
        byte[] plain(byte[] data, long i) throws Exception {
            byte[] sealed = Frames.checkData(data);
            return TransferCrypto.open(keys.s2r, TransferCrypto.DIR_S2R, helloS.sessionId, sealed,
                TransferProtocol.T_DATA, i);
        }

        /** Whether an answer is an empty CANCEL_S sealed for this session. */
        boolean isCancelS(byte[] a) throws Exception {
            byte[] p = TransferCrypto.open(keys.s2r, TransferCrypto.DIR_S2R, helloS.sessionId, a,
                TransferProtocol.T_CANCEL_S, 0);
            return p.length == 0;
        }
    }

    private static int error(byte[] answer) throws FrameException {
        assertEquals("not an ERROR frame", TransferProtocol.T_ERROR, Frames.type(answer));
        return Frames.Error.decode(answer).code;
    }

    private static byte[] random(int n) {
        byte[] b = new byte[n];
        RANDOM.nextBytes(b);
        return b;
    }

    private static byte[] sha256(byte[] b) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(b);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    // ------------------------------------------------------------------

    @Test
    public void hello_then_offer_carries_the_file() throws Exception {
        TransferSender s = new TransferSender(file, false, "  " + OWN + "\u0000  ", false, RANDOM, clock, events);
        Receiver r = new Receiver(s);
        byte[] a = r.hello(TransferProtocol.SHORT_FRAME);
        assertEquals(TransferProtocol.T_HELLO_S, Frames.type(a));
        assertEquals(16, r.helloS.sessionId.length);
        assertEquals(OWN, r.helloS.name);
        assertEquals(0, r.helloS.flags);
        assertEquals(TransferProtocol.T_OK, Frames.type(r.keyR()));
        assertEquals(1, events.count("connected:"));
        assertEquals("connected:" + s.sessionIdHex() + ":" + PEER + ":" + r.keys.code + ":false",
            events.last("connected:"));
        assertEquals(r.keys.code, s.keys().code);

        Frames.OfferBody o = r.offer();
        assertEquals("Photo Exemple.jpg", o.name);
        assertEquals("image/jpeg", o.mime);
        assertEquals(SIZE, o.size);
        assertEquals(230, o.segmentSize);
        assertEquals(5, o.segmentCount);
        assertArrayEquals(sha256(content), o.sha256);
        assertFalse(s.accepted());
    }

    @Test
    public void hello_s_flags_say_verify_and_wifi() throws Exception {
        TransferSender s = new TransferSender(file, true, OWN, true, RANDOM, clock, events);
        Receiver r = new Receiver(s);
        r.hello(TransferProtocol.SHORT_FRAME);
        assertEquals(TransferProtocol.F_VERIFY | TransferProtocol.F_WIFI_OFFERED, r.helloS.flags);
    }

    @Test
    public void key_r_must_match_commit() throws Exception {
        for (int variant = 0; variant < 2; variant++) {
            TransferSender s = sender(false);
            Receiver r = new Receiver(s);
            r.hello(TransferProtocol.SHORT_FRAME);
            byte[] pub = r.pub;
            byte[] nonce = r.nonce.clone();
            if (variant == 0) {
                pub = TransferCrypto.encodePublic((ECPublicKey) TransferCrypto.newKeyPair(RANDOM).getPublic());
            } else {
                nonce[0] ^= 1;
            }
            assertEquals(TransferProtocol.E_BAD_FRAME, error(r.send(new Frames.KeyR(pub, nonce).encode())));
            assertEquals("failed:link", events.last("failed:"));
            assertFalse(s.hasLiveSession());
            assertNull(s.keys());
            // The session is gone and the arming with it: its next frame and a fresh HELLO_R are NOT_ARMED.
            assertEquals(TransferProtocol.E_NOT_ARMED, error(r.send(new Frames.GetOffer().encode())));
            Receiver r2 = new Receiver(s);
            assertEquals(TransferProtocol.E_NOT_ARMED, error(r2.hello(TransferProtocol.SHORT_FRAME)));
            s.resumeAccepting();
            r2.connect(TransferProtocol.SHORT_FRAME);
            assertFalse(Arrays.equals(r.helloS.sessionId, r2.helloS.sessionId));
        }
    }

    @Test
    public void no_frame_but_key_r_after_hello_s() throws Exception {
        TransferSender s = sender(false);
        Receiver r = new Receiver(s);
        r.hello(TransferProtocol.SHORT_FRAME);
        assertEquals(TransferProtocol.E_BAD_FRAME, error(r.send(new Frames.GetOffer().encode())));
        assertEquals(TransferProtocol.E_BAD_FRAME, error(r.req(0)));
        assertEquals(TransferProtocol.E_BAD_FRAME, error(r.ping(TransferProtocol.PING_DECIDING)));
        // The session is kept: the genuine KEY_R still connects it.
        assertTrue(s.hasLiveSession());
        assertEquals(TransferProtocol.T_OK, Frames.type(r.keyR()));
        // The same KEY_R again (its OK lost) → OK, nothing derived again.
        byte[] code = s.keys().s2r.clone();
        assertEquals(TransferProtocol.T_OK, Frames.type(r.send(new Frames.KeyR(r.pub, r.nonce).encode())));
        assertArrayEquals(code, s.keys().s2r);
        assertEquals(1, events.count("connected:"));
    }

    @Test
    public void fresh_key_per_session() throws Exception {
        TransferSender s = sender(false);
        Receiver r1 = new Receiver(s);
        r1.connect(TransferProtocol.SHORT_FRAME);
        r1.offer();
        r1.accept();
        r1.send(r1.sealed(TransferProtocol.T_DONE_R, new byte[] {(byte) TransferProtocol.R_OK}));
        s.resumeAccepting();
        Receiver r2 = new Receiver(s);
        r2.connect(TransferProtocol.SHORT_FRAME);
        assertFalse(Arrays.equals(r1.helloS.pub, r2.helloS.pub));
        assertFalse(Arrays.equals(r1.helloS.sessionId, r2.helloS.sessionId));
    }

    @Test
    public void same_hello_r_again_gets_the_same_hello_s() throws Exception {
        TransferSender s = sender(false);
        Receiver r = new Receiver(s);
        byte[] first = r.hello(TransferProtocol.SHORT_FRAME);
        byte[] again = r.send(r.helloR);
        assertArrayEquals(first, again);
        assertEquals(0, events.count("cancelled:"));
    }

    @Test
    public void segment_size_pinned_on_resume() throws Exception {
        TransferSender s = sender(false);
        Receiver r = new Receiver(s);
        r.accepted(TransferProtocol.LARGE_FRAME);
        byte[] data0 = r.req(0);
        assertEquals(TransferProtocol.T_DATA, Frames.type(data0));
        assertEquals(SIZE + TransferProtocol.DATA_OVERHEAD, data0.length);
        s.linkLost();

        byte[] again = r.resume(TransferProtocol.SHORT_FRAME);
        assertArrayEquals(r.helloSBytes, again);
        assertEquals(TransferProtocol.E_FRAME_TOO_SMALL, error(r.req(0)));
        ByteArrayOutputStream joined = new ByteArrayOutputStream();
        int offset = 0;
        while (offset < data0.length) {
            byte[] a = r.send(new Frames.ReqPart(0, offset).encode());
            Frames.DataPart p = Frames.DataPart.decode(a);
            assertEquals(0, p.index);
            assertEquals(offset, p.offset);
            assertEquals(data0.length, p.total);
            assertTrue(a.length <= TransferProtocol.SHORT_FRAME);
            if (offset + p.chunk.length < data0.length) {
                assertEquals(TransferProtocol.SHORT_FRAME - TransferProtocol.PART_OVERHEAD, p.chunk.length);
            }
            joined.write(p.chunk);
            offset += p.chunk.length;
        }
        assertArrayEquals(data0, joined.toByteArray());
        assertEquals(TransferProtocol.E_OUT_OF_RANGE,
            error(r.send(new Frames.ReqPart(0, data0.length).encode())));
        // The OFFER of the resumed contact still names the first contact's segment size.
        assertEquals(TransferProtocol.LARGE_FRAME - TransferProtocol.DATA_OVERHEAD, r.offer().segmentSize);
    }

    @Test
    public void max_frame_must_be_short_or_large() throws Exception {
        TransferSender s = sender(false);
        Receiver r = new Receiver(s);
        assertEquals(TransferProtocol.E_BAD_FRAME, error(r.hello(1024)));
        assertFalse(s.hasLiveSession());
    }

    @Test
    public void version_outside_range_is_refused() throws Exception {
        TransferSender s = sender(false);
        byte[] commit = random(32);
        assertEquals(TransferProtocol.E_VERSION,
            error(s.onFrame(new Frames.HelloR(2, 3, 0, TransferProtocol.SHORT_FRAME, commit, PEER, null).encode())));
        byte[] v2 = new Frames.GetOffer().encode();
        v2[0] = 2;
        assertEquals(TransferProtocol.E_VERSION, error(s.onFrame(v2)));
    }

    @Test
    public void req_before_accept_is_refused() throws Exception {
        TransferSender s = sender(false);
        Receiver r = new Receiver(s);
        r.connect(TransferProtocol.SHORT_FRAME);
        assertEquals(TransferProtocol.E_NOT_ACCEPTED, error(r.req(0)));
        r.offer();
        assertEquals(TransferProtocol.E_NOT_ACCEPTED, error(r.req(0)));
        assertEquals(TransferProtocol.E_NOT_ACCEPTED, error(r.send(new Frames.ReqPart(0, 0).encode())));
        assertEquals(TransferProtocol.E_NOT_ACCEPTED, error(r.send(new Frames.GetWifi().encode())));
        assertEquals(TransferProtocol.T_OK, Frames.type(r.accept()));
        assertTrue(s.accepted());
        assertArrayEquals(Arrays.copyOfRange(content, 0, 230), r.plain(r.req(0), 0));
    }

    @Test
    public void refuse_ends_the_session() throws Exception {
        TransferSender s = sender(false);
        Receiver r = new Receiver(s);
        r.connect(TransferProtocol.SHORT_FRAME);
        r.offer();
        byte[] refuse = r.sealed(TransferProtocol.T_REFUSE, new byte[0]);
        assertEquals(TransferProtocol.T_OK, Frames.type(r.send(refuse)));
        assertEquals(1, events.count("refused"));
        assertEquals(TransferProtocol.E_REFUSED, error(r.req(0)));
        // The same REFUSE again (its OK lost) → OK, reported once.
        assertEquals(TransferProtocol.T_OK, Frames.type(r.send(refuse)));
        assertEquals(1, events.count("refused"));
        assertFalse(s.hasLiveSession());
    }

    @Test
    public void req_out_of_range() throws Exception {
        TransferSender s = sender(false);
        Receiver r = new Receiver(s);
        r.accepted(TransferProtocol.SHORT_FRAME);
        assertEquals(TransferProtocol.E_OUT_OF_RANGE, error(r.req(5)));
        assertEquals(TransferProtocol.E_OUT_OF_RANGE, error(r.send(new Frames.ReqPart(5, 0).encode())));
    }

    @Test
    public void last_segment_is_short() throws Exception {
        TransferSender s = sender(false);
        Receiver r = new Receiver(s);
        r.accepted(TransferProtocol.SHORT_FRAME);
        byte[] p = r.plain(r.req(4), 4);
        assertEquals(80, p.length);
        assertArrayEquals(Arrays.copyOfRange(content, 920, 1000), p);
        // Every DATA frame of a short contact fits its frame.
        assertEquals(TransferProtocol.SHORT_FRAME, r.req(0).length);
        // A frame of another index is not the one asked for.
        try {
            r.plain(r.req(3), 2);
            fail("DATA 3 opened as DATA 2");
        } catch (FrameException expected) {
            assertEquals(TransferProtocol.E_BAD_FRAME, expected.code);
        }
    }

    @Test
    public void verify_waits_for_own_code() throws Exception {
        TransferSender s = sender(true);
        Receiver r = new Receiver(s);
        r.accepted(TransferProtocol.SHORT_FRAME);
        assertEquals(TransferProtocol.WAIT_CHECKING_CODE, Frames.Wait.decode(r.req(0)).reason);
        assertEquals(TransferProtocol.PONG_SENDER_CHECKING,
            Frames.Pong.decode(r.ping(TransferProtocol.PING_CHECKING_CODE)).phase);
        assertEquals(TransferProtocol.WAIT_CHECKING_CODE, Frames.Wait.decode(r.req(0)).reason);
        assertEquals(1, events.count("waiting:own_code"));
        s.confirmCode(s.sessionIdHex(), true);
        assertEquals(TransferProtocol.PONG_READY,
            Frames.Pong.decode(r.ping(TransferProtocol.PING_CHECKING_CODE)).phase);
        assertArrayEquals(Arrays.copyOfRange(content, 0, 230), r.plain(r.req(0), 0));

        // Another session: the code refused → CANCEL_S, cancelled by this side.
        RecordingSenderListener e2 = new RecordingSenderListener();
        TransferSender s2 = new TransferSender(file, true, OWN, false, RANDOM, clock, e2);
        Receiver r2 = new Receiver(s2);
        r2.accepted(TransferProtocol.SHORT_FRAME);
        s2.confirmCode(s2.sessionIdHex(), false);
        assertTrue(r2.isCancelS(r2.req(0)));
        assertEquals("cancelled:false", e2.last("cancelled:"));
        assertTrue(s2.cancelAcknowledged());
    }

    @Test
    public void ping_reports_the_peer_deciding() throws Exception {
        TransferSender s = sender(false);
        Receiver r = new Receiver(s);
        r.connect(TransferProtocol.SHORT_FRAME);
        r.offer();
        for (int i = 0; i < 3; i++) {
            assertEquals(TransferProtocol.PONG_READY, Frames.Pong.decode(r.ping(TransferProtocol.PING_DECIDING)).phase);
        }
        assertEquals(1, events.count("waiting:peer_deciding"));
    }

    @Test
    public void second_receiver_busy() throws Exception {
        TransferSender s = sender(false);
        Receiver r1 = new Receiver(s);
        r1.accepted(TransferProtocol.SHORT_FRAME);
        clock.advance(TransferProtocol.TAKEOVER_AFTER_MS - 1);
        Receiver r2 = new Receiver(s);
        assertEquals(TransferProtocol.E_BUSY, error(r2.hello(TransferProtocol.SHORT_FRAME)));
        assertEquals("waiting:other_receiver", events.last("waiting:"));
        // The first session goes on.
        assertEquals(TransferProtocol.T_DATA, Frames.type(r1.req(0)));

        s.abandonLive();
        assertFalse(s.hasLiveSession());
        assertEquals(TransferProtocol.T_HELLO_S, Frames.type(r2.hello(TransferProtocol.SHORT_FRAME)));
        assertEquals(TransferProtocol.E_UNKNOWN_SESSION, error(r1.resume(TransferProtocol.SHORT_FRAME)));
        assertEquals(TransferProtocol.T_OK, Frames.type(r2.keyR()));
        r2.offer();
        r2.accept();
        r2.send(r2.sealed(TransferProtocol.T_DONE_R, new byte[] {(byte) TransferProtocol.R_OK}));
        assertEquals(1, events.count("done"));

        // After done, another phone gets a new session once the user arms again.
        Receiver r3 = new Receiver(s);
        assertEquals(TransferProtocol.E_NOT_ARMED, error(r3.hello(TransferProtocol.SHORT_FRAME)));
        s.resumeAccepting();
        r3.connect(TransferProtocol.SHORT_FRAME);
        assertFalse(Arrays.equals(r2.helloS.sessionId, r3.helloS.sessionId));
    }

    @Test
    public void restarted_receiver_takes_over_unaccepted() throws Exception {
        TransferSender s = sender(false);
        Receiver r1 = new Receiver(s);
        r1.connect(TransferProtocol.SHORT_FRAME);
        r1.offer();
        Receiver r2 = new Receiver(s);
        assertEquals(TransferProtocol.T_HELLO_S, Frames.type(r2.hello(TransferProtocol.SHORT_FRAME)));
        assertFalse(Arrays.equals(r1.helloS.sessionId, r2.helloS.sessionId));
        assertEquals("cancelled:false", events.last("cancelled:"));
        assertEquals("a takeover, told apart from a cancel", 1, events.count("takenOver"));
        assertEquals(TransferProtocol.E_UNKNOWN_SESSION, error(r1.resume(TransferProtocol.SHORT_FRAME)));
        assertEquals(TransferProtocol.T_OK, Frames.type(r2.keyR()));
    }

    @Test
    public void takeover_after_idle() throws Exception {
        TransferSender s = sender(false);
        Receiver r1 = new Receiver(s);
        r1.accepted(TransferProtocol.SHORT_FRAME);
        clock.advance(TransferProtocol.TAKEOVER_AFTER_MS + 1);
        Receiver r2 = new Receiver(s);
        assertEquals(TransferProtocol.T_HELLO_S, Frames.type(r2.hello(TransferProtocol.SHORT_FRAME)));
        assertEquals("cancelled:false", events.last("cancelled:"));
        assertEquals(1, events.count("takenOver"));
        assertEquals(TransferProtocol.T_OK, Frames.type(r2.keyR()));
    }

    @Test
    public void disarmed_on_pause_gets_not_armed() throws Exception {
        TransferSender s = sender(false);
        assertTrue(Frames.decodeSelect(s.selectResponse()).armed);
        s.stopAcceptingNew();
        assertFalse(s.acceptsNew());
        assertFalse(Frames.decodeSelect(s.selectResponse()).armed);
        Receiver r = new Receiver(s);
        assertEquals(TransferProtocol.E_NOT_ARMED, error(r.hello(TransferProtocol.SHORT_FRAME)));
        assertEquals(TransferProtocol.E_NOT_ARMED, error(r.send(new Frames.GetOffer().encode())));
        s.resumeAccepting();
        assertTrue(Frames.decodeSelect(s.selectResponse()).armed);
        r.connect(TransferProtocol.SHORT_FRAME);
    }

    @Test
    public void pause_keeps_live_session() throws Exception {
        TransferSender s = sender(false);
        Receiver r = new Receiver(s);
        r.accepted(TransferProtocol.SHORT_FRAME);
        s.stopAcceptingNew();
        assertEquals(TransferProtocol.T_DATA, Frames.type(r.req(0)));
        s.linkLost();
        assertTrue(Frames.decodeSelect(s.selectResponse()).armed);
        assertArrayEquals(r.helloSBytes, r.resume(TransferProtocol.SHORT_FRAME));
        assertEquals(TransferProtocol.T_DATA, Frames.type(r.req(1)));
        Receiver other = new Receiver(s);
        assertEquals(TransferProtocol.E_NOT_ARMED, error(other.hello(TransferProtocol.SHORT_FRAME)));
        assertTrue(s.hasLiveSession());
    }

    @Test
    public void arm_timeout_not_armed() throws Exception {
        TransferSender s = sender(false);
        clock.advance(TransferProtocol.ARM_TIMEOUT_MS - 1);
        s.checkIdle();
        assertTrue(s.acceptsNew());
        clock.advance(2);
        s.checkIdle();
        assertEquals("waiting:arm_expired", events.last("waiting:"));
        assertFalse(s.acceptsNew());
        s.checkIdle();
        assertEquals(1, events.count("waiting:arm_expired"));
        Receiver r = new Receiver(s);
        assertEquals(TransferProtocol.E_NOT_ARMED, error(r.hello(TransferProtocol.SHORT_FRAME)));
        assertFalse(Frames.decodeSelect(s.selectResponse()).armed);
    }

    @Test
    public void arm_timeout_applies_without_the_scheduler() throws Exception {
        TransferSender s = sender(false);
        clock.advance(TransferProtocol.ARM_TIMEOUT_MS + 1);
        Receiver r = new Receiver(s);
        assertEquals(TransferProtocol.E_NOT_ARMED, error(r.hello(TransferProtocol.SHORT_FRAME)));
        assertEquals("waiting:arm_expired", events.last("waiting:"));
    }

    @Test
    public void cancel_answers_cancel_s() throws Exception {
        for (int variant = 0; variant < 3; variant++) {
            RecordingSenderListener e = new RecordingSenderListener();
            TransferSender s = new TransferSender(file, false, OWN, false, RANDOM, clock, e);
            Receiver r = new Receiver(s);
            r.accepted(TransferProtocol.SHORT_FRAME);
            s.cancel();
            assertEquals("cancelled:false", e.last("cancelled:"));
            assertEquals("the user's cancel is no takeover", 0, e.count("takenOver"));
            assertFalse(s.cancelAcknowledged());
            assertFalse(s.hasLiveSession());
            byte[] a;
            if (variant == 0) {
                a = r.req(0);
            } else if (variant == 1) {
                a = r.ping(TransferProtocol.PING_DECIDING);
            } else {
                // A new contact: SELECT still says ARMED, so the receiver comes back to learn of the cancel.
                s.linkLost();
                assertTrue(Frames.decodeSelect(s.selectResponse()).armed);
                a = r.resume(TransferProtocol.SHORT_FRAME);
            }
            assertTrue("variant " + variant, r.isCancelS(a));
            assertTrue(s.cancelAcknowledged());
            // The same answer again for any later frame of the session, never NOT_ARMED.
            assertArrayEquals(a, r.req(1));
            assertEquals(TransferProtocol.T_OK,
                Frames.type(r.send(r.sealed(TransferProtocol.T_CANCEL_R, new byte[0]))));
            assertEquals(1, e.count("cancelled:"));
            assertTrue(Frames.decodeSelect(s.selectResponse()).armed);
        }
    }

    @Test
    public void cancel_without_a_session_is_acknowledged_at_once() {
        TransferSender s = sender(false);
        s.cancel();
        assertTrue(s.cancelAcknowledged());
        assertFalse(s.acceptsNew());
        assertEquals(0, events.count("cancelled:"));
    }

    @Test
    public void cancel_before_keys_ends_the_session() throws Exception {
        TransferSender s = sender(false);
        Receiver r = new Receiver(s);
        r.hello(TransferProtocol.SHORT_FRAME);
        s.cancel();
        assertTrue(s.cancelAcknowledged());
        assertEquals("cancelled:false", events.last("cancelled:"));
        assertEquals(TransferProtocol.E_REFUSED, error(r.keyR()));
        assertArrayEquals(r.helloSBytes, r.resume(TransferProtocol.SHORT_FRAME));
        assertEquals(TransferProtocol.E_REFUSED, error(r.send(new Frames.GetOffer().encode())));
        assertFalse(s.hasLiveSession());
    }

    @Test
    public void expiry_without_frame() throws Exception {
        TransferSender s = sender(false);
        Receiver r = new Receiver(s);
        r.accepted(TransferProtocol.SHORT_FRAME);
        clock.advance(TransferProtocol.SESSION_IDLE_MS);
        s.checkIdle();
        assertNull(events.last("failed:"));
        clock.advance(1);
        s.checkIdle();
        assertEquals("failed:expired", events.last("failed:"));
        assertFalse(s.hasLiveSession());
        s.checkIdle();
        assertEquals(1, events.count("failed:"));
    }

    @Test
    public void resume_with_same_key_keeps_keys() throws Exception {
        TransferSender s = sender(false);
        Receiver r = new Receiver(s);
        r.accepted(TransferProtocol.SHORT_FRAME);
        r.req(0);
        s.linkLost();
        assertEquals("waiting:link_lost", events.last("waiting:"));
        String code = s.keys().code;
        assertArrayEquals(r.helloSBytes, r.resume(TransferProtocol.SHORT_FRAME));
        assertEquals(code, s.keys().code);
        assertEquals("connected:" + s.sessionIdHex() + ":" + PEER + ":" + code + ":true", events.last("connected:"));
        assertArrayEquals(Arrays.copyOfRange(content, 230, 460), r.plain(r.req(1), 1));
    }

    @Test
    public void resume_with_other_key_unknown() throws Exception {
        TransferSender s = sender(false);
        Receiver r = new Receiver(s);
        r.accepted(TransferProtocol.SHORT_FRAME);
        byte[] otherCommit = random(32);
        byte[] a = s.onFrame(new Frames.HelloR(1, 1, TransferProtocol.F_RESUME, TransferProtocol.SHORT_FRAME,
            otherCommit, PEER, r.helloS.sessionId).encode());
        assertEquals(TransferProtocol.E_UNKNOWN_SESSION, error(a));
        byte[] otherId = random(16);
        a = s.onFrame(new Frames.HelloR(1, 1, TransferProtocol.F_RESUME, TransferProtocol.SHORT_FRAME,
            r.commit, PEER, otherId).encode());
        assertEquals(TransferProtocol.E_UNKNOWN_SESSION, error(a));
        // The genuine session is untouched.
        assertEquals(TransferProtocol.T_DATA, Frames.type(r.req(0)));
    }

    /**
     * Arming another file builds another TransferSender, which knows no
     * session of the previous one: the very RESUME that the first sender
     * answers is UNKNOWN_SESSION there, so no DATA of the old session is
     * ever sealed from other bytes.
     */
    @Test
    public void resume_after_rearm_is_unknown() throws Exception {
        TransferSender s = sender(false);
        Receiver r = new Receiver(s);
        r.accepted(TransferProtocol.SHORT_FRAME);
        r.req(0);
        byte[] resume = new Frames.HelloR(1, 1, TransferProtocol.F_RESUME, TransferProtocol.SHORT_FRAME, r.commit,
            PEER, r.helloS.sessionId).encode();
        byte[] other = content.clone();
        other[10] ^= 1;
        TransferSender rearmed = new TransferSender(sendFile("b2", other), false, OWN, false, RANDOM, clock, events);
        assertEquals(TransferProtocol.E_UNKNOWN_SESSION, error(rearmed.onFrame(resume)));
        s.linkLost();
        assertArrayEquals(r.helloSBytes, s.onFrame(resume));
    }

    @Test
    public void expiry_after_ten_minutes() throws Exception {
        TransferSender s = sender(false);
        Receiver r = new Receiver(s);
        r.accepted(TransferProtocol.SHORT_FRAME);
        clock.advance(TransferProtocol.SESSION_IDLE_MS + 1);
        assertEquals(TransferProtocol.E_EXPIRED, error(r.req(0)));
        assertEquals("failed:expired", events.last("failed:"));
        assertEquals(TransferProtocol.E_EXPIRED, error(r.resume(TransferProtocol.SHORT_FRAME)));
        // The arming ran out long before: a fresh HELLO_R needs the user to arm again.
        Receiver r2 = new Receiver(s);
        assertEquals(TransferProtocol.E_NOT_ARMED, error(r2.hello(TransferProtocol.SHORT_FRAME)));
        s.resumeAccepting();
        r2.connect(TransferProtocol.SHORT_FRAME);
        assertEquals(1, events.count("failed:"));
    }

    @Test
    public void done_r_ok_completes() throws Exception {
        TransferSender s = sender(false);
        Receiver r = new Receiver(s);
        r.accepted(TransferProtocol.SHORT_FRAME);
        for (int i = 0; i < 5; i++) {
            assertEquals(TransferProtocol.T_DATA, Frames.type(r.req(i)));
            clock.advance(TransferProtocol.PROGRESS_EVERY_MS);
        }
        byte[] doneR = r.sealed(TransferProtocol.T_DONE_R, new byte[] {(byte) TransferProtocol.R_OK});
        assertEquals(TransferProtocol.T_OK, Frames.type(r.send(doneR)));
        assertEquals(1, events.count("done"));
        assertEquals("progress:1000:1000:nfc", events.last("progress:"));
        assertFalse(s.hasLiveSession());
        // The same DONE_R again (its OK lost) → OK, reported once; a RESUME gets the same HELLO_S.
        s.linkLost();
        assertArrayEquals(r.helloSBytes, r.resume(TransferProtocol.SHORT_FRAME));
        assertEquals(TransferProtocol.T_OK, Frames.type(r.send(doneR)));
        assertEquals(1, events.count("done"));
        assertEquals(TransferProtocol.T_ERROR, Frames.type(r.req(0)));
    }

    @Test
    public void done_r_failure_reported() throws Exception {
        String[] reasons = {"sha_mismatch", "type_mismatch", "not_media", "save_failed", "no_space", "storage_denied"};
        for (int code = 1; code <= 6; code++) {
            RecordingSenderListener e = new RecordingSenderListener();
            TransferSender s = new TransferSender(file, false, OWN, false, RANDOM, clock, e);
            Receiver r = new Receiver(s);
            r.accepted(TransferProtocol.SHORT_FRAME);
            assertEquals(TransferProtocol.T_OK,
                Frames.type(r.send(r.sealed(TransferProtocol.T_DONE_R, new byte[] {(byte) code}))));
            assertEquals("failed:" + reasons[code - 1], e.last("failed:"));
            assertEquals(0, e.count("done"));
        }
        TransferSender s = sender(false);
        Receiver r = new Receiver(s);
        r.accepted(TransferProtocol.SHORT_FRAME);
        assertEquals(TransferProtocol.E_BAD_FRAME,
            error(r.send(r.sealed(TransferProtocol.T_DONE_R, new byte[] {7}))));
        assertTrue(s.hasLiveSession());
    }

    @Test
    public void cancel_by_receiver() throws Exception {
        TransferSender s = sender(false);
        Receiver r = new Receiver(s);
        r.accepted(TransferProtocol.SHORT_FRAME);
        byte[] cancelR = r.sealed(TransferProtocol.T_CANCEL_R, new byte[0]);
        assertEquals(TransferProtocol.T_OK, Frames.type(r.send(cancelR)));
        assertEquals("cancelled:true", events.last("cancelled:"));
        assertEquals(TransferProtocol.T_OK, Frames.type(r.send(cancelR)));
        assertEquals(1, events.count("cancelled:"));
        assertEquals(TransferProtocol.T_ERROR, Frames.type(r.req(0)));
        assertFalse(s.hasLiveSession());
    }

    @Test
    public void forged_sealed_frame_is_bad_and_keeps_the_session() throws Exception {
        TransferSender s = sender(false);
        Receiver r = new Receiver(s);
        r.connect(TransferProtocol.SHORT_FRAME);
        r.offer();
        byte[] accept = r.sealed(TransferProtocol.T_ACCEPT, new byte[] {0, 0});
        accept[accept.length - 1] ^= 1;
        assertEquals(TransferProtocol.E_BAD_FRAME, error(r.send(accept)));
        assertFalse(s.accepted());
        // ACCEPT of Wi-Fi when the sender offers none is refused.
        assertEquals(TransferProtocol.E_BAD_FRAME,
            error(r.send(r.sealed(TransferProtocol.T_ACCEPT, new byte[] {(byte) TransferProtocol.LINK_WIFI, 0}))));
        assertEquals(TransferProtocol.T_OK, Frames.type(r.accept()));
    }

    @Test
    public void accept_reason_reaches_the_screen_once_before_the_progress() throws Exception {
        for (int code = 1; code <= WifiReason.LAST; code++) {
            RecordingSenderListener ev = new RecordingSenderListener();
            TransferSender s = new TransferSender(file, false, OWN, true, RANDOM, clock, ev);
            Receiver r = new Receiver(s);
            r.connect(TransferProtocol.SHORT_FRAME);
            r.offer();
            byte[] accept = r.sealed(TransferProtocol.T_ACCEPT, new byte[] {(byte) TransferProtocol.LINK_NFC, (byte) code});
            assertEquals(TransferProtocol.T_OK, Frames.type(r.send(accept)));
            // The same ACCEPT sent again (its OK lost) tells nothing more.
            assertEquals(TransferProtocol.T_OK, Frames.type(r.send(accept)));
            assertEquals(1, ev.count("nfcBecause:"));
            assertEquals("nfcBecause:" + WifiReason.name(code), ev.last("nfcBecause:"));
            int why = ev.calls.indexOf("nfcBecause:" + WifiReason.name(code));
            int progress = ev.calls.indexOf(ev.last("progress:"));
            assertTrue(ev.calls.toString(), why >= 0 && why < progress);
        }
    }

    @Test
    public void accept_without_a_reason_tells_none() throws Exception {
        TransferSender s = sender(false);
        Receiver r = new Receiver(s);
        r.accepted(TransferProtocol.SHORT_FRAME);
        assertEquals(0, events.count("nfcBecause:"));
    }

    @Test
    public void accept_reason_outside_the_list_or_with_wifi_is_bad() throws Exception {
        TransferSender s = new TransferSender(file, false, OWN, true, RANDOM, clock, events);
        Receiver r = new Receiver(s);
        r.connect(TransferProtocol.SHORT_FRAME);
        r.offer();
        byte[][] bad = {
            {(byte) TransferProtocol.LINK_NFC, (byte) (WifiReason.LAST + 1)},
            {(byte) TransferProtocol.LINK_NFC, (byte) 0xFF},
            {(byte) TransferProtocol.LINK_WIFI, (byte) WifiReason.PERMISSION},
            {(byte) TransferProtocol.LINK_NFC},
            {(byte) TransferProtocol.LINK_NFC, 0, 0},
        };
        for (byte[] plain : bad) {
            assertEquals(TransferProtocol.E_BAD_FRAME, error(r.send(r.sealed(TransferProtocol.T_ACCEPT, plain))));
            assertFalse(s.accepted());
        }
        assertEquals(0, events.count("nfcBecause:"));
        assertEquals(TransferProtocol.T_OK, Frames.type(r.accept()));
    }

    @Test
    public void get_wifi_unavailable_without_hook() throws Exception {
        TransferSender s = sender(false);
        Receiver r = new Receiver(s);
        r.accepted(TransferProtocol.SHORT_FRAME);
        assertEquals(TransferProtocol.E_WIFI_UNAVAILABLE, error(r.send(new Frames.GetWifi().encode())));
    }

    @Test
    public void probe_is_answered_with_its_length() throws Exception {
        TransferSender s = sender(false);
        byte[] a = s.onFrame(new Frames.Probe(TransferProtocol.LARGE_FRAME).encode());
        assertEquals(TransferProtocol.LARGE_FRAME, Frames.ProbeR.decode(a).n);
        assertEquals(TransferProtocol.LARGE_FRAME, a.length);
    }

    @Test
    public void data_frame_is_the_same_bytes_every_time() throws Exception {
        TransferSender s = sender(false);
        Receiver r = new Receiver(s);
        r.accepted(TransferProtocol.SHORT_FRAME);
        byte[] d2 = s.dataFrame(2);
        assertArrayEquals(d2, r.req(2));
        r.req(3);
        assertArrayEquals(d2, s.dataFrame(2));
    }

    @Test
    public void get_wifi_and_data_frame_wait_for_own_code() throws Exception {
        TransferSender s = new TransferSender(file, true, OWN, true, RANDOM, clock, events);
        final int[] hookCalls = {0};
        s.wifi = sender -> {
            hookCalls[0]++;
            return new Frames.Wait(TransferProtocol.WAIT_WIFI_STARTING).encode();
        };
        Receiver r = new Receiver(s);
        r.connect(TransferProtocol.SHORT_FRAME);
        r.offer();
        assertEquals(TransferProtocol.T_OK,
            Frames.type(r.send(r.sealed(TransferProtocol.T_ACCEPT, new byte[] {(byte) TransferProtocol.LINK_WIFI, 0}))));
        // Accepted over Wi-Fi, code not confirmed: no credentials, no DATA for the pump.
        assertEquals(TransferProtocol.WAIT_CHECKING_CODE, Frames.Wait.decode(r.send(new Frames.GetWifi().encode())).reason);
        assertEquals(0, hookCalls[0]);
        assertEquals(1, events.count("waiting:own_code"));
        try {
            s.dataFrame(0);
            fail("DATA sealed before the code was confirmed");
        } catch (IllegalStateException expected) {
            // gated
        }
        s.confirmCode(s.sessionIdHex(), true);
        assertEquals(TransferProtocol.WAIT_WIFI_STARTING,
            Frames.Wait.decode(r.send(new Frames.GetWifi().encode())).reason);
        assertEquals(1, hookCalls[0]);
        assertArrayEquals(Arrays.copyOfRange(content, 0, 230), r.plain(s.dataFrame(0), 0));
    }

    @Test
    public void confirm_binds_to_the_shown_session() throws Exception {
        TransferSender s = sender(true);
        Receiver r1 = new Receiver(s);
        r1.connect(TransferProtocol.SHORT_FRAME);
        r1.offer();
        String shown = s.sessionIdHex();
        // A takeover lands between the code on screen and the tap.
        Receiver r2 = new Receiver(s);
        r2.accepted(TransferProtocol.SHORT_FRAME);
        String current = s.sessionIdHex();
        assertFalse(shown.equals(current));
        assertFalse(s.confirmCode(shown, true));
        assertFalse(s.confirmCode(null, true));
        assertEquals(TransferProtocol.WAIT_CHECKING_CODE, Frames.Wait.decode(r2.req(0)).reason);
        // A refusal of an old code cancels nothing either.
        assertFalse(s.confirmCode(shown, false));
        assertTrue(s.hasLiveSession());
        assertTrue(s.confirmCode(current, true));
        assertArrayEquals(Arrays.copyOfRange(content, 0, 230), r2.plain(r2.req(0), 0));
    }

    @Test
    public void arm_timeout_counts_from_arming_with_a_session_live() throws Exception {
        TransferSender s = sender(false);
        clock.advance(100_000);
        Receiver r1 = new Receiver(s);
        r1.connect(TransferProtocol.SHORT_FRAME);
        r1.offer();
        // Frames and the handshake never move the deadline.
        for (int n = 0; n < 2; n++) {
            clock.advance(10_000);
            r1.ping(TransferProtocol.PING_DECIDING);
        }
        assertTrue(s.acceptsNew());
        clock.advance(1);
        s.checkIdle();
        assertEquals(1, events.count("waiting:arm_expired"));
        assertFalse(s.acceptsNew());
        // A stranger's fresh HELLO_R no longer takes the OFFERED session over.
        Receiver stranger = new Receiver(s);
        assertEquals(TransferProtocol.E_NOT_ARMED, error(stranger.hello(TransferProtocol.SHORT_FRAME)));
        assertEquals(0, events.count("cancelled:"));
        // The session's own receiver goes on, on this contact and on the next.
        assertEquals(TransferProtocol.T_OK, Frames.type(r1.accept()));
        s.linkLost();
        assertTrue(Frames.decodeSelect(s.selectResponse()).armed);
        assertArrayEquals(r1.helloSBytes, r1.resume(TransferProtocol.SHORT_FRAME));
        assertEquals(TransferProtocol.T_DATA, Frames.type(r1.req(0)));
    }

    @Test
    public void idle_accepted_session_not_taken_over_after_arm_timeout() throws Exception {
        TransferSender s = sender(false);
        Receiver r1 = new Receiver(s);
        r1.accepted(TransferProtocol.SHORT_FRAME);
        s.linkLost();
        clock.advance(TransferProtocol.ARM_TIMEOUT_MS + 1);
        Receiver stranger = new Receiver(s);
        assertEquals(TransferProtocol.E_NOT_ARMED, error(stranger.hello(TransferProtocol.SHORT_FRAME)));
        assertEquals(0, events.count("cancelled:"));
        assertArrayEquals(r1.helloSBytes, r1.resume(TransferProtocol.SHORT_FRAME));
        assertEquals(TransferProtocol.T_DATA, Frames.type(r1.req(0)));
    }

    @Test
    public void session_end_stops_new_sessions() throws Exception {
        // Done, a failed result, a refusal and a cancel by the receiver each end the offer of this arming.
        for (int variant = 0; variant < 4; variant++) {
            TransferSender s = sender(false);
            Receiver r = new Receiver(s);
            if (variant == 2) {
                r.connect(TransferProtocol.SHORT_FRAME);
                r.offer();
                assertEquals(TransferProtocol.T_OK,
                    Frames.type(r.send(r.sealed(TransferProtocol.T_REFUSE, new byte[0]))));
            } else {
                r.accepted(TransferProtocol.SHORT_FRAME);
                byte[] last = variant == 3 ? r.sealed(TransferProtocol.T_CANCEL_R, new byte[0])
                    : r.sealed(TransferProtocol.T_DONE_R,
                        new byte[] {(byte) (variant == 0 ? TransferProtocol.R_OK : TransferProtocol.R_SHA_MISMATCH)});
                assertEquals(TransferProtocol.T_OK, Frames.type(r.send(last)));
            }
            assertFalse("variant " + variant, s.hasLiveSession());
            assertFalse("variant " + variant, s.acceptsNew());
            assertFalse("variant " + variant, s.waitsForResume());
            Receiver other = new Receiver(s);
            assertEquals(TransferProtocol.E_NOT_ARMED, error(other.hello(TransferProtocol.SHORT_FRAME)));
            // A pause and a resume are no arming.
            s.stopAcceptingNew();
            s.resumeAfterPause();
            assertEquals(TransferProtocol.E_NOT_ARMED, error(other.hello(TransferProtocol.SHORT_FRAME)));
            // « Envoyer à un autre téléphone » arms again.
            s.resumeAccepting();
            other.connect(TransferProtocol.SHORT_FRAME);
        }
        // A transfer that ends during a pause leaves nothing for the resume to let in.
        TransferSender s = sender(false);
        Receiver r = new Receiver(s);
        r.accepted(TransferProtocol.SHORT_FRAME);
        s.stopAcceptingNew();
        assertTrue(s.waitsForResume());
        r.send(r.sealed(TransferProtocol.T_DONE_R, new byte[] {(byte) TransferProtocol.R_OK}));
        assertFalse(s.waitsForResume());
        s.resumeAfterPause();
        assertFalse(s.acceptsNew());
        assertEquals(TransferProtocol.E_NOT_ARMED, error(new Receiver(s).hello(TransferProtocol.SHORT_FRAME)));
    }

    @Test
    public void waits_for_resume_only_after_a_pause_that_stopped_it() throws Exception {
        TransferSender s = sender(false);
        assertFalse(s.waitsForResume());
        s.stopAcceptingNew();
        assertTrue(s.waitsForResume());
        s.resumeAfterPause();
        assertFalse(s.waitsForResume());
        assertTrue(s.acceptsNew());
        // A pause once the deadline passed, or a cancel, leaves nothing to resume.
        clock.advance(TransferProtocol.ARM_TIMEOUT_MS + 1);
        s.stopAcceptingNew();
        assertFalse(s.waitsForResume());
        TransferSender c = sender(false);
        c.stopAcceptingNew();
        c.cancel();
        assertFalse(c.waitsForResume());
    }

    @Test
    public void handshake_limit_with_verify() throws Exception {
        TransferSender s = sender(true);
        Receiver last = null;
        for (int n = 0; n < TransferSender.MAX_UNVERIFIED_HANDSHAKES; n++) {
            last = new Receiver(s);
            last.connect(TransferProtocol.SHORT_FRAME);
        }
        assertEquals(TransferSender.MAX_UNVERIFIED_HANDSHAKES - 1, events.count("cancelled:"));
        Receiver fourth = new Receiver(s);
        assertEquals(TransferProtocol.E_NOT_ARMED, error(fourth.hello(TransferProtocol.SHORT_FRAME)));
        assertEquals("waiting:too_many_attempts", events.last("waiting:"));
        assertFalse(s.acceptsNew());
        // The third session was not taken over and goes on.
        assertEquals(TransferSender.MAX_UNVERIFIED_HANDSHAKES - 1, events.count("cancelled:"));
        last.offer();
        // Only the user arming again lets a new handshake in.
        s.resumeAccepting();
        fourth.connect(TransferProtocol.SHORT_FRAME);
    }

    @Test
    public void handshake_limit_counts_hello_without_key_r() throws Exception {
        TransferSender s = sender(true);
        // HELLO_S alone gives the receiver the code: each fresh HELLO_R counts, KEY_R sent or not.
        Receiver first = new Receiver(s);
        byte[] helloS = first.hello(TransferProtocol.SHORT_FRAME);
        // The same HELLO_R again gets the same HELLO_S and does not count.
        assertArrayEquals(helloS, first.send(first.helloR));
        for (int n = 1; n < TransferSender.MAX_UNVERIFIED_HANDSHAKES; n++) {
            assertEquals(TransferProtocol.T_HELLO_S, Frames.type(new Receiver(s).hello(TransferProtocol.SHORT_FRAME)));
        }
        assertEquals(0, events.count("connected:"));
        assertEquals(TransferProtocol.E_NOT_ARMED, error(new Receiver(s).hello(TransferProtocol.SHORT_FRAME)));
        assertEquals("waiting:too_many_attempts", events.last("waiting:"));
        assertFalse(s.acceptsNew());
    }

    @Test
    public void handshake_limit_holds_with_verify_off() throws Exception {
        // The receiver's own check compares its code with this screen's: a party in the middle that
        // computes this sender's code from each HELLO_S must not draw new ones without bound.
        TransferSender s = sender(false);
        for (int n = 0; n < TransferSender.MAX_UNVERIFIED_HANDSHAKES; n++) {
            assertEquals(TransferProtocol.T_HELLO_S, Frames.type(new Receiver(s).hello(TransferProtocol.SHORT_FRAME)));
        }
        assertEquals(0, events.count("connected:"));
        assertEquals(TransferProtocol.E_NOT_ARMED, error(new Receiver(s).hello(TransferProtocol.SHORT_FRAME)));
        assertEquals("waiting:too_many_attempts", events.last("waiting:"));
        assertFalse(s.acceptsNew());
        // Only the user's arming lets a new handshake in.
        s.resumeAccepting();
        assertEquals(TransferProtocol.T_HELLO_S, Frames.type(new Receiver(s).hello(TransferProtocol.SHORT_FRAME)));
    }

    @Test
    public void accepted_handshake_with_verify_off_does_not_count() throws Exception {
        TransferSender s = sender(false);
        // An accepted session gives its attempt back: more fresh handshakes than the cap within one arming.
        for (int n = 0; n <= TransferSender.MAX_UNVERIFIED_HANDSHAKES; n++) {
            // A receiver that restarted takes the accepted session over once it has been quiet long enough.
            if (n > 0) clock.advance(TransferProtocol.TAKEOVER_AFTER_MS + 1);
            Receiver r = new Receiver(s);
            r.connect(TransferProtocol.SHORT_FRAME);
            r.offer();
            assertEquals(TransferProtocol.T_OK, Frames.type(r.accept()));
        }
        assertTrue(s.acceptsNew());
    }

    @Test
    public void resume_after_pause_keeps_the_count_and_the_deadline() throws Exception {
        TransferSender s = sender(true);
        for (int n = 0; n < TransferSender.MAX_UNVERIFIED_HANDSHAKES - 1; n++) {
            new Receiver(s).connect(TransferProtocol.SHORT_FRAME);
        }
        clock.advance(TransferProtocol.ARM_TIMEOUT_MS / 2);
        s.stopAcceptingNew();
        assertFalse(s.acceptsNew());
        s.resumeAfterPause();
        assertTrue(s.acceptsNew());
        // The handshakes before the pause still count: one more, then the cap.
        new Receiver(s).connect(TransferProtocol.SHORT_FRAME);
        assertEquals(TransferProtocol.E_NOT_ARMED, error(new Receiver(s).hello(TransferProtocol.SHORT_FRAME)));
        assertEquals("waiting:too_many_attempts", events.last("waiting:"));
        // The deadline is still the one of the user's arming.
        TransferSender plain = sender(false);
        clock.advance(TransferProtocol.ARM_TIMEOUT_MS - 10);
        plain.stopAcceptingNew();
        plain.resumeAfterPause();
        assertTrue(plain.acceptsNew());
        clock.advance(11);
        plain.checkIdle();
        assertFalse(plain.acceptsNew());
        // A deadline passed during the pause is reported at the resume.
        TransferSender late = sender(false);
        int expired = events.count("waiting:arm_expired");
        late.stopAcceptingNew();
        clock.advance(TransferProtocol.ARM_TIMEOUT_MS + 1);
        late.resumeAfterPause();
        assertFalse(late.acceptsNew());
        assertEquals(expired + 1, events.count("waiting:arm_expired"));
    }

    @Test
    public void resume_after_a_stop_that_is_no_pause_stays_refused() throws Exception {
        // The attempt cap.
        TransferSender s = sender(true);
        for (int n = 0; n < TransferSender.MAX_UNVERIFIED_HANDSHAKES; n++) {
            new Receiver(s).connect(TransferProtocol.SHORT_FRAME);
        }
        assertEquals(TransferProtocol.E_NOT_ARMED, error(new Receiver(s).hello(TransferProtocol.SHORT_FRAME)));
        s.stopAcceptingNew();
        s.resumeAfterPause();
        assertFalse(s.acceptsNew());
        assertEquals(TransferProtocol.E_NOT_ARMED, error(new Receiver(s).hello(TransferProtocol.SHORT_FRAME)));
        // The arming deadline.
        TransferSender expired = sender(false);
        clock.advance(TransferProtocol.ARM_TIMEOUT_MS + 1);
        expired.checkIdle();
        expired.stopAcceptingNew();
        expired.resumeAfterPause();
        assertFalse(expired.acceptsNew());
        // A cancel, before or during the pause.
        TransferSender cancelled = sender(false);
        cancelled.cancel();
        cancelled.stopAcceptingNew();
        cancelled.resumeAfterPause();
        assertFalse(cancelled.acceptsNew());
        TransferSender cancelledInPause = sender(false);
        cancelledInPause.stopAcceptingNew();
        cancelledInPause.cancel();
        cancelledInPause.resumeAfterPause();
        assertFalse(cancelledInPause.acceptsNew());
        // Only the user arming again lets new sessions in.
        expired.resumeAccepting();
        assertTrue(expired.acceptsNew());
    }

    @Test
    public void handshake_accepted_and_confirmed_does_not_count() throws Exception {
        TransferSender s = sender(true);
        // Confirmed after the receiver accepted, then confirmed before it did: neither counts. Each is
        // left idle long enough for the next receiver to take it over, within one arming.
        Receiver ok = new Receiver(s);
        ok.accepted(TransferProtocol.SHORT_FRAME);
        assertTrue(s.confirmCode(s.sessionIdHex(), true));
        clock.advance(TransferProtocol.TAKEOVER_AFTER_MS + 1);
        Receiver early = new Receiver(s);
        early.connect(TransferProtocol.SHORT_FRAME);
        early.offer();
        assertTrue(s.confirmCode(s.sessionIdHex(), true));
        assertEquals(TransferProtocol.T_OK, Frames.type(early.accept()));
        clock.advance(TransferProtocol.TAKEOVER_AFTER_MS + 1);
        for (int n = 0; n < TransferSender.MAX_UNVERIFIED_HANDSHAKES; n++) {
            new Receiver(s).connect(TransferProtocol.SHORT_FRAME);
        }
        assertEquals(TransferProtocol.E_NOT_ARMED, error(new Receiver(s).hello(TransferProtocol.SHORT_FRAME)));
    }

    @Test
    public void frames_need_a_hello_r_on_each_contact() throws Exception {
        TransferSender s = sender(false);
        Receiver r = new Receiver(s);
        r.accepted(TransferProtocol.SHORT_FRAME);
        assertEquals(TransferProtocol.T_DATA, Frames.type(r.req(0)));
        s.linkLost();
        clock.advance(TransferProtocol.SESSION_IDLE_MS / 2);
        s.checkIdle();
        int before = events.calls.size();
        // A new contact that skips HELLO_R is not served and refreshes nothing.
        assertEquals(TransferProtocol.E_UNKNOWN_SESSION, error(r.req(4)));
        assertEquals(TransferProtocol.E_UNKNOWN_SESSION, error(r.ping(TransferProtocol.PING_DECIDING)));
        assertEquals(before, events.calls.size());
        // The idle count still runs from the last served frame, REQ 0.
        clock.advance(TransferProtocol.SESSION_IDLE_MS / 2 + 1);
        s.checkIdle();
        assertEquals("failed:expired", events.last("failed:"));

        // A SELECT starts a contact as well: REQ is served again only after the RESUME.
        TransferSender s2 = sender(false);
        Receiver r2 = new Receiver(s2);
        r2.accepted(TransferProtocol.SHORT_FRAME);
        s2.selectResponse();
        assertEquals(TransferProtocol.E_UNKNOWN_SESSION, error(r2.req(1)));
        assertArrayEquals(r2.helloSBytes, r2.resume(TransferProtocol.SHORT_FRAME));
        assertEquals(TransferProtocol.T_DATA, Frames.type(r2.req(1)));
    }

    @Test
    public void key_r_off_curve_ends_the_session() throws Exception {
        TransferSender s = sender(false);
        byte[] offCurve = new byte[TransferProtocol.PUB_BYTES];
        offCurve[0] = 0x04;
        offCurve[32] = 1;
        offCurve[64] = 1;
        byte[] nonce = random(TransferProtocol.NONCE_R_BYTES);
        byte[] commit = TransferCrypto.commit(offCurve, nonce);
        assertEquals(TransferProtocol.T_HELLO_S, Frames.type(s.onFrame(
            new Frames.HelloR(1, 1, 0, TransferProtocol.SHORT_FRAME, commit, PEER, null).encode())));
        assertEquals(TransferProtocol.E_BAD_FRAME, error(s.onFrame(new Frames.KeyR(offCurve, nonce).encode())));
        assertEquals("failed:link", events.last("failed:"));
        assertFalse(s.hasLiveSession());
        assertNull(s.keys());
        assertNull(s.sessionIdHex());
        assertEquals(0, events.count("connected:"));
    }

    @Test
    public void garbage_never_throws() throws Exception {
        TransferSender s = sender(false);
        Random rnd = new Random(42);
        for (int n = 0; n < 10_000; n++) {
            int len = rnd.nextInt(300);
            byte[] f = new byte[len];
            rnd.nextBytes(f);
            if (len > 0 && rnd.nextInt(10) > 0) f[0] = 1;
            if (len > 1 && rnd.nextInt(10) > 0) f[1] = (byte) rnd.nextInt(TransferProtocol.T_LAST + 2);
            byte[] a = s.onFrame(f);
            assertNotNull(a);
            assertDecodes(a);
            if (n % 1000 == 0) clock.advance(TransferProtocol.TAKEOVER_AFTER_MS + 1);
        }
        // A genuine receiver still gets a session afterwards.
        TransferSender fresh = sender(false);
        new Receiver(fresh).accepted(TransferProtocol.SHORT_FRAME);
    }

    /** An answer is one frame its own decoder reads. */
    private static void assertDecodes(byte[] a) throws FrameException {
        int type = Frames.type(a);
        switch (type) {
            case TransferProtocol.T_ERROR:
                Frames.Error.decode(a);
                break;
            case TransferProtocol.T_HELLO_S:
                Frames.HelloS.decode(a);
                break;
            case TransferProtocol.T_OK:
                Frames.Ok.decode(a);
                break;
            case TransferProtocol.T_PROBE_R:
                Frames.ProbeR.decode(a);
                break;
            case TransferProtocol.T_PONG:
                Frames.Pong.decode(a);
                break;
            case TransferProtocol.T_WAIT:
                Frames.Wait.decode(a);
                break;
            case TransferProtocol.T_DATA_PART:
                Frames.DataPart.decode(a);
                break;
            case TransferProtocol.T_DATA:
                Frames.Sealed.split(Frames.checkData(a));
                break;
            case TransferProtocol.T_OFFER:
            case TransferProtocol.T_CANCEL_S:
                Frames.Sealed.split(a);
                break;
            default:
                fail("unexpected answer type " + type);
        }
    }
}
