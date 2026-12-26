package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.SecureRandom;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECFieldFp;
import java.security.spec.ECParameterSpec;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import org.junit.Test;

public class TransferCryptoTest {

    private static final SecureRandom RANDOM = new SecureRandom();
    private static final String NAME_R = "Téléphone Exemple";
    private static final String NAME_S = "Tablette Exemple";

    private static byte[] hex(String s) {
        String t = s.replace(" ", "");
        byte[] out = new byte[t.length() / 2];
        for (int i = 0; i < out.length; i++) {
            out[i] = (byte) Integer.parseInt(t.substring(2 * i, 2 * i + 2), 16);
        }
        return out;
    }

    private static byte[] filled(int n, int value) {
        byte[] b = new byte[n];
        Arrays.fill(b, (byte) value);
        return b;
    }

    private static byte[] flip(byte[] b, int at, int bit) {
        byte[] c = b.clone();
        c[at] ^= (byte) (1 << bit);
        return c;
    }

    private static byte[] random(int n) {
        byte[] b = new byte[n];
        RANDOM.nextBytes(b);
        return b;
    }

    private static int frameCode(FrameThrowing r) {
        try {
            r.run();
        } catch (FrameException e) {
            return e.code;
        }
        fail("no FrameException");
        return -1;
    }

    private interface FrameThrowing {
        void run() throws FrameException;
    }

    private interface OpenThrowing {
        void run() throws AuthException, FrameException;
    }

    private static void assertAuthFails(OpenThrowing r) throws FrameException {
        try {
            r.run();
        } catch (AuthException e) {
            return;
        }
        fail("no AuthException");
    }

    private static ECParameterSpec params(KeyPair kp) {
        return ((ECPublicKey) kp.getPublic()).getParams();
    }

    /** The frames and key pairs of one handshake, built through the real codec. */
    private static final class Handshake {
        final KeyPair receiver = TransferCrypto.newKeyPair(RANDOM);
        final KeyPair sender = TransferCrypto.newKeyPair(RANDOM);
        final byte[] pubR = TransferCrypto.encodePublic((ECPublicKey) receiver.getPublic());
        final byte[] pubS = TransferCrypto.encodePublic((ECPublicKey) sender.getPublic());
        final byte[] nonceR = random(TransferProtocol.NONCE_R_BYTES);
        final byte[] sessionId = random(TransferProtocol.SESSION_ID_BYTES);
        final byte[] commit = TransferCrypto.commit(pubR, nonceR);

        byte[] helloR(int maxVer, int flags, int maxFrame, String name) {
            return new Frames.HelloR(1, maxVer, flags, maxFrame, commit, name, null).encode();
        }

        byte[] helloR() {
            return helloR(1, TransferProtocol.F_WIFI_CAPABLE, TransferProtocol.SHORT_FRAME, NAME_R);
        }

        byte[] helloS(int flags) {
            return new Frames.HelloS(1, flags, sessionId, pubS, NAME_S).encode();
        }

        byte[] helloS() {
            return helloS(TransferProtocol.F_WIFI_OFFERED);
        }

        byte[] keyR() {
            return new Frames.KeyR(pubR, nonceR).encode();
        }

        /** The receiver's keys: its own private key with the sender's key read from the wire. */
        SessionKeys receiverKeys(byte[] helloR, byte[] helloS, byte[] keyR) throws FrameException {
            ECPublicKey peer = TransferCrypto.decodePublic(pubS, params(receiver));
            byte[] secret = TransferCrypto.sharedSecret(receiver.getPrivate(), peer);
            return TransferCrypto.derive(sessionId, TransferCrypto.transcript(helloR, helloS, keyR), secret);
        }

        /** The sender's keys: its own private key with the receiver's key read from the wire. */
        SessionKeys senderKeys(byte[] helloR, byte[] helloS, byte[] keyR) throws FrameException {
            ECPublicKey peer = TransferCrypto.decodePublic(pubR, params(sender));
            byte[] secret = TransferCrypto.sharedSecret(sender.getPrivate(), peer);
            return TransferCrypto.derive(sessionId, TransferCrypto.transcript(helloR, helloS, keyR), secret);
        }
    }

