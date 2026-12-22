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

/**
 * The pure rules of the security scans: port names, risk rules, exposure,
 * the network a scan uses, subnet maths and estimates, and the source
 * check that holds the SSH discovery to the same guards. Addresses are
 * invented in TEST-NET-1 (192.0.2.0/24) and 10.0.0.0/8.
 */
public class ScanMathTest {

    @Test
    public void service_names_known_ports() {
        assertEquals("adb", ScanMath.service(5555));
        assertEquals("odoo", ScanMath.service(8069));
        assertEquals("ssh", ScanMath.service(22));
        assertNull(ScanMath.service(1));
    }

    @Test
    public void lan_rule_for_each_risky_port() {
        assertEquals("ftp", ScanMath.lanRule(21));
        assertEquals("telnet", ScanMath.lanRule(23));
        assertEquals("smb", ScanMath.lanRule(139));
        assertEquals("smb", ScanMath.lanRule(445));
        assertEquals("rtsp", ScanMath.lanRule(554));
        assertEquals("mqtt", ScanMath.lanRule(1883));
        assertEquals("database", ScanMath.lanRule(3306));
        assertEquals("database", ScanMath.lanRule(5432));
        assertEquals("database", ScanMath.lanRule(6379));
        assertEquals("database", ScanMath.lanRule(27017));
        assertEquals("rdp", ScanMath.lanRule(3389));
        assertEquals("adb", ScanMath.lanRule(5555));
        assertEquals("vnc", ScanMath.lanRule(5900));
        assertEquals("odoo_http", ScanMath.lanRule(8069));
        assertEquals("odoo_http", ScanMath.lanRule(8072));
        assertNull(ScanMath.lanRule(22));
        assertNull(ScanMath.lanRule(443));
    }

    @Test
    public void phone_rule_counts_exposure() {
        assertEquals("adb", ScanMath.phoneRule(5555, false));
        assertEquals("telnet", ScanMath.phoneRule(23, false));
        assertEquals("ftp", ScanMath.phoneRule(21, false));
        assertNull(ScanMath.phoneRule(445, false));
        assertEquals("smb", ScanMath.phoneRule(445, true));
        assertEquals("odoo_http", ScanMath.phoneRule(8069, true));
        assertNull(ScanMath.phoneRule(8080, true));
        assertEquals("adb", ScanMath.phoneRule(5555, true));
    }

    @Test
    public void exposure_prefers_the_network() {
        assertEquals("network", ScanMath.exposure(true, true));
        assertEquals("network", ScanMath.exposure(false, true));
        assertEquals("phone", ScanMath.exposure(true, false));
        assertNull(ScanMath.exposure(false, false));
    }

    @Test
    public void scan_network_is_wifi_without_vpn_or_cellular() {
        assertTrue(ScanMath.isScanNetwork(true, false, false));
        assertFalse(ScanMath.isScanNetwork(true, true, false));
        assertFalse(ScanMath.isScanNetwork(true, false, true));
        assertFalse(ScanMath.isScanNetwork(false, false, false));
        assertFalse(ScanMath.isScanNetwork(false, true, false));
    }

    @Test
    public void constants_bound_the_load() {
        assertEquals(200, ScanMath.LOOPBACK_TIMEOUT_MS);
        assertEquals(64, ScanMath.LOOPBACK_THREADS);
        assertEquals(1, ScanMath.FIRST_PORT);
        assertEquals(65535, ScanMath.LAST_PORT);
        assertEquals(250L, ScanMath.PROGRESS_EVERY_MS);
    }

    // ── The local network scan ───────────────────────────────────────────────

    private static int ip(int a, int b, int c, int d) {
        return ScanMath.toInt(new byte[] {(byte) a, (byte) b, (byte) c, (byte) d});
    }

