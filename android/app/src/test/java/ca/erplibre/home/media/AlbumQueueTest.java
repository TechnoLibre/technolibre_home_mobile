package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/**
 * The native queue holds the files the album page shows, in the order it
 * shows them: the scan's filters and NaturalOrder.compareFiles, over a
 * folder's listing or a MediaStore folder alike. A song played alone
 * keeps only its own file.
 */
public class AlbumQueueTest {

    private static final String DIR = "vnd.android.document/directory";
    private static final TreeWalk.Uris URIS = docId -> "doc:" + docId;

    /** The fixture the TS tests read, from the module directory. */
    private static final String FIXTURE = "../../src/__tests__/fixtures/mediaNaturalOrder.json";

    private static TreeWalk.Child file(String name, String mime) {
        return new TreeWalk.Child("id-" + name, name, mime, 1L, 1L, false);
    }

    private static List<String> names(List<AlbumQueue.Item> items) {
        List<String> out = new ArrayList<>();
        for (AlbumQueue.Item i : items) out.add(i.fileName);
        return out;
    }

    private static List<AlbumQueue.Item> twoFlacs() {
        return AlbumQueue.fromChildren(Arrays.asList(file("2 b.flac", "audio/flac"), file("10 a.flac", null)), URIS);
    }

    @Test
    public void files_follow_the_shared_fixture_order() throws IOException, JSONException {
        String json = new String(Files.readAllBytes(Paths.get(FIXTURE)), StandardCharsets.UTF_8);
        JSONArray array = new JSONObject(json).getJSONArray("files");
        List<String> files = new ArrayList<>();
        for (int i = 0; i < array.length(); i++) files.add(array.getString(i));
        List<TreeWalk.Child> children = new ArrayList<>();
        for (String name : files) children.add(file(name, null));
        Collections.reverse(children);
        assertEquals(files, names(AlbumQueue.fromChildren(children, URIS)));
    }

    @Test
    public void leaves_out_what_the_scan_leaves_out() {
        List<TreeWalk.Child> children = Arrays.asList(
            file("2 b.flac", "audio/flac"),
            file("10 a.flac", null),
            file(".hidden.mp3", "audio/mpeg"),
            file("list.m3u", "audio/x-mpegurl"),
            file("cover.jpg", "image/jpeg"),
            file("notes.txt", "text/plain"),
            new TreeWalk.Child("id-Sub", "Sub", DIR, null, null, true),
            file("v.mp4", "video/mp4"));
        List<AlbumQueue.Item> items = AlbumQueue.fromChildren(children, URIS);
        assertEquals(Arrays.asList("2 b.flac", "10 a.flac", "v.mp4"), names(items));
        List<String> kinds = new ArrayList<>();
        for (AlbumQueue.Item i : items) kinds.add(i.kind);
        assertEquals(Arrays.asList("audio", "audio", "video"), kinds);
        assertEquals("doc:id-2 b.flac", items.get(0).uri);
        assertEquals("audio/flac", items.get(0).mime);
    }

    @Test
    public void a_name_listed_twice_keeps_its_first_entry() {
        List<TreeWalk.Child> children = Arrays.asList(
            new TreeWalk.Child("first", "a.mp3", "audio/x-mpegurl", 1L, 1L, false),
            new TreeWalk.Child("second", "a.mp3", "audio/mpeg", 1L, 1L, false),
            new TreeWalk.Child("b1", "b.mp3", "audio/mpeg", 1L, 1L, false),
            new TreeWalk.Child("b2", "b.mp3", "audio/mpeg", 1L, 1L, false),
            new TreeWalk.Child(null, "c.mp3", "audio/mpeg", 1L, 1L, false),
            new TreeWalk.Child("noname", null, "audio/mpeg", 1L, 1L, false));
        List<AlbumQueue.Item> items = AlbumQueue.fromChildren(children, URIS);
        assertEquals(Collections.singletonList("b.mp3"), names(items));
        assertEquals("doc:b1", items.get(0).uri);
    }

