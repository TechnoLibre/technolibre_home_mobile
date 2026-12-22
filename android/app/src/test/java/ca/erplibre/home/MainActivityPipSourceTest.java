package ca.erplibre.home;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

/**
 * Source check on the picture-in-picture of the media player, whose
 * activity callbacks need a device: the activity hands Home and each PiP
 * change to the player plugin, the API 26 and 31 classes stay in
 * PipControl behind version checks, and a closed PiP window leaves the
 * sound alone and stays closed for that item.
 */
public class MainActivityPipSourceTest {

    /** Gradle runs unit tests from the module directory. */
    private static final Path ACTIVITY = Paths.get("src/main/java/ca/erplibre/home/MainActivity.java");
    private static final Path PLUGIN = Paths.get("src/main/java/ca/erplibre/home/media/MediaPlayerPlugin.java");
    private static final Path CONTROL = Paths.get("src/main/java/ca/erplibre/home/media/PipControl.java");
    private static final Path OVERLAY = Paths.get("src/main/java/ca/erplibre/home/media/VideoOverlay.java");

    private static String read(Path path) throws IOException {
        return new String(Files.readAllBytes(path), StandardCharsets.UTF_8);
    }

    /** From {@code signature} up to the brace that closes its body. */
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
    public void the_activity_offers_pip_for_the_player() throws IOException {
        String leave = body(ACTIVITY, "protected void onUserLeaveHint()");
        assertTrue(leave.contains("super.onUserLeaveHint();"));
        assertTrue(leave.contains("MediaPlayerPlugin"));
        assertTrue(leave.contains(".onUserLeaveHint();"));
        String lookup = body(ACTIVITY, "private MediaPlayerPlugin mediaPlayer()");
        assertTrue(lookup.contains("getPlugin(\"MediaPlayer\")"));
        assertTrue(lookup.contains("instanceof MediaPlayerPlugin"));
        String changed = body(ACTIVITY, "public void onPictureInPictureModeChanged(");
        int player = changed.indexOf("player.onPipModeChanged(isInPictureInPictureMode)");
        int probe = changed.indexOf("callProbe.onPipModeChanged(");
        assertTrue("the player hears the PiP change", player >= 0);
        assertTrue("the call probe still hears it", probe >= 0);
        assertTrue("the player first", player < probe);
    }

    @Test
    public void pip_classes_stay_out_of_the_plugin_signatures() throws IOException {
        String plugin = read(PLUGIN);
        assertFalse(plugin.contains("PictureInPictureParams"));
        assertFalse(plugin.contains("Rational"));
        String control = read(CONTROL);
        assertTrue(control.contains("Build.VERSION_CODES.S"));
        assertTrue(control.contains("Build.VERSION_CODES.O"));
        assertTrue(body(PLUGIN, "public void onUserLeaveHint()").contains("Build.VERSION_CODES.S"));
    }

    @Test
    public void a_closed_pip_window_leaves_sound() throws IOException {
        String stop = body(OVERLAY, "void onHostStop(boolean inPip)");
        assertTrue(stop.contains("if (!inPip)"));
        assertTrue(stop.contains("hostStopped = true;"));
    }

    /**
     * A stop reported while still in PiP, before the PiP's end: the end
     * finds the activity stopped, so neither it nor a later apply shows
     * the host or turns the video track back on before onHostStart.
     */
    @Test
    public void a_pip_ending_after_the_stop_keeps_the_video_off() throws IOException {
        String stop = body(OVERLAY, "void onHostStop(boolean inPip)");
        int marked = stop.indexOf("activityStopped = true;");
        assertTrue("every stop is marked", marked >= 0);
        assertTrue("in PiP too", marked < stop.indexOf("if (!inPip)"));
        assertTrue(body(OVERLAY, "void onHostStart()").contains("activityStopped = false;"));
        String pip = body(OVERLAY, "void onPip(boolean active)");
        int kept = pip.indexOf("if (!active) hostStopped = activityStopped;");
        assertTrue("the PiP's end keeps the stop", kept >= 0);
        assertTrue("before the layout", kept < pip.indexOf("layout();"));
        String layout = body(OVERLAY, "private void layout()");
        assertTrue(layout.contains("soundOnly(NONE.equals(mode) || hostStopped);"));
        assertTrue(layout.contains("&& !hostStopped &&"));
    }

    @Test
    public void a_closed_pip_window_stays_closed_for_that_item() throws IOException {
        String close = body(OVERLAY, "if (pipExit.dismissed()");
        assertTrue(close.contains("apply(NONE, null);"));
        assertTrue(close.contains("listener.modeChanged(NONE, \"close\");"));
        assertTrue(body(OVERLAY, "void onHostStop(boolean inPip)").contains("closeIfDismissed()"));
        assertTrue(body(OVERLAY, "void onPip(boolean active)").contains("closeIfDismissed()"));
        assertTrue(body(PLUGIN, "protected void handleOnResume()").contains("onHostResume()"));
        assertTrue(body(PLUGIN, "public void onPipModeChanged(boolean active)").contains("overlay.onPip(active)"));
    }

    @Test
    public void the_pip_params_follow_each_state_and_mode() throws IOException {
        assertTrue(body(PLUGIN, "private void overlayChanged(").contains("updatePip()"));
        assertTrue(body(PLUGIN, "public void onEvents(").contains("updatePip()"));
        assertTrue(body(PLUGIN, "public void setVideoMode(").contains("updatePip()"));
        assertTrue(body(PLUGIN, "private void updatePip()").contains("PipControl.update("));
    }
}