    @Test
    public void hkdf_rfc5869_case_1() {
        byte[] ikm = filled(22, 0x0b);
        byte[] salt = hex("000102030405060708090a0b0c");
        byte[] info = hex("f0f1f2f3f4f5f6f7f8f9");
        byte[] prk = TransferCrypto.hkdfExtract(salt, ikm);
        assertArrayEquals(hex("077709362c2e32df0ddc3f0dc47bba6390b6c73bb50f9c3122ec844ad7c2b3e5"), prk);
        byte[] okm = TransferCrypto.hkdfExpand(prk, info, 42);
        assertArrayEquals(
            hex("3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865"), okm);
    }

    @Test
    public void both_sides_derive_the_same_keys_and_code() throws FrameException {
        Handshake h = new Handshake();
        byte[] helloR = h.helloR();
        byte[] helloS = h.helloS();
        byte[] keyR = h.keyR();
        SessionKeys r = h.receiverKeys(helloR, helloS, keyR);
        SessionKeys s = h.senderKeys(helloR, helloS, keyR);
        assertArrayEquals(s.s2r, r.s2r);
        assertArrayEquals(s.r2s, r.r2s);
        assertEquals(s.code, r.code);
        assertEquals(32, s.s2r.length);
        assertEquals(32, s.r2s.length);
        assertFalse(Arrays.equals(s.s2r, s.r2s));
        assertTrue(s.code, s.code.matches("^[0-9]{4}$"));
    }

    @Test
    public void code_needs_commitment() {
        Handshake h = new Handshake();
        Handshake other = new Handshake();
        assertTrue(TransferCrypto.commitMatches(h.commit, h.pubR, h.nonceR));
        assertFalse(TransferCrypto.commitMatches(h.commit, other.pubR, h.nonceR));
        assertFalse(TransferCrypto.commitMatches(h.commit, h.pubR, other.nonceR));
        assertFalse(TransferCrypto.commitMatches(h.commit, flip(h.pubR, 40, 0), h.nonceR));
        assertFalse(TransferCrypto.commitMatches(h.commit, h.pubR, flip(h.nonceR, 0, 7)));
        assertFalse(TransferCrypto.commitMatches(flip(h.commit, 31, 3), h.pubR, h.nonceR));
        assertArrayEquals(h.commit, TransferCrypto.commit(h.pubR, h.nonceR));
        assertEquals(TransferProtocol.COMMIT_BYTES, h.commit.length);
    }

    @Test
    public void tampered_hello_changes_keys() throws FrameException {
        Handshake h = new Handshake();
        byte[] helloR = h.helloR();
        byte[] helloS = h.helloS();
        byte[] keyR = h.keyR();
        SessionKeys genuine = h.senderKeys(helloR, helloS, keyR);

        byte[] renamed = helloR.clone();
        renamed[renamed.length - 1] ^= 0x01;
        List<byte[][]> variants = new ArrayList<>();
        variants.add(new byte[][] {h.helloR(1, 0, TransferProtocol.SHORT_FRAME, NAME_R), helloS, keyR});
        variants.add(new byte[][] {h.helloR(2, TransferProtocol.F_WIFI_CAPABLE, TransferProtocol.SHORT_FRAME, NAME_R),
            helloS, keyR});
        variants.add(new byte[][] {h.helloR(1, TransferProtocol.F_WIFI_CAPABLE, TransferProtocol.LARGE_FRAME, NAME_R),
            helloS, keyR});
        variants.add(new byte[][] {renamed, helloS, keyR});
        variants.add(new byte[][] {helloR, h.helloS(0), keyR});
        variants.add(new byte[][] {helloR, h.helloS(TransferProtocol.F_WIFI_OFFERED | TransferProtocol.F_VERIFY),
            keyR});
        variants.add(new byte[][] {helloR, helloS, flip(keyR, keyR.length - 1, 0)});

        for (byte[][] v : variants) {
            assertFalse(Arrays.equals(helloR, v[0]) && Arrays.equals(helloS, v[1]) && Arrays.equals(keyR, v[2]));
            SessionKeys k = h.senderKeys(v[0], v[1], v[2]);
            assertFalse(Arrays.equals(genuine.s2r, k.s2r));
            assertFalse(Arrays.equals(genuine.r2s, k.r2s));
        }
    }

