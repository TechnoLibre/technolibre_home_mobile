package ca.erplibre.home;

import android.app.AppOpsManager;
import android.app.admin.DevicePolicyManager;
import android.content.pm.ApplicationInfo;
import android.net.wifi.WifiInfo;
import android.provider.Settings;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.function.Predicate;
import java.util.regex.Pattern;

/**
 * Pure rules behind SecurityPlugin, run without Android: the names of the
 * storage encryption states, the root hints, the Wi-Fi security types and
 * private DNS modes, and the settings screens each finding opens. The
 * Android names used here are compile-time constants, inlined by javac, so
 * the JVM tests never touch the platform.
 */
final class SecurityMath {

    private SecurityMath() {}

    /**
     * Where an su binary is looked for: the paths that root packages and
     * older root methods install it to. Finding one is a hint, not a
     * proof: a root that hides itself leaves none, and SELinux may hide a
     * file the app is not allowed to see.
     */
    static final String[] SU_PATHS = {
        "/system/bin/su",
        "/system/xbin/su",
        "/sbin/su",
        "/system/su",
        "/system/bin/.ext/su",
        "/system/bin/failsafe/su",
        "/system/sd/xbin/su",
        "/su/bin/su",
        "/data/local/su",
        "/data/local/bin/su",
        "/data/local/xbin/su",
    };

    /** Settings.Global key of wireless debugging, read on Android 11 and later; hidden from the SDK. */
    static final String ADB_WIFI_ENABLED = "adb_wifi_enabled";

    /** First wireless debugging API level: Android 11. */
    static final int WIRELESS_DEBUGGING_SDK = 30;

    /** First API level where « install unknown apps » is a right per app (Android 8). */
    static final int PER_APP_INSTALL_SDK = 26;

    /** First API level where package visibility hides apps not declared in {@code <queries>} (Android 11). */
    static final int PACKAGE_VISIBILITY_SDK = 30;

    /** Every installed package is visible: the build keeps QUERY_ALL_PACKAGES, the option is on, and Android shows all. */
    static final String VIS_FULL = "full";
    /** QUERY_ALL_PACKAGES is declared and the option on, but Android did not grant it: launcher apps only. */
    static final String VIS_PARTIAL = "partial";
    /** The user turned « See every installed app » off: launcher apps only. */
    static final String VIS_OPTION_OFF = "option_off";
    /** The build left QUERY_ALL_PACKAGES out ({@code -PnoQueryAllPackages}): launcher apps only. */
    static final String VIS_REMOVED = "removed";

    /**
     * How much of the installed packages the app sees. The build and the
     * option apply at every API level: a build without QUERY_ALL_PACKAGES
     * is {@code removed} and an option turned off {@code option_off}, even
     * below {@link #PACKAGE_VISIBILITY_SDK}, where Android itself hides
     * nothing and the gate alone keeps the other packages out. Otherwise
     * the mode is {@code full} below that level, and from it {@code full}
     * with the permission granted and {@code partial} without.
     */
    static String visibility(int sdk, boolean inBuild, boolean granted, boolean optionOn) {
        if (!inBuild) return VIS_REMOVED;
        if (!optionOn) return VIS_OPTION_OFF;
        if (sdk < PACKAGE_VISIBILITY_SDK) return VIS_FULL;
        return granted ? VIS_FULL : VIS_PARTIAL;
    }

    /** AppOps name of « install unknown apps »; its OPSTR constant is not public. */
    static final String OP_REQUEST_INSTALL_PACKAGES = "android:request_install_packages";

    /** The system update screen; its constant is a system API, so it may resolve to nothing. */
    static final String ACTION_SYSTEM_UPDATE = "android.settings.SYSTEM_UPDATE_SETTINGS";

    /** The screens openSettings accepts. */
    static final String SCREEN_LOCK = "screen_lock";
    static final String SCREEN_SECURITY = "security";
    static final String SCREEN_DEVELOPER = "developer";
    static final String SCREEN_UNKNOWN_SOURCES = "unknown_sources";
    static final String SCREEN_SYSTEM_UPDATE = "system_update";
    static final String SCREEN_WIFI = "wifi";
    static final String SCREEN_VPN = "vpn";
    static final String SCREEN_PRIVATE_DNS = "private_dns";
    static final String SCREEN_USER_CREDENTIALS = "user_credentials";
    static final String SCREEN_LOCATION = "location";
    static final String SCREEN_DEVICE_INFO = "device_info";
    /** One app's page in the Android settings, opened with a {@code package:} URI. */
    static final String SCREEN_APP_DETAILS = "app_details";
    /** The usage access screen, which grants PACKAGE_USAGE_STATS. */
    static final String SCREEN_USAGE_ACCESS = "usage_access";

