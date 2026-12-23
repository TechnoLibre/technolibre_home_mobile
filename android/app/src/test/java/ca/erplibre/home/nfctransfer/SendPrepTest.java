package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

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
}
