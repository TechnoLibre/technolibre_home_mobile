package ca.erplibre.home.track;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.GeneralSecurityException;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Random;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.logging.Handler;
import java.util.logging.Level;
import java.util.logging.LogRecord;
import java.util.logging.Logger;

import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;

/**
 * The encrypted point journal. The cipher is the production AES-GCM code
 * with its data key; the Android Keystore key that wraps it is replaced by
 * a software key, since JUnit cannot reach the Keystore.
 */
public class TrackJournalTest {

    private static final String ENTRY = "entry-0001";

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private JournalCipher cipher;
    private TrackJournal journal;
    private File dir;
    private final List<LogRecord> logged = new ArrayList<>();
    private final Handler capture = new Handler() {
        @Override public void publish(LogRecord record) { logged.add(record); }
        @Override public void flush() {}
        @Override public void close() {}
    };

    @Before
    public void setUp() throws Exception {
        KeyGenerator generator = KeyGenerator.getInstance("AES");
        generator.init(256);
        cipher = new KeystoreJournalCipher(generator.generateKey());
        dir = new File(tmp.getRoot(), "tracks");
        journal = new TrackJournal(dir, cipher);
        Logger.getLogger(TrackJournal.class.getName()).addHandler(capture);
    }

    @After
    public void tearDown() {
        Logger.getLogger(TrackJournal.class.getName()).removeHandler(capture);
    }

    private static JSONObject point(long seq) throws Exception {
        JSONObject p = new JSONObject();
        p.put("seq", seq);
        p.put("t", 1_000_000L + seq * 1000L);
        p.put("lat", 10.0 + seq * 0.0001);
        p.put("lon", 20.0);
        p.put("alt", JSONObject.NULL);
        p.put("acc", 4.5);
        p.put("speed", 1.25);
        p.put("segment", 0);
        return p;
    }

