package ca.erplibre.home.nfctransfer;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;

/**
 * The checks of a complete incoming file, in order: every stored segment
 * opens (AES-GCM tag, its own index), the SHA-256 of the decrypted bytes
 * equals the offer's, the type read from the bytes is an image or a sound,
 * and its family is the one the offer announced. Only then does plainOut
 * stay: on any other answer it is deleted. Not thread-safe: the receive
 * session calls it under its own lock.
 */
public final class Verifier {

    private Verifier() {}

    /** code is R_OK, R_SHA_MISMATCH, R_TYPE_MISMATCH, R_NOT_MEDIA or R_SAVE_FAILED; type is set for R_OK only. */
    public static final class Result {
        public final int code;
        public final ContentSniff.Type type;

        Result(int code, ContentSniff.Type type) {
            this.code = code;
            this.type = type;
        }
    }

    /**
     * Decrypts the store slot by slot into plainOut while hashing. A slot
     * missing or that does not open (altered on disk) is R_SHA_MISMATCH, as
     * is a digest other than o.sha256; no type → R_NOT_MEDIA; another
     * family than o.mime's → R_TYPE_MISMATCH; plainOut that cannot be
     * written or read back, or a fault while reading the bytes (a
     * RuntimeException from the store or the type sniffing) → R_SAVE_FAILED.
     */
    public static Result verify(PartialStore p, SessionKeys k, byte[] sessionId, Frames.OfferBody o, File plainOut) {
        Result r;
        try {
            r = check(p, k, sessionId, o, plainOut);
        } catch (IOException | RuntimeException e) {
            r = new Result(TransferProtocol.R_SAVE_FAILED, null);
        }
        if (r.code != TransferProtocol.R_OK && plainOut.exists() && !plainOut.delete()) plainOut.deleteOnExit();
        return r;
    }

    private static Result check(PartialStore p, SessionKeys k, byte[] sessionId, Frames.OfferBody o, File plainOut)
        throws IOException {
        MessageDigest sha = sha256();
        try (OutputStream out = new FileOutputStream(plainOut)) {
            for (long i = 0; i < o.segmentCount; i++) {
                if (!p.has(i)) return new Result(TransferProtocol.R_SHA_MISMATCH, null);
                byte[] frame = concat(Frames.header(TransferProtocol.T_DATA, i), p.get(i));
                byte[] plain;
                try {
                    plain = TransferCrypto.open(k.s2r, TransferCrypto.DIR_S2R, sessionId, frame, TransferProtocol.T_DATA, i);
                } catch (AuthException | FrameException e) {
                    return new Result(TransferProtocol.R_SHA_MISMATCH, null);
                }
                sha.update(plain);
                out.write(plain);
            }
        }
        if (!MessageDigest.isEqual(sha.digest(), o.sha256)) return new Result(TransferProtocol.R_SHA_MISMATCH, null);
        ContentSniff.Type type;
        try (RandomAccessFile f = new RandomAccessFile(plainOut, "r")) {
            type = ContentSniff.sniffFile(ByteSource.of(f));
        }
        if (type == null) return new Result(TransferProtocol.R_NOT_MEDIA, null);
        if (!type.family.equals(OfferCheck.family(o.mime))) return new Result(TransferProtocol.R_TYPE_MISMATCH, null);
        return new Result(TransferProtocol.R_OK, type);
    }

    private static MessageDigest sha256() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    private static byte[] concat(byte[] a, byte[] b) {
        byte[] out = new byte[a.length + b.length];
        System.arraycopy(a, 0, out, 0, a.length);
        System.arraycopy(b, 0, out, a.length, b.length);
        return out;
    }
}