    @Test
    public void another_session_id_gives_other_keys() {
        byte[] secret = random(32);
        byte[] th = random(32);
        byte[] id = random(TransferProtocol.SESSION_ID_BYTES);
        SessionKeys a = TransferCrypto.derive(id, th, secret);
        SessionKeys same = TransferCrypto.derive(id.clone(), th.clone(), secret.clone());
        SessionKeys b = TransferCrypto.derive(flip(id, 15, 0), th, secret);
        assertArrayEquals(a.s2r, same.s2r);
        assertArrayEquals(a.r2s, same.r2s);
        assertEquals(a.code, same.code);
        assertFalse(Arrays.equals(a.s2r, b.s2r));
        assertFalse(Arrays.equals(a.r2s, b.r2s));
    }

    @Test
    public void public_key_round_trip_and_length() throws FrameException {
        KeyPair kp = TransferCrypto.newKeyPair(RANDOM);
        byte[] enc = TransferCrypto.encodePublic((ECPublicKey) kp.getPublic());
        assertEquals(TransferProtocol.PUB_BYTES, enc.length);
        assertEquals(0x04, enc[0]);
        ECPublicKey back = TransferCrypto.decodePublic(enc, params(kp));
        assertEquals(((ECPublicKey) kp.getPublic()).getW(), back.getW());
        assertArrayEquals(enc, TransferCrypto.encodePublic(back));
    }

    @Test
    public void rejects_point_off_curve() {
        KeyPair own = TransferCrypto.newKeyPair(RANDOM);
        ECParameterSpec params = params(own);
        byte[] enc = TransferCrypto.encodePublic((ECPublicKey) TransferCrypto.newKeyPair(RANDOM).getPublic());

        byte[] offCurve = enc.clone();
        offCurve[64] = (byte) (offCurve[64] + 1);
        assertEquals(TransferProtocol.E_BAD_FRAME, frameCode(() -> TransferCrypto.decodePublic(offCurve, params)));

        BigInteger p = ((ECFieldFp) params.getCurve().getField()).getP();
        byte[] pBytes = p.toByteArray();
        byte[] xIsP = enc.clone();
        System.arraycopy(pBytes, pBytes.length - 32, xIsP, 1, 32);
        assertEquals(TransferProtocol.E_BAD_FRAME, frameCode(() -> TransferCrypto.decodePublic(xIsP, params)));

        byte[] yIsP = enc.clone();
        System.arraycopy(pBytes, pBytes.length - 32, yIsP, 33, 32);
        assertEquals(TransferProtocol.E_BAD_FRAME, frameCode(() -> TransferCrypto.decodePublic(yIsP, params)));

        byte[] compressed = enc.clone();
        compressed[0] = 0x02;
        assertEquals(TransferProtocol.E_BAD_FRAME, frameCode(() -> TransferCrypto.decodePublic(compressed, params)));

        byte[] shortKey = Arrays.copyOf(enc, 64);
        assertEquals(TransferProtocol.E_BAD_FRAME, frameCode(() -> TransferCrypto.decodePublic(shortKey, params)));

        byte[] zero = new byte[TransferProtocol.PUB_BYTES];
        zero[0] = 0x04;
        assertEquals(TransferProtocol.E_BAD_FRAME, frameCode(() -> TransferCrypto.decodePublic(zero, params)));
        assertEquals(TransferProtocol.E_BAD_FRAME, frameCode(() -> TransferCrypto.decodePublic(null, params)));
    }

    @Test
    public void seal_open_round_trip_and_header() throws AuthException, FrameException {
        byte[] key = random(32);
        byte[] id = random(TransferProtocol.SESSION_ID_BYTES);
        byte[] plain = "Chanson Exemple.mp3, segment 7".getBytes(StandardCharsets.UTF_8);
        byte[] frame = TransferCrypto.seal(key, TransferCrypto.DIR_S2R, TransferProtocol.T_DATA, 7, id, plain);
        assertArrayEquals(hex("01 08 00 00 00 07"), Arrays.copyOf(frame, 6));
        assertEquals(6 + plain.length + 16, frame.length);
        assertArrayEquals(plain, TransferCrypto.open(key, TransferCrypto.DIR_S2R, id, frame));

        byte[] empty = TransferCrypto.seal(key, TransferCrypto.DIR_R2S, TransferProtocol.T_CANCEL_R, 0, id, new byte[0]);
        assertEquals(6 + 16, empty.length);
        assertEquals(0, TransferCrypto.open(key, TransferCrypto.DIR_R2S, id, empty).length);

        byte[] withCrc = Frames.dataTrailer(frame);
        assertArrayEquals(plain, TransferCrypto.open(key, TransferCrypto.DIR_S2R, id, Frames.checkData(withCrc)));
    }

