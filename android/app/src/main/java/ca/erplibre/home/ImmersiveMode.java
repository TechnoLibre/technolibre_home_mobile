package ca.erplibre.home;

import android.view.Window;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

/**
 * Hides or shows the status and navigation bars of a window, through
 * WindowInsetsControllerCompat: the WindowInsetsController on API 30+, the
 * system UI visibility flags below, so it runs from minSdk 24. Hidden, the
 * bars come back for a moment at a swipe from an edge
 * (BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE) and hide again by themselves;
 * shown, the controller's default behaviour is set back. Changes to the
 * window must be made on the UI thread.
 */
final class ImmersiveMode {

    private ImmersiveMode() {
    }

    /** Hides the system bars when {@code on}, shows them otherwise; call on the UI thread. */
    static void apply(Window window, boolean on) {
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(window, window.getDecorView());
        if (on) {
            bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            bars.hide(WindowInsetsCompat.Type.systemBars());
        } else {
            bars.show(WindowInsetsCompat.Type.systemBars());
            bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_DEFAULT);
        }
    }
}
