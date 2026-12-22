package ca.erplibre.home;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.LocationManager;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.RouteInfo;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import android.os.Build;

import com.getcapacitor.JSObject;

import org.json.JSONObject;

import java.net.Inet4Address;
import java.net.InetAddress;

/**
 * The Wi-Fi network a scan uses: its {@link Network}, which the scan's
 * sockets bind to, its interface, the phone's IPv4 address on it and its
 * prefix, the gateway, and the network's name when location allows it.
 * A network that also carries a VPN or cellular is never chosen
 * ({@link ScanMath#isScanNetwork}).
 */
final class WifiLink {

    final Network network;
    final String interfaceName;
    final Inet4Address address;
    final int prefix;
    /** The first default route's IPv4 gateway; null when the network has none. */
    final Inet4Address gateway;
    /** The network's name; null without the location permission or when Android hides it. */
    final String ssid;
    /** The location permission the name needs is not granted. */
    final boolean needsPermission;
    /** Location turned off, read from Android 9; null below or when unreadable. */
    final Boolean locationOff;

    private WifiLink(Network network, String interfaceName, Inet4Address address, int prefix,
                     Inet4Address gateway, String ssid, boolean needsPermission, Boolean locationOff) {
        this.network = network;
        this.interfaceName = interfaceName;
        this.address = address;
        this.prefix = prefix;
        this.gateway = gateway;
        this.ssid = ssid;
        this.needsPermission = needsPermission;
        this.locationOff = locationOff;
    }