    @Test
    public void refusal_at_each_prefix_edge() {
        assertEquals("subnet_too_large", ScanMath.refusal(21));
        assertEquals("subnet_too_large", ScanMath.refusal(8));
        assertNull(ScanMath.refusal(22));
        assertNull(ScanMath.refusal(24));
        assertNull(ScanMath.refusal(30));
        assertEquals("no_hosts", ScanMath.refusal(31));
        assertEquals("no_hosts", ScanMath.refusal(32));
        assertEquals(1024, ScanMath.addressCount(22));
        assertEquals(256, ScanMath.addressCount(24));
        assertEquals(22, ScanMath.MIN_PREFIX);
        assertEquals(1024, ScanMath.MAX_ADDRESSES);
    }

    @Test
    public void hosts_skip_network_broadcast_and_self() {
        int a = ip(192, 0, 2, 10);
        int[] hosts = ScanMath.hosts(a, 24);
        assertEquals(253, hosts.length);
        assertEquals("192.0.2.1", ScanMath.dotted(hosts[0]));
        assertEquals("192.0.2.254", ScanMath.dotted(hosts[hosts.length - 1]));
        for (int h : hosts) {
            String d = ScanMath.dotted(h);
            assertFalse(d, d.equals("192.0.2.0") || d.equals("192.0.2.255") || d.equals("192.0.2.10"));
        }
        for (int i = 1; i < hosts.length; i++) {
            assertTrue(Integer.toUnsignedLong(hosts[i]) > Integer.toUnsignedLong(hosts[i - 1]));
        }
        assertEquals(1021, ScanMath.hosts(a, 22).length);
        assertArrayEquals(new int[] {ip(10, 0, 0, 2)}, ScanMath.hosts(ip(10, 0, 0, 1), 30));
    }

    @Test
    public void hosts_above_the_sign_bit_stay_in_order() {
        int[] hosts = ScanMath.hosts(ip(192, 0, 2, 1), 30);
        assertArrayEquals(new int[] {ip(192, 0, 2, 2)}, hosts);
    }

    @Test
    public void cidr_is_the_network_address() {
        assertEquals("192.0.2.0/24", ScanMath.cidr(ip(192, 0, 2, 77), 24));
        assertEquals("10.0.4.0/22", ScanMath.cidr(ip(10, 0, 7, 200), 22));
        assertEquals("192.0.2.77", ScanMath.dotted(ip(192, 0, 2, 77)));
    }

    private static ScanMath.Target target(String cidr, String gateway, String network) {
        return new ScanMath.Target(cidr, gateway, network);
    }

    @Test
    public void same_target_compares_the_confirmed_cidr() {
        assertTrue(ScanMath.sameTarget(target("192.0.2.0/24", "192.0.2.1", "101"),
            target("192.0.2.0/24", "192.0.2.1", "101")));
        assertFalse(ScanMath.sameTarget(target("192.0.2.0/24", "192.0.2.1", "101"),
            target("10.0.0.0/24", "192.0.2.1", "101")));
        assertFalse(ScanMath.sameTarget(target(null, "192.0.2.1", "101"), target("192.0.2.0/24", "192.0.2.1", "101")));
        assertFalse(ScanMath.sameTarget(target("192.0.2.0/24", "192.0.2.1", "101"), target(null, "192.0.2.1", "101")));
        assertFalse(ScanMath.sameTarget(null, target("192.0.2.0/24", "192.0.2.1", "101")));
        assertFalse(ScanMath.sameTarget(target("192.0.2.0/24", "192.0.2.1", "101"), null));
        // A network without a default route has no gateway on either side
        assertTrue(ScanMath.sameTarget(target("192.0.2.0/24", null, "101"), target("192.0.2.0/24", null, "101")));
    }

