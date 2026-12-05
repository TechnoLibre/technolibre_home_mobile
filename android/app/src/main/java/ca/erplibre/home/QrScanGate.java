package ca.erplibre.home;

import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Lets exactly one scanned value through.
 *
 * The camera analyzer and ML Kit's callbacks can report the same QR code
 * several times, from frames already in flight; only the first non-empty
 * value offered wins, and every later offer is refused. close() refuses
 * every offer from then on, for a screen that is leaving without a value.
 * Thread-safe: offers may come from any thread.
 */
final class QrScanGate {

    private final AtomicBoolean done = new AtomicBoolean(false);

    /**
     * Returns true when {@code value} is the first non-empty value offered
     * before close(); the caller then delivers it. Null and "" never win.
     */
    boolean offer(String value) {
        if (value == null || value.isEmpty()) return false;
        return done.compareAndSet(false, true);
    }

    /** Refuses every later offer. */
    void close() {
        done.set(true);
    }

    /** True once a value won or close() ran: frames still arriving are dropped. */
    boolean isDone() {
        return done.get();
    }
}
