package ca.erplibre.home.media;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import ca.erplibre.home.nfctransfer.ReceivedPlace;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;

/**
 * The « Reçus » source of the media library: the songs the NFC transfer
 * saved under Music/ERPLibre/Reçus/. Its rows are the audio collection's,
 * selected by RELATIVE_PATH from Android 10 and by DATA below; its scan
 * needs no media permission from Android 10 (the app's own MediaStore
 * rows) and, below, the read or write storage grant; the same grants open
 * its tracks for tags and covers. The player lists an
 * album of that source the same way, and accepts it in an AlbumRef only
 * with its own root URI; the native mirror keeps that root, so a media
 * tag read with the app closed finds a received album.
 */
public class MediaStoreReceivedTest {

    /** The package the app queries as; any package name shows the same selection. */
    private static final String OWN = "ca.erplibre.home";

    private static final Path PLUGIN =
        Paths.get("src/main/java/ca/erplibre/home/media/MediaLibraryPlugin.java");

    private static final Path QUERY =
        Paths.get("src/main/java/ca/erplibre/home/media/MediaStoreQuery.java");

    private static final Path LOADER =
        Paths.get("src/main/java/ca/erplibre/home/media/AlbumLoader.java");

    /** The TS bridge, from the module directory. */
    private static final Path BRIDGE = Paths.get("../../src/plugins/mediaLibraryPlugin.ts");

    private static String read(Path path) throws IOException {
        return new String(Files.readAllBytes(path), StandardCharsets.UTF_8);
    }

    /** From {@code signature} up to the first line closing a member body, whitespace runs as one space. */
    private static String body(Path path, String signature) throws IOException {
        String src = read(path);
        int at = src.indexOf(signature);
        assertTrue(signature + " exists", at >= 0);
        return src.substring(at, src.indexOf("\n    }", at)).replaceAll("\\s+", " ");
    }

    private static JSONObject received() throws JSONException {
        return new JSONObject()
            .put("albumId", "8edcf75868ca6a4a2b45d4ea")
            .put("albumName", "Reçus")
            .put("rootId", "received")
            .put("rootKind", "received")
            .put("rootUri", "mediastore:received")
            .put("relPath", "Music/ERPLibre/Reçus");
    }

    private static void refused(JSONObject o) {
        try {
            AlbumRef.parse(o);
            fail("refused: " + o);
        } catch (IllegalArgumentException e) {
            assertEquals("invalid_arguments", e.getMessage());
        }
    }

    @Test
    public void selection_from_android_10_names_the_received_music_folder_and_this_app_as_owner() {
        // Any app may insert an audio row under that folder: only the rows this app owns are its receptions.
        for (int sdk : new int[] {29, 33, 36}) {
            assertArrayEquals(new String[] {"relative_path = ? AND owner_package_name = ?",
                ReceivedPlace.RELATIVE_MUSIC, OWN}, MediaStoreQuery.receivedSelection(sdk, OWN));
        }
        assertEquals("Music/ERPLibre/Reçus/", ReceivedPlace.RELATIVE_MUSIC);
    }

    @Test
    public void selection_below_android_10_matches_the_folder_in_data() {
        for (int sdk : new int[] {24, 28}) {
            assertArrayEquals(new String[] {"_data LIKE ?", "%/Music/ERPLibre/Reçus/%"},
                MediaStoreQuery.receivedSelection(sdk, OWN));
        }
        assertEquals("%/" + ReceivedPlace.legacyDir("audio") + "/%",
            MediaStoreQuery.receivedSelection(28, OWN)[1]);
    }

    @Test
    public void received_scan_needs_no_media_permission_from_android_10() {
        assertTrue(MediaAccess.receivedReadable(29, false, false));
        assertTrue(MediaAccess.receivedReadable(33, false, false));
        assertTrue(MediaAccess.receivedReadable(36, false, false));
    }

    @Test
    public void received_scan_below_android_10_needs_the_storage_grant() {
        assertFalse(MediaAccess.receivedReadable(28, false, false));
        assertFalse(MediaAccess.receivedReadable(24, false, false));
        assertTrue(MediaAccess.receivedReadable(28, true, false));
        assertTrue(MediaAccess.receivedReadable(28, false, true));
    }

    @Test
    public void received_tracks_open_for_tags_and_covers_without_media_permission() {
        // A track of the « Reçus » source, as its scan answers it and planIndex hands it to makeCover.
        String track = "content://media/external/audio/media/41";
        for (int sdk : new int[] {29, 33, 36}) {
            assertTrue(MediaAccess.audioItemsOpen(sdk, false, false, false));
            MediaUris.Allowed allowed = new MediaUris.Allowed(new ArrayList<>(), "ca.example.app",
                "content://media/external/audio/media", MediaAccess.audioItemsOpen(sdk, false, false, false),
                "content://media/external/video/media", false);
            assertTrue(allowed.item(track));
            assertFalse(allowed.item("content://media/external/video/media/41"));
        }
        assertFalse(MediaAccess.audioItemsOpen(28, false, false, false));
        assertTrue(MediaAccess.audioItemsOpen(28, false, false, true));
        assertTrue(MediaAccess.audioItemsOpen(28, false, true, false));
        assertTrue(MediaAccess.audioItemsOpen(24, true, false, false));
    }

