package ca.erplibre.home;

import android.Manifest;
import android.content.ContentResolver;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.LocationManager;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.ProxyInfo;
import android.net.TransportInfo;
import android.net.Uri;
import android.net.wifi.ScanResult;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.provider.Settings;
import android.security.NetworkSecurityPolicy;

import androidx.annotation.RequiresApi;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.security.KeyStore;
import java.security.cert.Certificate;
import java.security.cert.X509Certificate;
import java.util.Enumeration;
import java.util.List;

/**
 * Reads the network the phone is on, for SecurityPlugin.getNetworkCheck,
 * once per call. It asks for no permission and changes no setting; a field
 * Android does not give is null.
 *
 * {@code {sdk, wifi, privateDns, vpn, proxy, userCas, app}}:
 * <ul>
 * <li>wifi {@code {connected, security, source, needsPermission,
 * locationOff}}: security is a word of {@link SecurityMath#wifiSecurity}.
 * From Android 12 it is the connection's own type ({@code source
 * "connection"}), which location does not hide. Below, it comes from the
 * scan result of the access point ({@code source "scan"}), which needs
 * location: fine location from Android 10, fine or coarse below, and
 * location turned on. Without the permission {@code needsPermission} is
 * true; {@code locationOff} is true when location is off (Android 9 and
 * later), null when not read.</li>
 * <li>privateDns {@code {supported, mode, specifier, active, serverName}},
 * from Android 9: {@code active} and {@code serverName} are
 * LinkProperties.isPrivateDnsActive and getPrivateDnsServerName of the
 * active network; {@code mode} (off, opportunistic, hostname) and
 * {@code specifier} the Settings.Global values.</li>
 * <li>vpn: true when a network has the VPN transport.</li>
 * <li>proxy {@code {set, host, port, pac}}: ConnectivityManager.getDefaultProxy;
 * {@code set} null when unreadable.</li>
 * <li>userCas {@code {readable, certs}}: the AndroidCAStore entries whose
 * alias starts with {@code user:}, each {@code {subject, notAfter}}, the
 * expiry in epoch milliseconds.</li>
 * <li>app {@code {cleartext, trustsUserCa}}: whether this build lets
 * cleartext through (NetworkSecurityPolicy, from the network security
 * config the build chose) and whether its config trusts user CAs
 * (BuildConfig.TRUST_USER_CA, set by {@code -PtrustUserCa}).</li>
 * </ul>
 */
final class NetworkSecurityReader {

    private NetworkSecurityReader() {}

    static JSObject networkCheck(Context ctx) {
        ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
        JSObject ret = new JSObject();
        ret.put("sdk", Build.VERSION.SDK_INT);
        ret.put("wifi", wifi(ctx, cm));
        ret.put("privateDns", privateDns(ctx.getContentResolver(), cm));
        DeviceStatsPlugin.putOrNull(ret, "vpn", vpn(cm));
        ret.put("proxy", proxy(cm));
        ret.put("userCas", userCas());
        ret.put("app", app());
        return ret;
    }

    // ── Wi-Fi ─────────────────────────────────────────────────────────────────

