package ca.erplibre.home.media;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Source check on MediaLibraryPlugin, whose picker and grant calls need a
 * Capacitor bridge and a device to run. The picker asks a read + write
 * persistable grant over a local tree; the answer takes read + write, then
 * read only, else rejects not_persisted; a release gives both modes back.
 * A scan maps a root's failures to their codes, lists children without the
 * API 26 query overload and refuses a listing still loading; a cover is
 * written only under the app's folder, through a part file renamed into
 * place, laid on white and turned upright; progress events are throttled;
 * a call that comes once the readers threads are stopped is rejected.
 * The phone source asks its permissions per Android version, scans only
 * with one granted, and queries MediaStore without the API 26 overload,
 * reading RELATIVE_PATH only from Android 10, the granted collections only.
 * Every URI the plugin opens for the WebView passes MediaUris first: the
 * tree a scan walks, each URI readTags reads, the cover image and tracks
 * makeCover decodes; the openers are those three paths and no other.
 * Every plugin method has its bridge function, and the plugin is registered.
 */
public class MediaLibraryPluginSourceTest {

    /** Gradle runs unit tests from the module directory. */
    private static final Path PLUGIN =
        Paths.get("src/main/java/ca/erplibre/home/media/MediaLibraryPlugin.java");

    private static final Path CHILDREN =
        Paths.get("src/main/java/ca/erplibre/home/media/DocumentsChildren.java");

    private static final Path QUERY =
        Paths.get("src/main/java/ca/erplibre/home/media/MediaStoreQuery.java");

    private static final Path ACTIVITY =
        Paths.get("src/main/java/ca/erplibre/home/MainActivity.java");

    /** The TS bridge, from the module directory. */
    private static final Path BRIDGE = Paths.get("../../src/plugins/mediaLibraryPlugin.ts");

    private static int count(String src, String needle) {
        int n = 0;
        for (int at = src.indexOf(needle); at >= 0; at = src.indexOf(needle, at + 1)) n++;
        return n;
    }

    private static String read(Path path) throws IOException {
        return new String(Files.readAllBytes(path), StandardCharsets.UTF_8);
    }

    /** From {@code signature} up to the first line closing a member body. */
    private static String body(Path path, String signature) throws IOException {
        String src = read(path);
        int at = src.indexOf(signature);
        assertTrue(signature + " exists", at >= 0);
        return src.substring(at, src.indexOf("\n    }", at));
    }

    @Test
    public void pick_root_opens_the_tree_picker_with_the_grant_flags() throws IOException {
        String pick = body(PLUGIN, "public void pickRoot(PluginCall call)");
        assertTrue(pick.contains("ACTION_OPEN_DOCUMENT_TREE"));
        assertTrue(pick.contains("TreeGrant.ASK"));
    }

    @Test
    public void pick_root_offers_local_folders_only() throws IOException {
        String pick = body(PLUGIN, "public void pickRoot(PluginCall call)");
        assertTrue(pick.contains("Intent.EXTRA_LOCAL_ONLY, true"));
    }

    @Test
    public void picked_root_takes_read_and_write_then_read_only() throws IOException {
        String picked = body(PLUGIN, "private void rootPicked(PluginCall call, ActivityResult result)");
        assertTrue(picked.contains("takePersistableUriPermission"));
        assertTrue(picked.contains("TreeGrant.toTake("));
        assertTrue(picked.contains("Intent.FLAG_GRANT_READ_URI_PERMISSION"));
        assertTrue(picked.contains("\"not_persisted\""));
    }

    @Test
    public void release_root_gives_back_both_modes() throws IOException {
        String release = body(PLUGIN, "public void releaseRoot(PluginCall call)");
        assertTrue(release.contains("releasePersistableUriPermission"));
        assertTrue(release.contains("TreeGrant.RELEASE"));
    }

    @Test
    public void every_plugin_method_is_in_the_bridge() throws IOException {
        String bridge = read(BRIDGE);
        Matcher m = Pattern.compile("@PluginMethod\\s+public void (\\w+)\\(").matcher(read(PLUGIN));
        boolean any = false;
        while (m.find()) {
            any = true;
            assertTrue(m.group(1) + " is in the bridge", bridge.contains(m.group(1) + "("));
        }
        assertTrue("the plugin declares methods", any);
    }

    @Test
    public void plugin_is_registered() throws IOException {
        assertTrue(read(ACTIVITY).contains("registerPlugin(MediaLibraryPlugin.class);"));
    }

    @Test
    public void scan_maps_the_root_failures() throws IOException {
        String scan = body(PLUGIN, "public void scan(PluginCall call)");
        assertTrue(scan.contains("\"busy\""));
        assertTrue(scan.contains("\"invalid_arguments\""));
        String src = read(PLUGIN);
        assertTrue(src.contains("\"denied\""));
        assertTrue(src.contains("\"gone\""));
        assertTrue(src.contains("\"cancelled\""));
    }