    @Test
    public void open_expected_checks_type_and_index() throws AuthException, FrameException {
        byte[] key = random(32);
        byte[] id = random(TransferProtocol.SESSION_ID_BYTES);
        byte[] plain = random(40);
        byte[] data7 = TransferCrypto.seal(key, TransferCrypto.DIR_S2R, TransferProtocol.T_DATA, 7, id, plain);
        byte[] offer = TransferCrypto.seal(key, TransferCrypto.DIR_S2R, TransferProtocol.T_OFFER, 0, id, plain);
        assertArrayEquals(plain,
            TransferCrypto.open(key, TransferCrypto.DIR_S2R, id, data7, TransferProtocol.T_DATA, 7));
        assertArrayEquals(plain,
            TransferCrypto.open(key, TransferCrypto.DIR_S2R, id, offer, TransferProtocol.T_OFFER, 0));

        // Authentic frames of the same session, but not the one asked for: DATA 7 for REQ 6, an OFFER for a DATA.
        assertEquals(TransferProtocol.E_BAD_FRAME, frameCode(() -> openExpected(key, id, data7,
            TransferProtocol.T_DATA, 6)));
        assertEquals(TransferProtocol.E_BAD_FRAME, frameCode(() -> openExpected(key, id, offer,
            TransferProtocol.T_DATA, 0)));
        assertEquals(TransferProtocol.E_BAD_FRAME, frameCode(() -> openExpected(key, id, data7,
            TransferProtocol.T_OFFER, 0)));

        // The expected pair still needs a valid tag.
        assertAuthFails(() -> TransferCrypto.open(key, TransferCrypto.DIR_S2R, id, flip(data7, 6, 0),
            TransferProtocol.T_DATA, 7));
    }

    private static void openExpected(byte[] key, byte[] id, byte[] frame, int type, long index)
        throws FrameException {
        try {
            TransferCrypto.open(key, TransferCrypto.DIR_S2R, id, frame, type, index);
        } catch (AuthException e) {
            fail("AuthException instead of FrameException");
        }
    }

    @Test
    public void tampering_fails_auth() throws FrameException {
        byte[] key = random(32);
        byte[] otherKey = random(32);
        byte[] id = random(TransferProtocol.SESSION_ID_BYTES);
        byte[] plain = random(100);
        byte[] frame = TransferCrypto.seal(key, TransferCrypto.DIR_S2R, TransferProtocol.T_DATA, 7, id, plain);

        assertAuthFails(() -> TransferCrypto.open(key, TransferCrypto.DIR_S2R, id, flip(frame, 6 + 10, 2)));
        assertAuthFails(() -> TransferCrypto.open(key, TransferCrypto.DIR_S2R, id, flip(frame, frame.length - 1, 5)));
        // Header bit outside version and type: the index's high byte.
        assertAuthFails(() -> TransferCrypto.open(key, TransferCrypto.DIR_S2R, id, flip(frame, 2, 7)));
        assertAuthFails(() -> TransferCrypto.open(key, TransferCrypto.DIR_S2R, flip(id, 0, 0), frame));
        assertAuthFails(() -> TransferCrypto.open(key, TransferCrypto.DIR_R2S, id, frame));
        assertAuthFails(() -> TransferCrypto.open(otherKey, TransferCrypto.DIR_S2R, id, frame));
        byte[] index8 = frame.clone();
        index8[5] = 8;
        assertAuthFails(() -> TransferCrypto.open(key, TransferCrypto.DIR_S2R, id, index8));

        // A DATA sealed under the R→S key does not open with the S→R key of the same session.
        SessionKeys keys = TransferCrypto.derive(id, random(32), random(32));
        byte[] r2s = TransferCrypto.seal(keys.r2s, TransferCrypto.DIR_S2R, TransferProtocol.T_DATA, 7, id, plain);
        assertAuthFails(() -> TransferCrypto.open(keys.s2r, TransferCrypto.DIR_S2R, id, r2s));

        // A type that is not sealed, or a frame without room for a tag, is a frame fault.
        byte[] wait = frame.clone();
        wait[1] = (byte) TransferProtocol.T_WAIT;
        assertEquals(TransferProtocol.E_BAD_FRAME,
            frameCode(() -> openOrFail(key, id, wait)));
        assertEquals(TransferProtocol.E_BAD_FRAME,
            frameCode(() -> openOrFail(key, id, Arrays.copyOf(frame, 6 + 15))));
        byte[] v2 = frame.clone();
        v2[0] = 2;
        assertEquals(TransferProtocol.E_VERSION, frameCode(() -> openOrFail(key, id, v2)));
    }

