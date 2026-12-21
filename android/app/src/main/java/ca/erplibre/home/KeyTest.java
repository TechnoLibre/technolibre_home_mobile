package ca.erplibre.home;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Build;
import android.os.Handler;

/**
 * The live button test of Options › Ressources › Boutons et vibreur.
 *
 * While a test runs, MainActivity hands every key event it dispatches to
 * {@link #offer}, and the test reports the ones {@link HardwareMath#relayKey}
 * lets through: its key code, button key, action and repeat count. The
 * activity still dispatches the event as usual, so the volume changes and
 * a media key still reaches its player. The power key never reaches an
 * app: a receiver of ACTION_SCREEN_OFF and ACTION_SCREEN_ON reports the
 * screen it switches instead, and keeps running while the activity is
 * paused by the screen going off. The test ends by itself after
 * {@link HardwareMath#KEY_TEST_MAX_MS}.
 *
 * One test runs at a time: start makes it the one {@link #offer} feeds,
 * replacing any other. The receiver and the time limit run on the given
 * handler's looper; start and stop may be called from any thread.
 */
final class KeyTest {

    interface Listener {
        /** A relayed key: its code, its button key or null, "down" or "up", and the repeat count of a held key. */
        void key(int keyCode, String key, String action, int repeat);

        /** The screen went on or off, the trace of the power key. */
        void screen(boolean on);

        /** The test ended by itself; reason is "time_limit". */
        void ended(String reason);
    }

    /** The test {@link #offer} feeds; null when none runs. */
    private static volatile KeyTest running;

    private final Context ctx;
    private final Handler handler;
    private final Listener listener;
    private final Runnable cap = this::timeLimit;
    private BroadcastReceiver receiver;
    private boolean stopped;

    KeyTest(Context ctx, Handler handler, Listener listener) {
        this.ctx = ctx.getApplicationContext();
        this.handler = handler;
        this.listener = listener;
    }

    /** True while a test runs: MainActivity reads the event's fields only then. */
    static boolean active() {
        return running != null;
    }

    /** Called by MainActivity for each key event it dispatches; never consumes it. */
    static void offer(int keyCode, int action, int repeat, boolean printing) {
        KeyTest t = running;
        if (t != null) t.key(keyCode, action, repeat, printing);
    }

    /** Registers the screen receiver, becomes the test fed by offer and arms the time limit. */
    synchronized void start() {
        if (stopped || receiver != null) return;
        IntentFilter f = new IntentFilter();
        f.addAction(Intent.ACTION_SCREEN_OFF);
        f.addAction(Intent.ACTION_SCREEN_ON);
        receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                screen(Intent.ACTION_SCREEN_ON.equals(intent.getAction()));
            }
        };
        // Only the system sends these, which a receiver not exported still gets
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ctx.registerReceiver(receiver, f, null, handler, Context.RECEIVER_NOT_EXPORTED);
        } else {
            ctx.registerReceiver(receiver, f, null, handler);
        }
        running = this;
        handler.postDelayed(cap, HardwareMath.KEY_TEST_MAX_MS);
    }

    /** Stops feeding and unregisters the receiver; nothing once stopped. */
    synchronized void stop() {
        if (stopped) return;
        stopped = true;
        if (running == this) running = null;
        handler.removeCallbacks(cap);
        if (receiver == null) return;
        try {
            ctx.unregisterReceiver(receiver);
        } catch (IllegalArgumentException ignored) {
            // already unregistered by the system
        }
        receiver = null;
    }

    private void key(int keyCode, int action, int repeat, boolean printing) {
        String name = HardwareMath.keyAction(action);
        if (name == null || !HardwareMath.relayKey(keyCode, printing)) return;
        synchronized (this) {
            if (stopped) return;
        }
        listener.key(keyCode, HardwareMath.buttonKey(keyCode), name, repeat);
    }

    private void screen(boolean on) {
        synchronized (this) {
            if (stopped) return;
        }
        listener.screen(on);
    }

    private void timeLimit() {
        synchronized (this) {
            if (stopped) return;
        }
        stop();
        listener.ended("time_limit");
    }
}
