package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.regex.Pattern;

/**
 * Source check on MediaPlaybackService and AlbumLoader, which need Media3's
 * session and a device to run. The player takes audio focus and pauses on
 * « headphones unplugged »; only trusted controllers connect, every one of
 * them is offered Stop and the app alone its own commands; no controller
 * sets the queue; a Stop or a pause supersedes an album still loading; the
 * channel is named before Media3 creates it; an idle player shows nothing;
 * an unreadable file is skipped; events naming files and the album's
 * extras reach the app only, never Media3's notification controller,
 * whose extras the platform session carries; a queue and its cover are
 * found off the main thread, through the library's URI guard, and phone
 * albums share the scan's primary root.
 */
public class MediaPlaybackServiceSourceTest {

    /** Gradle runs unit tests from the module directory. */
    private static final Path SERVICE =
        Paths.get("src/main/java/ca/erplibre/home/media/MediaPlaybackService.java");

    private static final Path LOADER = Paths.get("src/main/java/ca/erplibre/home/media/AlbumLoader.java");

    private static final Path LIBRARY = Paths.get("src/main/java/ca/erplibre/home/media/MediaLibraryPlugin.java");

    private static final Path FOLDERS = Paths.get("src/main/java/ca/erplibre/home/media/MediaStoreFolders.java");

    private static int count(String src, String needle) {
        int n = 0;
        for (int at = src.indexOf(needle); at >= 0; at = src.indexOf(needle, at + 1)) n++;
        return n;
    }

    private static String read(Path path) throws IOException {
        return new String(Files.readAllBytes(path), StandardCharsets.UTF_8);
    }

    /**
     * From {@code signature} up to the brace that closes its body, braces
     * counted from the first one after it: a method of an inner class
     * stops at its own end.
     */
    private static String body(Path path, String signature) throws IOException {
        String src = read(path);
        int at = src.indexOf(signature);
        assertTrue(signature + " exists", at >= 0);
        int depth = 0;
        for (int i = src.indexOf('{', at); i < src.length(); i++) {
            char c = src.charAt(i);
            if (c == '{') depth++;
            if (c == '}' && --depth == 0) return src.substring(at, i + 1);
        }
        throw new AssertionError(signature + " has no closing brace");
    }

    @Test
    public void player_handles_focus_and_noisy() throws IOException {
        String src = read(SERVICE);
        assertTrue(src.contains("/* handleAudioFocus= */ true"));
        assertTrue(src.contains("setHandleAudioBecomingNoisy(true)"));
        assertTrue(src.contains("C.WAKE_MODE_LOCAL"));
        assertTrue(src.contains("C.USAGE_MEDIA"));
    }

    @Test
    public void only_trusted_controllers_connect() throws IOException {
        String connect = body(SERVICE, "public MediaSession.ConnectionResult onConnect(");
        assertTrue(connect.contains("isTrusted()"));
        assertTrue(connect.contains("ConnectionResult.reject()"));
    }

    @Test
    public void stop_is_offered_to_every_trusted_controller() throws IOException {
        String connect = body(SERVICE, "public MediaSession.ConnectionResult onConnect(");
        assertTrue(connect.contains("PlayerCommands.STOP"));
        assertTrue(connect.contains("setAvailableSessionCommands("));
        String src = read(SERVICE);
        assertTrue(src.contains("CommandButton.ICON_STOP"));
        assertTrue(src.contains("CommandButton.SLOT_OVERFLOW"));
        assertTrue(src.contains("setMediaButtonPreferences("));
    }

    @Test
    public void no_controller_sets_the_queue() throws IOException {
        String connect = body(SERVICE, "public MediaSession.ConnectionResult onConnect(");
        int offered = connect.indexOf("setAvailablePlayerCommands(");
        assertTrue(offered > connect.indexOf("isTrusted()"));
        assertTrue(connect.indexOf(".removeAll(Player.COMMAND_SET_MEDIA_ITEM, Player.COMMAND_CHANGE_MEDIA_ITEMS)")
            > offered);
        for (String signature : new String[] {
            "public ListenableFuture<List<MediaItem>> onAddMediaItems(",
            "public ListenableFuture<MediaSession.MediaItemsWithStartPosition> onSetMediaItems(",
        }) {
            String refuse = body(SERVICE, signature);
            assertTrue(signature, refuse.contains("Futures.immediateFailedFuture(new PlayerCommands.NotAllowed())"));
            assertFalse(signature, refuse.contains("immediateFuture("));
        }
    }

    @Test
    public void a_stop_or_a_pause_supersedes_an_album_still_loading() throws IOException {
        String play = body(SERVICE, "private ListenableFuture<SessionResult> playAlbum(");
        assertTrue(play.contains("int mine = ++generation;"));
        String applied = play.substring(play.indexOf("main.post("));
        int check = applied.indexOf("if (mine != generation)");
        assertTrue(check >= 0);
        assertTrue(applied.indexOf("\"superseded\"") > check);
        assertTrue(applied.indexOf("queue(") > applied.indexOf("\"superseded\""));
        String custom = body(SERVICE, "public ListenableFuture<SessionResult> onCustomCommand(");
        String stop = custom.substring(custom.indexOf("PlayerCommands.STOP.equals(action)"),
            custom.indexOf("PlayerCommands.PLAY_ALBUM.equals(action)"));
        assertTrue(stop.contains("generation++;"));
        assertTrue(stop.indexOf("player.stop()") > stop.indexOf("generation++;"));
        String pause = body(SERVICE, "public void onPlayWhenReadyChanged(");
        assertTrue(pause.contains("Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST"));
        assertTrue(pause.contains("generation++"));
        assertTrue(body(SERVICE, "public void onCreate()").contains("player.addListener(new Gestures())"));
    }

