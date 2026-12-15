package ca.erplibre.home.map;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

/**
 * Source check on CompassPlugin, whose lifecycle hooks need a Capacitor
 * bridge to run. The sensors stop when the activity pauses or the plugin
 * goes away, and a heading is never retained: a listener added later
 * waits for the next reading rather than receiving a stale one.
 */
public class CompassPluginSourceTest {

    /** Gradle runs unit tests from the module directory. */
    private static final Path PLUGIN =
        Paths.get("src/main/java/ca/erplibre/home/map/CompassPlugin.java");

    private static String source() throws IOException {
        return new String(Files.readAllBytes(PLUGIN), StandardCharsets.UTF_8);
    }

    private static String body(String signature) throws IOException {
        String src = source();
        int at = src.indexOf(signature);
        assertTrue(signature + " exists", at >= 0);
        return src.substring(at, src.indexOf("\n    }", at));
    }

    @Test
    public void pause_unregisters_the_sensors() throws IOException {
        assertTrue(body("protected void handleOnPause()").contains("unregisterListener"));
    }

    @Test
    public void destroy_unregisters_the_sensors() throws IOException {
        assertTrue(body("protected void handleOnDestroy()").contains("unregisterListener"));
    }

    @Test
    public void heading_is_never_retained() throws IOException {
        assertFalse(source().matches("(?s).*notifyListeners\\(\\s*\"heading\"[^;]*,\\s*true\\s*\\).*"));
    }

    @Test
    public void start_does_not_register_while_paused() throws IOException {
        String start = body("public void start(PluginCall call)");
        assertTrue(start.contains("paused"));
        assertTrue(start.contains("synchronized"));
    }

    @Test
    public void pause_marks_the_plugin_paused() throws IOException {
        String pause = body("protected void handleOnPause()");
        assertTrue(pause.contains("paused = true"));
        assertTrue(pause.contains("synchronized"));
    }

    @Test
    public void resume_registers_only_when_started_and_not_paused() throws IOException {
        String resume = body("protected void handleOnResume()");
        assertTrue(resume.contains("paused = false"));
        assertTrue(resume.contains("if (started) register()"));
        assertTrue(resume.contains("synchronized"));
    }

    /**
     * A magnetometer already calibrated may never call onAccuracyChanged
     * after its registration: each of its readings carries the status too.
     * The listener is an anonymous class, so its method ends at the first
     * brace indented by eight spaces.
     */
    @Test
    public void magnetic_reading_updates_the_accuracy() throws IOException {
        String listener = body("public void onSensorChanged(SensorEvent event)");
        String changed = listener.substring(0, listener.indexOf("\n        }"));
        assertTrue(changed.matches("(?s).*TYPE_MAGNETIC_FIELD.*magneticStatus\\s*=\\s*event\\.accuracy.*"));
    }

    @Test
    public void stop_and_destroy_clear_started_under_the_lock() throws IOException {
        assertTrue(body("public void stop(PluginCall call)").contains("synchronized"));
        String destroy = body("protected void handleOnDestroy()");
        assertTrue(destroy.contains("synchronized"));
        assertTrue(destroy.contains("paused = true"));
    }
}
