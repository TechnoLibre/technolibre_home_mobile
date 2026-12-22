package ca.erplibre.home;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;

import java.net.Inet4Address;
import java.net.InetAddress;

/**
 * The Wi-Fi network a scan uses: its {@link Network}, which the scan's
 * sockets bind to, its interface and the phone's IPv4 address on it.
 * A network that also carries a VPN or cellular is never chosen
 * ({@link ScanMath#isScanNetwork}).
 */
final class WifiLink {

    final Network network;
    final String interfaceName;
    final Inet4Address address;

    private WifiLink(Network network, String interfaceName, Inet4Address address) {
        this.network = network;
        this.interfaceName = interfaceName;
        this.address = address;
    }

    /**
     * The first network that is Wi-Fi without VPN or cellular and has an
     * IPv4 address; null when there is none or when Android refuses the
     * read. Needs ACCESS_NETWORK_STATE only.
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
                for (LinkAddress la : lp.getLinkAddresses()) {
                    InetAddress a = la.getAddress();
                    if (a instanceof Inet4Address) return new WifiLink(n, lp.getInterfaceName(), (Inet4Address) a);
                }
            }
            return null;
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** Whether {@code other} is the same network with the same address. */
    boolean sameAs(WifiLink other) {
        return other != null && network.equals(other.network) && address.equals(other.address);
    }
}
