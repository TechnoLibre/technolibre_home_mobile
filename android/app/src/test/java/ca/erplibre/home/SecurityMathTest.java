package ca.erplibre.home;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Pure rules behind SecurityPlugin, run without Android, and a source
 * check of the plugin and its reader, which need a device to run.
 */
public class SecurityMathTest {

    @Test
    public void encryption_names_each_documented_state() {
        assertEquals("unsupported", SecurityMath.encryption(0));
        assertEquals("inactive", SecurityMath.encryption(1));
        assertEquals("activating", SecurityMath.encryption(2));
        assertEquals("active", SecurityMath.encryption(3));
        assertEquals("default_key", SecurityMath.encryption(4));
        assertEquals("per_user", SecurityMath.encryption(5));
        assertNull(SecurityMath.encryption(6));
        assertNull(SecurityMath.encryption(-1));
    }

    @Test
    public void test_keys_is_one_tag_of_the_list() {
        assertTrue(SecurityMath.testKeys("test-keys"));
        assertTrue(SecurityMath.testKeys("dev-keys, test-keys"));
        assertFalse(SecurityMath.testKeys("release-keys"));
        assertFalse(SecurityMath.testKeys("not-test-keys"));
        assertFalse(SecurityMath.testKeys(""));
        assertFalse(SecurityMath.testKeys(null));
    }

    @Test
    public void su_found_keeps_the_list_order() {
        Set<String> present = new HashSet<>(Arrays.asList("/su/bin/su", "/system/xbin/su"));
        assertEquals(Arrays.asList("/system/xbin/su", "/su/bin/su"), SecurityMath.suFound(present::contains));
        assertEquals(Collections.emptyList(), SecurityMath.suFound(p -> false));
        List<String> all = SecurityMath.suFound(p -> true);
        assertEquals(SecurityMath.SU_PATHS.length, all.size());
        for (String path : all) assertTrue(path, path.endsWith("/su"));
    }

    @Test
    public void install_allowed_only_for_mode_allowed() {
        assertTrue(SecurityMath.installAllowed(0));
        assertFalse(SecurityMath.installAllowed(1));
        assertFalse(SecurityMath.installAllowed(2));
        // MODE_DEFAULT: Android grants « install unknown apps » only on MODE_ALLOWED
        assertFalse(SecurityMath.installAllowed(3));
    }

    @Test
    public void valid_package_refuses_what_is_not_a_package_name() {
        assertTrue(SecurityMath.validPackage("org.example.files"));
        assertTrue(SecurityMath.validPackage("a.b_c.D9"));
        assertFalse(SecurityMath.validPackage("single"));
        assertFalse(SecurityMath.validPackage("org.example/../x"));
        assertFalse(SecurityMath.validPackage("org.example files"));
        assertFalse(SecurityMath.validPackage(".org.example"));
        assertFalse(SecurityMath.validPackage(""));
        assertFalse(SecurityMath.validPackage(null));
    }

    @Test
    public void settings_actions_go_from_precise_to_broad() {
        assertArrayEquals(new String[] {"android.app.action.SET_NEW_PASSWORD",
                "android.settings.SECURITY_SETTINGS", "android.settings.SETTINGS"},
            SecurityMath.settingsActions("screen_lock", 34));
        assertArrayEquals(new String[] {"android.settings.SECURITY_SETTINGS", "android.settings.SETTINGS"},
            SecurityMath.settingsActions("security", 34));
        assertArrayEquals(new String[] {"android.settings.APPLICATION_DEVELOPMENT_SETTINGS",
                "android.settings.SETTINGS"},
            SecurityMath.settingsActions("developer", 24));
        assertArrayEquals(new String[] {"android.settings.SYSTEM_UPDATE_SETTINGS",
                "android.settings.DEVICE_INFO_SETTINGS", "android.settings.SETTINGS"},
            SecurityMath.settingsActions("system_update", 30));
    }

