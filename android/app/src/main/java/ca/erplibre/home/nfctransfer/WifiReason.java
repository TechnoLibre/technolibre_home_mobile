package ca.erplibre.home.nfctransfer;

/**
 * Why a file above the receiver's threshold goes over NFC instead of Wi-Fi
 * Direct: the second byte of ACCEPT, a closed list. The receiver writes it,
 * the sender refuses an ACCEPT whose byte is outside the list (BAD_FRAME),
 * and both screens show the reason by its name.
 *
 * NONE: no reason to give (Wi-Fi Direct carries the file, or the file is
 * at or below the threshold). RECEIVER_OLD: the receiver runs Android 9 or
 * earlier. NO_WIFI_DIRECT: the receiver has no Wi-Fi Direct. WIFI_OFF and
 * LOCATION_OFF: the receiver's Wi-Fi, or its location services on Android
 * 10 to 12, are off. PERMISSION: the receiver's user refused the Wi-Fi
 * Direct permission. SENDER_CANNOT: the sender's HELLO_S offered no Wi-Fi
 * Direct.
 */
public final class WifiReason {

    public static final int NONE = 0;
    public static final int RECEIVER_OLD = 1;
    public static final int NO_WIFI_DIRECT = 2;
    public static final int WIFI_OFF = 3;
    public static final int LOCATION_OFF = 4;
    public static final int PERMISSION = 5;
    public static final int SENDER_CANNOT = 6;
    /** The highest code of this version: codes run without gap from NONE. */
    public static final int LAST = SENDER_CANNOT;

    /** The name of each code, the TypeScript WifiReason strings; null for NONE. */
    private static final String[] NAMES = {
        null, "receiver_old", "no_wifi_direct", "wifi_off", "location_off", "permission", "sender_cannot",
    };

    private WifiReason() {}

    /** Whether code is in the list, NONE included. */
    public static boolean valid(int code) {
        return code >= NONE && code <= LAST;
    }

    /** The name of code; null for NONE and for a code outside the list. */
    public static String name(int code) {
        return valid(code) ? NAMES[code] : null;
    }
}
