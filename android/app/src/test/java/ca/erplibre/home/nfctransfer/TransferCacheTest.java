package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class TransferCacheTest {

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private static File touch(File dir, String name) throws Exception {
        File f = new File(dir, name);
        Files.write(f.toPath(), new byte[] {1, 2, 3});
        return f;
    }

    @Test
    public void dir_creates_the_sub_folder() {
        File work = new File(tmp.getRoot(), "nfctransfer");
        File out = TransferCache.dir(work, TransferCache.OUT);
        assertTrue(out.isDirectory());
        assertEquals(new File(work, "out"), out);
        assertEquals(new File(work, "in"), TransferCache.dir(work, TransferCache.IN));
    }

    @Test
    public void sweep_keeps_live_only() throws Exception {
        File work = new File(tmp.getRoot(), "nfctransfer");
        File out = TransferCache.dir(work, TransferCache.OUT);
        File in = TransferCache.dir(work, TransferCache.IN);
        File liveSend = touch(out, "aa11.bin");
        File deadSend = touch(out, "bb22.bin");
        File livePart = touch(in, "cc33.part");
        File livePlain = touch(in, "cc33.plain");
        File deadPart = touch(in, "dd44.part");
        File deadPlain = touch(in, "dd44.plain");
        File other = touch(work, "kept.txt");

        int n = TransferCache.sweep(work, new HashSet<>(Arrays.asList("aa11", "cc33")));

        assertEquals(3, n);
        assertTrue(liveSend.exists());
        assertTrue(livePart.exists());
        assertTrue(livePlain.exists());
        assertFalse(deadSend.exists());
        assertFalse(deadPart.exists());
        assertFalse(deadPlain.exists());
        assertTrue("only out/ and in/ are swept", other.exists());
    }

    @Test
    public void sweep_of_a_missing_folder_is_zero() {
        assertEquals(0, TransferCache.sweep(new File(tmp.getRoot(), "absent"), Collections.emptySet()));
    }
}
