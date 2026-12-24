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
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Source check on MediaPlayerPlugin, whose MediaController needs Media3's
 * session and a device to run. Every controller call runs on the main
 * looper, which never waits for the connection; the controller is built
 * for the main looper; the service is bound only for a command, or when it
 * already runs; a disconnection releases the controller and says the
 * player is inactive; the volume is the music stream's; an album is sent as
 * one JSON custom command. A media tag's volume steps the stream without
 * the service, and only its other actions reach the session. The saved positions and the last session are
 * read from the player's prefs without binding the service, the last
 * session with whether it is one song alone; forgetting a
 * root or putting the last queue away writes the prefs directly when no
 * service runs, and the library's mirror and the tags' locked-phone mode
 * are written to prefs without binding it. The video overlay plays a closed video as sound only,
 * leaves full screen with Back, snaps and taps its floating window, names
 * and sizes its buttons, offers TalkBack its moves and stays over the
 * WebView's own rect. Every plugin method has its bridge function, and the
 * plugin is registered.
 */
public class MediaPlayerPluginSourceTest {

    /** Gradle runs unit tests from the module directory. */
    private static final Path PLUGIN =
        Paths.get("src/main/java/ca/erplibre/home/media/MediaPlayerPlugin.java");

    private static final Path OVERLAY =
        Paths.get("src/main/java/ca/erplibre/home/media/VideoOverlay.java");

    private static final Path ACTIVITY =
        Paths.get("src/main/java/ca/erplibre/home/MainActivity.java");

    /** The TS bridge, from the module directory. */
    private static final Path BRIDGE = Paths.get("../../src/plugins/mediaPlayerPlugin.ts");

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
    public void every_plugin_method_is_in_the_bridge() throws IOException {
        String bridge = read(BRIDGE);
        Matcher m = Pattern.compile("@PluginMethod\\s+public void (\\w+)\\(").matcher(read(PLUGIN));
        int methods = 0;
        while (m.find()) {
            methods++;
            assertTrue(m.group(1) + " is in the bridge", bridge.contains(m.group(1) + "("));
        }
        assertEquals("the plugin declares its twenty-two methods", 22, methods);
    }

    @Test
    public void plugin_is_registered() throws IOException {
        assertTrue(read(ACTIVITY).contains("registerPlugin(MediaPlayerPlugin.class);"));
    }

    @Test
    public void controller_calls_run_on_main() throws IOException {
        for (String name : new String[] {
            "play", "pause", "next", "previous", "seekTo", "setShuffle", "setRepeat", "stop", "playAlbum",
            "resumeLast", "forgetRoot", "dismiss",
        }) {
            String method = body(PLUGIN, "public void " + name + "(PluginCall call)");
            assertTrue(name + " runs on the main looper", method.contains("onMain(call,"));
        }
    }

    @Test
    public void the_main_looper_never_waits_for_the_controller() throws IOException {
        String onMain = body(PLUGIN, "private void onMain(PluginCall call");
        assertTrue(onMain.contains("addCallback("));
        assertTrue(onMain.contains("getMainExecutor("));
        assertTrue(onMain.contains("postDelayed("));
        assertFalse(onMain.contains(".get("));
        assertFalse(read(PLUGIN).contains("controllerFuture.get("));
        String connect = body(PLUGIN, "private void connect()");
        assertTrue(connect.contains("setApplicationLooper(Looper.getMainLooper())"));
    }

    @Test
    public void a_service_started_elsewhere_is_joined() throws IOException {
        String resume = body(PLUGIN, "protected void handleOnResume()");
        assertTrue(resume.contains("MediaPlaybackService.running()"));
        assertTrue(resume.contains("connect("));
        String disconnected = body(PLUGIN, "public void onDisconnected(");
        assertTrue(disconnected.contains("releaseFuture("));
        assertTrue(disconnected.contains("controllerFuture = null"));
        assertTrue(disconnected.contains("notifyListeners(\"state\""));
    }

    @Test
    public void volume_is_the_music_stream() throws IOException {
        assertTrue(body(PLUGIN, "public void adjustVolume(PluginCall call)").contains("stepVolume(call, "));
        String step = body(PLUGIN, "private void stepVolume(");
        assertTrue(step.contains("adjustStreamVolume(AudioManager.STREAM_MUSIC"));
        assertTrue(step.contains("VolumeStep.adjustOf("));
        assertTrue(step.contains("AudioManager.FLAG_SHOW_UI"));
    }

    @Test
    public void tag_action_steps_the_volume_without_the_service() throws IOException {
        String tag = body(PLUGIN, "public void tagAction(PluginCall call)");
        assertTrue(tag.contains("MediaTag.parse("));
        assertTrue(tag.contains("TagRoute.of("));
        assertTrue(tag.contains("MediaPlaybackService.running()"));
        int session = tag.indexOf("case SESSION:");
        assertTrue("the session case exists", session >= 0);
        assertTrue("the volume is stepped before the session case",
            tag.indexOf("stepVolume(call, ") >= 0 && tag.indexOf("stepVolume(call, ") < session);
        assertTrue("only the session case binds", tag.indexOf("onMain(") > session);
        assertEquals(1, count(tag, "onMain("));
        assertTrue(tag.substring(session).contains("PlayerCommands.TAG"));
        assertTrue(tag.substring(session).contains("PlayerCommands.KEY_JSON"));
        assertTrue(tag.contains("\"nothing_playing\""));
    }

