package ca.erplibre.home;

import com.getcapacitor.JSObject;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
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
 * <p>Each kind's state is also kept in {@code security_scan_<kind>.json}
 * of the folder given to {@link #init}: the {@code running} state is
 * written at {@link #begin}, the final one at {@link #finish}, progress
 * never. A kind without a state in memory is read from its file, so a
 * result outlives the process; a file that says {@code running} while no
 * work of that kind is alive in this process belongs to a process that
 * died, and reads (and is rewritten) as {@code interrupted} /
 * {@code process_killed}, ended at the file's last write.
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
        /** The network the user confirmed for a local network scan; null for the phone. Kept in memory only. */
        final ScanMath.Target target;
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
        /** A work was given to {@link #runAsync}: the scan never runs twice. */
        boolean workStarted;

        State(String kind, long total, ScanMath.Target target, long startedAt) {
            this.kind = kind;
            this.total = total;
            this.target = target;
            this.cidr = target == null ? null : target.cidr;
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
    /** The folder of the state files; null keeps the states in memory only. */
    private static File dir;
    /** The scan holding the lock, until its work has returned. */
    private static State current;
    private static Listener listener;
    /** System.nanoTime of the last progress event. */
    private static long lastNotifyNanos;

    private SecurityScans() {}

    /**
     * Sets the folder of the state files: the app's no-backup folder, from
     * the plugin and from the scan service, whichever starts first.
     */
    static synchronized void init(File folder) {
        dir = folder;
    }

    /** Whether {@code kind} is one of {@link #KINDS}. */
    static boolean isKind(String kind) {
        for (String k : KINDS) if (k.equals(kind)) return true;
        return false;
    }

    /**
     * Begins a scan of {@code kind} with {@code total} probes in its first
     * phase, and the network the user confirmed for a local network scan
     * (null for the phone), whose subnet the state shows as {@code cidr}.
     * False when a scan is running or another owner holds {@link ScanLock}.
     */
    static synchronized boolean begin(String kind, long total, ScanMath.Target target) {
        if (current != null) return false;
        if (!ScanLock.tryAcquire(LOCK_OWNER)) return false;
        State s = new State(kind, total, target, System.currentTimeMillis());
        states.put(kind, s);
        current = s;
        write(s);
        notifyNow(s);
        return true;
    }

    /**
     * The network confirmed at the begin of the scan of {@code kind} in
     * this process; null for a phone scan, for a kind never begun here, or
     * for one read from its file.
     */
    static synchronized ScanMath.Target target(String kind) {
        State s = states.get(kind);
        return s == null ? null : s.target;
    }

    /** Whether the scan of {@code kind} was begun and no work was given to it yet. */
    static synchronized boolean awaitingWork(String kind) {
        return current != null && current.kind.equals(kind) && !current.workStarted;
    }

    /**
     * Runs {@code work} for the scan just begun, on a single-thread
     * executor of its own that ends with it. The work's return finishes the
     * scan {@code done}; a throw finishes it {@code failed}, with the code
     * of a {@link ScanFailure} (else {@code failed}) and the last partial
     * result. The returned Future completes once the scan is finished.
     *
     * @throws IllegalStateException when no scan was begun, or its work
     *     already runs
     */
    static Future<?> runAsync(ThrowingWork work) {
        return runAsync(work, null);
    }

    /**
     * {@link #runAsync(ThrowingWork)}, then {@code after} on the same
     * thread once the scan is finished and the lock released: the scan
     * service releases its locks and leaves the foreground there.
     */
    static Future<?> runAsync(ThrowingWork work, Runnable after) {
        final State run;
        synchronized (SecurityScans.class) {
            run = current;
            if (run == null || run.workStarted) throw new IllegalStateException("no scan awaiting its work");
            run.workStarted = true;
        }
        ExecutorService executor = Executors.newSingleThreadExecutor(r -> {
            Thread t = new Thread(r, "security-scan-" + run.kind);
            t.setDaemon(true);
            return t;
        });
        try {
            return executor.submit(() -> {
                try {
                    runWork(work, run);
                } finally {
                    if (after != null) after.run();
                }
            });
        } finally {
            executor.shutdown();
        }
    }

    private static void runWork(ThrowingWork work, State run) {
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
        write(s);
        notifyNow(s);
    }

    /**
     * The last state of {@code kind}: from memory, else from its file,
     * where a {@code running} state with no work of that kind alive here
     * reads {@code interrupted} / {@code process_killed}. Null when no
     * scan of that kind is known.
     */
    static synchronized JSObject state(String kind) {
        State s = states.get(kind);
        if (s != null) return s.toJson();
        File f = file(kind);
        if (f == null || !f.isFile()) return null;
        JSObject saved;
        try {
            saved = new JSObject(read(f));
        } catch (IOException | JSONException e) {
            // A file cut short or unreadable holds no state worth showing
            return null;
        }
        if ("running".equals(saved.optString("status"))) {
            saved.put("status", "interrupted");
            saved.put("failure", "process_killed");
            saved.put("endedAt", f.lastModified());
            write(f, saved);
        }
        return saved;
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

    /** Clears every state, the state folder and the lock. JUnit only. */
    static synchronized void resetForTest() {
        states.clear();
        dir = null;
        current = null;
        listener = null;
        lastNotifyNanos = 0;
        ScanLock.release(LOCK_OWNER);
    }

    private static File file(String kind) {
        return dir == null ? null : new File(dir, "security_scan_" + kind + ".json");
    }

    /** Writes the state of {@code s} to its kind's file, when a folder is set. */
    private static void write(State s) {
        File f = file(s.kind);
        if (f != null) write(f, s.toJson());
    }

    /**
     * Writes {@code state} to a temporary file, then renames it over
     * {@code f}, so a process killed mid-write leaves the previous state
     * whole. A failed write leaves the state in memory only.
     */
    private static void write(File f, JSONObject state) {
        File tmp = new File(f.getPath() + ".tmp");
        try {
            try (OutputStream out = new FileOutputStream(tmp)) {
                out.write(state.toString().getBytes(StandardCharsets.UTF_8));
            }
            if (!tmp.renameTo(f)) tmp.delete();
        } catch (IOException e) {
            tmp.delete();
        }
    }

    private static String read(File f) throws IOException {
        try (InputStream in = new FileInputStream(f)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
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
