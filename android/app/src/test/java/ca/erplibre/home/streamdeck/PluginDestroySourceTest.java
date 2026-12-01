package ca.erplibre.home.streamdeck;

import static org.junit.Assert.*;
import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

/**
 * Source check on StreamDeckPlugin.handleOnDestroy, which needs a
 * Capacitor bridge to run. A plugin going away closes every open deck
 * with the owner reason app_destroyed, which ReattachPolicy never
 * retries, stops listening to hotplug and fails the permission waits.
 */
public class PluginDestroySourceTest {

    /** Gradle runs unit tests from the module directory. */
    private static final Path PLUGIN =
        Paths.get("src/main/java/ca/erplibre/home/streamdeck/StreamDeckPlugin.java");

    private static String onDestroyBody() throws IOException {
        String src = new String(Files.readAllBytes(PLUGIN), StandardCharsets.UTF_8);
        int at = src.indexOf("protected void handleOnDestroy()");
        assertTrue("handleOnDestroy exists", at >= 0);
        return src.substring(at, src.indexOf("\n    }", at));
    }

    @Test
    public void destroy_closes_every_session_as_app_destroyed() throws IOException {
        assertTrue(onDestroyBody().contains("closeSessions(registry.sessions(), \"app_destroyed\""));
    }

    @Test
    public void destroy_detaches_hotplug_and_closes_the_permission_waits() throws IOException {
        String body = onDestroyBody();
        assertTrue(body.contains("hotplug.detach("));
        assertTrue(body.contains("permissions.close()"));
    }

    @Test
    public void app_destroyed_is_an_owner_close_never_retried() {
        assertFalse(ReattachPolicy.isSelfClose("app_destroyed"));
    }
}
