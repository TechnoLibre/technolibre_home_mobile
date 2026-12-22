package ca.erplibre.home;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * The pure rules of the security scans, run without Android: the names of
 * well-known ports, the risk rule of an open port, its exposure, the
 * network a scan may use, the subnet a local network scan covers, its
 * estimates, and the bounds that keep a scan light.
 *
 * <p>An IPv4 address is an {@code int} in network order (the first byte
 * in the high bits); the subnet maths compare addresses as unsigned.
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

    // ── The local network scan ───────────────────────────────────────────────

    /**
     * The ports a local network scan probes on each address, to find the
     * hosts and their risky services: file and remote access (ftp, ssh,
     * telnet, smb, rdp, vnc, adb), mail and names (smtp, dns), web and
     * administration pages (80, 443, 8080, 8443), Odoo (8069, 8072),
     * cameras (rtsp), printers (ipp, 9100), MQTT (1883, 8883) and databases.
     */
    static final int[] LAN_PORTS = {
        21, 22, 23, 25, 53, 80, 139, 443, 445, 554, 631, 1883, 3306, 3389, 5432,
        5555, 5900, 6379, 8069, 8072, 8080, 8443, 8883, 9100, 27017,
    };

    /** The mDNS service types a local network scan listens for: web, printers, casting, shares, remote access, cameras, home devices. */
    static final String[] MDNS_TYPES = {
        "_http._tcp", "_ipp._tcp", "_printer._tcp", "_googlecast._tcp", "_airplay._tcp", "_raop._tcp",
        "_ssh._tcp", "_smb._tcp", "_workstation._tcp", "_hap._tcp", "_rtsp._tcp", "_device-info._tcp",
    };

    /**
     * Connect timeout of one probe on the local network. One round trip on
     * a Wi-Fi link stays far under 300 ms, so a host that is there answers
     * or refuses within it; a silent address costs the whole timeout.
     */
    static final int LAN_TIMEOUT_MS = 300;

    /**
     * Probes in flight at once on the local network: 32 sockets bound the
     * load a scan puts on a home network and its devices.
     */
    static final int LAN_THREADS = 32;

    /** How long the mDNS discovery listens for announced services before it stops. */
    static final int MDNS_DISCOVERY_MS = 4000;

    /** The budget of resolving the services found, one after the other, into addresses. */
    static final int MDNS_RESOLVE_MS = 4000;

    /** The smallest prefix a local network scan accepts: a /22, 1024 addresses. */
    static final int MIN_PREFIX = 22;

    /** The most addresses a local network scan covers, the size of a /{@value #MIN_PREFIX}. */
    static final int MAX_ADDRESSES = 1024;

    /** The number of addresses of a subnet of {@code prefix} bits, network and broadcast included. */
    static int addressCount(int prefix) {
        return 1 << (32 - prefix);
    }

    /**
     * Why a subnet of {@code prefix} bits is refused: {@code
     * "subnet_too_large"} below {@link #MIN_PREFIX}, {@code "no_hosts"}
     * for a /31 or a /32, which hold no address besides the phone's; null
     * when the scan may run.
     */
    static String refusal(int prefix) {
        if (prefix < MIN_PREFIX) return "subnet_too_large";
        if (prefix > 30) return "no_hosts";
        return null;
    }

    private static int mask(int prefix) {
        return prefix == 0 ? 0 : -1 << (32 - prefix);
    }

    /**
     * The addresses of the subnet of {@code address}/{@code prefix}, in
     * ascending order, without the network address, the broadcast address
     * and {@code address} itself. Meant for a prefix that {@link #refusal}
     * accepts.
     */
    static int[] hosts(int address, int prefix) {
        int network = address & mask(prefix);
        int count = addressCount(prefix);
        int[] out = new int[Math.max(0, count - 2)];
        int n = 0;
        for (int i = 1; i < count - 1; i++) {
            int h = network + i;
            if (h != address) out[n++] = h;
        }
        return n == out.length ? out : java.util.Arrays.copyOf(out, n);
    }

    /** The subnet of {@code address}/{@code prefix} as {@code "network/prefix"}, e.g. {@code "192.0.2.0/24"}. */
    static String cidr(int address, int prefix) {
        return dotted(address & mask(prefix)) + "/" + prefix;
    }

    /** The four bytes of an IPv4 address as an int, the first byte in the high bits. */
    static int toInt(byte[] ipv4) {
        return ((ipv4[0] & 0xff) << 24) | ((ipv4[1] & 0xff) << 16) | ((ipv4[2] & 0xff) << 8) | (ipv4[3] & 0xff);
    }

    /** The four bytes of an IPv4 address given as an int. */
    static byte[] toBytes(int address) {
        return new byte[] {(byte) (address >>> 24), (byte) (address >>> 16), (byte) (address >>> 8), (byte) address};
    }

    /** An IPv4 address in dotted form. */
    static String dotted(int address) {
        return (address >>> 24) + "." + ((address >>> 16) & 0xff) + "." + ((address >>> 8) & 0xff) + "." + (address & 0xff);
    }

    /**
     * The longest time {@code probes} probes take on {@code threads}
     * threads when none answers before {@code timeoutMs}: one timeout per
     * round of {@code threads} probes.
     */
    static long estimateMs(long probes, int threads, int timeoutMs) {
        return (probes + threads - 1) / threads * timeoutMs;
    }

    /** The longest time of a risky-services scan of {@code hostCount} addresses: its probes, then mDNS discovery and resolution. */
    static long riskyEstimateMs(int hostCount) {
        return estimateMs((long) hostCount * LAN_PORTS.length, LAN_THREADS, LAN_TIMEOUT_MS)
            + MDNS_DISCOVERY_MS + MDNS_RESOLVE_MS;
    }

    /** The longest time the every-port phase spends on one host found: its ports but the {@link #LAN_PORTS} already probed. */
    static long allPortsPerHostMs() {
        return estimateMs(LAST_PORT - LAN_PORTS.length, LAN_THREADS, LAN_TIMEOUT_MS);
    }

    /**
     * A Wi-Fi network as a local scan names it: its subnet, its gateway
     * (null when it has no default route) and the handle of its Android
     * Network, as {@code Network.getNetworkHandle} in decimal.
     */
    static final class Target {
        final String cidr;
        final String gateway;
        final String network;

        Target(String cidr, String gateway, String network) {
            this.cidr = cidr;
            this.gateway = gateway;
            this.network = network;
        }
    }

    /**
     * Whether the network the user confirmed is the one the phone is on
     * now: the same Network handle, subnet and gateway. The subnet alone
     * does not tell two networks apart, since many share the default home
     * subnets; the handle does, and a new connection, even to the same
     * network, gets a new one and so a new confirmation. False when either
     * target, or its subnet or handle, is unknown.
     */
    static boolean sameTarget(Target confirmed, Target current) {
        return confirmed != null && current != null
            && confirmed.cidr != null && confirmed.cidr.equals(current.cidr)
            && confirmed.network != null && confirmed.network.equals(current.network)
            && java.util.Objects.equals(confirmed.gateway, current.gateway);
    }

    /** Whether {@code address} lies in the subnet of {@code network}/{@code prefix}. */
    static boolean inSubnet(int address, int network, int prefix) {
        return (address & mask(prefix)) == (network & mask(prefix));
    }

    /** The scan kind of a local network mode, {@code "risky"} or {@code "all"}; null for another word. */
    static String lanKind(String mode) {
        if ("risky".equals(mode)) return "lan_risky";
        if ("all".equals(mode)) return "lan_all";
        return null;
    }
}
