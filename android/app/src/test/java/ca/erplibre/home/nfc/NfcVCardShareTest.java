package ca.erplibre.home.nfc;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import org.junit.After;
import org.junit.Test;

/**
 * A shared vCard is taken only under a vCard type, only through the
 * sender's read grant, from the Contacts app's vCard export or another
 * app's content provider, and read up to a byte limit that it reports
 * crossing, within a time limit.
 */
public class NfcVCardShareTest {

    private final ExecutorService readers = Executors.newCachedThreadPool();

    @After
    public void stopReaders() {
        readers.shutdownNow();
    }

    private static final String OWN = "ca.erplibre.home";

    /** Intent.FLAG_GRANT_READ_URI_PERMISSION. */
    private static final int GRANT = 0x00000001;

    @Test
    public void vcard_types_are_recognised_with_or_without_parameters() {
        assertTrue(NfcVCardShare.isVCardMime("text/x-vcard"));
        assertTrue(NfcVCardShare.isVCardMime("text/vcard"));
        assertTrue(NfcVCardShare.isVCardMime("TEXT/X-VCARD; charset=utf-8"));
    }

    @Test
    public void other_types_are_refused() {
        assertFalse(NfcVCardShare.isVCardMime(null));
        assertFalse(NfcVCardShare.isVCardMime(""));
        assertFalse(NfcVCardShare.isVCardMime("text/plain"));
        assertFalse(NfcVCardShare.isVCardMime("text/x-vcard-extra"));
        assertFalse(NfcVCardShare.isVCardMime("image/*"));
    }

    @Test
    public void contacts_share_shape_with_the_grant_is_readable() {
        assertTrue(readable("com.android.contacts", GRANT, "contacts", "as_vcard", "0r1-ABCDEF"));
    }

    @Test
    public void contacts_share_shape_without_the_grant_is_refused() {
        assertFalse(readable("com.android.contacts", 0, "contacts", "as_vcard", "0r1-ABCDEF"));
    }

    @Test
    public void contacts_multi_vcard_shape_with_the_grant_is_readable() {
        assertTrue(readable("com.android.contacts", GRANT, "contacts", "as_multi_vcard", "0r1-ABCDEF"));
    }

    @Test
    public void other_contacts_paths_are_refused_even_with_the_grant() {
        assertFalse(readable("com.android.contacts", GRANT, "data", "phones"));
        assertFalse(readable("com.android.contacts", GRANT, "contacts", "12"));
        assertFalse(readable("com.android.contacts", GRANT, "profile", "as_vcard"));
        assertFalse(readable("com.android.contacts", GRANT, "contacts", "as_vcard"));
        assertFalse(readable("com.android.contacts", GRANT, "contacts", "as_vcard", "a", "b"));
        assertFalse(readable("com.android.contacts", GRANT, "contacts", "as_vcard", ""));
        assertFalse(readable("com.android.contacts", GRANT));
    }

    @Test
    public void providers_read_through_the_apps_own_permissions_are_refused() {
        String[] denied = {
            "call_log", "media", "contacts", "sms", "mms", "mms-sms", "telephony",
            "com.android.calendar", "settings", "user_dictionary", "icc",
        };
        for (String authority : denied) {
            assertFalse(authority, readable(authority, GRANT, "contacts", "as_vcard", "0r1-ABCDEF"));
            assertFalse(authority, readable(authority.toUpperCase(Locale.ROOT), GRANT, "external", "file", "7"));
        }
    }

    @Test
    public void a_user_prefixed_authority_follows_the_rules_of_its_provider() {
        assertFalse(readable("0@call_log", GRANT, "calls"));
        assertFalse(readable("10@com.android.contacts", GRANT, "data", "phones"));
        assertTrue(readable("0@com.android.contacts", GRANT, "contacts", "as_vcard", "0r1-ABCDEF"));
        assertFalse(readable("0@" + OWN, GRANT, "files", "card.vcf"));
    }

    @Test
    public void upper_case_contacts_authority_follows_the_same_rules() {
        assertTrue(readable("COM.ANDROID.CONTACTS", GRANT, "contacts", "as_vcard", "0r1-ABCDEF"));
        assertFalse(readable("COM.ANDROID.CONTACTS", 0, "contacts", "as_vcard", "0r1-ABCDEF"));
        assertFalse(readable("COM.ANDROID.CONTACTS", GRANT, "data", "phones"));
    }

    @Test
    public void third_party_provider_is_readable_only_with_the_grant() {
        assertTrue(readable("org.example.files.provider", GRANT, "shared", "card.vcf"));
        assertTrue(readable("org.example.files.provider", GRANT | 0x10000000, "shared", "card.vcf"));
        assertFalse(readable("org.example.files.provider", 0, "shared", "card.vcf"));
        assertFalse(readable("org.example.files.provider", 0x2, "shared", "card.vcf"));
    }

