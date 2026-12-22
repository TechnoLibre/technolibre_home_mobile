package ca.erplibre.home;

import com.getcapacitor.JSObject;

import org.json.JSONObject;

import java.io.IOException;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/**
 * The security scans of the process: one scan at a time, through
 * {@link ScanLock} (owner {@code "security"}), and the last state of each
 * kind ({@code phone}, {@code lan_risky}, {@code lan_all}), so that a scan
 * of one kind never hides the last result of another.
 *
 * <p>A scan is {@link #begin begun}, then its work runs on a thread of its
 * own ({@link #runAsync}). The first terminal status wins: {@link #cancel}
 * gives {@code cancelled}, {@link #interrupt} {@code interrupted}, a work
 * that throws {@code failed}; a work that returns after one of them keeps
 * that status and its failure, and its result is only attached as the
 * partial result. {@code endedAt} is set by {@link #finish} alone, once
 * the work has returned, which is also when the lock is released: a
 * terminal status with {@code endedAt} null means « stopping ».
 *
 * <p>The state JSON is {@code {kind, status, failure, cidr, phase,
 * startedAt, endedAt, done, total, phone, lan}}: {@code phone} holds the
 * result of a phone scan, {@code lan} that of a local network scan.
 *
 * <p>The listener hears every status change, phase change and partial
 * result, and the progress at most once per
 * {@link ScanMath#PROGRESS_EVERY_MS}. It is called under the class lock,
 * so the events keep their order; it must neither block nor call back
 * into this class.
 */
final class SecurityScans {

    /** Hears the state of the scan each time it changes. */
    interface Listener {
        void onState(JSObject state);
    }

    /** What a work sees of its scan: whether to stop, and how far it got. */
    interface Run {
        /** True once the scan was cancelled or interrupted. */
        boolean cancelled();

        /** Adds {@code n} probes done to the current phase. */
        void advance(int n);

        /** Starts a phase: its name, its total, and {@code done} back to 0. */
        void phase(String name, long total);

        /** The result so far, shown while the scan runs and kept if the work throws. */
        void partial(JSObject result);
    }

    /** The work of a scan: returns its result, or throws to fail it. */
    interface ThrowingWork {
        JSObject run(Run run) throws Exception;
    }

    /** A failure the page names: its message is the failure code. */
    static final class ScanFailure extends IOException {
        ScanFailure(String code) {
            super(code);
        }
    }

    /** The scan kinds, as the plugin and the pages name them. */
    static final String[] KINDS = {"phone", "lan_risky", "lan_all"};

    private static final String LOCK_OWNER = "security";

    /** The state of one scan, mutated under the class lock only. */
    private static final class State implements Run {
        final String kind;
        final String cidr;
        final long startedAt;
        String status = "running";
        String failure;
        String phase;
        Long endedAt;
        long done;
        long total;
        JSObject result;
        /** Read by the work's threads without the lock. */
        volatile boolean stop;

        State(String kind, long total, String cidr, long startedAt) {
            this.kind = kind;
            this.total = total;
            this.cidr = cidr;
            this.startedAt = startedAt;
        }

        @Override
        public boolean cancelled() {
            return stop;
        }

        @Override
        public void advance(int n) {
            synchronized (SecurityScans.class) {
                done += n;
                notifyThrottled(this);
            }
        }

        @Override
        public void phase(String name, long total) {
            synchronized (SecurityScans.class) {
                this.phase = name;
                this.total = total;
                this.done = 0;
                notifyNow(this);
            }
        }

        @Override
        public void partial(JSObject result) {
            synchronized (SecurityScans.class) {
                this.result = result;
                notifyNow(this);
            }
        }

        JSObject toJson() {
            JSObject o = new JSObject();
            o.put("kind", kind);
            o.put("status", status);
            DeviceStatsPlugin.putOrNull(o, "failure", failure);
            DeviceStatsPlugin.putOrNull(o, "cidr", cidr);
            DeviceStatsPlugin.putOrNull(o, "phase", phase);
            o.put("startedAt", startedAt);
            DeviceStatsPlugin.putOrNull(o, "endedAt", endedAt);
            o.put("done", done);
            o.put("total", total);
            boolean phone = "phone".equals(kind);
            o.put("phone", phone && result != null ? result : JSONObject.NULL);
            o.put("lan", !phone && result != null ? result : JSONObject.NULL);
            return o;
        }
    }

    private static final Map<String, State> states = new HashMap<>();
    /** The scan holding the lock, until its work has returned. */
    private static State current;
    private static Listener listener;
    /** System.nanoTime of the last progress event. */
    private static long lastNotifyNanos;

    private SecurityScans() {}

