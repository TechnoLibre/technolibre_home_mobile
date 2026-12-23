package ca.erplibre.home.nfctransfer;

import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.SecureRandom;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECField;
import java.security.spec.ECFieldFp;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.security.spec.ECPoint;
import java.security.spec.ECPublicKeySpec;
import java.security.spec.EllipticCurve;
import java.util.Arrays;
import java.util.Locale;

import javax.crypto.BadPaddingException;
import javax.crypto.Cipher;
import javax.crypto.KeyAgreement;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Cryptography of a transfer session, JCA only, so the JVM tests run the
 * code the phone runs (Conscrypt on Android from API 24, SunEC on the JDK).
 *
 * Key exchange: ephemeral ECDH over NIST P-256 (secp256r1). X25519 is in
 * the platform only from API 33; P-256 gives the same 128-bit security on
 * every supported API with no extra library. Keys live in memory only.
 *
 * Handshake: the receiver sends commit = SHA-256(pubR ‖ nonceR) in HELLO_R,
 * the sender answers HELLO_S with its fresh key and sessionId, and only then
 * does the receiver reveal pubR ‖ nonceR in KEY_R, which the sender checks
 * with commitMatches. A party in the middle thus fixes its key toward the
 * receiver before it learns pubR and cannot search keys or sessionIds for a
 * matching code: two codes agree by chance with probability 10⁻⁴.
 *
 * Derivation (HKDF-SHA256, RFC 5869): th = SHA-256(helloR ‖ helloS ‖ keyR)
 * over the exact bytes of the session's first exchange; prk = Extract(salt =
 * sessionId, ikm = ECDH secret); T = LABEL ‖ th; s2r = Expand(prk, T ‖
 * "s2r", 32), r2s = Expand(prk, T ‖ "r2s", 32), code = Expand(prk, T ‖
 * "code", 4) as an unsigned u32 mod 10000. Any byte of the handshake altered
 * in transit (versions, flags, frame size, names, keys) gives the two sides
 * other keys, so the first sealed frame fails to open.
 *
 * Sealing: AES-256-GCM, 128-bit tag. A sealed frame is « header ‖
 * ciphertext ‖ tag » with header = « ver, type, index u32 »; AAD = header ‖
 * sessionId; nonce = « dir, type, 00 00, index u64 ». For one key, one
 * (type, index) always carries the same plaintext (the callers' nonce rule),
 * so sealing is deterministic and a frame sent again is byte-identical.
 */
public final class TransferCrypto {

    private TransferCrypto() {}

    /** Nonce byte 0 of a sender → receiver frame ('S'). */
    public static final int DIR_S2R = 0x53;
    /** Nonce byte 0 of a receiver → sender frame ('R'). */
    public static final int DIR_R2S = 0x52;
    /** Start of every HKDF info string; the trailing digit is the protocol version. */
    public static final String LABEL = "ERPLibre-NFC-transfer/1";

    public static final int KEY_BYTES = 32;
    public static final int NONCE_BYTES = 12;
    private static final int HASH_BYTES = 32;
    private static final int COORD_BYTES = 32;
    private static final int CODE_BYTES = 4;
    private static final int CODE_MODULO = 10_000;

    /** Sees every seal with its key, nonce and plaintext; the nonce-reuse test records them through it. */
    interface SealObserver {
        void sealed(byte[] key, byte[] nonce, byte[] plaintext);
    }

    /** Null on the phone; set only by JUnit, which resets it after each test. */
    static volatile SealObserver sealObserver;

    private static final byte[] INFO_S2R = ascii("s2r");
    private static final byte[] INFO_R2S = ascii("r2s");
    private static final byte[] INFO_CODE = ascii("code");

    // ------------------------------------------------------------------
    // Keys

    /** A fresh P-256 key pair drawn from random. */
    public static KeyPair newKeyPair(SecureRandom random) {
        try {
            KeyPairGenerator g = KeyPairGenerator.getInstance("EC");
            g.initialize(new ECGenParameterSpec("secp256r1"), random);
            return g.generateKeyPair();
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("P-256 unavailable", e);
        }
    }

    /** The curve parameters of an own key pair, the ones decodePublic checks a peer's point against. */
    public static ECParameterSpec params(KeyPair own) {
        return ((ECPublicKey) own.getPublic()).getParams();
    }

    /** The uncompressed point 04 ‖ X[32] ‖ Y[32] (PUB_BYTES bytes). */
    public static byte[] encodePublic(ECPublicKey key) {
        ECPoint w = key.getW();
        byte[] out = new byte[TransferProtocol.PUB_BYTES];
        out[0] = 0x04;
        putCoord(w.getAffineX(), out, 1);
        putCoord(w.getAffineY(), out, 1 + COORD_BYTES);
        return out;
    }

    /**
     * The peer's public key from its wire form, checked against params (the
     * decoder's own curve, never parameters read from the peer). A length
     * other than PUB_BYTES, a first byte other than 04 (uncompressed), a
     * coordinate ≥ p, or a point off the curve (y² ≢ x³ + ax + b mod p) →
     * E_BAD_FRAME. P-256's cofactor is 1, so a point on the curve is in the
     * group: no small-subgroup check is needed.
     */
    public static ECPublicKey decodePublic(byte[] b, ECParameterSpec params) throws FrameException {
        if (b == null || b.length != TransferProtocol.PUB_BYTES) throw FrameException.bad("public key length");
        if (b[0] != 0x04) throw FrameException.bad("public key not uncompressed");
        EllipticCurve curve = params.getCurve();
        ECField field = curve.getField();
        if (!(field instanceof ECFieldFp)) throw new IllegalArgumentException("not a prime curve");
        BigInteger p = ((ECFieldFp) field).getP();
        BigInteger x = new BigInteger(1, Arrays.copyOfRange(b, 1, 1 + COORD_BYTES));
        BigInteger y = new BigInteger(1, Arrays.copyOfRange(b, 1 + COORD_BYTES, TransferProtocol.PUB_BYTES));
        if (x.compareTo(p) >= 0 || y.compareTo(p) >= 0) throw FrameException.bad("public key coordinate ≥ p");
        BigInteger left = y.multiply(y).mod(p);
        BigInteger right = x.multiply(x).multiply(x).add(curve.getA().multiply(x)).add(curve.getB()).mod(p);
        if (!left.equals(right)) throw FrameException.bad("public key off the curve");
        try {
            return (ECPublicKey) KeyFactory.getInstance("EC").generatePublic(
                new ECPublicKeySpec(new ECPoint(x, y), params));
        } catch (java.security.spec.InvalidKeySpecException e) {
            throw FrameException.bad("public key refused");
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("EC key factory unavailable", e);
        }
    }

    /** The ECDH shared secret: the X coordinate of own × peer, 32 bytes. */
    public static byte[] sharedSecret(PrivateKey own, ECPublicKey peer) {
        try {
            KeyAgreement ka = KeyAgreement.getInstance("ECDH");
            ka.init(own);
            ka.doPhase(peer, true);
            return ka.generateSecret();
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("ECDH failed", e);
        }
    }

    // ------------------------------------------------------------------
    // Commitment and transcript

    /** SHA-256(pubR ‖ nonceR), sent in HELLO_R before the key itself. */
    public static byte[] commit(byte[] pubR, byte[] nonceR) {
        MessageDigest d = sha256();
        d.update(pubR);
        d.update(nonceR);
        return d.digest();
    }

    /** Whether KEY_R's pubR ‖ nonceR is the reveal of commit; constant-time comparison. */
    public static boolean commitMatches(byte[] commit, byte[] pubR, byte[] nonceR) {
        if (commit == null || pubR == null || nonceR == null) return false;
        if (commit.length != TransferProtocol.COMMIT_BYTES
            || pubR.length != TransferProtocol.PUB_BYTES
            || nonceR.length != TransferProtocol.NONCE_R_BYTES) {
            return false;
        }
        return MessageDigest.isEqual(commit, commit(pubR, nonceR));
    }

    /** SHA-256 of the exact bytes of HELLO_R, HELLO_S and KEY_R of the session's first exchange. */
    public static byte[] transcript(byte[] helloR, byte[] helloS, byte[] keyR) {
        MessageDigest d = sha256();
        d.update(helloR);
        d.update(helloS);
        d.update(keyR);
        return d.digest();
    }

    // ------------------------------------------------------------------
    // HKDF-SHA256 (RFC 5869)

    /** HKDF-Extract: HMAC-SHA256(salt, ikm); an empty salt counts as 32 zero bytes. */
    public static byte[] hkdfExtract(byte[] salt, byte[] ikm) {
        byte[] s = salt == null || salt.length == 0 ? new byte[HASH_BYTES] : salt;
        Mac mac = hmac(s);
        return mac.doFinal(ikm);
    }

    /** HKDF-Expand: the first len bytes of T(1) ‖ T(2) ‖ …; 1 ≤ len ≤ 255 × 32. */
    public static byte[] hkdfExpand(byte[] prk, byte[] info, int len) {
        if (len < 1 || len > 255 * HASH_BYTES) throw new IllegalArgumentException("HKDF length " + len);
        Mac mac = hmac(prk);
        byte[] out = new byte[len];
        byte[] t = new byte[0];
        int at = 0;
        for (int i = 1; at < len; i++) {
            mac.update(t);
            mac.update(info);
            mac.update((byte) i);
            t = mac.doFinal();
            int n = Math.min(t.length, len - at);
            System.arraycopy(t, 0, out, at, n);
            at += n;
        }
        return out;
    }

    /**
     * The session keys and code from the sessionId (16 bytes), the
     * transcript hash (32 bytes) and the ECDH secret. Both phones call it
     * with the same three values and get the same keys.
     */
    public static SessionKeys derive(byte[] sessionId, byte[] transcriptHash, byte[] secret) {
        checkLength(sessionId, TransferProtocol.SESSION_ID_BYTES, "sessionId");
        checkLength(transcriptHash, HASH_BYTES, "transcript hash");
        byte[] prk = hkdfExtract(sessionId, secret);
        byte[] base = concat(ascii(LABEL), transcriptHash);
        byte[] s2r = hkdfExpand(prk, concat(base, INFO_S2R), KEY_BYTES);
        byte[] r2s = hkdfExpand(prk, concat(base, INFO_R2S), KEY_BYTES);
        byte[] c = hkdfExpand(prk, concat(base, INFO_CODE), CODE_BYTES);
        long v = ((c[0] & 0xFFL) << 24) | ((c[1] & 0xFFL) << 16) | ((c[2] & 0xFFL) << 8) | (c[3] & 0xFFL);
        String code = String.format(Locale.ROOT, "%04d", v % CODE_MODULO);
        return new SessionKeys(s2r, r2s, code);
    }

    // ------------------------------------------------------------------
    // AES-256-GCM

    /** The 12-byte nonce « dir, type, 00 00, index u64 ». */
    public static byte[] nonce(int dir, int type, long index) {
        checkDir(dir);
        byte[] n = new byte[NONCE_BYTES];
        n[0] = (byte) dir;
        n[1] = (byte) type;
        for (int i = 0; i < 8; i++) n[4 + i] = (byte) (index >>> (56 - 8 * i));
        return n;
    }

    /**
     * The whole sealed frame « header ‖ ciphertext ‖ tag » of plaintext as
     * frame (type, index) of direction dir. The key is 32 bytes, the
     * sessionId 16; a type that is not sealed, an index other than 0 on a
     * type that always has 0, or a frame longer than LARGE_FRAME →
     * IllegalArgumentException.
     */
    public static byte[] seal(byte[] key, int dir, int type, long index, byte[] sessionId, byte[] plaintext) {
        checkLength(key, KEY_BYTES, "key");
        checkLength(sessionId, TransferProtocol.SESSION_ID_BYTES, "sessionId");
        checkDir(dir);
        byte[] header = Frames.header(type, index);
        int total = header.length + plaintext.length + TransferProtocol.GCM_TAG_BYTES;
        if (total > TransferProtocol.LARGE_FRAME) throw new IllegalArgumentException("sealed frame of " + total);
        byte[] n = nonce(dir, type, index);
        SealObserver observer = sealObserver;
        if (observer != null) observer.sealed(key.clone(), n.clone(), plaintext.clone());
        try {
            Cipher c = gcm(Cipher.ENCRYPT_MODE, key, n);
            c.updateAAD(header);
            c.updateAAD(sessionId);
            byte[] body = c.doFinal(plaintext);
            return concat(header, body);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("AES-GCM seal failed", e);
        }
    }

    /**
     * The plaintext of a sealed frame (a DATA already stripped of its CRC32
     * by Frames.checkData). The type, index and header come from the frame
     * itself: a frame that is not a sealed one → FrameException; a tag that
     * does not verify under key, dir and sessionId → AuthException, and no
     * byte of plaintext is returned. An authentic frame of the same session
     * opens whatever its type and index: a caller that asked for one frame
     * uses the overload with expectedType and expectedIndex.
     */
    public static byte[] open(byte[] key, int dir, byte[] sessionId, byte[] frame)
        throws AuthException, FrameException {
        return decrypt(key, dir, sessionId, Frames.Sealed.split(frame));
    }

    /**
     * open, for a frame that must be (expectedType, expectedIndex): another
     * sealed type or index → E_BAD_FRAME before any decryption, so an
     * authentic frame of the same session sent again (an old OFFER, a DATA
     * j answering REQ i) is never taken for the one asked for.
     */
    public static byte[] open(byte[] key, int dir, byte[] sessionId, byte[] frame, int expectedType,
        long expectedIndex) throws AuthException, FrameException {
        Frames.Sealed s = Frames.Sealed.split(frame);
        if (s.type != expectedType) {
            throw FrameException.bad("sealed type " + s.type + " instead of " + expectedType);
        }
        if (s.index != expectedIndex) {
            throw FrameException.bad("sealed index " + s.index + " instead of " + expectedIndex);
        }
        return decrypt(key, dir, sessionId, s);
    }

    /**
     * AES-GCM decryption of a split frame. A failed tag is reported as
     * AEADBadTagException or as its parent BadPaddingException depending on
     * the provider; both become AuthException, since the frame comes from
     * the peer and a forged one must be re-requested, never crash. Any other
     * GeneralSecurityException is a setup fault (no algorithm, bad key) and
     * becomes IllegalStateException.
     */
    private static byte[] decrypt(byte[] key, int dir, byte[] sessionId, Frames.Sealed s) throws AuthException {
        checkLength(key, KEY_BYTES, "key");
        checkLength(sessionId, TransferProtocol.SESSION_ID_BYTES, "sessionId");
        checkDir(dir);
        try {
            Cipher c = gcm(Cipher.DECRYPT_MODE, key, nonce(dir, s.type, s.index));
            c.updateAAD(s.header);
            c.updateAAD(sessionId);
            return c.doFinal(s.body);
        } catch (BadPaddingException e) {
            throw new AuthException("GCM tag mismatch", e);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("AES-GCM open failed", e);
        }
    }

    // ------------------------------------------------------------------
    // Helpers

    private static Cipher gcm(int mode, byte[] key, byte[] nonce) throws GeneralSecurityException {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(mode, new SecretKeySpec(key, "AES"), new GCMParameterSpec(TransferProtocol.GCM_TAG_BYTES * 8, nonce));
        return c;
    }

    private static Mac hmac(byte[] key) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            return mac;
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("HmacSHA256 unavailable", e);
        }
    }

    private static MessageDigest sha256() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    /** v as exactly COORD_BYTES unsigned big-endian bytes at out[at]. */
    private static void putCoord(BigInteger v, byte[] out, int at) {
        byte[] b = v.toByteArray();
        // toByteArray adds a leading 00 when the top bit is set: that byte only is dropped.
        int skip = b.length == COORD_BYTES + 1 && b[0] == 0 ? 1 : 0;
        int n = b.length - skip;
        if (v.signum() < 0 || n > COORD_BYTES) throw new IllegalArgumentException("coordinate outside 32 bytes");
        System.arraycopy(b, skip, out, at + COORD_BYTES - n, n);
    }

    private static void checkDir(int dir) {
        if (dir != DIR_S2R && dir != DIR_R2S) throw new IllegalArgumentException("direction " + dir);
    }

    private static void checkLength(byte[] b, int n, String what) {
        if (b == null || b.length != n) throw new IllegalArgumentException(what + " is not " + n + " bytes");
    }

    private static byte[] ascii(String s) {
        return s.getBytes(StandardCharsets.US_ASCII);
    }

    private static byte[] concat(byte[] a, byte[] b) {
        byte[] out = Arrays.copyOf(a, a.length + b.length);
        System.arraycopy(b, 0, out, a.length, b.length);
        return out;
    }
}