    @Test
    public void own_providers_are_refused_even_with_the_grant() {
        assertFalse(readable(OWN, GRANT, "files", "card.vcf"));
        assertFalse(readable(OWN + ".fileprovider", GRANT, "files", "card.vcf"));
        assertFalse(readable("CA.ERPLIBRE.HOME.FileProvider", GRANT, "files", "card.vcf"));
    }

    @Test
    public void file_scheme_and_missing_authority_are_refused() {
        assertFalse(NfcVCardShare.isReadableStream("file", "", segments("sdcard", "card.vcf"), GRANT, OWN));
        assertFalse(NfcVCardShare.isReadableStream(null, "org.example.files.provider", segments("card.vcf"), GRANT, OWN));
        assertFalse(NfcVCardShare.isReadableStream("content", null, segments("card.vcf"), GRANT, OWN));
        assertFalse(NfcVCardShare.isReadableStream("content", "", segments("card.vcf"), GRANT, OWN));
        assertFalse(NfcVCardShare.isReadableStream("content", "com.android.contacts", null, GRANT, OWN));
    }

    @Test
    public void the_grant_covers_a_stream_only_when_the_clip_carries_it() {
        String stream = "content://org.example.files.provider/shared/card.vcf";
        assertTrue(NfcVCardShare.isCoveredByGrant(stream, Arrays.asList(null, stream)));
        assertFalse(NfcVCardShare.isCoveredByGrant(
            "content://com.android.contacts/data/phones",
            Collections.singletonList(stream)));
        assertFalse(NfcVCardShare.isCoveredByGrant(stream, Collections.emptyList()));
        assertFalse(NfcVCardShare.isCoveredByGrant(stream, null));
        assertFalse(NfcVCardShare.isCoveredByGrant(null, Collections.singletonList(stream)));
    }

    private static boolean readable(String authority, int flags, String... path) {
        return NfcVCardShare.isReadableStream("content", authority, segments(path), flags, OWN);
    }

    private static List<String> segments(String... path) {
        return Arrays.asList(path);
    }

    @Test
    public void short_stream_is_read_whole() throws IOException {
        byte[] bytes = "BEGIN:VCARD\r\nFN:Alix Exemple\r\nEND:VCARD\r\n".getBytes(StandardCharsets.UTF_8);
        NfcVCardShare.Read read = NfcVCardShare.readCapped(new ByteArrayInputStream(bytes), 1024);
        assertEquals("BEGIN:VCARD\r\nFN:Alix Exemple\r\nEND:VCARD\r\n", read.text);
        assertFalse(read.truncated);
    }

    @Test
    public void stream_of_exactly_the_limit_is_not_truncated() throws IOException {
        byte[] bytes = new byte[16];
        Arrays.fill(bytes, (byte) 'a');
        NfcVCardShare.Read read = NfcVCardShare.readCapped(new ByteArrayInputStream(bytes), 16);
        assertEquals(16, read.text.length());
        assertFalse(read.truncated);
    }

    @Test
    public void longer_stream_stops_at_the_limit_and_says_so() throws IOException {
        byte[] bytes = new byte[NfcVCardShare.MAX_BYTES * 2];
        Arrays.fill(bytes, (byte) 'a');
        NfcVCardShare.Read read =
            NfcVCardShare.readCapped(new ByteArrayInputStream(bytes), NfcVCardShare.MAX_BYTES);
        assertEquals(NfcVCardShare.MAX_BYTES, read.text.length());
        assertTrue(read.truncated);
    }

    @Test
    public void utf8_cut_at_the_limit_decodes_to_a_replacement_char() throws IOException {
        byte[] bytes = "é".getBytes(StandardCharsets.UTF_8);
        NfcVCardShare.Read read = NfcVCardShare.readCapped(new ByteArrayInputStream(bytes), 1);
        assertEquals("�", read.text);
        assertTrue(read.truncated);
    }

    @Test
    public void text_is_cut_to_the_limit() {
        assertFalse(NfcVCardShare.capText("abc", 3).truncated);
        NfcVCardShare.Read cut = NfcVCardShare.capText("abcdef", 3);
        assertEquals("abc", cut.text);
        assertTrue(cut.truncated);
        assertNull(NfcVCardShare.capText(null, 3).text);
    }

    /**
     * A stream whose read blocks until it is closed, then fails, as a pipe
     * read does on Android once another thread closes its descriptor.
     */
    private static final class StalledStream extends java.io.InputStream {
        final CountDownLatch closed = new CountDownLatch(1);

        @Override
        public int read() throws IOException {
            try {
                closed.await();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            throw new IOException("closed");
        }

        @Override
        public void close() {
            closed.countDown();
        }
    }

    @Test(timeout = 5000)
    public void a_stream_that_never_ends_times_out_and_is_closed_by_the_waiter() throws Exception {
        StalledStream stalled = new StalledStream();
        long start = System.nanoTime();
        try {
            NfcVCardShare.readCappedWithin(() -> stalled, 1024, readers, 200);
            fail("a stalled stream must time out");
        } catch (TimeoutException expected) {
            // the waiting side gives up after the bound
        }
        long elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start);
        assertTrue("returned after " + elapsedMs + " ms", elapsedMs < 2000);
        assertEquals(0, stalled.closed.getCount());
    }