    @Test
    public void scan_never_queries_with_a_bundle() throws IOException {
        assertFalse(read(CHILDREN).contains("Bundle"));
    }

    @Test
    public void a_loading_listing_is_not_complete() throws IOException {
        String src = read(CHILDREN);
        assertTrue(src.contains("DocumentsContract.EXTRA_LOADING"));
        assertTrue(src.contains("throw new IOException("));
    }

    @Test
    public void covers_go_through_copy_target() throws IOException {
        String cover = body(PLUGIN, "public void makeCover(PluginCall call)");
        assertTrue(cover.contains("MediaCovers.isAlbumId("));
        assertTrue(cover.contains("NoteFilePaths.copyTarget("));
    }

    @Test
    public void covers_are_renamed_into_place() throws IOException {
        String write = body(PLUGIN, "private static void writeJpeg(Bitmap bitmap, File target)");
        assertTrue(write.contains("MediaCovers.PART"));
        assertTrue(write.contains("part.renameTo(target)"));
        assertTrue("transparency is laid on white", write.contains("hasAlpha()"));
        assertTrue(write.contains("Color.WHITE"));
    }

    @Test
    public void covers_turn_upright() throws IOException {
        assertTrue(read(PLUGIN).contains("ExifInterface.TAG_ORIENTATION"));
        assertTrue(body(PLUGIN, "private Bitmap imageScaled(Uri uri)").contains("upright("));
        assertTrue(body(PLUGIN, "private static Bitmap bytesScaled(byte[] picture)").contains("upright("));
    }

    @Test
    public void readers_calls_reject_once_stopped() throws IOException {
        String src = read(PLUGIN);
        assertTrue("readers.execute only in onReaders",
            src.indexOf("readers.execute(") == src.lastIndexOf("readers.execute("));
        assertTrue(body(PLUGIN, "private void onReaders(PluginCall call, Runnable work)")
            .contains("RejectedExecutionException"));
        assertTrue(body(PLUGIN, "public void readTags(PluginCall call)").contains("onReaders(call,"));
        assertTrue(body(PLUGIN, "public void makeCover(PluginCall call)").contains("onReaders(call,"));
        assertTrue(body(PLUGIN, "public void deleteCovers(PluginCall call)").contains("onReaders(call,"));
    }

    @Test
    public void the_uri_openers_are_known() throws IOException {
        String src = read(PLUGIN);
        assertTrue("setDataSource in tagsOf and embeddedPicture only", count(src, "setDataSource(") == 2);
        assertTrue(body(PLUGIN, "private JSObject tagsOf(").contains("setDataSource("));
        assertTrue(body(PLUGIN, "private byte[] embeddedPicture(Uri track)").contains("setDataSource("));
        assertTrue("openInputStream in open only", count(src, "openInputStream(") == 1);
        assertTrue(body(PLUGIN, "private InputStream open(Uri uri)").contains("openInputStream("));
        assertTrue("one tree walk", count(src, "new DocumentsChildren(") == 1);
        assertTrue(body(PLUGIN, "private void runScan(").contains("new DocumentsChildren("));
        assertTrue("embeddedPicture and imageScaled from coverBitmap only",
            count(src, "embeddedPicture(") == 2 && count(src, "imageScaled(") == 2);
        assertTrue(body(PLUGIN, "private Bitmap coverBitmap(").contains("embeddedPicture("));
        assertTrue(body(PLUGIN, "private Bitmap coverBitmap(").contains("imageScaled("));
        assertTrue("coverBitmap from writeCover only", count(src, "coverBitmap(") == 2);
        assertTrue("writeCover from makeCover only", count(src, "writeCover(") == 2);
        assertTrue(body(PLUGIN, "public void makeCover(PluginCall call)").contains("writeCover("));
        assertTrue("runScan from scan only", count(src, "runScan(") == 2);
        assertTrue("tagsOf from readTags only", count(src, "tagsOf(") == 2);
    }

    @Test
    public void scan_walks_only_a_held_tree() throws IOException {
        String scan = body(PLUGIN, "public void scan(PluginCall call)");
        int guard = scan.indexOf("!allowed().tree(uri)");
        assertTrue(guard >= 0);
        assertTrue(scan.indexOf("MediaUris.NOT_ALLOWED", guard) > guard);
        assertTrue(guard < scan.indexOf("runScan("));
    }

