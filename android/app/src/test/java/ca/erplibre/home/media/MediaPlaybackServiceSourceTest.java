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
 * albums share the scan's primary root. Positions
 * follow ResumePolicy and reach the app only; Stop saves first; a headset
 * or the media card rebuilds the last queue through the same loader; a
 * forgotten root stops its album; a foreground start Android refuses is
 * said by a notice; a headset starts nothing without a last session it
 * can reach, and a resume that fails after such a start reaches the
 * foreground with its notice, then stops. The audio mode is polled while
 * playing or while CallPause watches, and heard at once on API 31+; a
 * command of the person cancels the resume that follows the call and
 * stands until the call ends; headphones gone or the audio focus lost for
 * good cancel that resume too. A media tag's command and its cancel are
 * offered to the app alone, and its play/pause with nothing queued
 * resumes the last queue through resumeLast, never queuing files itself.
 * A tag's album is found in the mirror off the main looper and plays
 * through playAlbum, whose queue saves the album it replaces; the queued
 * album resumes as it is; a tag queue plays in order, once; a song played
 * alone writes no album position and its last session rebuilds that one
 * file; a cancel supersedes only the tag still pending and never stops
 * what plays.
 */
public class MediaPlaybackServiceSourceTest {

    /** Gradle runs unit tests from the module directory. */
    private static final Path SERVICE =
        Paths.get("src/main/java/ca/erplibre/home/media/MediaPlaybackService.java");

    private static final Path LOADER = Paths.get("src/main/java/ca/erplibre/home/media/AlbumLoader.java");

    private static final Path LIBRARY = Paths.get("src/main/java/ca/erplibre/home/media/MediaLibraryPlugin.java");

    private static final Path FOLDERS = Paths.get("src/main/java/ca/erplibre/home/media/MediaStoreFolders.java");

    private static final Path RECEIVER =
        Paths.get("src/main/java/ca/erplibre/home/media/PlayerButtonReceiver.java");

    private static final Path NOTICE = Paths.get("src/main/java/ca/erplibre/home/media/PlayerNotice.java");

    private static final Path MODES = Paths.get("src/main/java/ca/erplibre/home/media/ModeChanges.java");

    private static int count(String src, String needle) {
        int n = 0;
        for (int at = src.indexOf(needle); at >= 0; at = src.indexOf(needle, at + 1)) n++;
        return n;
    }

    private static String read(Path path) throws IOException {
        return new String(Files.readAllBytes(path), StandardCharsets.UTF_8);
    }

