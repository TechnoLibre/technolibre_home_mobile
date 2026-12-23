package ca.erplibre.home.nfctransfer;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Context;
import android.content.pm.PackageManager;
import android.nfc.NfcAdapter;
import android.nfc.cardemulation.CardEmulation;

/**
 * The radios of the file transfer in the default build: card emulation
 * through TransferHceService. A -PnoNfcTransfer build compiles
 * src/nonfctransfer's TransferRadio instead, with the same static methods
 * and none of these classes. Every method answers « no » or does nothing
 * on a phone without HCE, and none throws.
 */
public final class TransferRadio {

    private TransferRadio() {}

    /** True when the phone can emulate a card (HCE). */
    public static boolean hceSupported(Context ctx) {
        return ctx.getPackageManager().hasSystemFeature(PackageManager.FEATURE_NFC_HOST_CARD_EMULATION);
    }

    /**
     * Makes TransferHceService the preferred service while activity is in
     * the foreground, so an app with a conflicting AID does not take the
     * receiver's SELECT. Android keeps no preference across a resume, so
     * the send screen calls it at each resume and unpreferHce at each pause.
     */
    public static void preferHce(Activity activity) {
        CardEmulation ce = cardEmulation(activity);
        if (ce == null) return;
        try {
            ce.setPreferredService(activity, component(activity));
        } catch (RuntimeException e) {
            // Not in the foreground, or the NFC service is gone: the default routing stays.
        }
    }

    /** Undoes preferHce; called from the send screen's pause. */
    public static void unpreferHce(Activity activity) {
        CardEmulation ce = cardEmulation(activity);
        if (ce == null) return;
        try {
            ce.unsetPreferredService(activity);
        } catch (RuntimeException e) {
            // The NFC service is gone, and with it the preference.
        }
    }

    /**
     * True when the NFC service routes the ERPLibre AID to
     * TransferHceService. False when another service owns the AID, the
     * routing table overflowed, the user turned the service off in the
     * system NFC settings, or the phone has no HCE.
     */
    public static boolean hceRouted(Context ctx) {
        CardEmulation ce = cardEmulation(ctx);
        if (ce == null) return false;
        try {
            return ce.isDefaultServiceForAid(component(ctx), TransferProtocol.AID_HEX);
        } catch (RuntimeException e) {
            return false;
        }
    }

    private static ComponentName component(Context ctx) {
        return new ComponentName(ctx, TransferHceService.class);
    }

    /** The card emulation of the default adapter, or null without NFC or HCE. */
    private static CardEmulation cardEmulation(Context ctx) {
        if (!hceSupported(ctx)) return null;
        NfcAdapter adapter = NfcAdapter.getDefaultAdapter(ctx);
        if (adapter == null) return null;
        try {
            return CardEmulation.getInstance(adapter);
        } catch (UnsupportedOperationException e) {
            return null;
        }
    }
}
