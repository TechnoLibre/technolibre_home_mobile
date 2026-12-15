package ca.erplibre.home.share;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.fail;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class NoteZipTest {

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private File file(String name, byte[] bytes) throws IOException {
        File f = tmp.newFile(name);
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(bytes);
        }
        return f;
    }

    private static byte[] bytes(int size, int seed) {
        byte[] b = new byte[size];
        for (int i = 0; i < size; i++) b[i] = (byte) (i * 31 + seed);
        return b;
    }

    @Test
    public void writesTextsThenFilesWithGivenNames() throws Exception {
        // Larger than the 64 KiB buffer, so the copy loops
        byte[] video = bytes(200 * 1024 + 7, 1);
        byte[] audio = bytes(10, 2);
        byte[] audio2 = bytes(12, 3);
        List<NoteZip.Entry> files = Arrays.asList(
            new NoteZip.Entry(file("v.mp4", video), "media/v.mp4"),
            new NoteZip.Entry(file("r1.aac", audio), "media/recording.aac"),
            new NoteZip.Entry(file("r2.aac", audio2), "media/recording (2).aac"));
        List<NoteZip.Text> texts = Arrays.asList(
            new NoteZip.Text("note.txt", "Titre é\nligne"),
            new NoteZip.Text("note.json", "{\"type\":\"note\"}"));
        File out = new File(tmp.getRoot(), "share/Titre.zip");
        List<long[]> progress = new ArrayList<>();

        long written = NoteZip.write(files, texts, out,
            (done, total) -> progress.add(new long[] {done, total}), new AtomicBoolean());

        assertEquals(out.length(), written);
        List<String> names = new ArrayList<>();
        List<byte[]> contents = new ArrayList<>();
        try (ZipInputStream in = new ZipInputStream(new FileInputStream(out))) {
            for (ZipEntry e = in.getNextEntry(); e != null; e = in.getNextEntry()) {
                names.add(e.getName());
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] chunk = new byte[4096];
                for (int n; (n = in.read(chunk)) > 0; ) buf.write(chunk, 0, n);
                contents.add(buf.toByteArray());
            }
        }
        assertEquals(Arrays.asList("note.txt", "note.json", "media/v.mp4",
            "media/recording.aac", "media/recording (2).aac"), names);
        assertEquals("Titre é\nligne", new String(contents.get(0), StandardCharsets.UTF_8));
        assertEquals("{\"type\":\"note\"}", new String(contents.get(1), StandardCharsets.UTF_8));
        assertArrayEquals(video, contents.get(2));
        assertArrayEquals(audio, contents.get(3));
        assertArrayEquals(audio2, contents.get(4));

        long total = "Titre é\nligne".getBytes(StandardCharsets.UTF_8).length
            + "{\"type\":\"note\"}".length() + video.length + audio.length + audio2.length;
        assertFalse(progress.isEmpty());
        long[] last = progress.get(progress.size() - 1);
        assertEquals(total, last[0]);
        assertEquals(total, last[1]);
    }

    @Test
    public void cancelDeletesPartialZip() throws Exception {
        File out = new File(tmp.getRoot(), "c.zip");
        AtomicBoolean cancelled = new AtomicBoolean();
        List<NoteZip.Entry> files = Collections.singletonList(
            new NoteZip.Entry(file("big.bin", bytes(300 * 1024, 4)), "media/big.bin"));
        try {
            // Cancelled from the progress callback, once some bytes are written
            NoteZip.write(files, Collections.emptyList(), out, (done, total) -> {
                if (done > 0) cancelled.set(true);
            }, cancelled);
            fail("a cancelled zip must throw");
        } catch (NoteZip.CancelledException expected) {
            // expected
        }
        assertFalse(out.exists());
    }

    @Test
    public void missingSourceDeletesPartialZipAndThrows() throws Exception {
        File out = new File(tmp.getRoot(), "m.zip");
        List<NoteZip.Entry> files = Arrays.asList(
            new NoteZip.Entry(file("a.jpg", bytes(100, 5)), "media/a.jpg"),
            new NoteZip.Entry(new File(tmp.getRoot(), "gone.jpg"), "media/gone.jpg"));
        try {
            NoteZip.write(files, Collections.singletonList(new NoteZip.Text("note.txt", "x")), out,
                (done, total) -> {}, new AtomicBoolean());
            fail("a missing source must throw");
        } catch (IOException expected) {
            assertFalse(expected instanceof NoteZip.CancelledException);
        }
        assertFalse(out.exists());
    }

    @Test
    public void outFileStaysInShareFolder() {
        File share = new File(tmp.getRoot(), "cache/share");
        String root = share.getAbsolutePath();
        assertEquals(new File(share, "Visite.zip"), NoteZip.outFile(share, root + "/Visite.zip"));
        assertEquals(new File(share, "a_b.zip"), NoteZip.outFile(share, root + "/a/b.zip"));
        assertEquals(new File(share, ".._.._x.zip"), NoteZip.outFile(share, root + "/../../x.zip"));
        assertEquals(new File(share, "note.zip"), NoteZip.outFile(share, root + "/.zip"));
        for (String bad : new String[] {null, root, root + "x/a.zip", "/elsewhere/a.zip"}) {
            try {
                NoteZip.outFile(share, bad);
                fail("refused: " + bad);
            } catch (IllegalArgumentException expected) {
                // expected
            }
        }
    }

    @Test
    public void inShareDirAcceptsAFileOfTheFolder() {
        File share = new File(tmp.getRoot(), "share");
        String root = share.getAbsolutePath();
        assertEquals(new File(share, "Tour.gpx"), NoteZip.inShareDir(share, root + "/Tour.gpx"));
        assertEquals(new File(share, "a b (2).kml"), NoteZip.inShareDir(share, root + "/a b (2).kml"));
    }

    @Test(expected = IllegalArgumentException.class)
    public void inShareDirRefusesAPathOutside() {
        File share = new File(tmp.getRoot(), "share");
        NoteZip.inShareDir(share, share.getAbsolutePath() + "/../x.gpx");
    }

    @Test(expected = IllegalArgumentException.class)
    public void inShareDirRefusesASubfolder() {
        File share = new File(tmp.getRoot(), "share");
        NoteZip.inShareDir(share, share.getAbsolutePath() + "/a/b.gpx");
    }

    @Test
    public void inShareDirRefusesTheFolderItselfAndOtherPlaces() {
        File share = new File(tmp.getRoot(), "share");
        String root = share.getAbsolutePath();
        for (String bad : new String[] {null, root, root + "/", root + "/..", root + "/.", root + "x/a.gpx", "/elsewhere/a.gpx"}) {
            try {
                NoteZip.inShareDir(share, bad);
                fail("refused: " + bad);
            } catch (IllegalArgumentException expected) {
                // expected
            }
        }
    }

    @Test
    public void safeFileNameReplacesForbiddenCharacters() {
        assertEquals("a_b_c_", NoteZip.safeFileName("a/b:c?"));
        assertEquals("_ _ _ _ _ _", NoteZip.safeFileName("\\ * \" < > |"));
        assertEquals("a_b", NoteZip.safeFileName("a\u0007b"));
        assertEquals("Visite du chantier", NoteZip.safeFileName("  Visite   du  chantier "));
        String cut = NoteZip.safeFileName(new String(new char[100]).replace('\0', 'x'));
        assertEquals(80, cut.length());
        // A pair of UTF-16 surrogates is never split at the cut
        String emoji = new String(new char[79]).replace('\0', 'x') + "😀";
        assertEquals(new String(new char[79]).replace('\0', 'x'), NoteZip.safeFileName(emoji));
    }

    @Test
    public void safeFileNameEmptyGivesNote() {
        assertEquals("note", NoteZip.safeFileName(""));
        assertEquals("note", NoteZip.safeFileName("   "));
        assertEquals("note", NoteZip.safeFileName(null));
        assertEquals("_", NoteZip.safeFileName("/"));
    }

    private static NoteZip.Source streamSource(byte[] data, long length) {
        return new NoteZip.Source() {
            @Override
            public long length() {
                return length;
            }

            @Override
            public java.io.InputStream open() {
                return new java.io.ByteArrayInputStream(data);
            }
        };
    }

    private static byte[] entryBytes(File zip, String name) throws IOException {
        try (ZipInputStream in = new ZipInputStream(new FileInputStream(zip))) {
            for (ZipEntry e = in.getNextEntry(); e != null; e = in.getNextEntry()) {
                if (!e.getName().equals(name)) continue;
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] chunk = new byte[4096];
                for (int n; (n = in.read(chunk)) > 0; ) buf.write(chunk, 0, n);
                return buf.toByteArray();
            }
        }
        throw new AssertionError("no entry " + name);
    }

    @Test
    public void zipsAStreamSource() throws Exception {
        byte[] data = bytes(150 * 1024, 9);
        File out = new File(tmp.getRoot(), "s.zip");
        List<long[]> progress = new ArrayList<>();
        NoteZip.write(Collections.singletonList(new NoteZip.Entry(streamSource(data, data.length), "media/v.mp4")),
            Collections.emptyList(), out, (done, total) -> progress.add(new long[] {done, total}), new AtomicBoolean());
        assertArrayEquals(data, entryBytes(out, "media/v.mp4"));
        long[] last = progress.get(progress.size() - 1);
        assertEquals(data.length, last[0]);
        assertEquals(data.length, last[1]);
    }

    @Test
    public void unknownLengthStillZipsAll() throws Exception {
        byte[] data = bytes(150 * 1024, 4);
        File out = new File(tmp.getRoot(), "u.zip");
        List<long[]> progress = new ArrayList<>();
        NoteZip.write(Collections.singletonList(new NoteZip.Entry(streamSource(data, -1), "media/v.mp4")),
            Collections.singletonList(new NoteZip.Text("note.txt", "abc")), out,
            (done, total) -> progress.add(new long[] {done, total}), new AtomicBoolean());
        assertArrayEquals(data, entryBytes(out, "media/v.mp4"));
        long[] last = progress.get(progress.size() - 1);
        assertEquals(3, last[1]);
        assertEquals(3 + data.length, last[0]);
    }

    @Test
    public void sourceOpenFailureDeletesZip() throws Exception {
        NoteZip.Source failing = new NoteZip.Source() {
            @Override
            public long length() {
                return 10;
            }

            @Override
            public java.io.InputStream open() throws IOException {
                throw new java.io.FileNotFoundException("content://x/1");
            }
        };
        File out = new File(tmp.getRoot(), "f.zip");
        try {
            NoteZip.write(Collections.singletonList(new NoteZip.Entry(failing, "media/x")),
                Collections.emptyList(), out, (done, total) -> {}, new AtomicBoolean());
            fail("an open failure must throw");
        } catch (IOException expected) {
            assertFalse(expected instanceof NoteZip.CancelledException);
        }
        assertFalse(out.exists());
    }
}