    private static void openOrFail(byte[] key, byte[] id, byte[] frame) throws FrameException {
        try {
            TransferCrypto.open(key, TransferCrypto.DIR_S2R, id, frame);
        } catch (AuthException e) {
            fail("AuthException instead of FrameException");
        }
    }

    @Test
    public void nonce_layout() {
        assertArrayEquals(hex("53 08 00 00 00 00 00 00 00 00 00 05"),
            TransferCrypto.nonce(TransferCrypto.DIR_S2R, TransferProtocol.T_DATA, 5));
        assertArrayEquals(hex("52 05 00 00 00 00 00 00 FF FF FF FF"),
            TransferCrypto.nonce(TransferCrypto.DIR_R2S, TransferProtocol.T_ACCEPT, 0xFFFFFFFFL));
        assertEquals(0x53, TransferCrypto.DIR_S2R);
        assertEquals(0x52, TransferCrypto.DIR_R2S);
        assertEquals("ERPLibre-NFC-transfer/1", TransferCrypto.LABEL);
    }

    @Test
    public void seal_is_deterministic() {
        byte[] key = random(32);
        byte[] id = random(TransferProtocol.SESSION_ID_BYTES);
        byte[] plain = random(TransferProtocol.SHORT_FRAME - TransferProtocol.DATA_OVERHEAD);
        byte[] a = TransferCrypto.seal(key, TransferCrypto.DIR_S2R, TransferProtocol.T_DATA, 3, id, plain);
        byte[] b = TransferCrypto.seal(key.clone(), TransferCrypto.DIR_S2R, TransferProtocol.T_DATA, 3, id.clone(),
            plain.clone());
        assertArrayEquals(a, b);
        assertEquals(TransferProtocol.SHORT_FRAME, Frames.dataTrailer(a).length);
        byte[] c = TransferCrypto.seal(key, TransferCrypto.DIR_S2R, TransferProtocol.T_DATA, 4, id, plain);
        assertFalse(Arrays.equals(Arrays.copyOfRange(a, 6, a.length), Arrays.copyOfRange(c, 6, c.length)));
    }

    @Test
    public void seal_refuses_bad_arguments() {
        byte[] id = random(TransferProtocol.SESSION_ID_BYTES);
        assertRefused(() -> TransferCrypto.seal(random(16), TransferCrypto.DIR_S2R, TransferProtocol.T_DATA, 0, id,
            new byte[1]));
        assertRefused(() -> TransferCrypto.seal(random(32), TransferCrypto.DIR_S2R, TransferProtocol.T_DATA, 0,
            random(15), new byte[1]));
        assertRefused(() -> TransferCrypto.seal(random(32), 0x41, TransferProtocol.T_DATA, 0, id, new byte[1]));
        assertRefused(() -> TransferCrypto.seal(random(32), TransferCrypto.DIR_S2R, TransferProtocol.T_WAIT, 0, id,
            new byte[1]));
        assertRefused(() -> TransferCrypto.seal(random(32), TransferCrypto.DIR_S2R, TransferProtocol.T_DATA, 0, id,
            new byte[TransferProtocol.LARGE_FRAME]));
    }

    private static void assertRefused(Runnable r) {
        try {
            r.run();
        } catch (IllegalArgumentException e) {
            return;
        }
        fail("no IllegalArgumentException");
    }

    @Test
    public void shared_secret_is_the_x_coordinate() throws FrameException {
        Handshake h = new Handshake();
        byte[] a = TransferCrypto.sharedSecret(h.sender.getPrivate(), TransferCrypto.decodePublic(h.pubR,
            params(h.sender)));
        byte[] b = TransferCrypto.sharedSecret(h.receiver.getPrivate(), TransferCrypto.decodePublic(h.pubS,
            params(h.receiver)));
        assertEquals(32, a.length);
        assertArrayEquals(a, b);
    }
}
