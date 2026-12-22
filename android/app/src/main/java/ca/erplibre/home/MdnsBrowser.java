package ca.erplibre.home;

import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * The names the devices of the local network announce over mDNS, through
 * Android's {@link NsdManager}. It only listens: it discovers the
 * {@link ScanMath#MDNS_TYPES}, announces nothing and opens no port.
 *
 * <p>{@link #browse} discovers every type for
 * {@link ScanMath#MDNS_DISCOVERY_MS}, stops every discovery, then resolves
 * the services found one after the other (NsdManager resolves one at a
 * time) within {@link ScanMath#MDNS_RESOLVE_MS}. A cancelled scan cuts
 * both waits short; the discoveries are stopped whatever happens.
 */
final class MdnsBrowser {

    /** The step at which a wait checks whether the scan was cancelled. */
    private static final long POLL_MS = 100;

    private final NsdManager nsd;

    MdnsBrowser(Context ctx) {
        nsd = (NsdManager) ctx.getApplicationContext().getSystemService(Context.NSD_SERVICE);
    }

    /**
     * Maps each dotted IPv4 address resolved to the names announced on
     * it; the names that resolved to no IPv4 address go under the key
     * {@code ""}. Empty when NsdManager is missing or refuses.
     */
    Map<String, List<String>> browse(SecurityScans.Run run) {
        Map<String, List<String>> out = new LinkedHashMap<>();
        if (nsd == null) return out;
        Map<String, NsdServiceInfo> found = new LinkedHashMap<>();
        List<NsdManager.DiscoveryListener> started = new ArrayList<>();
        try {
            for (String type : ScanMath.MDNS_TYPES) {
                NsdManager.DiscoveryListener l = listener(found);
                try {
                    nsd.discoverServices(type, NsdManager.PROTOCOL_DNS_SD, l);
                    started.add(l);
                } catch (RuntimeException e) {
                    // A type NsdManager refuses is skipped; the others still run
                }
            }
            sleep(ScanMath.MDNS_DISCOVERY_MS, run);
        } finally {
            for (NsdManager.DiscoveryListener l : started) {
                try {
                    nsd.stopServiceDiscovery(l);
                } catch (RuntimeException e) {
                    // A discovery that failed to start is not registered: nothing to stop
                }
            }
        }
        List<NsdServiceInfo> services;
        synchronized (found) {
            services = new ArrayList<>(found.values());
        }
        long deadline = System.nanoTime() + ScanMath.MDNS_RESOLVE_MS * 1_000_000L;
        Set<String> unresolved = new LinkedHashSet<>();
        for (NsdServiceInfo info : services) {
            long left = (deadline - System.nanoTime()) / 1_000_000L;
            String name = info.getServiceName();
            InetAddress a = left > 0 && !run.cancelled() ? resolve(info, left, run) : null;
            if (a instanceof Inet4Address) {
                List<String> names = out.get(a.getHostAddress());
                if (names == null) {
                    names = new ArrayList<>();
                    out.put(a.getHostAddress(), names);
                }
                if (!names.contains(name)) names.add(name);
            } else if (name != null) {
                unresolved.add(name);
            }
        }
        if (!unresolved.isEmpty()) out.put("", new ArrayList<>(unresolved));
        return out;
    }

    /** Keeps each service found under its name and type; the other callbacks change nothing. */
    private static NsdManager.DiscoveryListener listener(Map<String, NsdServiceInfo> found) {
        return new NsdManager.DiscoveryListener() {
            @Override
            public void onServiceFound(NsdServiceInfo info) {
                synchronized (found) {
                    found.put(info.getServiceName() + "|" + info.getServiceType(), info);
                }
            }

            @Override
            public void onServiceLost(NsdServiceInfo info) {
                // A service gone during the listen keeps its name: it was announced
            }

            @Override
            public void onDiscoveryStarted(String type) {}

            @Override
            public void onDiscoveryStopped(String type) {}

            @Override
            public void onStartDiscoveryFailed(String type, int errorCode) {}

            @Override
            public void onStopDiscoveryFailed(String type, int errorCode) {}
        };
    }

    /** Resolves one service within {@code budgetMs}; null when it fails, times out or the scan is cancelled. */
    @SuppressWarnings("deprecation")
    private InetAddress resolve(NsdServiceInfo info, long budgetMs, SecurityScans.Run run) {
        final InetAddress[] host = new InetAddress[1];
        final CountDownLatch done = new CountDownLatch(1);
        try {
            nsd.resolveService(info, new NsdManager.ResolveListener() {
                @Override
                public void onResolveFailed(NsdServiceInfo s, int errorCode) {
                    done.countDown();
                }

                @Override
                public void onServiceResolved(NsdServiceInfo s) {
                    host[0] = s.getHost();
                    done.countDown();
                }
            });
        } catch (RuntimeException e) {
            return null;
        }
        long deadline = System.nanoTime() + budgetMs * 1_000_000L;
        try {
            while (!done.await(POLL_MS, TimeUnit.MILLISECONDS)) {
                if (run.cancelled() || System.nanoTime() > deadline) return null;
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return null;
        }
        return host[0];
    }

    /** Waits {@code ms}, or less once the scan is cancelled or the thread interrupted. */
    private static void sleep(long ms, SecurityScans.Run run) {
        long deadline = System.nanoTime() + ms * 1_000_000L;
        try {
            while (!run.cancelled() && System.nanoTime() < deadline) Thread.sleep(POLL_MS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
