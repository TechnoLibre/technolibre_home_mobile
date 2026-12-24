package ca.erplibre.home.nfctransfer;

import android.app.Activity;
import android.content.Context;

import java.net.Socket;
import java.security.SecureRandom;

/**
 * The radios of a -PnoNfcTransfer build: no card emulation service and no
 * Wi-Fi Direct code exist in the APK, so every check answers false, every
 * card emulation action does nothing, Wi-Fi Direct is blocked as absent
 * (NO_WIFI_DIRECT), and a Wi-Fi Direct group or join throws
 * TransferFailure « removed ». It declares exactly the static
 * methods of src/nfctransfer's TransferRadio, which the app calls, and
 * holds none of its classes.
 */
public final class TransferRadio {

    private TransferRadio() {}

    public static boolean hceSupported(Context ctx) {
        return false;
    }

    public static void preferHce(Activity activity) {}

    public static void unpreferHce(Activity activity) {}

    public static boolean hceRouted(Context ctx) {
        return false;
    }

    public static boolean wifiReady(Context ctx) {
        return false;
    }

    public static int wifiBlock(Context ctx) {
        return WifiReason.NO_WIFI_DIRECT;
    }

    public static boolean locationOff(Context ctx) {
        return false;
    }

    public static WifiGroup startGroup(Context ctx, SecureRandom rnd, long timeoutMs) throws TransferFailure {
        throw new TransferFailure("removed");
    }

    public static Socket join(Context ctx, String ssid, String pass, int port, long timeoutMs) throws TransferFailure {
        throw new TransferFailure("removed");
    }

    public static void stop(Context ctx) {}
}
