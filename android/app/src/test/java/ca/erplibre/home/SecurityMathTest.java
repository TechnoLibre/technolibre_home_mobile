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
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.Stream;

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
    public void app_details_opens_per_app_and_usage_access_resolves() throws IOException {
        assertArrayEquals(new String[] {"android.settings.APPLICATION_DETAILS_SETTINGS",
                "android.settings.MANAGE_APPLICATIONS_SETTINGS", "android.settings.SETTINGS"},
            SecurityMath.settingsActions("app_details", 24));
        assertTrue(SecurityMath.perAppScreen("app_details", 24));
        assertTrue(SecurityMath.perAppScreen("app_details", 36));
        assertArrayEquals(new String[] {"android.settings.USAGE_ACCESS_SETTINGS", "android.settings.SETTINGS"},
            SecurityMath.settingsActions("usage_access", 36));
        assertFalse(SecurityMath.perAppScreen("usage_access", 36));
        String manifest = read("src/main/AndroidManifest.xml");
        String queries = manifest.substring(manifest.indexOf("<queries>"), manifest.indexOf("</queries>"));
        assertTrue(queries.contains("<action android:name=\"android.settings.APPLICATION_DETAILS_SETTINGS\" />\n"
            + "            <data android:scheme=\"package\" />"));
        assertTrue(queries.contains("<action android:name=\"android.net.VpnService\" />"));
        String reader = read("src/main/java/ca/erplibre/home/AppAuditReader.java");
        assertTrue(reader.contains("PackageVisibility.installed("));
        assertTrue(reader.contains("PackageVisibility.installSource("));
        assertTrue(reader.contains("AppAuditMath.lastUsed("));
        assertTrue(reader.contains("AppAuditMath.keepSystemApp("));
        assertTrue(reader.contains("queryUsageStats("));
        assertFalse(reader.contains("requestPermissions"));
        assertFalse(reader.contains("Settings.Secure.put"));
        assertFalse(reader.contains("Settings.Global.put"));
        String plugin = read("src/main/java/ca/erplibre/home/SecurityPlugin.java");
        assertTrue(plugin.contains("AppAuditReader.audit(ctx, System.currentTimeMillis())"));
        assertTrue(plugin.contains("public void getAppAudit("));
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

    // ── The phone port scan ──────────────────────────────────────────────────

    /**
     * The code forms that open a listening socket or announce a service, in
     * Java and in Kotlin (a constructor call without {@code new}). Each needs
     * the call's parenthesis, so a comment that names a class does not match.
     */
    private static final java.util.regex.Pattern[] LISTENING_FORMS = {
        java.util.regex.Pattern.compile("\\bServerSocket\\s*\\("),
        java.util.regex.Pattern.compile("\\bcreateServerSocket\\s*\\("),
        java.util.regex.Pattern.compile("\\bServerSocketChannel\\.open\\s*\\("),
        java.util.regex.Pattern.compile("\\bDatagramSocket\\s*\\("),
        java.util.regex.Pattern.compile("\\bMulticastSocket\\s*\\("),
        java.util.regex.Pattern.compile("\\bLocalServerSocket\\s*\\("),
        java.util.regex.Pattern.compile("\\bHttpServer\\.create\\s*\\("),
        java.util.regex.Pattern.compile("\\bextends\\s+NanoHTTPD\\b|\\bNanoHTTPD\\s*\\("),
        java.util.regex.Pattern.compile("\\.registerService\\s*\\("),
    };

    /**
     * The one listening socket the app ships: the Wi-Fi Direct group of the
     * file transfer by NFC, in src/nfctransfer, which a -PnoNfcTransfer build
     * does not compile. It is bound to the group owner's address only, never
     * to every interface, and lives for one accepted transfer.
     */
    private static final Path TRANSFER_RADIO =
        Paths.get("src/nfctransfer/java/ca/erplibre/home/nfctransfer/TransferRadio.java");
    private static final String TRANSFER_LISTENER = "new ServerSocket(0, 1, info.groupOwnerAddress)";

    /** A plugin project of the build: {@code project(':name').projectDir = new File('<dir>')}. */
    private static final java.util.regex.Pattern PLUGIN_PROJECT =
        java.util.regex.Pattern.compile("projectDir = new File\\('([^']+)'\\)");

    /** The source folders a source set or a plugin project may hold. */
    private static final String[] SOURCE_DIRS = {"java", "kotlin"};

    /**
     * The source folders the app ships: the java and kotlin folders of every
     * source set but test and androidTest, the Cordova plugins folder, and
     * those of each plugin project that capacitor.settings.gradle includes in
     * the build (Capacitor itself among them). A package that sits in
     * node_modules without being a project of the build ships no code and is
     * not walked.
     */
    private static List<Path> shippedSourceRoots() throws IOException {
        List<Path> roots = new ArrayList<>();
        try (Stream<Path> sets = Files.list(Paths.get("src"))) {
            for (Path set : sets.sorted().collect(Collectors.toList())) {
                String name = set.getFileName().toString();
                if (name.equals("test") || name.equals("androidTest")) continue;
                for (String dir : SOURCE_DIRS) {
                    if (Files.isDirectory(set.resolve(dir))) roots.add(set.resolve(dir));
                }
            }
        }
        Path cordova = Paths.get("../capacitor-cordova-android-plugins/src");
        if (Files.isDirectory(cordova)) roots.add(cordova);
        java.util.regex.Matcher m = PLUGIN_PROJECT.matcher(read("../capacitor.settings.gradle"));
        while (m.find()) {
            Path main = Paths.get("..").resolve(m.group(1)).normalize().resolve("src/main");
            for (String dir : SOURCE_DIRS) {
                if (Files.isDirectory(main.resolve(dir))) roots.add(main.resolve(dir));
            }
        }
        return roots;
    }

    @Test
    public void app_opens_no_listening_socket() throws IOException {
        List<Path> roots = shippedSourceRoots();
        assertTrue("main is walked", roots.contains(Paths.get("src/main/java")));
        assertTrue("a plugin folder is walked", roots.stream().anyMatch(r -> r.toString().contains("node_modules")));
        List<String> found = new ArrayList<>();
        int files = 0;
        int kotlin = 0;
        for (Path root : roots) {
            List<Path> sources;
            try (Stream<Path> walk = Files.walk(root)) {
                sources = walk.filter(p -> p.toString().endsWith(".java") || p.toString().endsWith(".kt"))
                    .collect(Collectors.toList());
            }
            for (Path source : sources) {
                files++;
                if (source.toString().endsWith(".kt")) kotlin++;
                String code = new String(Files.readAllBytes(source), StandardCharsets.UTF_8);
                for (java.util.regex.Pattern form : LISTENING_FORMS) {
                    if (!form.matcher(code).find()) continue;
                    if (source.equals(TRANSFER_RADIO) && form == LISTENING_FORMS[0]) continue;
                    found.add(source + ": " + form.pattern());
                }
            }
        }
        assertTrue("sources are read", files > 0);
        assertTrue("Kotlin sources are read", kotlin > 0);
        assertEquals(Collections.emptyList(), found);
    }

    @Test
    public void transfer_listener_is_bound_to_the_group_only() throws IOException {
        String radio = read(TRANSFER_RADIO.toString());
        java.util.regex.Matcher m = LISTENING_FORMS[0].matcher(radio);
        int calls = 0;
        while (m.find()) calls++;
        assertEquals("one ServerSocket in the transfer's radio", 1, calls);
        assertTrue(radio.contains(TRANSFER_LISTENER));
        assertFalse(read("src/nonfctransfer/java/ca/erplibre/home/nfctransfer/TransferRadio.java")
            .contains("ServerSocket"));
    }

    @Test
    public void listening_forms_match_java_and_kotlin_calls_only() {
        String[] listening = {
            "ServerSocket s = new ServerSocket(8080);", "val s = ServerSocket(0)",
            "factory.createServerSocket(0)", "ServerSocketChannel.open()", "DatagramSocket(5353)",
            "new MulticastSocket(5353)", "LocalServerSocket(\"x\")", "HttpServer.create(addr, 0)",
            "class S extends NanoHTTPD {", "class S : NanoHTTPD(8080)", "nsd.registerService(info, 1, l)",
        };
        for (String code : listening) {
            assertTrue(code, Arrays.stream(LISTENING_FORMS).anyMatch(f -> f.matcher(code).find()));
        }
        String[] quiet = {
            "/** Opens no ServerSocket. */", "new Socket()", "SSLServerSocketFactory", "import java.net.DatagramSocket;",
        };
        for (String code : quiet) {
            assertFalse(code, Arrays.stream(LISTENING_FORMS).anyMatch(f -> f.matcher(code).find()));
        }
    }

    @Test
    public void phone_scan_is_wired() throws IOException {
        String plugin = read("src/main/java/ca/erplibre/home/SecurityPlugin.java");
        assertTrue(plugin.contains("\"scanProgress\""));
        assertTrue(plugin.contains("\"busy\""));
        assertTrue(plugin.contains("\"bad_kind\""));
        assertTrue(plugin.contains("SecurityScans.cancel()"));
        assertTrue(plugin.contains("SecurityScans.begin(\"phone\""));
        String scan = read("src/main/java/ca/erplibre/home/PhoneScan.java");
        assertTrue(scan.contains("awaitTermination("));
        assertTrue(scan.contains("shutdownNow()"));
        assertTrue(scan.contains("WifiLink.read(ctx)"));
    }

    // ── The local network scan and its foreground service ────────────────────

    /** The {@code <service>} element of the main manifest that names {@code name}, whole. */
    private static String serviceBlock(String manifest, String name) {
        int at = manifest.indexOf("android:name=\"" + name + "\"");
        assertTrue(name + " is declared", at > 0);
        int start = manifest.lastIndexOf("<service", at);
        int end = manifest.indexOf("</service>", at);
        assertTrue(name + " has a closing tag", start >= 0 && end > at);
        return manifest.substring(start, end);
    }

    @Test
    public void lan_scan_binds_to_wifi_and_never_registers() throws IOException {
        String lan = read("src/main/java/ca/erplibre/home/LanScan.java");
        assertTrue(lan.contains("link.network"));
        assertTrue(lan.contains("awaitTermination("));
        assertTrue(lan.contains("shutdownNow()"));
        assertTrue(lan.contains("ACCESS_LOCAL_NETWORK"));
        assertTrue(lan.contains("new SecurityScans.ScanFailure(\"bind_failed\")"));
        assertTrue(read("src/main/java/ca/erplibre/home/PortScanner.java").contains("bindSocket("));
        String mdns = read("src/main/java/ca/erplibre/home/MdnsBrowser.java");
        assertTrue(mdns.contains("discoverServices("));
        assertFalse(mdns.contains(".registerService("));
        assertTrue(read("../variables.gradle").contains("targetSdkVersion = 36"));
    }

    @Test
    public void scan_service_is_special_use_and_stoppable() throws IOException {
        String block = serviceBlock(read("src/main/AndroidManifest.xml"), ".SecurityScanService");
        assertTrue(block.contains("android:foregroundServiceType=\"specialUse\""));
        assertTrue(block.contains("android:exported=\"false\""));
        assertTrue(block.contains("PROPERTY_SPECIAL_USE_FGS_SUBTYPE"));
        String service = read("src/main/java/ca/erplibre/home/SecurityScanService.java");
        for (String form : new String[] {
            "NOTIF_ID = 9401", "CHANNEL_ID = \"security_scan\"", "ACTION_STOP", "START_NOT_STICKY",
            "\"not_started\"", "FLAG_IMMUTABLE", "setContentIntent(", "WIFI_MODE_FULL_LOW_LATENCY",
            "WIFI_MODE_FULL_HIGH_PERF", "PARTIAL_WAKE_LOCK", "\"erplibre:securityscan\"", "onLost",
            "SecurityScans.interrupt(\"network_changed\")", "SecurityScans.cancel()",
            "R.string.security_scan_running", "R.string.security_scan_stop", "R.string.security_scan_channel_name",
        }) {
            assertTrue(form, service.contains(form));
        }
        assertFalse(service.contains("START_STICKY;"));
        // A start that comes while the previous scan ends is kept, and the service stops by start id only
        assertTrue(service.contains("stopSelf(lastStartId)"));
        assertFalse(service.contains("stopSelf()"));
        assertTrue(service.contains("next = kind"));
        int command = service.indexOf("public int onStartCommand(");
        int foreground = service.indexOf("notice.start(", command);
        assertTrue(foreground > 0 && foreground < service.indexOf("if (running != null) {", command));
        String strings = read("src/main/res/values/strings.xml");
        assertTrue(strings.contains("name=\"security_scan_running\">Balayage en cours<"));
        assertTrue(strings.contains("name=\"security_scan_stop\">Arrêter<"));
        assertTrue(strings.contains("name=\"security_scan_channel_name\">Balayages de sécurité<"));
    }

    @Test
    public void plugin_refuses_an_unconfirmed_network() throws IOException {
        String plugin = read("src/main/java/ca/erplibre/home/SecurityPlugin.java");
        assertTrue(plugin.contains("\"network_changed\""));
        assertTrue(plugin.contains("ScanMath.sameTarget("));
        assertTrue(plugin.contains("link.scanTarget()"));
        assertTrue(plugin.contains("call.getString(\"gateway\")"));
        assertTrue(plugin.contains("call.getString(\"network\")"));
        String service = read("src/main/java/ca/erplibre/home/SecurityScanService.java");
        assertTrue(service.contains("SecurityScans.target(kind)"));
        assertTrue(service.contains("WifiLink.gatewayOf(lp)"));
        assertTrue(plugin.contains("\"not_started\""));
        assertTrue(plugin.contains("\"bad_mode\""));
        assertTrue(plugin.contains("SecurityScans.init("));
        int destroy = plugin.indexOf("protected void handleOnDestroy()");
        assertTrue(destroy > 0);
        String body = plugin.substring(destroy, plugin.indexOf("\n    }\n", destroy));
        assertFalse(body.contains("SecurityScans.cancel()"));
    }

    /**
     * -PnoScanService removes the service from the merged manifest and
     * sets BuildConfig.SCAN_SERVICE false; the plugin then runs the scan
     * itself while the app is on screen. The permissions stay, as the SMS
     * gateway's specialUse service and the other foreground services still
     * need them.
     */
    @Test
    public void scan_service_flag_removes_the_service_only() throws IOException {
        String gradle = read("build.gradle");
        assertTrue(gradle.contains("def scanService = !project.hasProperty('noScanService')"));
        assertTrue(gradle.contains("buildConfigField \"boolean\", \"SCAN_SERVICE\", \"${scanService}\""));
        assertTrue(gradle.contains("addStaticManifestFile('src/noscanservice/AndroidManifest.xml')"));
        String overlay = read("src/noscanservice/AndroidManifest.xml");
        assertTrue(overlay.contains("android:name=\"ca.erplibre.home.SecurityScanService\""));
        assertTrue(overlay.contains("tools:node=\"remove\""));
        assertFalse(overlay.contains("<uses-permission"));
        String main = read("src/main/AndroidManifest.xml");
        assertTrue(serviceBlock(main, ".SmsGatewayService").contains("specialUse"));
        assertTrue(main.contains("android.permission.FOREGROUND_SERVICE_SPECIAL_USE"));
        String plugin = read("src/main/java/ca/erplibre/home/SecurityPlugin.java");
        assertTrue(plugin.contains("BuildConfig.SCAN_SERVICE"));
        assertTrue(plugin.contains("\"left_screen\""));
        assertTrue(plugin.contains("public void leaveScan("));
        assertTrue(plugin.contains("SecurityScans.interrupt(\"left_page\")"));
        assertTrue(plugin.contains("public void getScanCapabilities("));
        assertTrue(plugin.contains("protected void handleOnStop()"));
    }

    // ── Package visibility ───────────────────────────────────────────────────

    @Test
    public void visibility_for_each_build_option_and_grant() {
        // Below Android 11 the option and the build flag still close the gate
        assertEquals("full", SecurityMath.visibility(29, true, false, true));
        assertEquals("option_off", SecurityMath.visibility(29, true, false, false));
        assertEquals("removed", SecurityMath.visibility(29, false, false, true));
        assertEquals("removed", SecurityMath.visibility(24, false, false, false));
        assertEquals("removed", SecurityMath.visibility(30, false, true, true));
        assertEquals("option_off", SecurityMath.visibility(30, true, true, false));
        assertEquals("full", SecurityMath.visibility(30, true, true, true));
        assertEquals("partial", SecurityMath.visibility(30, true, false, true));
    }

    /** The readers that name other packages; each goes through PackageVisibility for every lookup. */
    private static final String[] PACKAGE_READERS = {
        "DeviceSecurityReader.java", "AppUsageReader.java", "AppAuditReader.java",
    };

    /**
     * A PackageManager lookup of another package: a call with an argument.
     * Context.getApplicationInfo(), with none, reads the app itself.
     */
    private static final java.util.regex.Pattern PER_PACKAGE_LOOKUP = java.util.regex.Pattern.compile(
        "\\b(getPackageInfo|getApplicationInfo|getApplicationLabel|getInstallSourceInfo"
            + "|getInstallerPackageName|getPackagesForUid)\\(\\s*[^)\\s]");

    @Test
    public void only_package_visibility_lists_installed_packages() throws IOException {
        Path root = Paths.get("src/main/java");
        List<Path> sources;
        try (Stream<Path> walk = Files.walk(root)) {
            sources = walk.filter(p -> p.toString().endsWith(".java")).collect(Collectors.toList());
        }
        assertTrue("sources are read", sources.size() > 10);
        List<String> listing = new ArrayList<>();
        for (Path source : sources) {
            String code = new String(Files.readAllBytes(source), StandardCharsets.UTF_8);
            if (code.contains("getInstalledPackages(") || code.contains("getInstalledApplications(")) {
                listing.add(source.getFileName().toString());
            }
        }
        assertEquals(Collections.singletonList("PackageVisibility.java"), listing);
        for (String reader : PACKAGE_READERS) {
            String code = read("src/main/java/ca/erplibre/home/" + reader);
            java.util.regex.Matcher m = PER_PACKAGE_LOOKUP.matcher(code);
            boolean found = m.find();
            assertFalse(reader + " looks a package up itself: " + (found ? m.group() : ""), found);
        }
        assertTrue(read("src/main/java/ca/erplibre/home/AppUsageReader.java").contains("PackageVisibility."));
        assertTrue(PER_PACKAGE_LOOKUP.matcher("pm.getApplicationInfo(pkg, 0)").find());
        assertFalse(PER_PACKAGE_LOOKUP.matcher("ctx.getApplicationInfo().processName").find());
    }

    @Test
    public void query_all_packages_follows_the_build_flag() throws IOException {
        String gradle = read("build.gradle");
        assertTrue(gradle.contains("def noQueryAllPackages = project.hasProperty('noQueryAllPackages')"));
        assertTrue(gradle.contains("buildConfigField \"boolean\", \"QUERY_ALL_PACKAGES\", \"${!noQueryAllPackages}\""));
        assertTrue(gradle.contains("addStaticManifestFile('src/noallpackages/AndroidManifest.xml')"));
        String overlay = read("src/noallpackages/AndroidManifest.xml");
        assertTrue(overlay.contains("android.permission.QUERY_ALL_PACKAGES"));
        assertTrue(overlay.contains("tools:node=\"remove\""));
    }

    // ── The phone changes between two checks ─────────────────────────────────

    @Test
    public void device_watch_is_wired() throws IOException {
        String job = read("src/main/java/ca/erplibre/home/SecurityWatchJob.java");
        assertTrue(job.contains("JOB_ID = 4826"));
        assertTrue(job.contains("setPersisted(true)"));
        assertTrue(job.contains("jobFinished("));
        assertFalse(job.contains("setRequiredNetworkType("));
        String watch = read("src/main/java/ca/erplibre/home/DeviceWatch.java");
        assertTrue(watch.contains("fromJson("));
        assertTrue(watch.contains("merge("));
        assertTrue(watch.contains("\"baseline\""));
        assertTrue(watch.contains("SecurityAlerts.post("));
        assertTrue(watch.contains("static synchronized JSObject check("));
        assertTrue(watch.contains("static synchronized void ack("));
        String alerts = read("src/main/java/ca/erplibre/home/SecurityAlerts.java");
        assertTrue(alerts.contains("ChatPushOpen.securityLog("));
        assertTrue(alerts.contains("setGroup("));
        assertTrue(alerts.contains("setGroupSummary(true)"));
        String manifest = read("src/main/AndroidManifest.xml");
        int at = manifest.indexOf("android:name=\".SecurityWatchJob\"");
        assertTrue(".SecurityWatchJob is declared", at > 0);
        String service = manifest.substring(manifest.lastIndexOf("<service", at), manifest.indexOf("/>", at));
        assertTrue(service.contains("android.permission.BIND_JOB_SERVICE"));
        assertTrue(service.contains("android:exported=\"false\""));
        String plugin = read("src/main/java/ca/erplibre/home/SecurityPlugin.java");
        assertTrue(plugin.contains("SecurityWatchJob.schedule("));
        int state = plugin.indexOf("public void getAlertState(");
        assertTrue(state > 0);
        String body = plugin.substring(state, plugin.indexOf("\n    }\n", state));
        assertTrue(body.contains("areNotificationsEnabled("));
        assertTrue(body.contains("IMPORTANCE_NONE"));
    }

    @Test
    public void device_watch_reads_through_the_shared_readers() throws IOException {
        String watch = read("src/main/java/ca/erplibre/home/DeviceWatch.java");
        assertTrue(watch.contains("DeviceSecurityReader.globalFlag("));
        assertTrue(watch.contains("DeviceSecurityReader.screenLock("));
        assertTrue(watch.contains("DeviceSecurityReader.installerPackages("));
        assertTrue(watch.contains("AppAuditReader.secureComponents("));
        assertTrue(watch.contains("AppAuditReader.deviceAdmins("));
        assertTrue(watch.contains("SecurityMath.userCa("));
        String reader = read("src/main/java/ca/erplibre/home/DeviceSecurityReader.java");
        assertTrue(reader.contains("installerPackages(ctx)"));
    }
}
