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
 * Source check on DeviceStatsPlugin, whose lifecycle hooks need a Capacitor
 * bridge to run. Live sensors and GNSS stop when the activity pauses or the
 * plugin goes away and come back at the resume only if still started; a
 * start that lands while paused waits for the resume. No event is retained,
 * so a listener added later waits for the next reading.
 */
public class DeviceStatsPluginSourceTest {

    /** Gradle runs unit tests from the module directory. */
    private static final Path PLUGIN =
        Paths.get("src/main/java/ca/erplibre/home/DeviceStatsPlugin.java");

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
    public void get_stats_is_kept() throws IOException {
        String stats = body("public void getStats(PluginCall call)");
        for (String key : new String[] {"ramTotal", "ramUsed", "ramAvail", "ramPct",
                "cpuPct", "netRxBytesPerSec", "netTxBytesPerSec"}) {
            assertTrue(key, stats.contains("\"" + key + "\""));
        }
    }

    @Test
    public void pause_unregisters_sensors_and_gnss() throws IOException {
        String pause = body("protected void handleOnPause()");
        assertTrue(pause.contains("paused = true"));
        assertTrue(pause.contains("synchronized"));
        assertTrue(pause.contains("unregisterSensors()"));
        assertTrue(pause.contains("unregisterGnss()"));
    }

    @Test
    public void destroy_stops_everything_for_good() throws IOException {
        String destroy = body("protected void handleOnDestroy()");
        assertTrue(destroy.contains("synchronized"));
        assertTrue(destroy.contains("paused = true"));
        assertTrue(destroy.contains("sensorsStarted = false"));
        assertTrue(destroy.contains("gnssStarted = false"));
        assertTrue(destroy.contains("unregisterSensors()"));
        assertTrue(destroy.contains("unregisterGnss()"));
    }

    @Test
    public void resume_registers_only_what_was_started() throws IOException {
        String resume = body("protected void handleOnResume()");
        assertTrue(resume.contains("paused = false"));
        assertTrue(resume.contains("if (sensorsStarted) registerSensors()"));
        assertTrue(resume.contains("if (gnssStarted) registerGnss()"));
        assertTrue(resume.contains("synchronized"));
    }

    @Test
    public void starts_wait_for_the_resume_under_the_lock() throws IOException {
        for (String sig : new String[] {"public void startSensors(PluginCall call)",
                "public void startGnss(PluginCall call)"}) {
            String start = body(sig);
            assertTrue(sig, start.contains("synchronized"));
            assertTrue(sig, start.contains("paused"));
        }
    }

    @Test
    public void stops_unregister_under_the_lock() throws IOException {
        String stopSensors = body("public void stopSensors(PluginCall call)");
        assertTrue(stopSensors.contains("synchronized"));
        assertTrue(stopSensors.contains("sensorsStarted = false"));
        assertTrue(stopSensors.contains("unregisterSensors()"));
        String stopGnss = body("public void stopGnss(PluginCall call)");
        assertTrue(stopGnss.contains("synchronized"));
        assertTrue(stopGnss.contains("gnssStarted = false"));
        assertTrue(stopGnss.contains("unregisterGnss()"));
    }

    @Test
    public void unregistering_gnss_removes_the_callback_and_the_location_updates() throws IOException {
        String unregister = body("private void unregisterGnss()");
        assertTrue(unregister.contains("unregisterGnssStatusCallback"));
        assertTrue(unregister.contains("removeUpdates"));
        assertTrue(body("private void unregisterSensors()").contains("unregisterListener"));
    }

    @Test
    public void gnss_needs_fine_location() throws IOException {
        String start = body("public void startGnss(PluginCall call)");
        assertTrue(start.contains("ACCESS_FINE_LOCATION"));
        assertTrue(start.contains("\"no_location_permission\""));
    }

    @Test
    public void events_are_never_retained() throws IOException {
        String src = source();
        assertFalse(src.matches("(?s).*notifyListeners\\(\\s*\"sensor\"[^;]*,\\s*true\\s*\\).*"));
        assertFalse(src.matches("(?s).*notifyListeners\\(\\s*\"gnss\"[^;]*,\\s*true\\s*\\).*"));
    }

    @Test
    public void bluetooth_connect_is_asked_only_through_its_alias() throws IOException {
        String src = source();
        assertTrue("alias constant", src.contains("static final String BLUETOOTH = \"bluetooth\""));
        assertTrue("alias declared on the plugin", src.matches(
            "(?s).*@Permission\\(\\s*alias\\s*=\\s*DeviceStatsPlugin\\.BLUETOOTH\\s*,"
                + "\\s*strings\\s*=\\s*\\{\\s*Manifest\\.permission\\.BLUETOOTH_CONNECT\\s*\\}.*"));
        // The page asks through Capacitor's requestPermissions; the plugin never does.
        assertFalse(src.contains("requestPermissionForAlias"));
        assertFalse(src.contains("requestAllPermissions"));
    }

    @Test
    public void read_phone_state_is_asked_only_through_its_alias() throws IOException {
        String src = source();
        assertTrue("alias constant", src.contains("static final String PHONE = \"phone\""));
        assertTrue("alias declared on the plugin", src.matches(
            "(?s).*@Permission\\(\\s*alias\\s*=\\s*DeviceStatsPlugin\\.PHONE\\s*,"
                + "\\s*strings\\s*=\\s*\\{\\s*Manifest\\.permission\\.READ_PHONE_STATE\\s*\\}.*"));
        // The cellular type reads null with typeNeedsPermission until it is granted.
        String cellular = body("private JSObject cellularInfo()");
        assertTrue(cellular.contains("granted(Manifest.permission.READ_PHONE_STATE)"));
        assertTrue(cellular.contains("typeNeedsPermission = true"));
    }

    @Test
    public void an_unreadable_gpu_file_is_not_read_again() throws IOException {
        String gpu = body("private Double readGpuBusy()");
        assertTrue(gpu.contains("gpuUnreadable"));
        assertFalse("no log at each refresh", gpu.contains("Log."));
    }
}
