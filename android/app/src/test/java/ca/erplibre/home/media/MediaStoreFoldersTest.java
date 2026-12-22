package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * MediaStoreFolders: a MediaStore row's folder from RELATIVE_PATH and
 * VOLUME_NAME (Android 10 and later) or from DATA (earlier), and the
 * rows grouped into the folders of a scan, with the rules of a tree walk.
 */
public class MediaStoreFoldersTest {

    private static final String PRIMARY = "/storage/emulated/0";

    private static MediaStoreFolders.Row row(long id, String relativePath, String name, String mime) {
        return new MediaStoreFolders.Row(id, "content://media/external/audio/media/" + id, name, mime,
            100L + id, 1_000L * id, relativePath, "external_primary", null,
            60_000L + id, "Title " + id, "Example Artist", "Disc 2");
    }

    @Test
    public void relative_path_on_the_primary_volume() {
        assertEquals("Music/Album", MediaStoreFolders.relPath("Music/Album/", "external_primary", null, null));
        assertEquals("Download", MediaStoreFolders.relPath("Download/", "external_primary", null, null));
        assertEquals("", MediaStoreFolders.relPath("", "external_primary", null, null));
    }

    @Test
    public void relative_path_on_another_volume_starts_with_the_volume() {
        assertEquals("1234-5678/Music", MediaStoreFolders.relPath("Music/", "1234-5678", null, null));
    }

    @Test
    public void data_path_below_android_10() {
        assertEquals("Music/A",
            MediaStoreFolders.relPath(null, null, "/storage/emulated/0/Music/A/x.mp3", PRIMARY));
        assertEquals("", MediaStoreFolders.relPath(null, null, "/storage/emulated/0/x.mp3", PRIMARY));
        assertEquals("storage/1234-5678/Music",
            MediaStoreFolders.relPath(null, null, "/storage/1234-5678/Music/x.mp3", PRIMARY));
    }

    @Test
    public void no_path_at_all_is_null() {
        assertNull(MediaStoreFolders.relPath(null, null, null, PRIMARY));
    }

    @Test
    public void rows_group_into_folders_in_natural_order_files_in_file_order() {
        List<MediaStoreFolders.Row> rows = new ArrayList<>(Arrays.asList(
            row(1, "Download/", "2 b.mp3", "audio/mpeg"),
            row(2, "Download/", "10 a.mp3", "audio/mpeg"),
            row(3, "Music/.thumbs/", "x.mp3", "audio/mpeg"),
            row(4, "Movies/", "v.mp4", "video/mp4"),
            row(5, "Download/", "list.m3u", "audio/x-mpegurl")));
        List<TreeWalk.Folder> folders = MediaStoreFolders.group(rows, PRIMARY);
        assertEquals(2, folders.size());
        assertEquals("Download", folders.get(0).relPath);
        assertEquals("Download", folders.get(0).name);
        assertEquals("Movies", folders.get(1).relPath);
        assertNull(folders.get(0).coverUri);
        assertNull(folders.get(0).coverModified);

        List<TreeWalk.File> files = folders.get(0).files;
        assertEquals(2, files.size());
        assertEquals("2 b.mp3", files.get(0).name);
        assertEquals("10 a.mp3", files.get(1).name);
        TreeWalk.File first = files.get(0);
        assertTrue(first.tagged);
        assertEquals("Title 1", first.title);
        assertEquals(Long.valueOf(60_001L), first.durationMs);
        assertEquals("Example Artist", first.artist);
        assertEquals("Disc 2", first.album);
        assertEquals("audio", first.kind);
        assertEquals("content://media/external/audio/media/1", first.uri);
        assertEquals(Long.valueOf(101L), first.size);
        assertEquals(Long.valueOf(1_000L), first.lastModified);
        assertEquals("video", folders.get(1).files.get(0).kind);
    }

    @Test
    public void a_name_listed_twice_in_a_folder_keeps_its_first_row() {
        List<TreeWalk.Folder> folders = MediaStoreFolders.group(Arrays.asList(
            row(7, "Music/", "a.mp3", "audio/mpeg"),
            row(8, "Music/", "a.mp3", "audio/mpeg")), PRIMARY);
        assertEquals(1, folders.get(0).files.size());
        assertEquals("content://media/external/audio/media/7", folders.get(0).files.get(0).uri);
    }

    @Test
    public void the_storage_root_is_the_album_of_relative_path_empty() {
        List<TreeWalk.Folder> folders = MediaStoreFolders.group(Arrays.asList(
            row(1, "", "a.mp3", "audio/mpeg")), PRIMARY);
        assertEquals("", folders.get(0).relPath);
        assertEquals("", folders.get(0).name);
    }

    @Test
    public void unknown_tags_read_null() {
        MediaStoreFolders.Row unknown = new MediaStoreFolders.Row(9, "content://media/external/audio/media/9",
            "a.mp3", "audio/mpeg", null, null, "Music/", "external_primary", null,
            null, "  ", "<unknown>", "Disc\u0000 2");
        TreeWalk.File f = MediaStoreFolders.group(Arrays.asList(unknown), PRIMARY).get(0).files.get(0);
        assertTrue(f.tagged);
        assertNull(f.title);
        assertNull(f.artist);
        assertEquals("Disc 2", f.album);
        assertNull(f.durationMs);
        assertNull(f.size);
    }

    @Test
    public void a_walked_file_is_not_tagged() {
        TreeWalk.File f = new TreeWalk.File("a.mp3", "doc:a", "audio", "audio/mpeg", 1L, 2L);
        assertFalse(f.tagged);
        assertNull(f.title);
    }
}