    @Test
    public void the_cover_is_found_off_the_main_looper() throws IOException {
        String play = body(SERVICE, "private ListenableFuture<SessionResult> playAlbum(");
        int found = play.indexOf("Uri artwork = artworkOf(request.album);");
        assertTrue(found > play.indexOf("AlbumLoader.load("));
        assertTrue(play.indexOf("main.post(") > found);
        String queue = body(SERVICE, "private void queue(");
        assertFalse(queue.contains("getExternalFilesDir"));
        assertFalse(queue.contains("isFile()"));
        assertTrue(body(SERVICE, "private Uri artworkOf(").contains("if (dir == null) return null;"));
    }

    @Test
    public void custom_commands_go_through_the_allow_list() throws IOException {
        String custom = body(SERVICE, "public ListenableFuture<SessionResult> onCustomCommand(");
        assertTrue(custom.contains("PlayerCommands.allowed("));
        assertTrue(custom.contains("Process.myUid()"));
    }

    @Test
    public void channel_is_named_before_media3_creates_it() throws IOException {
        String create = body(SERVICE, "public void onCreate()");
        int channel = create.indexOf("ForegroundNotice.ensureChannel(");
        int provider = create.indexOf("setMediaNotificationProvider(");
        assertTrue(channel >= 0);
        assertTrue(provider > channel);
    }

    @Test
    public void idle_player_shows_no_notification() throws IOException {
        assertTrue(read(SERVICE).contains("SHOW_NOTIFICATION_FOR_IDLE_PLAYER_NEVER"));
    }

    @Test
    public void unreadable_file_is_skipped() throws IOException {
        String error = body(SERVICE, "public void onPlayerError(");
        assertTrue(error.contains("SkipPolicy.of("));
        assertTrue(error.contains("hasNextMediaItem()"));
        assertTrue(error.contains("PlayerCommands.TRACK_SKIPPED"));
    }

    @Test
    public void app_events_reach_the_app_only() throws IOException {
        String src = read(SERVICE);
        assertFalse(src.contains("broadcastCustomCommand("));
        String send = body(SERVICE, "private void sendToApp(");
        assertTrue(send.contains("getConnectedControllers()"));
        assertTrue(send.contains("isAppController(session, controller)"));
        assertTrue(send.contains("sendCustomCommand("));
    }

    @Test
    public void the_album_rides_in_the_extras_of_the_app_only() throws IOException {
        String src = read(SERVICE);
        assertFalse(Pattern.compile("session\\.setSessionExtras\\((?!controller, )").matcher(src).find());
        assertFalse(src.contains("Builder(this, player).setSessionExtras("));
        String extras = body(SERVICE, "private void sendExtrasToApp(");
        assertTrue(extras.contains("isAppController(session, controller)"));
        assertTrue(extras.contains("setSessionExtras(controller, "));
    }

    @Test
    public void album_extras_never_reach_the_platform_session() throws IOException {
        String app = body(SERVICE, "private static boolean isAppController(");
        assertTrue(app.contains("controller.getUid() == Process.myUid()"));
        assertTrue(app.contains("!session.isMediaNotificationController(controller)"));
        String connect = body(SERVICE, "public MediaSession.ConnectionResult onConnect(");
        assertTrue(connect.contains("if (isAppController(session, controller)) accepted.setSessionExtras(appExtras);"));
        assertEquals(2, count(read(SERVICE), "setSessionExtras("));
    }

    @Test
    public void phone_albums_share_the_scans_primary_root() throws IOException {
        String loader = read(LOADER);
        String library = read(LIBRARY);
        assertTrue(loader.contains("MediaStoreFolders.primaryRoot()"));
        assertTrue(library.contains("MediaStoreFolders.primaryRoot()"));
        assertFalse(loader.contains("getExternalStorageDirectory"));
        assertFalse(library.contains("getExternalStorageDirectory"));
        assertEquals(1, count(read(FOLDERS), "getExternalStorageDirectory"));
    }

    @Test
    public void albums_load_off_the_main_thread() throws IOException {
        String src = read(SERVICE);
        assertTrue(src.contains("Executors.newSingleThreadExecutor()"));
        assertTrue(src.contains("AlbumLoader.load("));
    }

    @Test
    public void a_queue_passes_the_library_uri_guard() throws IOException {
        String load = body(LOADER, "static List<AlbumQueue.Item> load(");
        assertTrue(load.contains(".tree(a.rootUri)"));
        assertTrue(load.contains("AlbumQueue.requireAllowed("));
        assertTrue(read(LOADER).contains("new MediaUris.Allowed("));
    }

    @Test
    public void releases_on_destroy() throws IOException {
        String destroy = body(SERVICE, "public void onDestroy()");
        assertTrue(destroy.contains("session.release()"));
        assertTrue(destroy.contains("player.release()"));
    }
}