    @Test(timeout = 5000)
    public void an_open_that_never_returns_times_out() throws Exception {
        CountDownLatch never = new CountDownLatch(1);
        try {
            NfcVCardShare.readCappedWithin(() -> {
                never.await();
                return new ByteArrayInputStream(new byte[0]);
            }, 1024, readers, 200);
            fail("a stalled open must time out");
        } catch (TimeoutException expected) {
            // the open runs on a reader thread, never on the waiter
        }
    }

    @Test(timeout = 5000)
    public void a_stalled_share_leaves_the_next_read_free() throws Exception {
        StalledStream stalled = new StalledStream();
        CountDownLatch never = new CountDownLatch(1);
        try {
            NfcVCardShare.readCappedWithin(() -> {
                never.await();
                return stalled;
            }, 1024, readers, 200);
            fail("a stalled open must time out");
        } catch (TimeoutException expected) {
            // its reader thread stays blocked in the open
        }
        byte[] bytes = "BEGIN:VCARD\r\nEND:VCARD\r\n".getBytes(StandardCharsets.UTF_8);
        NfcVCardShare.Read read =
            NfcVCardShare.readCappedWithin(() -> new ByteArrayInputStream(bytes), 1024, readers, 2000);
        assertEquals("BEGIN:VCARD\r\nEND:VCARD\r\n", read.text);
    }

    @Test(timeout = 5000)
    public void stalled_opens_hold_at_most_the_bound_of_reader_threads() throws Exception {
        ExecutorService bounded = NfcVCardShare.shareReaders(2);
        CountDownLatch release = new CountDownLatch(1);
        // Ignores the interrupt of the cancel, as a binder call does.
        NfcVCardShare.StreamOpener stuck = () -> {
            boolean released = false;
            while (!released) {
                try {
                    released = release.await(10, TimeUnit.SECONDS);
                } catch (InterruptedException ignored) {
                    // a provider's open goes on
                }
            }
            return new ByteArrayInputStream(new byte[0]);
        };
        try {
            for (int i = 0; i < 2; i++) {
                try {
                    NfcVCardShare.readCappedWithin(stuck, 1024, bounded, 100);
                    fail("a stalled open must time out");
                } catch (TimeoutException expected) {
                    // its thread stays held, as by a provider that never returns
                }
            }
            byte[] bytes = "BEGIN:VCARD\r\nEND:VCARD\r\n".getBytes(StandardCharsets.UTF_8);
            try {
                NfcVCardShare.readCappedWithin(() -> new ByteArrayInputStream(bytes), 1024, bounded, 2000);
                fail("a read past the bound must be refused");
            } catch (RejectedExecutionException expected) {
                // no third thread is started
            }
            assertEquals(2, ((ThreadPoolExecutor) bounded).getPoolSize());
        } finally {
            release.countDown();
            bounded.shutdownNow();
        }
    }

    @Test
    public void the_plugin_bounds_its_share_readers() throws Exception {
        java.io.File file = new java.io.File("src/main/java/ca/erplibre/home/nfc/NfcPlugin.java");
        String source = new String(java.nio.file.Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
        assertTrue(source.contains(
            "shareReads = NfcVCardShare.shareReaders(NfcVCardShare.MAX_SHARE_READERS);"));
    }

    @Test(timeout = 5000)
    public void a_stream_read_in_time_is_returned_and_closed() throws Exception {
        CountDownLatch closed = new CountDownLatch(1);
        byte[] bytes = "BEGIN:VCARD\r\nFN:Alix Exemple\r\nEND:VCARD\r\n".getBytes(StandardCharsets.UTF_8);
        ByteArrayInputStream in = new ByteArrayInputStream(bytes) {
            @Override
            public void close() {
                closed.countDown();
            }
        };
        NfcVCardShare.Read read = NfcVCardShare.readCappedWithin(() -> in, 1024, readers, 2000);
        assertEquals("BEGIN:VCARD\r\nFN:Alix Exemple\r\nEND:VCARD\r\n", read.text);
        assertFalse(read.truncated);
        assertEquals(0, closed.getCount());
    }

    @Test(timeout = 5000)
    public void no_stream_and_a_failing_read_are_io_errors() throws Exception {
        try {
            NfcVCardShare.readCappedWithin(() -> null, 1024, readers, 2000);
            fail("a null stream must fail");
        } catch (IOException expected) {
            // the provider gave no stream
        }
        try {
            NfcVCardShare.readCappedWithin(() -> {
                throw new IOException("provider gone");
            }, 1024, readers, 2000);
            fail("a failing open must fail");
        } catch (IOException expected) {
            assertEquals("provider gone", expected.getMessage());
        }
    }
}