    /** Whether {@code kind} is one of {@link #KINDS}. */
    static boolean isKind(String kind) {
        for (String k : KINDS) if (k.equals(kind)) return true;
        return false;
    }

    /**
     * Begins a scan of {@code kind} with {@code total} probes in its first
     * phase, and the confirmed {@code cidr} of a local network scan (null
     * for the phone). False when a scan is running or another owner holds
     * {@link ScanLock}.
     */
    static synchronized boolean begin(String kind, long total, String cidr) {
        if (current != null) return false;
        if (!ScanLock.tryAcquire(LOCK_OWNER)) return false;
        State s = new State(kind, total, cidr, System.currentTimeMillis());
        states.put(kind, s);
        current = s;
        notifyNow(s);
        return true;
    }

    /**
     * Runs {@code work} for the scan just begun, on a single-thread
     * executor of its own that ends with it. The work's return finishes the
     * scan {@code done}; a throw finishes it {@code failed}, with the code
     * of a {@link ScanFailure} (else {@code failed}) and the last partial
     * result. The returned Future completes once the scan is finished.
     *
     * @throws IllegalStateException when no scan was begun
     */
    static Future<?> runAsync(ThrowingWork work) {
        final State run;
        synchronized (SecurityScans.class) {
            run = current;
        }
        if (run == null) throw new IllegalStateException("no scan begun");
        ExecutorService executor = Executors.newSingleThreadExecutor(r -> {
            Thread t = new Thread(r, "security-scan-" + run.kind);
            t.setDaemon(true);
            return t;
        });
        try {
            return executor.submit(() -> {
                JSObject result;
                try {
                    result = work.run(run);
                } catch (ScanFailure e) {
                    finish("failed", e.getMessage(), partialOf(run));
                    return;
                } catch (Throwable e) {
                    // Any throw ends the work: the scan must finish so the lock is released
                    finish("failed", "failed", partialOf(run));
                    return;
                }
                finish("done", null, result);
            });
        } finally {
            executor.shutdown();
        }
    }

    private static synchronized JSObject partialOf(State s) {
        return s.result;
    }

    /**
     * Cancels the running scan when it has no terminal status yet; its
     * Run then answers {@code cancelled()}. The lock stays held until its
     * work returns.
     */
    static synchronized void cancel() {
        stop("cancelled", null);
    }

    /**
     * Interrupts the running scan with {@code failure} (for instance
     * {@code network_changed}) when it has no terminal status yet. The
     * lock stays held until its work returns.
     */
    static synchronized void interrupt(String failure) {
        stop("interrupted", failure);
    }

    private static void stop(String status, String failure) {
        State s = current;
        if (s == null || !"running".equals(s.status)) return;
        s.status = status;
        s.failure = failure;
        s.stop = true;
        notifyNow(s);
    }

    /**
     * Ends the running scan once its work has returned: the first
     * terminal status wins, so {@code status} and {@code failure} apply
     * only to a scan still running; {@code result} is attached either way.
     * Sets {@code endedAt}, releases the lock and notifies.
     */
    static synchronized void finish(String status, String failure, JSObject result) {
        State s = current;
        if (s == null) return;
        if ("running".equals(s.status)) {
            s.status = status;
            s.failure = failure;
        }
        if (result != null) s.result = result;
        s.endedAt = System.currentTimeMillis();
        s.stop = true;
        current = null;
        ScanLock.release(LOCK_OWNER);
        notifyNow(s);
    }

    /** The last state of {@code kind}, or null when none ran in this process. */
    static synchronized JSObject state(String kind) {
        State s = states.get(kind);
        return s == null ? null : s.toJson();
    }

    /** The kind of the scan holding the lock, or null. */
    static synchronized String runningKind() {
        return current == null ? null : current.kind;
    }

    /** Sets the listener; null clears it. */
    static synchronized void setListener(Listener l) {
        listener = l;
    }

    /** Clears the listener when it is still {@code l}. */
    static synchronized void clearListener(Listener l) {
        if (listener == l) listener = null;
    }

    /** Clears every state and the lock. JUnit only. */
    static synchronized void resetForTest() {
        states.clear();
        current = null;
        listener = null;
        lastNotifyNanos = 0;
        ScanLock.release(LOCK_OWNER);
    }

    private static void notifyNow(State s) {
        lastNotifyNanos = System.nanoTime();
        if (listener == null) return;
        try {
            listener.onState(s.toJson());
        } catch (RuntimeException e) {
            // A listener that fails (a bridge already gone) never stops the scan or its finish
        }
    }

    private static void notifyThrottled(State s) {
        if (System.nanoTime() - lastNotifyNanos < ScanMath.PROGRESS_EVERY_MS * 1_000_000L) return;
        notifyNow(s);
    }
}
