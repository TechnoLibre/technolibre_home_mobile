package ca.erplibre.home.nfctransfer;

import android.content.Context;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;

/**
 * The vibration at the end of a transfer, on both phones, so the users
 * know they may part them. VibrationEffect (API 26) stays in this class,
 * out of the plugin's signatures and lambdas.
 */
public final class TransferBuzz {

    static final long DONE_MS = 200;

    private TransferBuzz() {}

    /** One 200 ms vibration; nothing on a phone without a vibrator. Never throws. */
    @SuppressWarnings("deprecation")
    public static void done(Context ctx) {
        try {
            Vibrator v = (Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
            if (v == null || !v.hasVibrator()) return;
            if (Build.VERSION.SDK_INT >= 26) {
                v.vibrate(VibrationEffect.createOneShot(DONE_MS, VibrationEffect.DEFAULT_AMPLITUDE));
            } else {
                v.vibrate(DONE_MS);
            }
        } catch (RuntimeException e) {
            // A vibrator service that refuses is no reason to fail a finished transfer.
        }
    }
}
