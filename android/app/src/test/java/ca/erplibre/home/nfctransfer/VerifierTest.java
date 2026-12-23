package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;

import java.io.File;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class VerifierTest {

    private static final SecureRandom RANDOM = new SecureRandom();
    private static final int SEGMENT = 230;

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private byte[] sessionId;
    private SessionKeys keys;
    private File part;
    private File plain;

    @Before
    public void setUp() {
        sessionId = random(TransferProtocol.SESSION_ID_BYTES);
        keys = TransferCrypto.derive(sessionId, random(32), random(32));
        part = new File(tmp.getRoot(), "x.part");
        plain = new File(tmp.getRoot(), "x.plain");
    }

    private static byte[] random(int n) {
        byte[] b = new byte[n];
        RANDOM.nextBytes(b);
        return b;
    }

    private static byte[] sha256(byte[] b) throws Exception {
        return MessageDigest.getInstance("SHA-256").digest(b);
    }

    private static long count(byte[] content) {
        return (content.length + SEGMENT - 1) / SEGMENT;
    }

    /** A store holding every segment of content, sealed as the sender seals DATA. */
    private PartialStore filled(byte[] content) throws Exception {
        PartialStore p = new PartialStore(part, SEGMENT, count(content), content.length);
        for (long i = 0; i < count(content); i++) {
            int from = (int) (i * SEGMENT);
            byte[] seg = Arrays.copyOfRange(content, from, Math.min(content.length, from + SEGMENT));
            byte[] sealed = TransferCrypto.seal(keys.s2r, TransferCrypto.DIR_S2R, TransferProtocol.T_DATA, i,
                sessionId, seg);
            p.put(i, Arrays.copyOfRange(sealed, TransferProtocol.HEADER_BYTES, sealed.length));
        }
        return p;
    }

    private Frames.OfferBody offer(byte[] content, String mime, byte[] sha) {
        return new Frames.OfferBody("Photo Exemple.jpg", mime, content.length, SEGMENT, count(content), sha);
    }

    private byte[] jpeg() {
        byte[] b = random(1000);
        b[0] = (byte) 0xFF;
        b[1] = (byte) 0xD8;
        b[2] = (byte) 0xFF;
        return b;
    }

    @Test
    public void verified_file_is_written_with_its_type() throws Exception {
        byte[] content = jpeg();
        try (PartialStore p = filled(content)) {
            Verifier.Result r = Verifier.verify(p, keys, sessionId, offer(content, "image/jpeg", sha256(content)), plain);
            assertEquals(TransferProtocol.R_OK, r.code);
            assertEquals("image/jpeg", r.type.mime);
            assertArrayEquals(content, Files.readAllBytes(plain.toPath()));
        }
    }

    @Test
    public void undecryptable_slot_is_sha_mismatch() throws Exception {
        byte[] content = jpeg();
        try (PartialStore p = filled(content)) {
            try (RandomAccessFile f = new RandomAccessFile(part, "rw")) {
                long at = 2L * (SEGMENT + TransferProtocol.GCM_TAG_BYTES) + 7;
                f.seek(at);
                int b = f.read();
                f.seek(at);
                f.write(b ^ 0x01);
            }
            Verifier.Result r = Verifier.verify(p, keys, sessionId, offer(content, "image/jpeg", sha256(content)), plain);
            assertEquals(TransferProtocol.R_SHA_MISMATCH, r.code);
            assertNull(r.type);
            assertFalse(plain.exists());
        }
    }

    @Test
    public void other_sha_is_sha_mismatch() throws Exception {
        byte[] content = jpeg();
        try (PartialStore p = filled(content)) {
            byte[] sha = sha256(content);
            sha[0] ^= 0x01;
            Verifier.Result r = Verifier.verify(p, keys, sessionId, offer(content, "image/jpeg", sha), plain);
            assertEquals(TransferProtocol.R_SHA_MISMATCH, r.code);
            assertFalse(plain.exists());
        }
    }

    @Test
    public void missing_slot_is_sha_mismatch() throws Exception {
        byte[] content = jpeg();
        try (PartialStore p = new PartialStore(part, SEGMENT, count(content), content.length)) {
            Verifier.Result r = Verifier.verify(p, keys, sessionId, offer(content, "image/jpeg", sha256(content)), plain);
            assertEquals(TransferProtocol.R_SHA_MISMATCH, r.code);
            assertFalse(plain.exists());
        }
    }

    @Test
    public void other_family_is_type_mismatch() throws Exception {
        byte[] content = jpeg();
        try (PartialStore p = filled(content)) {
            Verifier.Result r = Verifier.verify(p, keys, sessionId, offer(content, "audio/mpeg", sha256(content)), plain);
            assertEquals(TransferProtocol.R_TYPE_MISMATCH, r.code);
            assertFalse(plain.exists());
        }
    }

    @Test
    public void unknown_content_is_not_media() throws Exception {
        byte[] content = new byte[1000];
        byte[] head = "<svg xmlns=\"http://www.w3.org/2000/svg\">".getBytes(StandardCharsets.US_ASCII);
        System.arraycopy(head, 0, content, 0, head.length);
        try (PartialStore p = filled(content)) {
            Verifier.Result r = Verifier.verify(p, keys, sessionId, offer(content, "image/jpeg", sha256(content)), plain);
            assertEquals(TransferProtocol.R_NOT_MEDIA, r.code);
            assertFalse(plain.exists());
        }
    }

    @Test
    public void fault_is_save_failed_and_deletes() throws Exception {
        byte[] content = jpeg();
        try (PartialStore p = filled(content)) {
            // No keys: the first slot faults with a RuntimeException once plainOut is open.
            Verifier.Result r = Verifier.verify(p, null, sessionId, offer(content, "image/jpeg", sha256(content)), plain);
            assertEquals(TransferProtocol.R_SAVE_FAILED, r.code);
            assertNull(r.type);
            assertFalse(plain.exists());
        }
    }
}