    @Test
    public void unknown_sources_is_per_app_from_android_8() {
        assertArrayEquals(new String[] {"android.settings.MANAGE_UNKNOWN_APP_SOURCES",
                "android.settings.SECURITY_SETTINGS"},
            SecurityMath.settingsActions("unknown_sources", 26));
        assertArrayEquals(new String[] {"android.settings.SECURITY_SETTINGS", "android.settings.SETTINGS"},
            SecurityMath.settingsActions("unknown_sources", 25));
        assertTrue(SecurityMath.perAppScreen("unknown_sources", 26));
        assertFalse(SecurityMath.perAppScreen("unknown_sources", 25));
        assertFalse(SecurityMath.perAppScreen("security", 34));
    }

    @Test
    public void settings_actions_refuse_an_unknown_screen() {
        assertNull(SecurityMath.settingsActions("bootloader", 34));
        assertNull(SecurityMath.settingsActions(null, 34));
    }

    @Test
    public void system_handler_is_the_first_system_app_only() {
        // FLAG_SYSTEM = 1, FLAG_UPDATED_SYSTEM_APP = 0x80 (ApplicationInfo)
        assertTrue(SecurityMath.isSystemApp(1));
        assertTrue(SecurityMath.isSystemApp(0x80));
        assertFalse(SecurityMath.isSystemApp(0));
        assertFalse(SecurityMath.isSystemApp(0x4));
        // An installed app listed first never wins over the system settings
        assertEquals(1, SecurityMath.firstSystemHandler(new int[] {0x4, 0x81}));
        assertEquals(0, SecurityMath.firstSystemHandler(new int[] {1, 0}));
        // Only non-system apps declare the action: nothing is started
        assertEquals(-1, SecurityMath.firstSystemHandler(new int[] {0, 0x4}));
        assertEquals(-1, SecurityMath.firstSystemHandler(new int[0]));
        assertEquals(-1, SecurityMath.firstSystemHandler(null));
    }

    @Test
    public void manifest_queries_every_settings_action() throws Exception {
        String manifest = read("src/main/AndroidManifest.xml");
        String queries = manifest.substring(manifest.indexOf("<queries>"), manifest.indexOf("</queries>"));
        for (java.lang.reflect.Field field : SecurityMath.class.getDeclaredFields()) {
            if (!field.getName().startsWith("SCREEN_") || field.getType() != String.class) continue;
            field.setAccessible(true);
            String screen = (String) field.get(null);
            for (int sdk : new int[] {24, 26, 30, 31, 36}) {
                String[] actions = SecurityMath.settingsActions(screen, sdk);
                if (actions == null) continue;
                for (String action : actions) {
                    assertTrue(screen + " needs <queries> for " + action,
                        queries.contains("<action android:name=\"" + action + "\" />"));
                }
            }
        }
    }

    @Test
    public void plugin_starts_only_the_system_handler() throws IOException {
        String plugin = read("src/main/java/ca/erplibre/home/SecurityPlugin.java");
        assertTrue(plugin.contains("SecurityMath.firstSystemHandler(flags)"));
        assertTrue(plugin.contains("intent.setClassName(target.packageName, target.name)"));
        assertTrue(plugin.contains("if (pick < 0) return false;"));
    }

    // ── Source checks ────────────────────────────────────────────────────────

    private static String read(String path) throws IOException {
        return new String(Files.readAllBytes(Paths.get(path)), StandardCharsets.UTF_8);
    }

    @Test
    public void plugin_is_registered_and_rejects_with_codes() throws IOException {
        String main = read("src/main/java/ca/erplibre/home/MainActivity.java");
        assertTrue(main.contains("registerPlugin(SecurityPlugin.class);"));
        String plugin = read("src/main/java/ca/erplibre/home/SecurityPlugin.java");
        assertTrue(plugin.contains("\"read_failed\""));
        assertTrue(plugin.contains("\"bad_screen\""));
        assertTrue(plugin.contains("\"no_settings\""));
        assertTrue(plugin.contains("ActivityNotFoundException | SecurityException"));
    }

    @Test
    public void reader_asks_no_permission_and_writes_no_setting() throws IOException {
        String reader = read("src/main/java/ca/erplibre/home/DeviceSecurityReader.java");
        assertFalse(reader.contains("Settings.Global.put"));
        assertFalse(reader.contains("Settings.Secure.put"));
        assertFalse(reader.contains("requestPermissions"));
        // Wireless debugging is read only where Android has the setting
        assertTrue(reader.contains("SDK_INT >= SecurityMath.WIRELESS_DEBUGGING_SDK"));
    }
}
