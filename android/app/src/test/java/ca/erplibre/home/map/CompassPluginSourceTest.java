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
}
