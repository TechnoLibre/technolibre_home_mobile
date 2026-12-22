package ca.erplibre.home;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * The pure rules of the security scans, run without Android: the names of
 * well-known ports, the risk rule of an open port, its exposure, the
 * network a scan may use, and the bounds that keep a scan light.
 */
final class ScanMath {

    private ScanMath() {}

    /** The ports a phone scan probes: every TCP port. */
    static final int FIRST_PORT = 1;
    static final int LAST_PORT = 65535;

    /**
     * Connect timeout of one loopback probe. A closed loopback port refuses
     * in well under a millisecond, so 200 ms only bounds a probe the
     * system holds; it never decides whether a port is open.
     */
    static final int LOOPBACK_TIMEOUT_MS = 200;

    /**
     * Probes in flight at once on the phone itself. 64 threads cover the
     * 65535 ports in a few seconds of loopback refusals, and keep one probe
     * the system holds for its whole timeout from stalling the others.
     */
    static final int LOOPBACK_THREADS = 64;

    /**
     * The shortest interval between two progress events: four a second
     * move the progress bar smoothly without flooding the bridge.
     */
    static final long PROGRESS_EVERY_MS = 250;

    /** The service usually behind a well-known TCP port, in port order. */
    static final Map<Integer, String> SERVICES;

    static {
        Map<Integer, String> m = new LinkedHashMap<>();
        m.put(21, "ftp");
        m.put(22, "ssh");
        m.put(23, "telnet");
        m.put(25, "smtp");
        m.put(53, "dns");
        m.put(67, "dhcp");
        m.put(68, "dhcp");
        m.put(80, "http");
        m.put(123, "ntp");
        m.put(139, "netbios");
        m.put(443, "https");
        m.put(445, "smb");
        m.put(554, "rtsp");
        m.put(631, "ipp");
        m.put(853, "dns-over-tls");
        m.put(1883, "mqtt");
        m.put(1900, "ssdp");
        m.put(3306, "mysql");
        m.put(3389, "rdp");
        m.put(3478, "stun");
        m.put(5037, "adb-server");
        m.put(5228, "fcm");
        m.put(5229, "fcm");
        m.put(5230, "fcm");
        m.put(5353, "mdns");
        m.put(5432, "postgresql");
        m.put(5555, "adb");
        m.put(5900, "vnc");
        m.put(6379, "redis");
        m.put(8069, "odoo");
        m.put(8072, "odoo-longpolling");
        m.put(8080, "http-alt");
        m.put(8443, "https-alt");
        m.put(8883, "mqtts");
        m.put(9100, "printer");
        m.put(27017, "mongodb");
        SERVICES = Collections.unmodifiableMap(m);
    }

    /** The service name of a port, or null when the port is not in {@link #SERVICES}. */
    static String service(int port) {
        return SERVICES.get(port);
    }

    /**
     * The risk an open port shows to the local network: ftp and telnet
     * send passwords in clear, smb, rdp, vnc and adb give remote access to
     * files or to the device, rtsp and mqtt often run without TLS or
     * password, a database answers outside its host, and Odoo on 8069 or
     * 8072 is plain http. Null for a port no rule covers.
     */
    static String lanRule(int port) {
        switch (port) {
            case 21: return "ftp";
            case 23: return "telnet";
            case 139:
            case 445: return "smb";
            case 554: return "rtsp";
            case 1883: return "mqtt";
            case 3306:
            case 5432:
            case 6379:
            case 27017: return "database";
            case 3389: return "rdp";
            case 5555: return "adb";
            case 5900: return "vnc";
            case 8069:
            case 8072: return "odoo_http";
            default: return null;
        }
    }

    /**
     * The risk of a port open on the phone. adb (5555), telnet (23) and ftp
     * (21) are a risk even on the loopback alone, as any app on the phone
     * reaches them. The other rules of {@link #lanRule} apply only when
     * the port answers on the Wi-Fi address ({@code network} true).
     */
    static String phoneRule(int port, boolean network) {
        if (port == 5555) return "adb";
        if (port == 23) return "telnet";
        if (port == 21) return "ftp";
        return network ? lanRule(port) : null;
    }

    /**
     * Where an open port is reachable from: {@code "network"} when it
     * answers on the Wi-Fi address, {@code "phone"} when only the loopback
     * answers, null when neither does.
     */
    static String exposure(boolean loopbackOpen, boolean wifiOpen) {
        if (wifiOpen) return "network";
        if (loopbackOpen) return "phone";
        return null;
    }

    /**
     * Whether a network may carry a scan: Wi-Fi, and neither a VPN nor
     * cellular, so that a scan never leaves through a tunnel or the
     * carrier.
     */
    static boolean isScanNetwork(boolean wifi, boolean vpn, boolean cellular) {
        return wifi && !vpn && !cellular;
    }
}