    /**
     * The user certificates list of the Settings app, exported by AOSP's
     * TrustedCredentialsSettingsActivity; a maker may leave it out, hence
     * the broader screens after it.
     */
    static final String ACTION_TRUSTED_CREDENTIALS_USER = "com.android.settings.TRUSTED_CREDENTIALS_USER";

    /** First API level of WifiInfo.getCurrentSecurityType (Android 12). */
    static final int CURRENT_SECURITY_TYPE_SDK = 31;

    /** First API level of private DNS (Android 9), and of LinkProperties.isPrivateDnsActive. */
    static final int PRIVATE_DNS_SDK = 28;

    /** Settings.Global keys of private DNS: readable by apps, hidden from the SDK. */
    static final String PRIVATE_DNS_MODE = "private_dns_mode";
    static final String PRIVATE_DNS_SPECIFIER = "private_dns_specifier";

    /** Prefix of the AndroidCAStore aliases of the certificates the user installed. */
    static final String USER_CA_PREFIX = "user:";

    private static final Pattern PACKAGE_NAME = Pattern.compile("^[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z0-9_]+)+$");

    /**
     * DevicePolicyManager.getStorageEncryptionStatus as a word: per_user
     * (file-based, the key tied to the user), active, default_key (active,
     * the key protected by no credential of the user), inactive,
     * activating, unsupported; null for a value Android does not document.
     */
    static String encryption(int status) {
        switch (status) {
            case DevicePolicyManager.ENCRYPTION_STATUS_ACTIVE_PER_USER: return "per_user";
            case DevicePolicyManager.ENCRYPTION_STATUS_ACTIVE: return "active";
            case DevicePolicyManager.ENCRYPTION_STATUS_ACTIVE_DEFAULT_KEY: return "default_key";
            case DevicePolicyManager.ENCRYPTION_STATUS_INACTIVE: return "inactive";
            case DevicePolicyManager.ENCRYPTION_STATUS_ACTIVATING: return "activating";
            case DevicePolicyManager.ENCRYPTION_STATUS_UNSUPPORTED: return "unsupported";
            default: return null;
        }
    }

    /** True when Build.TAGS, a comma-separated list, holds {@code test-keys}. */
    static boolean testKeys(String tags) {
        if (tags == null) return false;
        for (String tag : tags.split(",")) {
            if ("test-keys".equals(tag.trim())) return true;
        }
        return false;
    }

    /** The paths of {@link #SU_PATHS} that {@code exists} accepts, in that order. */
    static List<String> suFound(Predicate<String> exists) {
        List<String> found = new ArrayList<>();
        for (String path : SU_PATHS) {
            if (exists.test(path)) found.add(path);
        }
        return found;
    }

    /** True for the AppOps mode that lets an app install other apps: MODE_ALLOWED only. */
    static boolean installAllowed(int mode) {
        return mode == AppOpsManager.MODE_ALLOWED;
    }

    /** ApplicationInfo flags of an app installed with the system image, updated since or not. */
    static final int SYSTEM_APP_FLAGS = ApplicationInfo.FLAG_SYSTEM | ApplicationInfo.FLAG_UPDATED_SYSTEM_APP;

    /** True when {@code appFlags}, an ApplicationInfo.flags value, mark a system app. */
    static boolean isSystemApp(int appFlags) {
        return (appFlags & SYSTEM_APP_FLAGS) != 0;
    }

    /**
     * The index of the first handler whose app is a system app, given the
     * ApplicationInfo.flags of each handler in Android's order; -1 when none
     * is. Any installed app may declare the action of a settings screen, and
     * a non-public one (the system update screen, the user certificates list)
     * is declared by no platform guarantee at all: openSettings starts only
     * the handler this picks, by its component, so another app never opens in
     * place of the settings.
     */
    static int firstSystemHandler(int[] appFlags) {
        if (appFlags == null) return -1;
        for (int i = 0; i < appFlags.length; i++) {
            if (isSystemApp(appFlags[i])) return i;
        }
        return -1;
    }

