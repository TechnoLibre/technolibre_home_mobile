package ca.erplibre.home;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** The pure rules of the security scans: port names, risk rules, exposure, the network a scan uses. */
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
}
