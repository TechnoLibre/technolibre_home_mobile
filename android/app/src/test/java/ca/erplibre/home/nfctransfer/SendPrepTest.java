package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class SendPrepTest {

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private static final long MIB = 1024L * 1024;

    @Test
    public void allowed_roots_and_traversal() throws Exception {
        File files = tmp.newFolder("files");
        File cache = tmp.newFolder("cache");
        File sibling = tmp.newFolder("files2");
        tmp.newFolder("shared_prefs");
        List<File> roots = Arrays.asList(files, cache);

        File photo = new File(files, "a.jpg");
        Files.write(photo.toPath(), new byte[] {1});
        assertTrue(SendPrep.allowedFile(photo, roots));
        assertTrue(SendPrep.allowedFile(new File(cache, "sub/b.mp3"), roots));

        assertFalse(SendPrep.allowedFile(new File(files, "../shared_prefs/x"), roots));
        assertFalse(SendPrep.allowedFile(new File("/sdcard/x"), roots));
        assertFalse(SendPrep.allowedFile(new File(sibling, "a.jpg"), roots));
        assertFalse("a root itself is not a file under it", SendPrep.allowedFile(files, roots));
        assertFalse(SendPrep.allowedFile(photo, Collections.singletonList(null)));
        assertFalse(SendPrep.allowedFile(null, roots));
    }

    @Test
    public void copy_hashes_and_counts() throws Exception {
        byte[] data = new byte[5000];
        for (int i = 0; i < data.length; i++) data[i] = (byte) (i * 7);
        File out = new File(tmp.getRoot(), "out/x.bin");
        out.getParentFile().mkdirs();

        SendPrep.Copied c = SendPrep.copy(new ByteArrayInputStream(data), out, data.length);

        assertEquals(data.length, c.size);
        assertArrayEquals(MessageDigest.getInstance("SHA-256").digest(data), c.sha256());
        assertArrayEquals(Arrays.copyOf(data, ContentSniff.SNIFF_BYTES), c.head());
        assertArrayEquals(data, Files.readAllBytes(out.toPath()));

        SendPrep.Copied tiny = SendPrep.copy(new ByteArrayInputStream(new byte[] {9, 8}), out, 10);
        assertArrayEquals(new byte[] {9, 8}, tiny.head());
    }

    @Test
    public void copy_over_cap_deletes() throws Exception {
        File out = new File(tmp.getRoot(), "big.bin");
        try {
            SendPrep.copy(new ByteArrayInputStream(new byte[101]), out, 100);
            fail("past the cap");
        } catch (SendPrep.TooLarge e) {
            assertEquals(100, e.cap);
        }
        assertFalse(out.exists());

        assertEquals("too_large", SendPrep.overCap(TransferProtocol.MAX_FILE_BYTES));
        assertEquals("no_space", SendPrep.overCap(TransferProtocol.MAX_FILE_BYTES - 1));
        assertEquals(TransferProtocol.MAX_FILE_BYTES, SendPrep.cap(10_000 * MIB));
        assertEquals(2 * MIB, SendPrep.cap(10 * MIB));
        assertEquals(0, SendPrep.cap(MIB));

        assertNull(SendPrep.precheck(-1, 100 * MIB));
        assertNull(SendPrep.precheck(10 * MIB, 100 * MIB));
        assertEquals("too_large", SendPrep.precheck(TransferProtocol.MAX_FILE_BYTES + 1, Long.MAX_VALUE));
        assertEquals("no_space", SendPrep.precheck(10 * MIB, 18 * MIB - 1));
        assertNull(SendPrep.precheck(10 * MIB, 18 * MIB));
    }

    @Test
    public void name_from_display_then_path() {
        assertEquals("Chanson Exemple.mp3", SendPrep.nameFrom("Chanson Exemple.mp3", "/x/y/z.bin"));
        assertEquals("photo.jpg", SendPrep.nameFrom(null, "/data/files/photo.jpg"));
        assertEquals("photo.jpg", SendPrep.nameFrom("  ", "photo.jpg"));
        assertEquals("photo.jpg", SendPrep.nameFrom("‮", "a/photo.jpg"));
        assertEquals("evil.jpg", SendPrep.nameFrom("../evil.jpg", null));
        assertEquals(SendPrep.FALLBACK_NAME, SendPrep.nameFrom(null, null));
        assertEquals(SendPrep.FALLBACK_NAME, SendPrep.nameFrom("", "dir/"));
    }

    /**
     * A provider's stream that gives `first`, then blocks until closed, as
     * Android's FileInputStream on a pipe does; once closed, read answers
     * -1 when quietEnd, else throws, the two ends a closed descriptor gives.
     */
    private static final class StalledStream extends InputStream {
        private final byte[] first;
        private final boolean quietEnd;
        private final CountDownLatch closed = new CountDownLatch(1);
        /** Counted down once a read blocks after `first`. */
        final CountDownLatch blocked = new CountDownLatch(1);
        private boolean given;

        StalledStream(byte[] first, boolean quietEnd) {
            this.first = first;
            this.quietEnd = quietEnd;
        }

        @Override
        public int read() throws IOException {
            byte[] b = new byte[1];
            return read(b, 0, 1) < 0 ? -1 : b[0] & 0xFF;
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            if (!given) {
                given = true;
                System.arraycopy(first, 0, b, off, first.length);
                return first.length;
            }
            blocked.countDown();
            try {
                closed.await();
            } catch (InterruptedException e) {
                throw new IOException(e);
            }
            if (quietEnd) return -1;
            throw new IOException("closed");
        }

        @Override
        public void close() {
            closed.countDown();
        }
    }

    @Test
    public void stalled_copy_is_cut_and_deleted() throws Exception {
        for (boolean quietEnd : new boolean[] {false, true}) {
            ManualClock clock = new ManualClock(1_000);
            File out = new File(tmp.getRoot(), "stalled-" + quietEnd + ".bin");
            StalledStream source = new StalledStream(new byte[] {1, 2, 3}, quietEnd);
            SendPrep.Watched in = new SendPrep.Watched(source, clock);
            ExecutorService ex = Executors.newSingleThreadExecutor();
            AtomicReference<Throwable> thrown = new AtomicReference<>();
            Future<?> copy = ex.submit(() -> {
                try {
                    SendPrep.copy(in, out, MIB);
                } catch (IOException e) {
                    thrown.set(e);
                }
            });
            try {
                assertTrue(source.blocked.await(5, TimeUnit.SECONDS));
                // Within the budget nothing is cut, however long the wait.
                clock.advance(SendPrep.STALL_MS);
                assertFalse(in.cutIfStalled());
                clock.advance(1);
                assertTrue(in.cutIfStalled());
                copy.get(5, TimeUnit.SECONDS);
            } finally {
                ex.shutdownNow();
            }
            assertTrue("quietEnd " + quietEnd, thrown.get() instanceof IOException);
            assertFalse("quietEnd " + quietEnd, out.exists());
        }
    }

    @Test
    public void progress_moves_the_stall_budget_and_cut_ends_at_once() throws Exception {
        ManualClock clock = new ManualClock(0);
        SendPrep.Watched in = new SendPrep.Watched(new ByteArrayInputStream(new byte[] {1, 2, 3, 4}), clock);
        clock.advance(SendPrep.STALL_MS);
        assertEquals(1, in.read());
        clock.advance(SendPrep.STALL_MS);
        assertFalse(in.cutIfStalled());
        assertEquals(2, in.read(new byte[2], 0, 2));
        in.cut();
        try {
            in.read();
            fail("a cut stream reads nothing more");
        } catch (IOException expected) {
            // cut
        }
        File out = new File(tmp.getRoot(), "cut.bin");
        try {
            SendPrep.copy(in, out, MIB);
            fail("a cut stream copies nothing");
        } catch (IOException expected) {
            assertFalse(out.exists());
        }
    }
}
