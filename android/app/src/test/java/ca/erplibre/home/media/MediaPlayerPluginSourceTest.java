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
 * one JSON custom command. The saved positions and the last session are
 * read from the player's prefs without binding the service; forgetting a
 * root or putting the last queue away writes the prefs directly when no
 * service runs. Every plugin method has its bridge function, and the
 * plugin is registered.
 */
public class MediaPlayerPluginSourceTest {

    /** Gradle runs unit tests from the module directory. */
    private static final Path PLUGIN =
        Paths.get("src/main/java/ca/erplibre/home/media/MediaPlayerPlugin.java");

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
        assertEquals("the plugin declares its seventeen methods", 17, methods);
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
        String adjust = body(PLUGIN, "public void adjustVolume(PluginCall call)");
        assertTrue(adjust.contains("AudioManager.STREAM_MUSIC"));
        assertTrue(adjust.contains("VolumeStep.adjustOf("));
        assertTrue(adjust.contains("AudioManager.FLAG_SHOW_UI"));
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
}
