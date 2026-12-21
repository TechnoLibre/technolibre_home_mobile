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
        assertArrayEquals(new String[] {"android.settings.DEVICE_INFO_SETTINGS", "android.settings.SETTINGS"},
            SecurityMath.settingsActions("device_info", 24));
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
    public void wifi_security_names_each_documented_type() {
        assertEquals("open", SecurityMath.wifiSecurity(0));
        assertEquals("wep", SecurityMath.wifiSecurity(1));
        assertEquals("psk", SecurityMath.wifiSecurity(2));
        assertEquals("enterprise", SecurityMath.wifiSecurity(3));
        assertEquals("sae", SecurityMath.wifiSecurity(4));
        assertEquals("enterprise", SecurityMath.wifiSecurity(5));
        assertEquals("owe", SecurityMath.wifiSecurity(6));
        assertEquals("wapi", SecurityMath.wifiSecurity(7));
        assertEquals("wapi", SecurityMath.wifiSecurity(8));
        assertEquals("enterprise", SecurityMath.wifiSecurity(9));
        assertEquals("enterprise", SecurityMath.wifiSecurity(10));
        assertEquals("enterprise", SecurityMath.wifiSecurity(11));
        assertEquals("enterprise", SecurityMath.wifiSecurity(12));
        assertEquals("dpp", SecurityMath.wifiSecurity(13));
        assertNull(SecurityMath.wifiSecurity(-1));
        assertNull(SecurityMath.wifiSecurity(14));
    }

    @Test
    public void scan_security_reads_the_capabilities_and_keeps_the_weaker_mode() {
        assertEquals("psk", SecurityMath.scanSecurity("[WPA2-PSK-CCMP][RSN-PSK-CCMP][ESS]"));
        assertEquals("psk", SecurityMath.scanSecurity("[WPA-PSK-TKIP+CCMP][WPA2-PSK-TKIP+CCMP][ESS]"));
        assertEquals("wpa", SecurityMath.scanSecurity("[WPA-PSK-TKIP][ESS]"));
        // WPA3 transition mode: a WPA2 client joins with the password alone
        assertEquals("psk", SecurityMath.scanSecurity("[RSN-PSK+SAE-CCMP][ESS]"));
        assertEquals("sae", SecurityMath.scanSecurity("[RSN-SAE-CCMP][ESS]"));
        assertEquals("enterprise", SecurityMath.scanSecurity("[WPA2-EAP-CCMP][RSN-EAP-CCMP][ESS]"));
        assertEquals("owe", SecurityMath.scanSecurity("[RSN-OWE-CCMP][ESS]"));
        assertEquals("wep", SecurityMath.scanSecurity("[WEP][ESS]"));
        assertEquals("wapi", SecurityMath.scanSecurity("[WAPI-PSK-SMS4]"));
        assertEquals("open", SecurityMath.scanSecurity("[ESS]"));
        assertEquals("open", SecurityMath.scanSecurity(""));
        assertNull(SecurityMath.scanSecurity(null));
    }

    @Test
    public void private_dns_mode_keeps_the_three_known_values() {
        assertEquals("off", SecurityMath.privateDnsMode("off"));
        assertEquals("opportunistic", SecurityMath.privateDnsMode("opportunistic"));
        assertEquals("hostname", SecurityMath.privateDnsMode("hostname"));
        assertNull(SecurityMath.privateDnsMode("strict"));
        assertNull(SecurityMath.privateDnsMode(""));
        assertNull(SecurityMath.privateDnsMode(null));
    }

    @Test
    public void user_ca_is_an_alias_under_user() {
        assertTrue(SecurityMath.userCa("user:a1b2c3d4.0"));
        assertFalse(SecurityMath.userCa("system:a1b2c3d4.0"));
        assertFalse(SecurityMath.userCa("User:a1b2c3d4.0"));
        assertFalse(SecurityMath.userCa(null));
    }

    @Test
    public void subject_label_prefers_cn_then_o() {
        assertEquals("Autorité d'essai", SecurityMath.subjectLabel("CN=Autorité d'essai,O=Exemple,C=CA"));
        assertEquals("Exemple, inc.", SecurityMath.subjectLabel("OU=Labo,O=Exemple\\, inc.,C=CA"));
        assertEquals("a+b", SecurityMath.subjectLabel("C=CA,cn=a+b"));
        assertEquals("C=CA", SecurityMath.subjectLabel("C=CA"));
        assertNull(SecurityMath.subjectLabel(""));
        assertNull(SecurityMath.subjectLabel(null));
    }

    @Test
    public void network_screens_go_from_precise_to_broad() {
        assertArrayEquals(new String[] {"android.settings.WIFI_SETTINGS", "android.settings.WIRELESS_SETTINGS",
                "android.settings.SETTINGS"},
            SecurityMath.settingsActions("wifi", 34));
        assertArrayEquals(new String[] {"android.settings.VPN_SETTINGS", "android.settings.WIRELESS_SETTINGS",
                "android.settings.SETTINGS"},
            SecurityMath.settingsActions("vpn", 34));
        assertArrayEquals(new String[] {"android.settings.WIRELESS_SETTINGS", "android.settings.SETTINGS"},
            SecurityMath.settingsActions("private_dns", 34));
        assertArrayEquals(new String[] {"com.android.settings.TRUSTED_CREDENTIALS_USER",
                "android.settings.SECURITY_SETTINGS", "android.settings.SETTINGS"},
            SecurityMath.settingsActions("user_credentials", 34));
        assertArrayEquals(new String[] {"android.settings.LOCATION_SOURCE_SETTINGS", "android.settings.SETTINGS"},
            SecurityMath.settingsActions("location", 26));
        assertFalse(SecurityMath.perAppScreen("wifi", 34));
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
    public void app_check_reads_the_backup_flag_of_the_app_itself() throws IOException {
        String plugin = read("src/main/java/ca/erplibre/home/SecurityPlugin.java");
        assertTrue(plugin.contains("getContext().getApplicationInfo()"));
        assertTrue(plugin.contains("(ai.flags & ApplicationInfo.FLAG_ALLOW_BACKUP) != 0"));
        assertTrue(plugin.contains("ai.targetSdkVersion"));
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

    @Test
    public void network_reader_asks_no_permission_and_writes_no_setting() throws IOException {
        String reader = read("src/main/java/ca/erplibre/home/NetworkSecurityReader.java");
        assertFalse(reader.contains("Settings.Global.put"));
        assertFalse(reader.contains("requestPermissions"));
        // The security type comes from the connection from Android 12, from a scan below
        assertTrue(reader.contains("SDK_INT >= SecurityMath.CURRENT_SECURITY_TYPE_SDK"));
        assertTrue(reader.contains("\"AndroidCAStore\""));
        assertTrue(reader.contains("BuildConfig.TRUST_USER_CA"));
        String plugin = read("src/main/java/ca/erplibre/home/SecurityPlugin.java");
        assertTrue(plugin.contains("NetworkSecurityReader.networkCheck(getContext())"));
    }

    @Test
    public void trust_user_ca_follows_the_bench_property() throws IOException {
        String gradle = read("build.gradle");
        assertTrue(gradle.contains("buildConfigField \"boolean\", \"TRUST_USER_CA\", \"${trustUserCa}\""));
        assertTrue(gradle.indexOf("def trustUserCa") < gradle.indexOf("\"TRUST_USER_CA\""));
    }
}