    /**
     * Field by field, numbers by value: JSON writes 20.0 as 20, so a parsed
     * number may come back as an Integer where a Double was put.
     */
    private static void assertSamePoint(JSONObject expected, JSONObject actual) throws Exception {
        assertEquals(expected.length(), actual.length());
        java.util.Iterator<String> keys = expected.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            Object want = expected.get(key);
            Object got = actual.get(key);
            if (want instanceof Number && got instanceof Number) {
                assertEquals(key, ((Number) want).doubleValue(), ((Number) got).doubleValue(), 0.0);
            } else {
                assertEquals(key, want, got);
            }
        }
    }

    private File file() {
        return new File(dir, ENTRY + ".journal");
    }

    private List<String> lines() throws Exception {
        return Files.readAllLines(file().toPath(), StandardCharsets.US_ASCII);
    }

    /** The base64 seal of a line, after its clear {@code seq} prefix. */
    private static String sealOf(String line) {
        return line.substring(line.indexOf(' ') + 1);
    }

    /** Counts decryptions and can hold them until released. */
    private static final class CountingCipher implements JournalCipher {
        final JournalCipher inner;
        final AtomicInteger decrypts = new AtomicInteger();
        volatile CountDownLatch entered;
        volatile CountDownLatch release;

        CountingCipher(JournalCipher inner) {
            this.inner = inner;
        }

        @Override
        public byte[] encrypt(byte[] plain) throws GeneralSecurityException {
            return inner.encrypt(plain);
        }

        @Override
        public byte[] decrypt(byte[] sealed) throws GeneralSecurityException {
            decrypts.incrementAndGet();
            if (release != null) {
                entered.countDown();
                try {
                    release.await(5, TimeUnit.SECONDS);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }
            return inner.decrypt(sealed);
        }
    }

    @Test
    public void appended_points_read_back_equal() throws Exception {
        for (long seq = 1; seq <= 3; seq++) {
            journal.append(ENTRY, point(seq));
        }
        List<JSONObject> read = journal.read(ENTRY);
        assertEquals(3, read.size());
        for (int i = 0; i < 3; i++) {
            assertSamePoint(point(i + 1), read.get(i));
        }
        assertTrue(read.get(0).isNull("alt"));
    }

    @Test
    public void the_file_holds_one_sealed_base64_line_per_point_and_no_plain_text() throws Exception {
        for (long seq = 1; seq <= 3; seq++) {
            journal.append(ENTRY, point(seq));
        }
        String content = new String(Files.readAllBytes(file().toPath()), StandardCharsets.UTF_8);
        assertFalse(content.contains("\"lat\""));
        List<String> lines = lines();
        assertEquals(3, lines.size());
        for (int i = 0; i < lines.size(); i++) {
            String line = lines.get(i);
            assertTrue(line.startsWith((i + 1) + " "));
            byte[] sealed = Base64.getDecoder().decode(sealOf(line));
            JSONObject p = new JSONObject(new String(cipher.decrypt(sealed), StandardCharsets.UTF_8));
            assertTrue(p.has("lat"));
        }
    }

    @Test
    public void a_sealed_line_is_a_12_byte_iv_then_ciphertext_and_16_byte_tag() throws Exception {
        byte[] plain = "{\"seq\":1}".getBytes(StandardCharsets.UTF_8);
        byte[] a = cipher.encrypt(plain);
        byte[] b = cipher.encrypt(plain);
        assertEquals(12 + plain.length + 16, a.length);
        assertFalse("each seal uses a fresh IV", java.util.Arrays.equals(a, b));
        assertArrayEquals(plain, cipher.decrypt(a));
    }

    @Test
    public void ack_keeps_only_points_after_the_acknowledged_seq() throws Exception {
        for (long seq = 1; seq <= 3; seq++) {
            journal.append(ENTRY, point(seq));
        }
        journal.ackUpTo(ENTRY, 2);
        List<JSONObject> read = journal.read(ENTRY);
        assertEquals(1, read.size());
        assertEquals(3, read.get(0).getLong("seq"));
        assertEquals(1, lines().size());
    }

    @Test
    public void ack_of_every_point_deletes_the_file() throws Exception {
        for (long seq = 1; seq <= 3; seq++) {
            journal.append(ENTRY, point(seq));
        }
        journal.ackUpTo(ENTRY, 3);
        assertFalse(file().exists());
        assertTrue(journal.read(ENTRY).isEmpty());
    }

    @Test
    public void points_appended_after_an_ack_follow_the_kept_ones() throws Exception {
        for (long seq = 1; seq <= 3; seq++) {
            journal.append(ENTRY, point(seq));
        }
        journal.ackUpTo(ENTRY, 1);
        journal.append(ENTRY, point(4));
        List<JSONObject> read = journal.read(ENTRY);
        assertEquals(3, read.size());
        assertEquals(2, read.get(0).getLong("seq"));
        assertEquals(4, read.get(2).getLong("seq"));
    }

    @Test
    public void a_tampered_line_fails_to_decrypt_and_read_skips_it_with_a_warning() throws Exception {
        for (long seq = 1; seq <= 3; seq++) {
            journal.append(ENTRY, point(seq));
        }
        List<String> lines = lines();
        byte[] sealed = Base64.getDecoder().decode(sealOf(lines.get(1)));
        sealed[sealed.length - 1] ^= 0x01;
        try {
            cipher.decrypt(sealed);
            fail("a tampered seal must not decrypt");
        } catch (GeneralSecurityException expected) {
            // AES-GCM refuses a modified tag.
        }
        lines.set(1, "2 " + Base64.getEncoder().encodeToString(sealed));
        Files.write(file().toPath(), lines, StandardCharsets.US_ASCII);

        List<JSONObject> read = journal.read(ENTRY);
        assertEquals(2, read.size());
        assertEquals(1, read.get(0).getLong("seq"));
        assertEquals(3, read.get(1).getLong("seq"));
        assertEquals(1, logged.size());
        assertEquals(Level.WARNING, logged.get(0).getLevel());
    }

    @Test
    public void a_line_whose_clear_seq_disagrees_with_its_sealed_point_is_skipped() throws Exception {
        for (long seq = 1; seq <= 2; seq++) {
            journal.append(ENTRY, point(seq));
        }
        List<String> lines = lines();
        lines.set(0, "9 " + sealOf(lines.get(0)));
        Files.write(file().toPath(), lines, StandardCharsets.US_ASCII);

        List<JSONObject> read = journal.read(ENTRY);
        assertEquals(1, read.size());
        assertEquals(2, read.get(0).getLong("seq"));
    }

    @Test
    public void a_line_without_a_seq_prefix_is_skipped_by_read_and_dropped_by_ack() throws Exception {
        journal.append(ENTRY, point(1));
        journal.append(ENTRY, point(2));
        List<String> lines = lines();
        lines.add(1, sealOf(lines.get(0)));
        Files.write(file().toPath(), lines, StandardCharsets.US_ASCII);

        assertEquals(2, journal.read(ENTRY).size());
        journal.ackUpTo(ENTRY, 1);
        assertEquals(1, lines().size());
        assertEquals(2, journal.read(ENTRY).get(0).getLong("seq"));
    }

    @Test
    public void ack_and_last_seq_decrypt_nothing() throws Exception {
        CountingCipher counting = new CountingCipher(cipher);
        journal = new TrackJournal(dir, counting);
        for (long seq = 1; seq <= 5; seq++) {
            journal.append(ENTRY, point(seq));
        }
        assertEquals(5L, journal.lastSeq(ENTRY));
        journal.ackUpTo(ENTRY, 3);
        assertEquals(0, counting.decrypts.get());
        assertEquals(2, lines().size());
    }

    @Test
    public void an_append_does_not_wait_for_a_read_decrypting_the_journal() throws Exception {
        CountingCipher counting = new CountingCipher(cipher);
        journal = new TrackJournal(dir, counting);
        journal.append(ENTRY, point(1));
        counting.entered = new CountDownLatch(1);
        counting.release = new CountDownLatch(1);
        Thread reader = new Thread(() -> {
            try {
                journal.read(ENTRY);
            } catch (Exception ignored) {
                // The assertion below is about the append.
            }
        });
        reader.start();
        assertTrue(counting.entered.await(5, TimeUnit.SECONDS));

        long before = System.nanoTime();
        journal.append(ENTRY, point(2));
        long waitedMs = (System.nanoTime() - before) / 1_000_000L;

        counting.release.countDown();
        reader.join(5000);
        assertTrue("append waited " + waitedMs + " ms on a read", waitedMs < 1000);
        counting.release = null;
        assertEquals(2, journal.read(ENTRY).size());
    }

    @Test
    public void the_data_key_is_created_once_then_unwrapped_from_its_file() throws Exception {
        SecretKey wrapping = softwareKey();
        File keyFile = new File(tmp.getRoot(), "journal.key");
        SecretKey first = KeystoreJournalCipher.dataKey(keyFile, wrapping);
        assertTrue(keyFile.exists());
        byte[] stored = Files.readAllBytes(keyFile.toPath());
        assertEquals("IV, sealed 32-byte key, tag", 12 + 32 + 16, stored.length);
        assertFalse(new String(stored, StandardCharsets.ISO_8859_1)
                .contains(new String(first.getEncoded(), StandardCharsets.ISO_8859_1)));
        SecretKey second = KeystoreJournalCipher.dataKey(keyFile, wrapping);
        assertArrayEquals(first.getEncoded(), second.getEncoded());
        assertEquals(32, first.getEncoded().length);
    }

    @Test
    public void a_data_key_sealed_under_another_key_is_replaced() throws Exception {
        File keyFile = new File(tmp.getRoot(), "journal.key");
        SecretKey first = KeystoreJournalCipher.dataKey(keyFile, softwareKey());
        SecretKey replaced = KeystoreJournalCipher.dataKey(keyFile, softwareKey());
        assertFalse(java.util.Arrays.equals(first.getEncoded(), replaced.getEncoded()));
    }

    private static SecretKey softwareKey() throws Exception {
        KeyGenerator generator = KeyGenerator.getInstance("AES");
        generator.init(256);
        return generator.generateKey();
    }

    @Test
    public void last_seq_is_the_seq_of_the_last_point_or_zero() throws Exception {
        assertEquals(0L, journal.lastSeq(ENTRY));
        for (long seq = 1; seq <= 3; seq++) {
            journal.append(ENTRY, point(seq));
        }
        assertEquals(3L, journal.lastSeq(ENTRY));
    }

    @Test
    public void delete_removes_the_journal() throws Exception {
        journal.append(ENTRY, point(1));
        journal.delete(ENTRY);
        assertFalse(file().exists());
        assertTrue(journal.read(ENTRY).isEmpty());
    }

    @Test
    public void an_entry_id_that_is_not_a_plain_name_is_refused() throws Exception {
        for (String bad : new String[] {"../outside", "a/b", "", "a.b"}) {
            try {
                journal.append(bad, point(1));
                fail("accepted entry id " + bad);
            } catch (IllegalArgumentException expected) {
                // Only letters, digits, '-' and '_' name a journal file.
            }
        }
    }

    @Test
    public void the_journal_codec_matches_standard_base64() {
        Random random = new Random(7);
        for (int length = 0; length < 40; length++) {
            byte[] bytes = new byte[length];
            random.nextBytes(bytes);
            String encoded = JournalBase64.encode(bytes);
            assertEquals(Base64.getEncoder().encodeToString(bytes), encoded);
            assertArrayEquals(bytes, JournalBase64.decode(encoded));
        }
    }

    @Test(expected = IllegalArgumentException.class)
    public void the_journal_codec_refuses_a_malformed_line() {
        JournalBase64.decode("not base64!");
    }
}