    @Test
    public void read_tags_reads_only_allowed_uris() throws IOException {
        assertTrue(body(PLUGIN, "public void readTags(PluginCall call)").contains("allowed()"));
        String tags = body(PLUGIN, "private JSObject tagsOf(");
        int guard = tags.indexOf("!allowed.item(uri)");
        assertTrue(guard >= 0);
        assertTrue(tags.contains("tags.put(\"error\", MediaUris.NOT_ALLOWED)"));
        assertTrue(guard < tags.indexOf("setDataSource("));
    }

    @Test
    public void make_cover_decodes_only_allowed_uris() throws IOException {
        String cover = body(PLUGIN, "public void makeCover(PluginCall call)");
        int image = cover.indexOf("!allowed.item(coverUri)");
        int tracks = cover.indexOf("!allowed.item(track)");
        int reject = cover.indexOf("call.reject(MediaUris.NOT_ALLOWED");
        assertTrue(image >= 0 && tracks >= 0 && reject > tracks);
        assertTrue(reject < cover.indexOf("onReaders(call,"));
    }

    @Test
    public void allowed_reads_the_held_trees_and_the_granted_kinds() throws IOException {
        String allowed = body(PLUGIN, "private MediaUris.Allowed allowed()");
        assertTrue(allowed.contains("getPersistedUriPermissions()"));
        assertTrue(allowed.contains("isReadPermission()"));
        assertTrue(allowed.contains("getPackageName()"));
        assertTrue(allowed.contains("MediaStore.Audio.Media.EXTERNAL_CONTENT_URI"));
        assertTrue(allowed.contains("MediaStore.Video.Media.EXTERNAL_CONTENT_URI"));
        assertTrue(allowed.contains("MediaAccess.audioAlias(Build.VERSION.SDK_INT)) == PermissionState.GRANTED"));
        assertTrue(allowed.contains("MediaAccess.videoAlias(Build.VERSION.SDK_INT)) == PermissionState.GRANTED"));
    }

    @Test
    public void progress_is_throttled() throws IOException {
        assertTrue(read(PLUGIN).contains("PROGRESS_EVERY_MS = 250"));
    }

    @Test
    public void media_access_follows_the_android_version() throws IOException {
        String src = read(PLUGIN);
        assertTrue(src.contains("MediaAccess.audioAlias(Build.VERSION.SDK_INT)"));
        assertTrue(src.contains("MediaAccess.videoAlias(Build.VERSION.SDK_INT)"));
        assertTrue(src.contains("requestPermissionForAliases(MediaAccess.aliasesFor("));
        assertTrue(src.contains("Manifest.permission.READ_MEDIA_AUDIO"));
        assertTrue(src.contains("Manifest.permission.READ_MEDIA_VIDEO"));
        assertTrue(src.contains("Manifest.permission.READ_EXTERNAL_STORAGE"));
        assertTrue(src.contains("@PermissionCallback"));
    }

    @Test
    public void mediastore_scan_needs_access() throws IOException {
        String scan = body(PLUGIN, "public void scan(PluginCall call)");
        assertTrue(scan.contains("\"mediastore\""));
        assertTrue(scan.contains("getPermissionState("));
        assertTrue(read(PLUGIN).contains("MediaStoreQuery.rows(resolver(), Build.VERSION.SDK_INT,"));
    }

    @Test
    public void query_never_uses_a_bundle() throws IOException {
        String query = read(QUERY);
        assertFalse(query.contains("Bundle"));
        assertTrue(query.contains("sdk >= 29"));
    }

    @Test
    public void mediastore_queries_the_granted_collections() throws IOException {
        String query = read(QUERY);
        assertTrue(query.contains("boolean audio, boolean video"));
        assertTrue(query.contains("if (audio)"));
        assertTrue(query.contains("if (video)"));
    }

    @Test
    public void mediastore_read_stops_at_the_cancel_flag() throws IOException {
        String read = body(QUERY, "private static void read(");
        String loop = read.substring(read.indexOf("while (c.moveToNext())"));
        assertTrue(loop.contains("if (cancelled.get()) throw new CancellationException();"));
        assertTrue(read(QUERY).replaceAll("\\s+", " ")
            .contains("boolean audio, boolean video, AtomicBoolean cancelled)"));
        String phone = body(PLUGIN, "private void runPhoneScan(").replaceAll("\\s+", " ");
        assertTrue(phone.contains("SDK_INT, audio, video, cancelled);"));
        assertTrue(phone.contains("catch (CancellationException e)"));
    }

    @Test
    public void mediastore_scan_answers_the_kinds_it_read() throws IOException {
        String phone = body(PLUGIN, "private void runPhoneScan(");
        assertTrue(phone.contains("kinds.put(\"audio\", audio);"));
        assertTrue(phone.contains("kinds.put(\"video\", video);"));
        assertTrue(phone.contains("answer.put(\"kinds\", kinds);"));
    }
}