    /** True for a package name of two segments at least, letters, digits and underscores only. */
    static boolean validPackage(String name) {
        return name != null && PACKAGE_NAME.matcher(name).matches();
    }

    /**
     * The intent actions that open {@code screen}, tried in this order until
     * one resolves: the precise screen first, then a broader one. The screen
     * lock goes to ACTION_SET_NEW_PASSWORD, which any app may start, then to
     * the security settings. Null for a screen this list does not know.
     */
    static String[] settingsActions(String screen, int sdk) {
        if (screen == null) return null;
        switch (screen) {
            case SCREEN_LOCK:
                return new String[] {DevicePolicyManager.ACTION_SET_NEW_PASSWORD,
                    Settings.ACTION_SECURITY_SETTINGS, Settings.ACTION_SETTINGS};
            case SCREEN_SECURITY:
                return new String[] {Settings.ACTION_SECURITY_SETTINGS, Settings.ACTION_SETTINGS};
            case SCREEN_DEVELOPER:
                return new String[] {Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS, Settings.ACTION_SETTINGS};
            case SCREEN_UNKNOWN_SOURCES:
                return sdk >= PER_APP_INSTALL_SDK
                    ? new String[] {Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Settings.ACTION_SECURITY_SETTINGS}
                    : new String[] {Settings.ACTION_SECURITY_SETTINGS, Settings.ACTION_SETTINGS};
            case SCREEN_SYSTEM_UPDATE:
                return new String[] {ACTION_SYSTEM_UPDATE, Settings.ACTION_DEVICE_INFO_SETTINGS,
                    Settings.ACTION_SETTINGS};
            case SCREEN_WIFI:
                return new String[] {Settings.ACTION_WIFI_SETTINGS, Settings.ACTION_WIRELESS_SETTINGS,
                    Settings.ACTION_SETTINGS};
            case SCREEN_VPN:
                return new String[] {Settings.ACTION_VPN_SETTINGS, Settings.ACTION_WIRELESS_SETTINGS,
                    Settings.ACTION_SETTINGS};
            case SCREEN_PRIVATE_DNS:
                // No public action opens the private DNS dialog: it sits in « Network & internet »
                return new String[] {Settings.ACTION_WIRELESS_SETTINGS, Settings.ACTION_SETTINGS};
            case SCREEN_USER_CREDENTIALS:
                return new String[] {ACTION_TRUSTED_CREDENTIALS_USER, Settings.ACTION_SECURITY_SETTINGS,
                    Settings.ACTION_SETTINGS};
            case SCREEN_LOCATION:
                return new String[] {Settings.ACTION_LOCATION_SOURCE_SETTINGS, Settings.ACTION_SETTINGS};
            case SCREEN_DEVICE_INFO:
                return new String[] {Settings.ACTION_DEVICE_INFO_SETTINGS, Settings.ACTION_SETTINGS};
            case SCREEN_APP_DETAILS:
                return new String[] {Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Settings.ACTION_MANAGE_APPLICATIONS_SETTINGS, Settings.ACTION_SETTINGS};
            case SCREEN_USAGE_ACCESS:
                return new String[] {Settings.ACTION_USAGE_ACCESS_SETTINGS, Settings.ACTION_SETTINGS};
            default:
                return null;
        }
    }

    /**
     * True when {@code screen} can open on one app's own page, with a
     * {@code package:} URI: an app's settings page at every level, the
     * unknown sources screen from Android 8.
     */
    static boolean perAppScreen(String screen, int sdk) {
        if (SCREEN_APP_DETAILS.equals(screen)) return true;
        return SCREEN_UNKNOWN_SOURCES.equals(screen) && sdk >= PER_APP_INSTALL_SDK;
    }