    @Test
    public void tags_and_covers_use_the_guard_that_opens_received_tracks() throws IOException {
        String allowed = body(PLUGIN, "private MediaUris.Allowed allowed()");
        assertTrue(allowed.contains("MediaAccess.audioItemsOpen(Build.VERSION.SDK_INT,"));
        assertTrue(allowed.contains("getPermissionState(MediaAccess.STORAGE) == PermissionState.GRANTED, writeGranted()"));
        assertTrue(body(PLUGIN, "public void makeCover(PluginCall call)").contains("MediaUris.Allowed allowed = allowed();"));
        assertTrue(body(PLUGIN, "public void readTags(PluginCall call)").contains("MediaUris.Allowed allowed = allowed();"));
        assertTrue(body(PLUGIN, "private boolean writeGranted()").contains("Manifest.permission.WRITE_EXTERNAL_STORAGE"));
    }

    @Test
    public void received_rows_read_the_audio_collection_only() throws IOException {
        String rows = body(QUERY, "static List<MediaStoreFolders.Row> receivedRows(");
        assertTrue(rows.contains("ContentResolver r, int sdk, String ownPackage, AtomicBoolean cancelled"));
        assertTrue(rows.contains("receivedSelection(sdk, ownPackage)"));
        assertTrue(rows.contains("MediaStore.Audio.Media.EXTERNAL_CONTENT_URI"));
        assertFalse(rows.contains("Video"));
    }

    @Test
    public void scan_accepts_received_without_media_permissions() throws IOException {
        String scan = body(PLUGIN, "public void scan(PluginCall call)");
        assertTrue(scan.contains("\"received\".equals(source)"));
        assertTrue(scan.contains("MediaAccess.receivedReadable(Build.VERSION.SDK_INT,"));
        assertTrue(scan.contains("writeGranted()"));
        // A received scan never reaches the tree guard, which would refuse its missing uri.
        assertTrue(scan.contains("if (!phone && !received && !allowed().tree(uri))"));
        String run = body(PLUGIN, "private void runPhoneScan(");
        String compact = run.replaceAll("\\s+", " ");
        assertTrue(compact, compact.contains(
            "MediaStoreQuery.receivedRows(resolver(), Build.VERSION.SDK_INT, getContext().getPackageName(), cancelled)"));
    }

    @Test
    public void bridge_declares_the_received_source() throws IOException {
        assertTrue(read(BRIDGE).contains("{ scanId: string; source: \"received\" }"));
    }

    @Test
    public void album_ref_accepts_the_received_source_with_its_own_uri() throws JSONException {
        AlbumRef a = AlbumRef.parse(received());
        assertEquals("received", a.rootKind);
        assertEquals("mediastore:received", a.rootUri);
        assertEquals("Music/ERPLibre/Reçus", a.relPath);
        refused(received().put("rootUri", "mediastore:external"));
        refused(received().put("rootUri", "content://media/external"));
        refused(received().put("rootKind", "mediastore"));
    }

    @Test
    public void native_mirror_keeps_the_received_root_and_its_albums() throws JSONException {
        assertTrue(AlbumRef.validRoot("received", "received", "mediastore:received"));
        assertFalse(AlbumRef.validRoot("received", "received", "mediastore:external"));
        assertFalse(AlbumRef.validRoot("received", "mediastore", "mediastore:received"));
        LibraryMirror mirror = new LibraryMirror(new LibraryMirrorTest.Memory());
        mirror.write(
            new JSONArray().put(LibraryMirrorTest.root("received", "received", "mediastore:received", "Reçus")),
            new JSONArray().put(LibraryMirrorTest.album(
                "8edcf75868ca6a4a2b45d4ea", "received", "Music/ERPLibre/Reçus", "Reçus")),
            1L);
        assertEquals(1, mirror.roots().size());
        assertEquals(1, mirror.albums().size());
        AlbumRef ref = mirror.albums().get(0).ref();
        assertEquals(AlbumRef.RECEIVED, ref.rootKind);
        assertEquals(AlbumRef.RECEIVED_URI, ref.rootUri);
    }

    @Test
    public void player_lists_a_received_album_from_the_received_rows() throws IOException {
        String load = body(LOADER, "static List<AlbumQueue.Item> load(");
        assertTrue(load.contains("AlbumRef.RECEIVED.equals(a.rootKind)"));
        assertTrue(load.contains("MediaStoreQuery.receivedRows(resolver, sdk, c.getPackageName(),"));
        assertTrue(load.contains("AlbumQueue.requireAllowed(items,"));
        assertTrue(load.contains("if (!receivedReadable(c, sdk)) throw new SecurityException(\"denied\");"));
        String reachable = body(LOADER, "static boolean reachable(");
        assertTrue(reachable.contains("if (AlbumRef.RECEIVED.equals(a.rootKind)) return receivedReadable(c, sdk);"));
        String readable = body(LOADER, "private static boolean receivedReadable(");
        assertTrue(readable.contains("MediaAccess.receivedReadable(sdk,"));
        assertTrue(readable.contains("Manifest.permission.WRITE_EXTERNAL_STORAGE"));
    }
}