    @Test
    public void binds_only_when_asked_or_already_running() throws IOException {
        String load = body(PLUGIN, "public void load()");
        assertTrue(load.contains("if (MediaPlaybackService.running())"));
        assertFalse(load.contains("buildAsync("));
        String src = read(PLUGIN);
        assertEquals("the controller is built in one place", 1, count(src, "buildAsync("));
        assertTrue(body(PLUGIN, "private void connect()").contains("buildAsync("));
        String state = body(PLUGIN, "public void state(PluginCall call)");
        assertTrue("state reads an absent service without binding it",
            state.contains("!MediaPlaybackService.running()"));
    }

    @Test
    public void custom_commands_carry_one_json() throws IOException {
        String play = body(PLUGIN, "public void playAlbum(PluginCall call)");
        assertTrue(play.contains("PlayerCommands.PLAY_ALBUM"));
        assertTrue(play.contains("PlayerCommands.KEY_JSON"));
        assertTrue(body(PLUGIN, "public void stop(PluginCall call)").contains("PlayerCommands.STOP"));
    }

    @Test
    public void last_session_reads_the_prefs_without_binding_the_service() throws IOException {
        for (String name : new String[] {"lastSession", "positions"}) {
            String method = body(PLUGIN, "public void " + name + "(PluginCall call)");
            assertTrue(name, method.contains("new ResumeStore(PlayerPrefs.of("));
            assertFalse(name, method.contains("connect("));
            assertFalse(name, method.contains("SessionToken"));
            assertFalse(name, method.contains("onMain("));
        }
    }

    @Test
    public void last_session_says_whether_it_is_single() throws IOException {
        String last = body(PLUGIN, "public void lastSession(PluginCall call)");
        assertTrue(last.contains(".put(\"single\", last.single)"));
        assertTrue(read(BRIDGE).contains("single: boolean;"));
    }

    @Test
    public void forget_root_without_a_service_writes_the_prefs() throws IOException {
        String forget = body(PLUGIN, "public void forgetRoot(PluginCall call)");
        assertTrue(forget.contains("MediaPlaybackService.running()"));
        assertTrue(forget.contains(".forgetRoot("));
        assertTrue(forget.contains("PlayerCommands.FORGET_ROOT"));
        String dismiss = body(PLUGIN, "public void dismiss(PluginCall call)");
        assertTrue(dismiss.contains("MediaPlaybackService.running()"));
        assertTrue(dismiss.contains(".clearLast()"));
        assertTrue(dismiss.contains("PlayerCommands.DISMISS"));
    }

    @Test
    public void mirror_library_writes_prefs_without_binding_the_service() throws IOException {
        String mirror = body(PLUGIN, "public void mirrorLibrary(PluginCall call)");
        assertTrue(mirror.contains("LibraryMirror"));
        assertTrue(mirror.contains("PlayerStrings.write"));
        assertTrue(mirror.contains("mirrors.execute("));
        assertFalse(mirror.contains("connect()"));
        assertFalse(mirror.contains("onMain("));
        assertFalse(mirror.contains("sendCustomCommand("));
    }

    @Test
    public void the_tag_lock_mode_is_in_the_prefs_without_binding_the_service() throws IOException {
        String read = body(PLUGIN, "public void tagLock(PluginCall call)");
        assertTrue(read.contains("TagLock.read(PlayerPrefs.of("));
        String write = body(PLUGIN, "public void setTagLock(PluginCall call)");
        int check = write.indexOf("TagLock.isMode(");
        int reject = write.indexOf("call.reject(INVALID, INVALID)");
        int store = write.indexOf("TagLock.write(PlayerPrefs.of(");
        assertTrue("another mode is refused before any write", check >= 0 && reject > check && store > reject);
        for (String method : new String[] {read, write}) {
            assertFalse(method.contains("connect()"));
            assertFalse(method.contains("onMain("));
            assertFalse(method.contains("sendCustomCommand("));
        }
    }

    @Test
    public void resume_last_needs_a_last_session() throws IOException {
        String resume = body(PLUGIN, "public void resumeLast(PluginCall call)");
        assertTrue(resume.contains("\"no_session\""));
        assertTrue(resume.indexOf("onMain(call,") > resume.indexOf("\"no_session\""));
        assertTrue(resume.contains("PlayerCommands.RESUME_LAST"));
    }

