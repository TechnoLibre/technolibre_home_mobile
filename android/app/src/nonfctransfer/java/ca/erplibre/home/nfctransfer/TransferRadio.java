package ca.erplibre.home.nfctransfer;

import android.app.Activity;
import android.content.Context;

/**
 * The radios of a -PnoNfcTransfer build: no card emulation service exists
 * in the APK, so every check answers false and every action does nothing.
 * It declares exactly the static methods of src/nfctransfer's
 * TransferRadio, which the app calls, and holds none of its classes.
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
}