    @Test
    public void from_a_mediastore_folder_in_file_order() {
        List<TreeWalk.File> files = Arrays.asList(
            new TreeWalk.File("10 a.mp3", "content://media/external/audio/media/10", "audio", "audio/mpeg", 1L, 1L),
            new TreeWalk.File("2 b.mp3", "content://media/external/audio/media/2", "audio", "audio/mpeg", 1L, 1L));
        TreeWalk.Folder folder = new TreeWalk.Folder("Music/Disc 2", "Disc 2", files, null, null);
        List<AlbumQueue.Item> items = AlbumQueue.fromFolder(folder);
        assertEquals(Arrays.asList("2 b.mp3", "10 a.mp3"), names(items));
        assertEquals("content://media/external/audio/media/2", items.get(0).uri);
        assertEquals("audio", items.get(0).kind);
    }

    @Test
    public void start_of_a_known_file_keeps_its_position() {
        AlbumQueue.Start s = AlbumQueue.startOf(twoFlacs(), "10 a.flac", 61_000);
        assertEquals(1, s.index);
        assertEquals(61_000L, s.positionMs);
    }

    @Test
    public void start_of_a_missing_or_null_file_is_the_beginning() {
        AlbumQueue.Start gone = AlbumQueue.startOf(twoFlacs(), "gone.flac", 61_000);
        assertEquals(0, gone.index);
        assertEquals(0L, gone.positionMs);
        AlbumQueue.Start none = AlbumQueue.startOf(twoFlacs(), null, 61_000);
        assertEquals(0, none.index);
        assertEquals(0L, none.positionMs);
    }

    @Test
    public void start_of_a_missing_file_falls_back_at_zero() {
        AlbumQueue.Start back = AlbumQueue.startOf(twoFlacs(), "gone.flac", 61_000, "10 a.flac");
        assertEquals(1, back.index);
        assertEquals(0L, back.positionMs);
        AlbumQueue.Start kept = AlbumQueue.startOf(twoFlacs(), "2 b.flac", 61_000, "10 a.flac");
        assertEquals(0, kept.index);
        assertEquals(61_000L, kept.positionMs);
        AlbumQueue.Start neither = AlbumQueue.startOf(twoFlacs(), "gone.flac", 61_000, "also gone.flac");
        assertEquals(0, neither.index);
        assertEquals(0L, neither.positionMs);
    }

    @Test
    public void only_keeps_the_named_file_or_the_first() {
        List<AlbumQueue.Item> items = twoFlacs();
        assertEquals(Collections.singletonList("10 a.flac"), names(AlbumQueue.only(items, "10 a.flac")));
        assertEquals(Collections.singletonList("2 b.flac"), names(AlbumQueue.only(items, null)));
        assertTrue(AlbumQueue.only(items, "gone.flac").isEmpty());
        assertTrue(AlbumQueue.only(Collections.<AlbumQueue.Item>emptyList(), null).isEmpty());
    }

    @Test
    public void title_prefers_the_tag() {
        assertEquals("Deux", AlbumQueue.title("Deux", "2 - Deux").toString());
        assertEquals("2 - Deux", AlbumQueue.title(null, "2 - Deux").toString());
        assertEquals("x", AlbumQueue.title("  ", "x").toString());
        assertEquals("", AlbumQueue.title(null, null).toString());
        assertEquals("", AlbumQueue.title(" ", " ").toString());
    }

    @Test
    public void stem_drops_the_last_extension() {
        assertEquals("2 - Deux", AlbumQueue.stem("2 - Deux.flac"));
        assertEquals(".flac", AlbumQueue.stem(".flac"));
        assertEquals("a.b", AlbumQueue.stem("a.b.mp3"));
        assertEquals("noext", AlbumQueue.stem("noext"));
    }

    @Test
    public void every_item_passes_the_library_uri_guard() {
        List<AlbumQueue.Item> items = twoFlacs();
        AlbumQueue.requireAllowed(items, uri -> uri.startsWith("doc:"));
        try {
            AlbumQueue.requireAllowed(items, uri -> !uri.equals("doc:id-10 a.flac"));
            fail("refused");
        } catch (PlayerCommands.NotAllowed e) {
            assertEquals(MediaUris.NOT_ALLOWED, PlayerCommands.codeOf(e));
        }
    }
}