    /**
     * From {@code start} in src up to the brace that closes the block it
     * opens, braces counted from the first one after it.
     */
    private static String block(String src, String start) {
        int at = src.indexOf(start);
        assertTrue(start + " exists", at >= 0);
        int depth = 0;
        for (int i = src.indexOf('{', at); i < src.length(); i++) {
            char c = src.charAt(i);
            if (c == '{') depth++;
            if (c == '}' && --depth == 0) return src.substring(at, i + 1);
        }
        throw new AssertionError(start + " has no closing brace");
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
    public void only_the_app_sets_the_video_surface_and_tracks() throws IOException {
        String connect = body(SERVICE, "public MediaSession.ConnectionResult onConnect(");
        int offered = connect.indexOf("setAvailablePlayerCommands(");
        assertTrue(offered > connect.indexOf("boolean ownApp = controller.getUid() == Process.myUid();"));
        assertTrue(connect.indexOf(".removeIf(Player.COMMAND_SET_VIDEO_SURFACE, !ownApp)") > offered);
        assertTrue(connect.indexOf(".removeIf(Player.COMMAND_SET_TRACK_SELECTION_PARAMETERS, !ownApp)") > offered);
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
    public void positions_follow_the_policy() throws IOException {
        String src = read(SERVICE);
        assertTrue(src.contains("ResumePolicy.of("));
        assertTrue(src.contains("ResumePolicy.SAVE_EVERY_MS"));
        assertTrue(src.contains("store.finish("));
        assertTrue(src.contains("PlayerCommands.POSITION_SAVED"));
    }

    @Test
    public void stop_saves_before_stopping() throws IOException {
        String custom = body(SERVICE, "public ListenableFuture<SessionResult> onCustomCommand(");
        String stop = custom.substring(custom.indexOf("PlayerCommands.STOP.equals(action)"),
            custom.indexOf("PlayerCommands.PLAY_ALBUM.equals(action)"));
        int saved = stop.indexOf("savePosition(");
        assertTrue(saved >= 0);
        assertTrue(stop.indexOf("player.stop()") > saved);
    }

    @Test
    public void resumption_rebuilds_the_last_queue() throws IOException {
        String resume = body(SERVICE, "public ListenableFuture<MediaSession.MediaItemsWithStartPosition> onPlaybackResumption(");
        assertTrue(resume.contains("store.last()"));
        assertTrue(resume.contains("AlbumLoader.load("));
        assertTrue(resume.contains("isForPlayback"));
        assertTrue(resume.contains("Futures.immediateFailedFuture(new UnsupportedOperationException())"));
    }

    @Test
    public void forget_root_stops_its_album() throws IOException {
        String custom = body(SERVICE, "public ListenableFuture<SessionResult> onCustomCommand(");
        int at = custom.indexOf("PlayerCommands.FORGET_ROOT.equals(action)");
        assertTrue(at >= 0);
        String forget = body(SERVICE, "private SessionResult forgetRoot(");
        assertTrue(forget.contains("store.forgetRoot("));
        assertTrue(forget.contains("player.stop()"));
        assertTrue(forget.contains("player.clearMediaItems()"));
        assertTrue(custom.substring(at).contains("forgetRoot("));
    }

    @Test
    public void app_commands_reach_the_app_only() throws IOException {
        String connect = body(SERVICE, "public MediaSession.ConnectionResult onConnect(");
        String own = connect.substring(connect.indexOf("if (ownApp) {"));
        own = own.substring(0, own.indexOf('}') + 1);
        for (String action : new String[] {"PLAY_ALBUM", "RESUME_LAST", "FORGET_ROOT", "DISMISS"}) {
            assertTrue(action, own.contains("PlayerCommands." + action));
            assertEquals(action, 1, count(connect, "PlayerCommands." + action));
        }
    }

    @Test
    public void tag_is_offered_only_to_the_app() throws IOException {
        String connect = body(SERVICE, "public MediaSession.ConnectionResult onConnect(");
        String own = connect.substring(connect.indexOf("if (ownApp) {"));
        own = own.substring(0, own.indexOf('}') + 1);
        assertTrue(own.contains("PlayerCommands.TAG"));
        assertEquals(1, count(connect, "PlayerCommands.TAG,"));
        String custom = body(SERVICE, "public ListenableFuture<SessionResult> onCustomCommand(");
        String branch = custom.substring(custom.indexOf("PlayerCommands.TAG.equals(action)"));
        assertTrue(branch.contains("tag(AlbumRef.string(o, \"text\"))"));
        assertTrue("the arguments are read first",
            custom.indexOf("argsOf(args)") < custom.indexOf("PlayerCommands.TAG.equals(action)"));
    }

    @Test
    public void tag_toggle_resumes_the_last_queue_when_nothing_is_queued() throws IOException {
        String tag = body(SERVICE, "private ListenableFuture<SessionResult> tag(");
        assertTrue(tag.contains("MediaTag.parse("));
        assertTrue(tag.contains("\"invalid_arguments\""));
        assertTrue(tag.contains("resumeLast()"));
        assertTrue(tag.contains("\"nothing_playing\""));
        assertTrue(tag.contains("\"no_session\""));
        assertTrue(tag.contains("Player.STATE_ENDED"));
        assertTrue(tag.contains("player.seekTo(0, 0)"));
        assertTrue(tag.contains("player.prepare()"));
        assertTrue(tag.contains("player.hasNextMediaItem()"));
        assertTrue(tag.contains("player.seekToNextMediaItem()"));
        assertTrue(tag.contains("player.seekToPrevious()"));
        assertFalse("a tag queues files only through resumeLast", tag.contains("setMediaItems("));
    }

    @Test
    public void a_single_song_writes_no_album_position() throws IOException {
        String save = body(SERVICE, "private void savePosition(");
        int alone = save.indexOf("if (single)");
        assertTrue(alone >= 0);
        assertTrue(alone < save.indexOf("store.savePosition("));
        assertTrue(alone < save.indexOf("store.finish("));
        String branch = block(save, "if (single)");
        assertTrue(branch.contains("store.saveLast("));
        assertTrue(branch.contains("return;"));
        assertFalse(branch.contains("tellSaved("));
        assertFalse(branch.contains("ended("));
        String error = body(SERVICE, "public void onPlayerError(");
        assertTrue("an unreadable song alone leaves no tombstone",
            error.contains("action == SkipPolicy.Action.END && album != null && !single"));
        assertTrue(body(SERVICE, "private LastSession lastAt(").contains(", single)"));
    }

    @Test
    public void a_tag_album_saves_what_it_replaces_through_queue() throws IOException {
        assertTrue(body(SERVICE, "private ListenableFuture<SessionResult> tag(").contains("tagAlbum(tag)"));
        String album = body(SERVICE, "private ListenableFuture<SessionResult> tagAlbum(");
        assertTrue(album.contains("int mine = ++generation;"));
        assertTrue(album.contains("TagAlbumResolver.resolve("));
        assertTrue(album.contains("LibraryMirror.of("));
        int resolved = album.indexOf("TagAlbumResolver.resolve(");
        int posted = album.indexOf("main.post(");
        assertTrue("the mirror is read off the main looper", posted > resolved);
        assertTrue(album.indexOf("\"superseded\"") > posted);
        assertTrue(album.indexOf("playAlbum(") > album.indexOf("\"superseded\""));
        assertFalse(album.contains("setMediaItems("));
        assertTrue(body(SERVICE, "private void queue(").trim()
            .startsWith("private void queue(PlayRequest request, List<AlbumQueue.Item> items, Uri artwork) {\n"
                + "        savePosition();"));
    }

    @Test
    public void a_tag_on_the_queued_album_resumes_it() throws IOException {
        String album = body(SERVICE, "private ListenableFuture<SessionResult> tagAlbum(");
        int same = album.indexOf("TagStart.sameQueue(");
        assertTrue(same >= 0);
        String resume = block(album, "if (TagStart.sameQueue(");
        assertTrue(resume.contains("player.prepare()"));
        assertTrue(resume.contains("player.play()"));
        assertFalse(resume.contains("setMediaItems("));
        assertFalse(resume.contains("seekTo"));
        assertFalse(resume.contains("playAlbum("));
        assertTrue(album.indexOf("TagStart.continueStart(") > same);
        assertTrue(album.indexOf("TagStart.singleStart(") > same);
        assertTrue("a queue ended on its unreadable last file is not resumed",
            album.contains("finished ? Player.STATE_ENDED : player.getPlaybackState()"));
    }

    @Test
    public void a_single_last_session_rebuilds_one_file() throws IOException {
        String play = body(SERVICE, "private ListenableFuture<SessionResult> playAlbum(");
        assertTrue(play.contains("AlbumQueue.only("));
        assertTrue(play.contains("\"not_found\""));
        String resume = body(SERVICE, "private ListenableFuture<SessionResult> resumeLast(");
        assertTrue(resume.contains("last.single"));
        assertTrue(resume.contains("new PlayRequest.Modes(last.shuffle, last.repeat)"));
        String resumption = body(SERVICE,
            "public ListenableFuture<MediaSession.MediaItemsWithStartPosition> onPlaybackResumption(");
        assertTrue(resumption.contains("AlbumQueue.only("));
        assertTrue(resumption.contains("current(last.album, last.tags, last.single);"));
    }

    @Test
    public void a_single_tag_without_a_file_names_the_first_before_matching() throws IOException {
        String album = body(SERVICE, "private ListenableFuture<SessionResult> tagAlbum(");
        int first = album.indexOf("firstFile(resolved.album)");
        int posted = album.indexOf("main.post(");
        assertTrue("the album is listed off the main looper", first >= 0 && first < posted);
        assertTrue(album.contains("tag.single && tag.file == null"));
        int same = album.indexOf("TagStart.sameQueue(");
        assertTrue(same > posted);
        assertTrue("sameQueue reads the named file", album.contains("ref.albumId, tag.single, file)"));
        assertTrue(album.contains("TagStart.singleStart(ref.albumId, file, store.last())"));
        assertTrue(album.contains("TagStart.continueStart(file, saved)"));
        assertTrue("the tag's track is the start of a gone file", album.contains("PlayRequest.Modes.OFF, file)"));
        String firstFile = body(SERVICE, "private TagTrack firstFile(");
        assertTrue(firstFile.contains("AlbumLoader.load(this, album)"));
        assertTrue(firstFile.contains("AlbumQueue.only(listed, null)"));
        assertTrue(firstFile.contains("PlayerCommands.codeOf(e)"));
        assertTrue(firstFile.contains("\"empty\""));
    }

    @Test
    public void a_queue_starts_at_the_fallback_when_its_file_is_gone() throws IOException {
        assertTrue(body(SERVICE, "private void queue(")
            .contains("AlbumQueue.startOf(items, request.startFile, request.positionMs,\n            request.fallbackFile)"));
    }

    @Test
    public void a_tag_queue_plays_in_order_once() throws IOException {
        String album = body(SERVICE, "private ListenableFuture<SessionResult> tagAlbum(");
        assertTrue(album.contains("PlayRequest.Modes.OFF"));
        String queue = body(SERVICE, "private void queue(");
        int modes = queue.indexOf("if (request.modes != null)");
        assertTrue(modes >= 0);
        assertTrue(queue.indexOf("player.setMediaItems(") > modes);
    }

    @Test
    public void tag_cancel_supersedes_only_the_pending_tag() throws IOException {
        String custom = body(SERVICE, "public ListenableFuture<SessionResult> onCustomCommand(");
        String cancel = block(custom, "if (PlayerCommands.TAG_CANCEL.equals(action))");
        int pending = cancel.indexOf("tagPending == generation");
        assertTrue(pending >= 0);
        assertTrue(cancel.indexOf("++generation") > pending);
        for (String stops : new String[] {"pause(", "stop(", "clearMediaItems("}) {
            assertFalse(stops, cancel.contains(stops));
        }
        assertTrue("a cancel is no command of the person",
            custom.indexOf("PlayerCommands.TAG_CANCEL.equals(action)") < custom.indexOf("personActed()"));
        String connect = body(SERVICE, "public MediaSession.ConnectionResult onConnect(");
        String own = connect.substring(connect.indexOf("if (ownApp) {"));
        own = own.substring(0, own.indexOf('}') + 1);
        assertTrue(own.contains("PlayerCommands.TAG_CANCEL"));
        assertEquals(1, count(connect, "PlayerCommands.TAG_CANCEL"));
        String tag = body(SERVICE, "private ListenableFuture<SessionResult> tag(");
        assertTrue("the toggle's resume is pending too", tag.contains("pendingTag("));
        assertEquals("pending while it resolves, then while it loads",
            2, count(body(SERVICE, "private ListenableFuture<SessionResult> tagAlbum("), "pendingTag("));
        String mark = body(SERVICE, "private void pendingTag(");
        assertTrue(mark.contains("tagPending = generation;"));
        assertTrue(mark.contains("if (tagPending == mark) tagPending = 0;"));
    }

    @Test
    public void saved_positions_reach_the_app_only() throws IOException {
        String src = read(SERVICE);
        assertTrue(src.contains("sendToApp(new SessionCommand(PlayerCommands.POSITION_SAVED"));
        assertFalse(src.contains("broadcastCustomCommand("));
    }

    @Test
    public void an_unreadable_last_file_finishes_the_album() throws IOException {
        String error = body(SERVICE, "public void onPlayerError(");
        String end = error.substring(error.indexOf("action == SkipPolicy.Action.END"));
        assertTrue(end.contains("store.finish("));
    }

    @Test
    public void a_refused_foreground_start_is_said() throws IOException {
        String create = body(SERVICE, "public void onCreate()");
        assertTrue(create.contains("setListener("));
        assertTrue(create.contains("onForegroundServiceStartNotAllowedException"));
        assertTrue(create.contains("PlayerNotice.resumeFailed("));
        assertTrue(body(SERVICE, "public void onDestroy()").contains("clearListener()"));
        String receiver = read(RECEIVER);
        assertTrue(receiver.contains("extends MediaButtonReceiver"));
        assertTrue(receiver.contains("onForegroundServiceStartNotAllowedException(Context"));
        assertTrue(receiver.contains("PlayerNotice.resumeFailed("));
        String notice = body(NOTICE, "static void resumeFailed(");
        assertTrue(notice.contains("areNotificationsEnabled()"));
        assertTrue(notice.contains("resumeFailedNotice("));
        String built = body(NOTICE, "static Notification resumeFailedNotice(");
        assertTrue(built.contains("CHANNEL_ID"));
        assertTrue(built.contains("strings.get(\"resume_failed\")"));
    }

    @Test
    public void a_headset_starts_nothing_it_cannot_resume() throws IOException {
        String should = body(RECEIVER, "protected boolean shouldStartForegroundService(Context");
        int last = should.indexOf(".last()");
        assertTrue(last >= 0);
        assertTrue(should.indexOf("if (last == null) return false;") > last);
        int reachable = should.indexOf("AlbumLoader.reachable(");
        assertTrue(reachable > last);
        assertTrue(should.substring(reachable).contains("PlayerNotice.resumeFailed("));
        assertTrue(should.substring(reachable).contains("return false;"));
        String reach = body(LOADER, "static boolean reachable(");
        assertTrue(reach.contains(".tree(a.rootUri)"));
    }

    @Test
    public void a_failed_resume_from_a_button_reaches_the_foreground_then_stops() throws IOException {
        String start = body(SERVICE, "public int onStartCommand(");
        assertTrue(start.contains("Intent.ACTION_MEDIA_BUTTON.equals(intent.getAction())"));
        assertTrue(start.contains("owesForeground = true;"));
        assertTrue(start.contains("super.onStartCommand("));
        String resume = body(SERVICE, "public ListenableFuture<MediaSession.MediaItemsWithStartPosition> onPlaybackResumption(");
        assertEquals(3, count(resume, "failResumption(result, "));
        assertTrue(resume.contains("resumeFailed(false)"));
        assertTrue(body(SERVICE, "private void failResumption(").contains("resumeFailed(true)"));
        String failed = body(SERVICE, "private void resumeFailed(");
        int fg = failed.indexOf("ServiceCompat.startForeground(this, PlayerNotice.RESUME_FAILED_ID");
        assertTrue(fg >= 0);
        assertTrue(failed.contains("ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK"));
        int leave = failed.indexOf("ServiceCompat.stopForeground(this");
        assertTrue(leave > fg);
        assertTrue(failed.indexOf("stopSelf()") > leave);
        assertTrue(failed.contains("isPlaybackOngoing()"));
        assertTrue(failed.contains("PlayerNotice.resumeFailed(this, strings)"));
    }

    @Test
    public void the_next_file_is_the_one_played_next() throws IOException {
        String save = body(SERVICE, "private void savePosition(");
        assertTrue(save.contains("ResumePolicy.of(player.getCurrentMediaItemIndex(), player.getNextMediaItemIndex(),"));
    }

    @Test
    public void a_new_album_saves_the_one_it_replaces() throws IOException {
        String queue = body(SERVICE, "private void queue(");
        int saved = queue.indexOf("savePosition();");
        assertTrue(saved >= 0);
        int made = queue.indexOf("current(request.album, request.tags, request.single);");
        assertTrue(made > saved);
        assertTrue(queue.indexOf("player.setMediaItems(") > made);
    }

    @Test
    public void the_last_session_passes_the_library_uri_guard() throws IOException {
        String resume = body(SERVICE, "private ListenableFuture<SessionResult> resumeLast(");
        assertTrue(resume.contains("store.last()"));
        assertTrue(resume.contains("\"no_session\""));
        assertTrue(resume.contains("playAlbum("));
        String play = body(SERVICE, "private ListenableFuture<SessionResult> playAlbum(");
        assertTrue(play.contains("AlbumLoader.load("));
    }

    @Test
    public void the_mode_is_polled_while_it_matters() throws IOException {
        String src = read(SERVICE);
        assertTrue(src.contains("CallPause.POLL_MS"));
        assertTrue(src.contains("getMode()"));
        assertTrue(src.contains("callPause.onMode("));
        String watch = body(SERVICE, "private final Runnable modeWatch");
        assertTrue(watch.contains("player.isPlaying() || callPause.watching()"));
        int own = watch.indexOf("pausingForCall = true;");
        assertTrue(own >= 0);
        assertTrue(watch.indexOf("player.pause()") > own);
        assertTrue(body(SERVICE, "private final class Calls").contains("watchMode()"));
        assertTrue(body(SERVICE, "private void watchMode()").contains("main.post(modeWatch)"));
        assertTrue(body(SERVICE, "public void onCreate()").contains("player.addListener(new Calls())"));
        assertTrue(body(SERVICE, "public void onDestroy()").contains("main.removeCallbacks(modeWatch)"));
    }

    @Test
    public void the_mode_change_is_heard_at_once_from_api_31() throws IOException {
        String create = body(SERVICE, "public void onCreate()");
        int guard = create.indexOf("Build.VERSION.SDK_INT >= 31");
        assertTrue(guard >= 0);
        assertTrue(create.indexOf("new ModeChanges(") > guard);
        assertTrue(body(SERVICE, "public void onDestroy()").contains("modeChanges.stop()"));
        String helper = read(MODES);
        assertTrue(helper.contains("@RequiresApi(31)"));
        assertTrue(helper.contains("addOnModeChangedListener("));
        assertTrue(helper.contains("removeOnModeChangedListener("));
        assertFalse(read(SERVICE).contains("OnModeChangedListener"));
    }

    @Test
    public void a_command_of_the_person_cancels_the_resume_after_a_call() throws IOException {
        String custom = body(SERVICE, "public ListenableFuture<SessionResult> onCustomCommand(");
        assertTrue(custom.indexOf("personActed()") > custom.indexOf("PlayerCommands.allowed("));
        String gesture = body(SERVICE, "public void onPlayWhenReadyChanged(");
        int user = gesture.indexOf("Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST");
        int own = gesture.indexOf("pausingForCall");
        assertTrue(user >= 0 && own > user);
        assertTrue(gesture.indexOf("personActed()") > own);
        assertTrue(gesture.indexOf("generation++") > own);
        assertTrue(body(SERVICE, "public void onPlayerInteractionFinished(").contains("personActed()"));
        String acted = body(SERVICE, "private void personActed()");
        assertTrue(acted.contains("callPause.onCommand(audio.getMode())"));
        assertTrue(acted.indexOf("watchMode()") > acted.indexOf("callPause.watching()"));
        assertTrue(body(SERVICE, "private static boolean isGesture(").contains("Player.COMMAND_SEEK_TO_NEXT"));
    }

    @Test
    public void headphones_unplugged_during_the_call_resume_nothing() throws IOException {
        String gesture = body(SERVICE, "public void onPlayWhenReadyChanged(");
        int noisy = gesture.indexOf("Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY");
        int lost = gesture.indexOf("Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS");
        int cancel = gesture.indexOf("callPause.cancelResume();");
        assertTrue(noisy >= 0 && lost >= 0);
        assertTrue(gesture.indexOf("!playWhenReady") < noisy);
        assertTrue(cancel > noisy && cancel > lost);
        assertTrue(cancel < gesture.indexOf("Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST"));
    }

    @Test
    public void releases_on_destroy() throws IOException {
        String destroy = body(SERVICE, "public void onDestroy()");
        assertTrue(destroy.contains("session.release()"));
        assertTrue(destroy.indexOf("savePosition();") >= 0);
        assertTrue(destroy.indexOf("session.release()") > destroy.indexOf("savePosition();"));
        assertTrue(destroy.contains("player.release()"));
    }
}
