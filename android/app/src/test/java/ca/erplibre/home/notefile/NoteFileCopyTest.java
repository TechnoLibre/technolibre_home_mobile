package ca.erplibre.home.notefile;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.fail;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class NoteFileCopyTest {

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private static byte[] bytes(int size, int seed) {
        byte[] b = new byte[size];
        for (int i = 0; i < size; i++) b[i] = (byte) (i * 31 + seed);
        return b;
    }

    private static File part(File target) {
        return new File(target.getPath() + ".part");
    }

    /** A source whose second read fails. */
    private static InputStream failingSource() {
        return new InputStream() {
            private int reads;

            @Override
            public int read() throws IOException {
                throw new IOException("single-byte read not expected");
            }

            @Override
            public int read(byte[] b, int off, int len) throws IOException {
                if (++reads > 1) throw new IOException("source gone");
                return len;
            }
        };
    }

    @Test
    public void copiesThroughPartThenRenames() throws Exception {
        // Larger than the 64 KiB buffer, so the copy loops
        byte[] source = bytes(200 * 1024 + 7, 1);
        File target = new File(tmp.getRoot(), "notes/n1/e1-VID_20260101120000.mp4");
        List<long[]> progress = new ArrayList<>();

        long copied = NoteFileCopy.copy(new ByteArrayInputStream(source), source.length, target,
            (done, total) -> progress.add(new long[] {done, total}), new AtomicBoolean());

        assertEquals(source.length, copied);
        assertArrayEquals(source, Files.readAllBytes(target.toPath()));
        assertFalse(part(target).exists());
        assertArrayEquals(new long[] {source.length, source.length}, progress.get(progress.size() - 1));
    }

    @Test
    public void cancelLeavesNothing() {
        byte[] source = bytes(200 * 1024, 2);
        File target = new File(tmp.getRoot(), "notes/n1/e1-a.mp4");
        AtomicBoolean cancelled = new AtomicBoolean();
        try {
            NoteFileCopy.copy(new ByteArrayInputStream(source), source.length, target,
                (done, total) -> cancelled.set(true), cancelled);
            fail("expected CancelledException");
        } catch (NoteFileCopy.CancelledException expected) {
            // stopped at the second buffer
        } catch (IOException e) {
            fail("expected CancelledException, got " + e);
        }
        assertFalse(target.exists());
        assertFalse(part(target).exists());
    }

    @Test
    public void failingSourceLeavesNothing() {
        File target = new File(tmp.getRoot(), "notes/n1/e1-a.mp4");
        try {
            NoteFileCopy.copy(failingSource(), 200 * 1024, target, (done, total) -> {}, new AtomicBoolean());
            fail("expected IOException");
        } catch (NoteFileCopy.CancelledException e) {
            fail("a read failure is not a cancel");
        } catch (IOException expected) {
            // the source failed
        }
        assertFalse(target.exists());
        assertFalse(part(target).exists());
    }

    @Test
    public void existingTargetIsNotOverwrittenOnFailure() throws Exception {
        File target = tmp.newFile("e1-a.mp4");
        byte[] before = bytes(10, 3);
        try (FileOutputStream out = new FileOutputStream(target)) {
            out.write(before);
        }
        try {
            NoteFileCopy.copy(failingSource(), -1, target, (done, total) -> {}, new AtomicBoolean());
            fail("expected IOException");
        } catch (IOException expected) {
            // the source failed
        }
        assertArrayEquals(before, Files.readAllBytes(target.toPath()));
        assertFalse(part(target).exists());
    }

    @Test
    public void unknownTotalReportsMinusOne() throws Exception {
        byte[] source = bytes(100 * 1024, 4);
        File target = new File(tmp.getRoot(), "e1-a.bin");
        List<long[]> progress = new ArrayList<>();

        long copied = NoteFileCopy.copy(new ByteArrayInputStream(source), -1, target,
            (done, total) -> progress.add(new long[] {done, total}), new AtomicBoolean());

        assertEquals(source.length, copied);
        assertArrayEquals(source, Files.readAllBytes(target.toPath()));
        for (long[] p : progress) assertEquals(-1, p[1]);
        assertEquals(source.length, progress.get(progress.size() - 1)[0]);
    }
}
