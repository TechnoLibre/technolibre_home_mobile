package ca.erplibre.home.card;

import android.app.Activity;
import android.provider.Settings;

import java.util.List;

/**
 * The checks and the result reading of CardActionsPlugin.addWifi, apart from
 * the Android calls. Pure Java: the constants it reads (Activity.RESULT_*,
 * Settings.ADD_WIFI_RESULT_*) are compile-time ints inlined by javac, so no
 * Android class loads, below API 30 or in a unit test.
 */
public final class WifiRequest {

    /** The passphrase setter of WifiNetworkSuggestion.Builder a network needs. */
    public enum Passphrase { WPA2, WPA3, NONE }

    private WifiRequest() {}

    /**
     * The passphrase kind of a WifiConfig security: "wpa" → WPA2, "sae" →
     * WPA3, "open" → NONE. Throws IllegalArgumentException for "wep", which
     * WifiNetworkSuggestion does not take, and for any other value or null;
     * the caller opens the Wi-Fi settings then.
     */
    public static Passphrase passphraseFor(String security) {
        if ("wpa".equals(security)) return Passphrase.WPA2;
        if ("sae".equals(security)) return Passphrase.WPA3;
        if ("open".equals(security)) return Passphrase.NONE;
        throw new IllegalArgumentException("no passphrase kind for security " + security);
    }

    /** Throws IllegalArgumentException when ssid is null or empty. */
    public static void checkSsid(String ssid) {
        if (ssid == null || ssid.isEmpty()) throw new IllegalArgumentException("empty ssid");
    }

    /**
     * The outcome of the system's add-network screen, from its result code and
     * its EXTRA_WIFI_NETWORK_RESULT_LIST (null when absent). With a list, its
     * first code decides, the request holding one network: success → "saved",
     * already exists → "exists", any other → "failed". Without a list,
     * RESULT_CANCELED means the user dismissed the screen ("cancelled") and
     * RESULT_OK, which the system returns when a network is saved, gives
     * "saved".
     */
    public static String outcome(int resultCode, List<Integer> results) {
        if (results != null && !results.isEmpty()) {
            Integer code = results.get(0);
            if (code != null && code == Settings.ADD_WIFI_RESULT_SUCCESS) return "saved";
            if (code != null && code == Settings.ADD_WIFI_RESULT_ALREADY_EXISTS) return "exists";
            return "failed";
        }
        return resultCode == Activity.RESULT_OK ? "saved" : "cancelled";
    }
}