    @Test
    public void saved_positions_are_relayed() throws IOException {
        String events = body(PLUGIN, "public ListenableFuture<SessionResult> onCustomCommand(");
        assertTrue(events.contains("PlayerCommands.POSITION_SAVED"));
        assertTrue(events.contains("notifyListeners(\"positionSaved\""));
    }

    @Test
    public void a_closed_video_plays_as_sound_only() throws IOException {
        assertTrue(read(OVERLAY).contains("setTrackTypeDisabled(C.TRACK_TYPE_VIDEO, true)"));
    }

    @Test
    public void full_screen_leaves_with_back() throws IOException {
        assertTrue(read(OVERLAY).contains("getOnBackPressedDispatcher().addCallback("));
    }

    @Test
    public void the_floating_window_snaps_and_taps() throws IOException {
        String overlay = read(OVERLAY);
        assertTrue(overlay.contains("FloatSnap.snap("));
        assertTrue(overlay.contains("FloatSnap.isTap("));
        assertTrue(overlay.contains("getScaledTouchSlop()"));
    }

    @Test
    public void the_close_button_is_named_and_48dp() throws IOException {
        String overlay = read(OVERLAY);
        assertTrue(overlay.contains("strings.get(\"close_video\")"));
        assertTrue(overlay.contains("48"));
    }

    @Test
    public void the_window_can_be_made_smaller() throws IOException {
        String overlay = read(OVERLAY);
        assertTrue(overlay.contains("strings.get(\"reduce_video\")"));
        assertTrue(overlay.contains("strings.get(\"enlarge_video\")"));
        assertTrue(overlay.contains("private boolean reduced;"));
        assertTrue(Pattern.compile("FloatSnap\\.size\\([^;]*\\breduced\\)").matcher(overlay).find());
    }

    @Test
    public void talkback_can_open_and_move_the_window() throws IOException {
        String overlay = read(OVERLAY);
        assertTrue(overlay.contains("setContentDescription(strings.get(\"video_window\"))"));
        assertTrue(overlay.contains("ViewCompat.addAccessibilityAction("));
        for (String key : new String[] {"full_screen", "move_left", "move_right"}) {
            assertTrue(key, Pattern.compile("ViewCompat\\.addAccessibilityAction\\([^;]*strings\\.get\\(\"" + key + "\"\\)")
                .matcher(overlay).find());
        }
        assertTrue(overlay.contains("FloatSnap.toEdge("));
    }

    @Test
    public void the_overlay_stays_over_the_webview() throws IOException {
        String overlay = read(OVERLAY);
        assertTrue(overlay.contains("addOnLayoutChangeListener("));
        assertTrue(overlay.contains("setClipChildren(true)"));
        String setVideoMode = body(PLUGIN, "public void setVideoMode(PluginCall call)");
        assertTrue(setVideoMode.contains("OverlayRect.offset("));
        assertEquals(2, count(setVideoMode, "getLocationInWindow("));
    }

    @Test
    public void the_buttons_sit_in_a_bar_above_the_video() throws IOException {
        String layout = body(OVERLAY, "private void layout()");
        assertTrue(layout.contains("video.topMargin = floating ? bar : 0;"));
        assertTrue(layout.contains("FloatSnap.size(boundsW(), boundsH(), videoWidth(), videoHeight(), bar, reduced)"));
        assertTrue(read(OVERLAY).contains("frame.setOnTouchListener(this::onTouch);"));
    }

    @Test
    public void the_floating_window_starts_clear_of_the_mini_player() throws IOException {
        String layout = body(OVERLAY, "private void layout()");
        assertTrue(layout.contains("floatY = margin;"));
        assertFalse(layout.contains("floatY = boundsH()"));
    }

    @Test
    public void the_shrink_button_is_not_the_full_screen_glyph() throws IOException {
        String overlay = read(OVERLAY);
        assertTrue(overlay.contains("R.drawable.ic_video_reduce"));
        assertTrue(overlay.contains("R.drawable.ic_video_enlarge"));
        assertFalse(overlay.contains("exo_icon_fullscreen"));
        for (String name : new String[] {"ic_video_reduce", "ic_video_enlarge"}) {
            assertTrue(name, Files.exists(Paths.get("src/main/res/drawable/" + name + ".xml")));
        }
    }

    @Test
    public void talkback_meets_the_video_once_and_not_the_page_under_full_screen() throws IOException {
        String overlay = read(OVERLAY);
        assertTrue(body(OVERLAY, "private void layout()").contains("hidePage(shown && FULL.equals(mode));"));
        assertTrue(body(OVERLAY, "void release()").contains("hidePage(false);"));
        String hide = body(OVERLAY, "private void hidePage(boolean hide)");
        assertTrue(hide.contains("webView.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS)"));
        assertTrue(hide.contains("webView.setImportantForAccessibility(pageImportance)"));
        assertTrue(Pattern.compile("view\\.setImportantForAccessibility\\(INLINE\\.equals\\(mode\\)\\s*\\?\\s*"
            + "View\\.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS").matcher(overlay).find());
    }
}
