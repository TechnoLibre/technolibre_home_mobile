package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

import org.junit.Test;

/**
 * Source check of MediaStoreSaver, which needs a ContentResolver and the
 * phone's shared storage to run. From API 29 the row is inserted pending,
 * filled, then published, and deleted when anything fails after the
 * insert; below 29 the saver only reads the storage grant asked before the
 * transfer, writes into the public folder, inserts the file's MediaStore
 * row by its path and hands the file to the media scanner. Its only input
 * is the verified file of the work folder.
 */
public class MediaStoreSaverSourceTest {

    /** Gradle runs unit tests from the module directory. */
    private static final Path SAVER =
        Paths.get("src/main/java/ca/erplibre/home/nfctransfer/MediaStoreSaver.java");

    private static String source() throws IOException {
        assertTrue(SAVER.toAbsolutePath().toString(), Files.isRegularFile(SAVER));
        return new String(Files.readAllBytes(SAVER), StandardCharsets.UTF_8);
    }

    /** The body, braces included, of the first method whose header contains {@code header}. */
    private static String body(String src, String header) {
        int at = src.indexOf(header);
        assertTrue(header, at >= 0);
        int open = src.indexOf('{', at);
        int depth = 0;
        for (int i = open; i < src.length(); i++) {
            char c = src.charAt(i);
            if (c == '{') depth++;
            if (c == '}' && --depth == 0) return src.substring(open, i + 1);
        }
        throw new AssertionError("unbalanced " + header);
    }

    private static int count(String src, String needle) {
        int n = 0;
        for (int at = src.indexOf(needle); at >= 0; at = src.indexOf(needle, at + 1)) n++;
        return n;
    }

    @Test
    public void pending_then_published() throws Exception {
        String scoped = body(source(), "private Saved saveScoped(");
        int pending = scoped.indexOf("IS_PENDING, 1");
        int copy = scoped.indexOf("copy(plain, ");
        int published = scoped.indexOf("IS_PENDING, 0");
        assertTrue(scoped, pending >= 0 && copy >= 0 && published >= 0);
        assertTrue("pending before the copy", pending < copy);
        assertTrue("published after the copy", copy < published);
        assertTrue("the row is inserted pending", scoped.indexOf(".insert(") > pending);
        assertTrue("the row is inserted before the copy", scoped.indexOf(".insert(") < copy);
        assertTrue("published by an update", scoped.indexOf(".update(", published) > published);
    }

    @Test
    public void deletes_its_row_on_failure() throws Exception {
        String scoped = body(source(), "private Saved saveScoped(");
        int copy = scoped.indexOf("copy(plain, ");
        int handler = scoped.indexOf("} catch (", copy);
        assertTrue(scoped, copy > scoped.indexOf(".insert(") && handler > copy);
        String failure = scoped.substring(handler);
        assertTrue(failure, failure.contains(".delete(uri"));
        assertTrue(failure, failure.contains("new SaveException(\"save_failed\")"));
        assertTrue("a runtime fault is caught too", failure.contains("RuntimeException"));
    }

    @Test
    public void scoped_collection_per_family() throws Exception {
        String scoped = body(source(), "private Saved saveScoped(");
        assertTrue(scoped, scoped.contains("MediaStore.Images.Media.getContentUri(VOLUME)"));
        assertTrue(scoped, scoped.contains("MediaStore.Audio.Media.getContentUri(VOLUME)"));
        assertTrue(source(), source().contains("VOLUME = \"external_primary\""));
        assertTrue(scoped, scoped.contains("ReceivedPlace.relativePath(type.family)"));
        assertTrue(scoped, scoped.contains("MediaStore.Audio.Media.IS_MUSIC, 1"));
    }

    @Test
    public void legacy_needs_the_grant() throws Exception {
        String src = source();
        assertFalse("the saver never asks", src.contains("requestPermission"));
        assertEquals(1, count(src, "getExternalStoragePublicDirectory("));
        String legacy = body(src, "private Saved saveLegacy(");
        int grant = legacy.indexOf("legacyWriteGranted.getAsBoolean()");
        int denied = legacy.indexOf("throw new SaveException(\"storage_denied\")");
        int dir = legacy.indexOf("getExternalStoragePublicDirectory(");
        assertTrue(legacy, grant >= 0 && denied > grant && dir > denied);
        assertTrue(legacy, legacy.contains("ReceivedPlace.legacyDir(type.family)"));
        assertTrue(legacy, legacy.contains("ReceivedPlace.freeName("));
    }

    @Test
    public void scans_legacy_files() throws Exception {
        String legacy = body(source(), "private Saved saveLegacy(");
        int copy = legacy.indexOf("copy(plain, ");
        int row = legacy.indexOf("legacyRow(target, type)");
        int scan = legacy.indexOf("MediaScannerConnection.scanFile(");
        assertTrue(legacy, copy >= 0 && row > copy && scan > row);
    }

    /** Below 29 the saved file has a content URI at once, which « Ouvrir » and the history use. */
    @Test
    public void legacy_row_gives_the_uri() throws Exception {
        String src = source();
        String legacy = body(src, "private Saved saveLegacy(");
        assertTrue(legacy, legacy.contains("new Saved(uri == null ? null : uri.toString(), target.getName(), type.mime)"));
        assertFalse(legacy, legacy.contains("new Saved(null, "));
        String row = body(src, "private Uri legacyRow(");
        assertTrue(row, row.contains("MediaStore.MediaColumns.DATA, target.getAbsolutePath()"));
        assertTrue(row, row.contains("MediaStore.Images.Media.EXTERNAL_CONTENT_URI"));
        assertTrue(row, row.contains("MediaStore.Audio.Media.EXTERNAL_CONTENT_URI"));
        assertTrue(row, row.contains("MediaStore.Audio.Media.IS_MUSIC, 1"));
        // A provider that refuses the row leaves the file saved, with no URI.
        assertTrue(row, row.contains("catch (RuntimeException e)"));
        assertTrue(row, row.contains("return null;"));
    }

    @Test
    public void reads_only_the_cache_file() throws Exception {
        String src = source();
        assertEquals(1, count(src, "new FileInputStream("));
        assertEquals(1, count(src, "new FileInputStream(plain)"));
        assertFalse("nothing read back through the resolver", src.contains("openInputStream("));
        assertTrue(src, body(src, "private static void copy(").contains("new FileInputStream(plain)"));
    }
}