    @SuppressWarnings("deprecation")
    private static JSObject wifi(Context ctx, ConnectivityManager cm) {
        JSObject w = new JSObject();
        NetworkCapabilities wifiCaps = null;
        try {
            if (cm != null) {
                for (Network n : cm.getAllNetworks()) {
                    NetworkCapabilities caps = cm.getNetworkCapabilities(n);
                    if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) {
                        wifiCaps = caps;
                        break;
                    }
                }
            }
        } catch (RuntimeException e) {
            wifiCaps = null;
        }
        boolean connected = wifiCaps != null;
        String security = null;
        String source = null;
        boolean needsPermission = false;
        Boolean locationOff = null;
        WifiManager wm = (WifiManager) ctx.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (connected && wm != null) {
            try {
                if (Build.VERSION.SDK_INT >= SecurityMath.CURRENT_SECURITY_TYPE_SDK) {
                    WifiInfo info = currentWifiInfo(wifiCaps, wm);
                    security = info == null ? null : SecurityMath.wifiSecurity(info.getCurrentSecurityType());
                    if (security != null) source = "connection";
                } else if (!scanAllowed(ctx)) {
                    needsPermission = true;
                } else {
                    locationOff = locationOff(ctx);
                    security = scanSecurity(wm);
                    if (security != null) source = "scan";
                }
            } catch (RuntimeException e) {
                security = null;
                source = null;
            }
        }
        w.put("connected", connected);
        DeviceStatsPlugin.putOrNull(w, "security", security);
        DeviceStatsPlugin.putOrNull(w, "source", source);
        w.put("needsPermission", needsPermission);
        DeviceStatsPlugin.putOrNull(w, "locationOff", locationOff);
        return w;
    }

    /** The Wi-Fi network's WifiInfo from its capabilities (Android 12), else from WifiManager. */
    @RequiresApi(Build.VERSION_CODES.S)
    @SuppressWarnings("deprecation")
    private static WifiInfo currentWifiInfo(NetworkCapabilities caps, WifiManager wm) {
        TransportInfo t = caps.getTransportInfo();
        if (t instanceof WifiInfo) return (WifiInfo) t;
        return wm.getConnectionInfo();
    }

    /** Scan results need fine location from Android 10, fine or coarse below. */
    private static boolean scanAllowed(Context ctx) {
        if (granted(ctx, Manifest.permission.ACCESS_FINE_LOCATION)) return true;
        return Build.VERSION.SDK_INT < 29 && granted(ctx, Manifest.permission.ACCESS_COARSE_LOCATION);
    }

    private static boolean granted(Context ctx, String permission) {
        return ctx.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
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

    /**
     * The security of the access point the phone is on, from the last scan:
     * the result with its BSSID first, else the first with its network name.
     * Null when no result matches, as when location is off.
     */
    @SuppressWarnings("deprecation")
    private static String scanSecurity(WifiManager wm) {
        WifiInfo info = wm.getConnectionInfo();
        if (info == null) return null;
        String bssid = info.getBSSID();
        String ssid = DeviceSensorsMath.cleanSsid(info.getSSID());
        List<ScanResult> results = wm.getScanResults();
        if (results == null) return null;
        String byName = null;
        for (ScanResult r : results) {
            if (bssid != null && bssid.equalsIgnoreCase(r.BSSID)) return SecurityMath.scanSecurity(r.capabilities);
            if (byName == null && ssid != null && ssid.equals(r.SSID)) byName = SecurityMath.scanSecurity(r.capabilities);
        }
        return byName;
    }

    // ── DNS, VPN, proxy ───────────────────────────────────────────────────────

    private static JSObject privateDns(ContentResolver cr, ConnectivityManager cm) {
        JSObject p = new JSObject();
        boolean supported = Build.VERSION.SDK_INT >= SecurityMath.PRIVATE_DNS_SDK;
        Boolean active = null;
        String serverName = null;
        String mode = null;
        String specifier = null;
        if (supported) {
            try {
                Network network = cm == null ? null : cm.getActiveNetwork();
                LinkProperties lp = network == null ? null : cm.getLinkProperties(network);
                if (lp != null) {
                    active = lp.isPrivateDnsActive();
                    serverName = lp.getPrivateDnsServerName();
                }
            } catch (RuntimeException e) {
                active = null;
                serverName = null;
            }
            mode = SecurityMath.privateDnsMode(globalString(cr, SecurityMath.PRIVATE_DNS_MODE));
            if ("hostname".equals(mode)) specifier = globalString(cr, SecurityMath.PRIVATE_DNS_SPECIFIER);
        }
        p.put("supported", supported);
        DeviceStatsPlugin.putOrNull(p, "mode", mode);
        DeviceStatsPlugin.putOrNull(p, "specifier", specifier == null || specifier.isEmpty() ? null : specifier);
        DeviceStatsPlugin.putOrNull(p, "active", active);
        DeviceStatsPlugin.putOrNull(p, "serverName", serverName);
        return p;
    }

    /** A Settings.Global string; null when absent or when Android refuses the read. */
    private static String globalString(ContentResolver cr, String key) {
        try {
            return Settings.Global.getString(cr, key);
        } catch (RuntimeException e) {
            return null;
        }
    }

    @SuppressWarnings("deprecation")
    private static Boolean vpn(ConnectivityManager cm) {
        if (cm == null) return null;
        try {
            for (Network n : cm.getAllNetworks()) {
                NetworkCapabilities caps = cm.getNetworkCapabilities(n);
                if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) return true;
            }
            return false;
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static JSObject proxy(ConnectivityManager cm) {
        JSObject p = new JSObject();
        Boolean set = null;
        String host = null;
        Integer port = null;
        String pac = null;
        if (cm != null) {
            try {
                ProxyInfo info = cm.getDefaultProxy();
                if (info != null) {
                    String h = info.getHost();
                    if (h != null && !h.isEmpty()) {
                        host = h;
                        if (info.getPort() > 0) port = info.getPort();
                    }
                    Uri u = info.getPacFileUrl();
                    if (u != null && !Uri.EMPTY.equals(u) && !u.toString().isEmpty()) pac = u.toString();
                }
                set = host != null || pac != null;
            } catch (RuntimeException e) {
                set = null;
            }
        }
        DeviceStatsPlugin.putOrNull(p, "set", set);
        DeviceStatsPlugin.putOrNull(p, "host", host);
        DeviceStatsPlugin.putOrNull(p, "port", port);
        DeviceStatsPlugin.putOrNull(p, "pac", pac);
        return p;
    }

    // ── Certificates and the app's own config ─────────────────────────────────

    private static JSObject userCas() {
        JSObject u = new JSObject();
        JSArray certs = new JSArray();
        boolean readable = true;
        try {
            KeyStore ks = KeyStore.getInstance("AndroidCAStore");
            ks.load(null);
            Enumeration<String> aliases = ks.aliases();
            while (aliases.hasMoreElements()) {
                String alias = aliases.nextElement();
                if (!SecurityMath.userCa(alias)) continue;
                Certificate c = ks.getCertificate(alias);
                JSObject cert = new JSObject();
                if (c instanceof X509Certificate) {
                    X509Certificate x = (X509Certificate) c;
                    DeviceStatsPlugin.putOrNull(cert, "subject",
                        SecurityMath.subjectLabel(x.getSubjectX500Principal().getName()));
                    cert.put("notAfter", x.getNotAfter().getTime());
                } else {
                    DeviceStatsPlugin.putOrNull(cert, "subject", null);
                    DeviceStatsPlugin.putOrNull(cert, "notAfter", null);
                }
                certs.put(cert);
            }
        } catch (Exception e) {
            readable = false;
            certs = new JSArray();
        }
        u.put("readable", readable);
        u.put("certs", certs);
        return u;
    }

    private static JSObject app() {
        JSObject a = new JSObject();
        Boolean cleartext;
        try {
            cleartext = NetworkSecurityPolicy.getInstance().isCleartextTrafficPermitted();
        } catch (RuntimeException e) {
            cleartext = null;
        }
        DeviceStatsPlugin.putOrNull(a, "cleartext", cleartext);
        a.put("trustsUserCa", BuildConfig.TRUST_USER_CA);
        return a;
    }
}