    /**
     * WifiInfo.getCurrentSecurityType as a word: open, owe (Enhanced Open),
     * wep, psk (WPA or WPA2 personal, which Android does not tell apart),
     * sae (WPA3 personal), enterprise (EAP, WPA3-Enterprise, its 192-bit
     * mode, Passpoint, OSEN), wapi, dpp (Easy Connect); null for unknown
     * or a value Android does not document.
     */
    static String wifiSecurity(int type) {
        switch (type) {
            case WifiInfo.SECURITY_TYPE_OPEN: return "open";
            case WifiInfo.SECURITY_TYPE_OWE: return "owe";
            case WifiInfo.SECURITY_TYPE_WEP: return "wep";
            case WifiInfo.SECURITY_TYPE_PSK: return "psk";
            case WifiInfo.SECURITY_TYPE_SAE: return "sae";
            case WifiInfo.SECURITY_TYPE_EAP:
            case WifiInfo.SECURITY_TYPE_EAP_WPA3_ENTERPRISE:
            case WifiInfo.SECURITY_TYPE_EAP_WPA3_ENTERPRISE_192_BIT:
            case WifiInfo.SECURITY_TYPE_PASSPOINT_R1_R2:
            case WifiInfo.SECURITY_TYPE_PASSPOINT_R3:
            case WifiInfo.SECURITY_TYPE_OSEN:
                return "enterprise";
            case WifiInfo.SECURITY_TYPE_WAPI_PSK:
            case WifiInfo.SECURITY_TYPE_WAPI_CERT:
                return "wapi";
            case WifiInfo.SECURITY_TYPE_DPP: return "dpp";
            default: return null;
        }
    }

    /**
     * The security word of a ScanResult.capabilities string such as
     * {@code [WPA2-PSK-CCMP][RSN-PSK-CCMP][ESS]}, as {@link #wifiSecurity}
     * names it, plus wpa for WPA alone (TKIP era). A network offering two
     * modes reads as the weaker one, which any client may connect with:
     * WPA3 in transition mode (PSK and SAE) reads psk. Null for a null
     * string.
     */
    static String scanSecurity(String caps) {
        if (caps == null) return null;
        String c = caps.toUpperCase(Locale.ROOT);
        if (c.contains("WEP")) return "wep";
        if (c.contains("EAP")) return "enterprise";
        if (c.contains("WAPI")) return "wapi";
        if (c.contains("PSK")) {
            boolean rsn = c.contains("RSN-") || c.contains("WPA2-");
            return rsn ? "psk" : "wpa";
        }
        if (c.contains("SAE")) return "sae";
        if (c.contains("OWE")) return "owe";
        return "open";
    }

    /** The private DNS mode, off, opportunistic or hostname; null for any other value. */
    static String privateDnsMode(String raw) {
        if (raw == null) return null;
        switch (raw) {
            case "off":
            case "opportunistic":
            case "hostname":
                return raw;
            default:
                return null;
        }
    }

    /** True for an AndroidCAStore alias of a certificate the user installed. */
    static boolean userCa(String alias) {
        return alias != null && alias.startsWith(USER_CA_PREFIX);
    }

    /**
     * A readable name for an X.500 subject in RFC 2253 form, as
     * X500Principal.getName gives it: the value of its CN, else of its O,
     * else the whole name; escaped commas and quotes are kept as text.
     * Null for a null or empty subject.
     */
    static String subjectLabel(String rfc2253) {
        if (rfc2253 == null || rfc2253.isEmpty()) return null;
        String cn = rdnValue(rfc2253, "CN");
        if (cn != null) return cn;
        String o = rdnValue(rfc2253, "O");
        return o != null ? o : rfc2253;
    }

    /**
     * The first non-empty value of attribute {@code type} (CN, O, …, any
     * case) in an RFC 2253 name, without its escapes; null when absent.
     */
    static String rdnValue(String rfc2253, String type) {
        if (rfc2253 == null) return null;
        for (String rdn : splitUnescaped(rfc2253)) {
            int eq = rdn.indexOf('=');
            if (eq <= 0) continue;
            if (!rdn.substring(0, eq).trim().equalsIgnoreCase(type)) continue;
            String value = unescape(rdn.substring(eq + 1).trim());
            if (!value.isEmpty()) return value;
        }
        return null;
    }

    /** The parts of an RFC 2253 name between the commas that no backslash escapes. */
    private static List<String> splitUnescaped(String name) {
        List<String> parts = new ArrayList<>();
        StringBuilder cur = new StringBuilder();
        for (int i = 0; i < name.length(); i++) {
            char ch = name.charAt(i);
            if (ch == '\\' && i + 1 < name.length()) {
                cur.append(ch).append(name.charAt(++i));
            } else if (ch == ',') {
                parts.add(cur.toString());
                cur.setLength(0);
            } else {
                cur.append(ch);
            }
        }
        parts.add(cur.toString());
        return parts;
    }

    /** An RFC 2253 value without its backslash escapes. */
    private static String unescape(String value) {
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < value.length(); i++) {
            char ch = value.charAt(i);
            if (ch == '\\' && i + 1 < value.length()) ch = value.charAt(++i);
            out.append(ch);
        }
        return out.toString();
    }
}
