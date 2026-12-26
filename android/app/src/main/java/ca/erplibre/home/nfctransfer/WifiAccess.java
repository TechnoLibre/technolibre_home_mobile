package ca.erplibre.home.nfctransfer;

import java.security.SecureRandom;

/**
 * Which permission Wi-Fi Direct needs on which Android version, whether it
 * counts as granted, and the random credentials of a group.
 *
 * Android 13 and later: NEARBY_WIFI_DEVICES, declared neverForLocation
 * (alias NEARBY). Android 10 to 12: the precise location (alias LOCATION,
 * which lists FINE and COARSE together, since from Android 12 a request for
 * FINE without COARSE is ignored); « approximate » alone grants COARSE
 * only, which Wi-Fi Direct does not accept, so it counts as denied. Below
 * Android 10 no alias: joining a group would need the owner's user to
 * accept an invitation on screen, and the transfer stays on NFC.
 */
public final class WifiAccess {

    /** Capacitor permission alias of NEARBY_WIFI_DEVICES. */
    public static final String NEARBY = "wifiNearby";
    /** Capacitor permission alias of ACCESS_FINE_LOCATION and ACCESS_COARSE_LOCATION. */
    public static final String LOCATION = "wifiLocation";

    public static final String GRANTED = "granted";
    public static final String DENIED = "denied";

    /** First API whose Wi-Fi Direct permission is NEARBY_WIFI_DEVICES. */
    static final int NEARBY_SDK = 33;

    private static final String LOWER_DIGITS = "abcdefghijklmnopqrstuvwxyz0123456789";
    private static final String LETTERS_DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

    private WifiAccess() {}

    /** Wi-Fi Direct joins without a prompt on the owner's side from this API. */
    public static boolean supported(int sdk) {
        return sdk >= TransferProtocol.WIFI_MIN_SDK;
    }

    /** The permission alias to ask on this API, or null below WIFI_MIN_SDK. */
    public static String alias(int sdk) {
        if (!supported(sdk)) return null;
        return sdk >= NEARBY_SDK ? NEARBY : LOCATION;
    }

    /**
     * GRANTED or DENIED from the grant of each permission string: from
     * NEARBY_SDK the nearby devices one decides; from WIFI_MIN_SDK the
     * precise location only; below, always DENIED.
     */
    public static String state(int sdk, boolean fineGranted, boolean nearbyGranted) {
        if (!supported(sdk)) return DENIED;
        boolean granted = sdk >= NEARBY_SDK ? nearbyGranted : fineGranted;
        return granted ? GRANTED : DENIED;
    }

    /**
     * Why this phone cannot own or join a group now, as a WifiReason code,
     * or NONE when it can, the permission aside: below WIFI_MIN_SDK
     * RECEIVER_OLD, then no Wi-Fi Direct hardware, then Wi-Fi off, then on
     * Android 10 to 12 the location services off, in that order.
     */
    public static int block(int sdk, boolean hasWifiDirect, boolean wifiOn, boolean locationOn) {
        if (!supported(sdk)) return WifiReason.RECEIVER_OLD;
        if (!hasWifiDirect) return WifiReason.NO_WIFI_DIRECT;
        if (!wifiOn) return WifiReason.WIFI_OFF;
        if (sdk < NEARBY_SDK && !locationOn) return WifiReason.LOCATION_OFF;
        return WifiReason.NONE;
    }

    /** « DIRECT-EL- » and four random characters [a-z0-9]: Android wants a group name starting « DIRECT-xy ». */
    public static String newSsid(SecureRandom rnd) {
        return TransferProtocol.WIFI_SSID_PREFIX + random(rnd, LOWER_DIGITS, TransferProtocol.WIFI_SSID_RANDOM_CHARS);
    }

    /** WIFI_PASS_CHARS random characters [A-Za-z0-9]. */
    public static String newPassphrase(SecureRandom rnd) {
        return random(rnd, LETTERS_DIGITS, TransferProtocol.WIFI_PASS_CHARS);
    }

    private static String random(SecureRandom rnd, String alphabet, int n) {
        StringBuilder sb = new StringBuilder(n);
        for (int i = 0; i < n; i++) sb.append(alphabet.charAt(rnd.nextInt(alphabet.length())));
        return sb.toString();
    }
}
