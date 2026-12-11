package ca.erplibre.home.notefile;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.nio.file.Files;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class NoteFilePathsTest {

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    @Test
    public void mimeFilterPerKind() {
        assertEquals("video/*", NoteFilePaths.mimeFilter("video"));
        assertEquals("image/*", NoteFilePaths.mimeFilter("image"));
        assertEquals("*/*", NoteFilePaths.mimeFilter("any"));
    }

    @Test(expected = IllegalArgumentException.class)
    public void mimeFilterRejectsUnknownKind() {
        NoteFilePaths.mimeFilter("audio");
    }

    @Test(expected = IllegalArgumentException.class)
    public void mimeFilterRejectsNull() {
        NoteFilePaths.mimeFilter(null);
    }

    @Test
    public void contentUriIsRecognised() {
        assertTrue(NoteFilePaths.isContentUri("content://com.example.docs/document/42"));
        assertFalse(NoteFilePaths.isContentUri("file:///storage/x/files/a.jpg"));
        assertFalse(NoteFilePaths.isContentUri(null));
    }

    @Test
    public void localFileReadsEveryStoredForm() {
        File data = new File("/data/app");
        assertEquals(new File("/storage/x/VID_1.mp4"),
            NoteFilePaths.localFile("http://localhost/_capacitor_file_/storage/x/VID_1.mp4", data));
        assertEquals(new File("/storage/x/a b.jpg"), NoteFilePaths.localFile("file:///storage/x/a%20b.jpg", data));
        assertEquals(new File("/abs/r.m4a"), NoteFilePaths.localFile("/abs/r.m4a", data));
        assertEquals(new File(data, "recording-1.m4a"), NoteFilePaths.localFile("recording-1.m4a", data));
        assertNull(NoteFilePaths.localFile("content://com.example.docs/document/42", data));
    }

    @Test
    public void localFileDecodesUtf8AndKeepsRawPercent() {
        File data = new File("/data/app");
        assertEquals(new File("/storage/x/é.jpg"),
            NoteFilePaths.localFile("http://localhost/_capacitor_file_/storage/x/%C3%A9.jpg", data));
        // A bare path is not a URL: its « % » is part of the name
        assertEquals(new File("/abs/100%25.jpg"), NoteFilePaths.localFile("/abs/100%25.jpg", data));
        // A malformed escape stays as written
        assertEquals(new File("/storage/x/a%zz.jpg"), NoteFilePaths.localFile("file:///storage/x/a%zz.jpg", data));
    }

    @Test
    public void copyTargetStaysInsideBase() throws Exception {
        File base = tmp.getRoot();
        assertEquals(new File(base, "notes/n1/e1-a.mp4").getCanonicalFile(),
            NoteFilePaths.copyTarget(base, "notes/n1/e1-a.mp4"));
    }

    @Test(expected = IllegalArgumentException.class)
    public void copyTargetRefusesParent() {
        NoteFilePaths.copyTarget(tmp.getRoot(), "notes/../../x");
    }

    @Test(expected = IllegalArgumentException.class)
    public void copyTargetRefusesParentEvenWhenItStaysInside() {
        NoteFilePaths.copyTarget(tmp.getRoot(), "notes/n1/../n2/x");
    }

    @Test(expected = IllegalArgumentException.class)
    public void copyTargetRefusesAbsolute() {
        NoteFilePaths.copyTarget(tmp.getRoot(), "/etc/x");
    }

    @Test(expected = IllegalArgumentException.class)
    public void copyTargetRefusesBackslash() {
        NoteFilePaths.copyTarget(tmp.getRoot(), "notes\\..\\..\\x");
    }

    @Test(expected = IllegalArgumentException.class)
    public void copyTargetRefusesEmpty() {
        NoteFilePaths.copyTarget(tmp.getRoot(), "");
    }

    @Test(expected = IllegalArgumentException.class)
    public void copyTargetRefusesTheBaseItself() {
        NoteFilePaths.copyTarget(tmp.getRoot(), ".");
    }

    @Test(expected = IllegalArgumentException.class)
    public void copyTargetRefusesNullBase() {
        NoteFilePaths.copyTarget(null, "notes/n1/x");
    }

    @Test
    public void servedFileKeepsTheBaseAsGiven() throws Exception {
        File real = tmp.newFolder("real");
        File base = new File(tmp.getRoot(), "link");
        Files.createSymbolicLink(base.toPath(), real.toPath());

        // The file written is reached through the canonical folder ...
        assertEquals(new File(real.getCanonicalFile(), "thumb_e1.jpg"),
            NoteFilePaths.copyTarget(base, "thumb_e1.jpg"));
        // ... the file named back to JavaScript keeps the folder it was given
        assertEquals(new File(base, "thumb_e1.jpg"), NoteFilePaths.servedFile(base, "thumb_e1.jpg"));
    }

    @Test(expected = IllegalArgumentException.class)
    public void servedFileRefusesWhatCopyTargetRefuses() {
        NoteFilePaths.servedFile(tmp.getRoot(), "notes/../../x");
    }

    @Test
    public void thumbnailScaling() {
        assertArrayEquals(new int[] {640, 360}, NoteFilePaths.scaledSize(3840, 2160, 640));
        assertArrayEquals(new int[] {360, 640}, NoteFilePaths.scaledSize(2160, 3840, 640));
        assertArrayEquals(new int[] {300, 200}, NoteFilePaths.scaledSize(300, 200, 640)); // never upscales
        assertEquals(4, NoteFilePaths.sampleSize(4000, 3000, 640));                        // largest power of 2 keeping edge ≥ maxEdge
        assertEquals(1, NoteFilePaths.sampleSize(300, 200, 640));
        assertEquals(1, NoteFilePaths.sampleSize(0, 0, 640));
    }

    @Test
    public void videoDateBecomesIsoUtc() {
        assertEquals("2026-01-01T12:00:00Z", NoteFilePaths.videoDate("20260101T120000.000Z"));
        assertEquals("2026-01-01T12:00:00Z", NoteFilePaths.videoDate("20260101T120000"));
        // The MP4 epoch is what a file without a date carries
        assertNull(NoteFilePaths.videoDate("19040101T000000.000Z"));
        assertNull(NoteFilePaths.videoDate("not a date"));
        assertNull(NoteFilePaths.videoDate(null));
    }

    @Test
    public void exifDateKeepsLocalTimeAndItsOffset() {
        assertEquals("2026-01-01T12:00:00", NoteFilePaths.exifDate("2026:01:01 12:00:00", null));
        assertEquals("2026-01-01T12:00:00-05:00", NoteFilePaths.exifDate("2026:01:01 12:00:00", "-05:00"));
        assertEquals("2026-01-01T12:00:00", NoteFilePaths.exifDate("2026:01:01 12:00:00", "garbage"));
        assertNull(NoteFilePaths.exifDate("0000:00:00 00:00:00", null));
        assertNull(NoteFilePaths.exifDate(null, null));
    }

    @Test
    public void exifOrientationBecomesDegrees() {
        assertEquals(0, NoteFilePaths.exifRotation(1));
        assertEquals(90, NoteFilePaths.exifRotation(6));
        assertEquals(180, NoteFilePaths.exifRotation(3));
        assertEquals(270, NoteFilePaths.exifRotation(8));
        // The mirrored forms rotate as androidx's getRotationDegrees says
        assertEquals(180, NoteFilePaths.exifRotation(4));
        assertEquals(90, NoteFilePaths.exifRotation(5));
        assertEquals(270, NoteFilePaths.exifRotation(7));
        assertEquals(0, NoteFilePaths.exifRotation(0));
    }
}