    /**
     * The first network that is Wi-Fi without VPN or cellular and has an
     * IPv4 address; null when there is none or when Android refuses the
     * read. Its address, prefix and gateway need ACCESS_NETWORK_STATE
     * only; its name is read only with the location permission (fine
     * from Android 10, fine or coarse below).
     */
    @SuppressWarnings("deprecation")
    static WifiLink read(Context ctx) {
        try {
            ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return null;
            for (Network n : cm.getAllNetworks()) {
                NetworkCapabilities caps = cm.getNetworkCapabilities(n);
                if (caps == null || !ScanMath.isScanNetwork(
                        caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI),
                        caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN),
                        caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR))) continue;
                LinkProperties lp = cm.getLinkProperties(n);
                if (lp == null) continue;
                LinkAddress la = ipv4(lp);
                if (la == null) continue;
                boolean allowed = nameAllowed(ctx);
                return new WifiLink(n, lp.getInterfaceName(), (Inet4Address) la.getAddress(), la.getPrefixLength(),
                    gateway(lp), allowed ? ssid(ctx) : null, !allowed, locationOff(ctx));
            }
            return null;
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** The first IPv4 address of a link; null when it has none. */
    private static LinkAddress ipv4(LinkProperties lp) {
        for (LinkAddress la : lp.getLinkAddresses()) {
            if (la.getAddress() instanceof Inet4Address) return la;
        }
        return null;
    }

    /** The subnet of a link's first IPv4 address, as {@link ScanMath#cidr}; null when it has none. */
    static String cidrOf(LinkProperties lp) {
        LinkAddress la = lp == null ? null : ipv4(lp);
        return la == null ? null : ScanMath.cidr(ScanMath.toInt(la.getAddress().getAddress()), la.getPrefixLength());
    }

    /** The gateway of a link as a dotted address ({@link #gateway}); null when it has none. */
    static String gatewayOf(LinkProperties lp) {
        Inet4Address g = lp == null ? null : gateway(lp);
        return g == null ? null : ScanMath.dotted(ScanMath.toInt(g.getAddress()));
    }

    /** The IPv4 gateway of the link's first default route; null when it has none. */
    private static Inet4Address gateway(LinkProperties lp) {
        for (RouteInfo r : lp.getRoutes()) {
            InetAddress g = r.getGateway();
            if (r.isDefaultRoute() && g instanceof Inet4Address && !g.isAnyLocalAddress()) return (Inet4Address) g;
        }
        return null;
    }

    /** The name needs fine location from Android 10, fine or coarse below. */
    private static boolean nameAllowed(Context ctx) {
        if (granted(ctx, Manifest.permission.ACCESS_FINE_LOCATION)) return true;
        return Build.VERSION.SDK_INT < 29 && granted(ctx, Manifest.permission.ACCESS_COARSE_LOCATION);
    }

    private static boolean granted(Context ctx, String permission) {
        return ctx.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    /** The current network's name, without its quotes; null when Android hides it. */
    @SuppressWarnings("deprecation")
    private static String ssid(Context ctx) {
        WifiManager wm = (WifiManager) ctx.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        WifiInfo info = wm == null ? null : wm.getConnectionInfo();
        return info == null ? null : DeviceSensorsMath.cleanSsid(info.getSSID());
    }

    /** Location off, from Android 9 (LocationManager.isLocationEnabled); null below or when unreadable. */
    private static Boolean locationOff(Context ctx) {
        if (Build.VERSION.SDK_INT < 28) return null;
        try {
            LocationManager lm = (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
            return lm == null ? null : !lm.isLocationEnabled();
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** Whether {@code other} is the same network with the same address. */
    boolean sameAs(WifiLink other) {
        return other != null && network.equals(other.network) && address.equals(other.address);
    }

    /** The phone's address as an int ({@link ScanMath#toInt}). */
    int addressInt() {
        return ScanMath.toInt(address.getAddress());
    }

    /** The subnet the phone is on, as {@link ScanMath#cidr}. */
    String cidr() {
        return ScanMath.cidr(addressInt(), prefix);
    }

    /** The gateway as a dotted address; null when the network has none. */
    String gatewayDotted() {
        return gateway == null ? null : ScanMath.dotted(ScanMath.toInt(gateway.getAddress()));
    }

    /** The handle of the network, in decimal: Android gives each connection its own. */
    String networkId() {
        return Long.toString(network.getNetworkHandle());
    }

    /** This network as {@link ScanMath#sameTarget} compares it. */
    ScanMath.Target scanTarget() {
        return new ScanMath.Target(cidr(), gatewayDotted(), networkId());
    }

    /**
     * What a local network scan would cover: {@code {wifi, cidr, address,
     * prefix, gateway, network, ssid, needsPermission, locationOff,
     * addressCount, hostCount, refusal, estimates: {riskyMs,
     * perHostAllMs}}}, {@code network} being {@link #networkId}, which a
     * start gives back with the subnet and the gateway. A refused
     * subnet ({@link ScanMath#refusal}) has no estimates, and a subnet too
     * large no host count either: its hosts are never listed.
     */
    JSObject target() {
        JSObject o = new JSObject();
        String refusal = ScanMath.refusal(prefix);
        o.put("wifi", true);
        o.put("cidr", cidr());
        o.put("address", ScanMath.dotted(addressInt()));
        o.put("prefix", prefix);
        DeviceStatsPlugin.putOrNull(o, "gateway", gatewayDotted());
        o.put("network", networkId());
        DeviceStatsPlugin.putOrNull(o, "ssid", ssid);
        o.put("needsPermission", needsPermission);
        DeviceStatsPlugin.putOrNull(o, "locationOff", locationOff);
        // A long: a prefix of 0 or 1 would overflow an int
        o.put("addressCount", 1L << (32 - prefix));
        Integer hostCount = null;
        if (refusal == null) {
            hostCount = ScanMath.hosts(addressInt(), prefix).length;
        } else if ("no_hosts".equals(refusal)) {
            hostCount = 0;
        }
        DeviceStatsPlugin.putOrNull(o, "hostCount", hostCount);
        DeviceStatsPlugin.putOrNull(o, "refusal", refusal);
        if (hostCount != null && refusal == null) {
            JSObject e = new JSObject();
            e.put("riskyMs", ScanMath.riskyEstimateMs(hostCount));
            e.put("perHostAllMs", ScanMath.allPortsPerHostMs());
            o.put("estimates", e);
        } else {
            o.put("estimates", JSONObject.NULL);
        }
        return o;
    }

    /** The target without a Wi-Fi network: {@code wifi} false, refusal {@code "no_wifi"}, every other field null. */
    static JSObject noWifi() {
        JSObject o = new JSObject();
        o.put("wifi", false);
        for (String k : new String[] {"cidr", "address", "prefix", "gateway", "network", "ssid", "locationOff",
            "addressCount", "hostCount", "estimates"}) {
            o.put(k, JSONObject.NULL);
        }
        o.put("needsPermission", false);
        o.put("refusal", "no_wifi");
        return o;
    }
}
