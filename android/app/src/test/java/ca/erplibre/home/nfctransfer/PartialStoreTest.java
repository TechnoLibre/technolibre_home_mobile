package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.File;
import java.nio.file.Files;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class PartialStoreTest {

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    /** 1000 bytes in segments of 230: four of 230, the last of 80. */
    private PartialStore store() throws Exception {
        return new PartialStore(new File(tmp.getRoot(), "a.part"), 230, 5, 1000);
    }

    private static byte[] body(int plainLen, int fill) {
        byte[] b = new byte[plainLen + TransferProtocol.GCM_TAG_BYTES];
        java.util.Arrays.fill(b, (byte) fill);
        return b;
    }

    @Test
    public void slots_first_missing_and_short_last() throws Exception {
        try (PartialStore p = store()) {
            assertEquals(230, p.expectedPlainLen(0));
            assertEquals(80, p.expectedPlainLen(4));
            assertEquals(0, p.firstMissing());
            p.put(0, body(230, 1));
            p.put(2, body(230, 3));
            assertEquals(1, p.firstMissing());
            p.put(1, body(230, 2));
            assertEquals(3, p.firstMissing());
            p.put(4, body(80, 5));
            p.put(3, body(230, 4));
            assertEquals(-1, p.firstMissing());
            assertTrue(p.has(4));
            assertArrayEquals(body(80, 5), p.get(4));
            assertArrayEquals(body(230, 2), p.get(1));
            // Slot i starts at i × (segmentSize + 16); the last one is shorter.
            assertEquals(4 * 246 + 96, new File(tmp.getRoot(), "a.part").length());
        }
    }

    @Test
    public void bytes_count_plaintext() throws Exception {
        try (PartialStore p = store()) {
            assertEquals(0, p.storedBytes());
            p.put(4, body(80, 5));
            assertEquals(80, p.storedBytes());
            p.put(0, body(230, 1));
            p.put(0, body(230, 1));
            assertEquals(310, p.storedBytes());
        }
    }

    @Test
    public void delete_removes_file() throws Exception {
        File f = new File(tmp.getRoot(), "a.part");
        PartialStore p = store();
        p.put(0, body(230, 1));
        assertTrue(f.exists());
        p.delete();
        assertFalse(f.exists());
    }

    @Test
    public void put_rejects_wrong_length() throws Exception {
        File f = new File(tmp.getRoot(), "a.part");
        try (PartialStore p = store()) {
            p.put(1, body(230, 2));
            byte[] before = Files.readAllBytes(f.toPath());
            for (byte[] wrong : new byte[][] {body(231, 9), body(229, 9), body(230, 9)}) {
                try {
                    p.put(4, wrong);
                    fail("a body of " + wrong.length + " bytes in the last slot");
                } catch (IllegalArgumentException expected) {
                    // refused before any write
                }
            }
            try {
                p.put(0, body(80, 9));
                fail("a short body in a full slot");
            } catch (IllegalArgumentException expected) {
                // refused before any write
            }
            assertArrayEquals(before, Files.readAllBytes(f.toPath()));
            assertFalse(p.has(0));
            assertFalse(p.has(4));
        }
    }
}