    @Test
    public void same_cidr_on_another_network_is_refused() {
        ScanMath.Target confirmed = target("192.0.2.0/24", "192.0.2.1", "101");
        // Another network on the same default home subnet: a new handle, the same gateway or another one
        assertFalse(ScanMath.sameTarget(confirmed, target("192.0.2.0/24", "192.0.2.1", "202")));
        assertFalse(ScanMath.sameTarget(confirmed, target("192.0.2.0/24", "192.0.2.254", "101")));
        assertFalse(ScanMath.sameTarget(confirmed, target("192.0.2.0/24", null, "101")));
        // A start that names no handle is never taken for the current network
        assertFalse(ScanMath.sameTarget(target("192.0.2.0/24", "192.0.2.1", null),
            target("192.0.2.0/24", "192.0.2.1", "101")));
    }

    @Test
    public void lan_ports_are_the_25() {
        assertArrayEquals(new int[] {21, 22, 23, 25, 53, 80, 139, 443, 445, 554, 631, 1883, 3306, 3389, 5432,
            5555, 5900, 6379, 8069, 8072, 8080, 8443, 8883, 9100, 27017}, ScanMath.LAN_PORTS);
        assertEquals(32, ScanMath.LAN_THREADS);
        assertEquals(300, ScanMath.LAN_TIMEOUT_MS);
        assertEquals(4000, ScanMath.MDNS_DISCOVERY_MS);
        assertEquals(4000, ScanMath.MDNS_RESOLVE_MS);
        assertEquals(12, ScanMath.MDNS_TYPES.length);
        assertEquals("_http._tcp", ScanMath.MDNS_TYPES[0]);
        assertEquals("_device-info._tcp", ScanMath.MDNS_TYPES[11]);
    }

    @Test
    public void estimates() {
        assertEquals(600, ScanMath.estimateMs(64, 32, 300));
        assertEquals(900, ScanMath.estimateMs(65, 32, 300));
        assertEquals(0, ScanMath.estimateMs(0, 32, 300));
        assertEquals(ScanMath.estimateMs(254 * 25, 32, 300) + 8000, ScanMath.riskyEstimateMs(254));
        assertEquals(ScanMath.estimateMs(65535 - 25, 32, 300), ScanMath.allPortsPerHostMs());
    }

    // ── The SSH discovery ────────────────────────────────────────────────────

    private static String read(String path) throws IOException {
        return new String(Files.readAllBytes(Paths.get(path)), StandardCharsets.UTF_8);
    }

    /** The body of the method whose declaration starts with {@code signature}, braces matched. */
    private static String body(String source, String signature) {
        int start = source.indexOf(signature);
        assertTrue(signature, start >= 0);
        int open = source.indexOf('{', start);
        int depth = 0;
        for (int i = open; i < source.length(); i++) {
            char c = source.charAt(i);
            if (c == '{') depth++;
            if (c == '}' && --depth == 0) return source.substring(open, i + 1);
        }
        throw new AssertionError("unbalanced " + signature);
    }

    private static int count(String source, String needle) {
        int n = 0;
        for (int i = source.indexOf(needle); i >= 0; i = source.indexOf(needle, i + needle.length())) n++;
        return n;
    }

    @Test
    public void ssh_discovery_uses_the_wifi_link_and_the_lock() throws IOException {
        String plugin = read("src/main/java/ca/erplibre/home/NetworkScanPlugin.java");
        for (String needle : new String[] {"WifiLink.read(", "bindSocket(", "\"bind_failed\"",
            "ScanLock.tryAcquire(\"ssh\")", "awaitTermination(", "FutureTask", "ScanMath.sameTarget(",
            "link.scanTarget()", "call.getString(\"gateway\")", "call.getString(\"network\")",
            "\"network_changed\"", "ScanMath.hosts(", "ScanMath.LAN_THREADS"}) {
            assertTrue(needle, plugin.contains(needle));
        }
        assertEquals(1, count(plugin, "ScanLock.release(\"ssh\")"));
        assertFalse(body(plugin, "public void cancelScan(").contains("ScanLock.release"));
        assertFalse(plugin.contains("getLocalIpv4"));
        assertFalse(plugin.contains("substring(0, lastDot)"));
    }
}
