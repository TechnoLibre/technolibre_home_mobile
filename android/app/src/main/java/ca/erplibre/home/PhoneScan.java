package ca.erplibre.home;

import android.content.Context;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.io.IOException;
import java.net.InetAddress;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * The TCP ports open on the phone itself: every port from
 * {@link ScanMath#FIRST_PORT} to {@link ScanMath#LAST_PORT}, on 127.0.0.1,
 * on ::1 when 127.0.0.1 does not accept, and on the phone's Wi-Fi address
 * when there is one. It contacts nothing outside the phone: the Wi-Fi
 * probes go to the phone's own address, through a socket bound to the
 * Wi-Fi network.
 *
 * <p>{@link #run} returns {@code {wifi, wifiLost, ports}}: {@code wifi}
 * true when the Wi-Fi part ran on the network it began on; {@code wifiLost}
 * true when that network or its address changed during the scan, in which
 * case no port is reported as {@code network}. Each port is
 * {@code {port, service, exposure, rule}} ({@link ScanMath#service},
 * {@link ScanMath#exposure}, {@link ScanMath#phoneRule}), ascending.
 */
final class PhoneScan {

    private final WifiLink wifi;
    private final Context ctx;

    /** {@code wifi} null runs the loopback part only. */
    PhoneScan(WifiLink wifi, Context ctx) {
        this.wifi = wifi;
        this.ctx = ctx;
    }

    /**
     * Probes every port through a pool of {@link ScanMath#LOOPBACK_THREADS}
     * threads, each finished port advancing {@code run}. A cancel stops the
     * submission and drops the queued probes. Cancelled or not, it returns
     * only once every probe thread has ended, so the scan's lock is never
     * released while a probe still runs.
     */
    JSObject run(SecurityScans.Run run) throws IOException {
        final InetAddress v4 = InetAddress.getByName("127.0.0.1");
        final InetAddress v6 = InetAddress.getByName("::1");
        final int count = ScanMath.LAST_PORT + 1;
        final boolean[] loopbackOpen = new boolean[count];
        final boolean[] wifiOpen = new boolean[count];
        // Set when the bind to the Wi-Fi network fails: the remaining Wi-Fi probes are skipped
        final AtomicBoolean wifiFailed = new AtomicBoolean(false);
        ExecutorService pool = Executors.newFixedThreadPool(ScanMath.LOOPBACK_THREADS);
        try {
            for (int p = ScanMath.FIRST_PORT; p <= ScanMath.LAST_PORT && !run.cancelled(); p++) {
                final int port = p;
                pool.execute(() -> {
                    if (run.cancelled()) return;
                    loopbackOpen[port] = loopback(v4, v6, port);
                    if (wifi != null && !wifiFailed.get()) {
                        try {
                            wifiOpen[port] = PortScanner.probe(wifi.address, port,
                                ScanMath.LOOPBACK_TIMEOUT_MS, wifi.network) == PortScanner.Result.OPEN;
                        } catch (IOException e) {
                            wifiFailed.set(true);
                        }
                    }
                    run.advance(1);
                });
            }
        } catch (RejectedExecutionException e) {
            // The pool only refuses once shut down, which happens below
        } finally {
            awaitEnd(pool, run);
        }
        // A lost network usually shows first as a failed bind, so the change is read
        // whatever stopped the Wi-Fi part
        boolean wifiLost = wifi != null && !wifi.sameAs(WifiLink.read(ctx));
        boolean network = wifi != null && !wifiFailed.get() && !wifiLost;

        JSArray ports = new JSArray();
        for (int p = ScanMath.FIRST_PORT; p <= ScanMath.LAST_PORT; p++) {
            String exposure = ScanMath.exposure(loopbackOpen[p], network && wifiOpen[p]);
            if (exposure == null) continue;
            JSObject o = new JSObject();
            o.put("port", p);
            DeviceStatsPlugin.putOrNull(o, "service", ScanMath.service(p));
            o.put("exposure", exposure);
            DeviceStatsPlugin.putOrNull(o, "rule", ScanMath.phoneRule(p, "network".equals(exposure)));
            ports.put(o);
        }
        JSObject result = new JSObject();
        result.put("wifi", network);
        result.put("wifiLost", wifiLost);
        result.put("ports", ports);
        return result;
    }

    /** 127.0.0.1, then ::1 when 127.0.0.1 does not accept: a service may listen on either. */
    private static boolean loopback(InetAddress v4, InetAddress v6, int port) {
        try {
            if (PortScanner.probe(v4, port, ScanMath.LOOPBACK_TIMEOUT_MS, null) == PortScanner.Result.OPEN) return true;
            return PortScanner.probe(v6, port, ScanMath.LOOPBACK_TIMEOUT_MS, null) == PortScanner.Result.OPEN;
        } catch (IOException e) {
            // Only a bind throws, and the loopback probes bind to nothing
            return false;
        }
    }

    /**
     * Lets the queued probes drain, drops them with shutdownNow once the
     * scan is cancelled, and waits until every probe thread has ended.
     * Each probe ends within its connect timeout, so the wait is bounded.
     * An interrupt of the calling thread drops the queue too and the wait
     * goes on; the interrupt is restored afterwards.
     */
    private static void awaitEnd(ExecutorService pool, SecurityScans.Run run) {
        pool.shutdown();
        boolean interrupted = false;
        while (true) {
            if (run.cancelled() || interrupted) pool.shutdownNow();
            try {
                if (pool.awaitTermination(ScanMath.PROGRESS_EVERY_MS, TimeUnit.MILLISECONDS)) break;
            } catch (InterruptedException e) {
                interrupted = true;
            }
        }
        pool.shutdownNow();
        if (interrupted) Thread.currentThread().interrupt();
    }
}
