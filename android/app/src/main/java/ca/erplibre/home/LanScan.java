package ca.erplibre.home;

import android.content.Context;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import org.json.JSONObject;

import java.io.IOException;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;

/**
 * The devices of the phone's own Wi-Fi subnet and the services they
 * expose. Every probe is a TCP connect ({@link PortScanner}) through a
 * socket bound to the Wi-Fi network ({@code link.network}), never another
 * one: a failed bind ends the scan {@code bind_failed}. It covers the
 * subnet of {@link WifiLink}, which {@link ScanMath#refusal} bounds to a
 * /22, and never the network address, the broadcast address or the
 * phone's own address.
 *
 * <p>Mode {@code "risky"} probes the {@link ScanMath#LAN_PORTS} of each
 * address (phase {@code discovery}) while {@link MdnsBrowser} listens for
 * the names devices announce. A host is present when it accepts or
 * refuses a connection on any port, or when an announced name resolves to
 * its address. Mode {@code "all"} then probes every other port of each
 * present host (phase {@code ports}).
 *
 * <p>Android 17 (API 37) adds the runtime permission ACCESS_LOCAL_NETWORK,
 * which an app targeting it must hold to reach the local network; the app
 * targets 36, so the scan asks nothing today.
 *
 * <p>{@link #run} returns {@code {cidr, gateway, ssid, hosts: [{address,
 * names, gateway, ports: [{port, service, rule}]}], otherNames}}, hosts
 * ascending by address and ports by number; {@code otherNames} holds the
 * names announced without an address in the subnet.
 */
final class LanScan {

    /**
     * Probes handed to a pool and not yet ended, at most: one running per
     * thread plus as many waiting, so a thread that ends a probe finds the
     * next one queued. The queue then stays this small whatever the number
     * of hosts, where queueing every port of every host found at once would
     * hold several megabytes of tasks per host in mode {@code all}.
     */
    static final int IN_FLIGHT = ScanMath.LAN_THREADS * 2;

    private final WifiLink link;
    private final String mode;
    private final Context ctx;

    /** One address of the subnet and what the scan found on it, guarded by the scan's lock. */
    private static final class Host {
        final int address;
        boolean present;
        final TreeSet<Integer> open = new TreeSet<>();
        final List<String> names = new ArrayList<>();

        Host(int address) {
            this.address = address;
        }
    }

    /** {@code mode} is {@code "risky"} or {@code "all"}. */
    LanScan(WifiLink link, String mode, Context ctx) {
        this.link = link;
        this.mode = mode;
        this.ctx = ctx;
    }

    /**
     * Runs the discovery, then in mode {@code all} the every-port phase.
     * The hosts found so far reach the page through {@code run.partial},
     * at most once per {@link ScanMath#PROGRESS_EVERY_MS}. At most
     * {@link #IN_FLIGHT} probes are handed to the pool at a time
     * ({@link #submit}). A cancel stops the submission and drops the
     * queued probes. Cancelled, failed or
     * not, it returns or throws only once every probe thread and the mDNS
     * listen have ended, so the scan's lock is never released while a
     * probe runs.
     *
     * @throws SecurityScans.ScanFailure {@code bind_failed} when a socket
     *     cannot be bound to the Wi-Fi network
     */
    JSObject run(SecurityScans.Run run) throws IOException {
        final int self = link.addressInt();
        final int[] addresses = ScanMath.hosts(self, link.prefix);
        final Host[] hosts = new Host[addresses.length];
        for (int i = 0; i < addresses.length; i++) hosts[i] = new Host(addresses[i]);
        final Object lock = new Object();
        final AtomicBoolean bindFailed = new AtomicBoolean(false);
        final AtomicLong lastPartial = new AtomicLong(0);
        final List<String> otherNames = new ArrayList<>();

        run.phase("discovery", (long) addresses.length * ScanMath.LAN_PORTS.length);
        final MdnsBrowser mdns = new MdnsBrowser(ctx);
        final AtomicReference<Map<String, List<String>>> announced = new AtomicReference<>();
        Thread listen = new Thread(() -> announced.set(mdns.browse(run)), "security-scan-mdns");
        listen.setDaemon(true);
        listen.start();
        try {
            ExecutorService pool = Executors.newFixedThreadPool(ScanMath.LAN_THREADS);
            Semaphore slots = new Semaphore(IN_FLIGHT);
            try {
                submit:
                for (Host h : hosts) {
                    for (int port : ScanMath.LAN_PORTS) {
                        if (run.cancelled() || bindFailed.get()) break submit;
                        if (!submit(pool, slots, () -> probe(h, port, run, bindFailed, lock, hosts, lastPartial, otherNames))) {
                            break submit;
                        }
                    }
                }
            } catch (RejectedExecutionException e) {
                // The pool only refuses once shut down, which happens below
            } finally {
                awaitEnd(pool, run, bindFailed);
            }
        } finally {
            joinListen(listen);
        }
        if (bindFailed.get()) throw new SecurityScans.ScanFailure("bind_failed");
        mergeNames(announced.get(), hosts, lock, otherNames);
        run.partial(result(hosts, lock, otherNames));

        if ("all".equals(mode) && !run.cancelled()) {
            List<Host> present = new ArrayList<>();
            synchronized (lock) {
                for (Host h : hosts) if (h.present) present.add(h);
            }
            run.phase("ports", (long) present.size() * (ScanMath.LAST_PORT - ScanMath.LAN_PORTS.length));
            ExecutorService pool = Executors.newFixedThreadPool(ScanMath.LAN_THREADS);
            Semaphore slots = new Semaphore(IN_FLIGHT);
            try {
                submit:
                for (Host h : present) {
                    for (int port = ScanMath.FIRST_PORT; port <= ScanMath.LAST_PORT; port++) {
                        if (isLanPort(port)) continue;
                        if (run.cancelled() || bindFailed.get()) break submit;
                        final int p = port;
                        if (!submit(pool, slots, () -> probe(h, p, run, bindFailed, lock, hosts, lastPartial, otherNames))) {
                            break submit;
                        }
                    }
                }
            } catch (RejectedExecutionException e) {
                // The pool only refuses once shut down, which happens below
            } finally {
                awaitEnd(pool, run, bindFailed);
            }
            if (bindFailed.get()) throw new SecurityScans.ScanFailure("bind_failed");
        }
        return result(hosts, lock, otherNames);
    }

    /**
     * Hands {@code probe} to {@code pool} once one of {@code slots}' permits
     * is free, and gives the permit back when the probe ends, run or
     * thrown. The caller waits at most one probe's connect timeout for a
     * slot, since every probe that holds one is queued or running. False
     * when the calling thread is interrupted while it waits: the submission
     * stops there, and the thread keeps its interrupt for {@link #awaitEnd}.
     *
     * @throws RejectedExecutionException when the pool is shut down; the
     *     permit is given back first
     */
    static boolean submit(ExecutorService pool, Semaphore slots, Runnable probe) {
        try {
            slots.acquire();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
        try {
            pool.execute(() -> {
                try {
                    probe.run();
                } finally {
                    slots.release();
                }
            });
        } catch (RejectedExecutionException e) {
            slots.release();
            throw e;
        }
        return true;
    }

    private static boolean isLanPort(int port) {
        for (int p : ScanMath.LAN_PORTS) if (p == port) return true;
        return false;
    }

    /**
     * Probes one port of one host on the Wi-Fi network: OPEN or CLOSED marks
     * the host present, OPEN adds the port. A failed bind stops every
     * probe. Publishes the hosts found when the last publication is older
     * than {@link ScanMath#PROGRESS_EVERY_MS}.
     */
    private void probe(Host h, int port, SecurityScans.Run run, AtomicBoolean bindFailed, Object lock,
                       Host[] hosts, AtomicLong lastPartial, List<String> otherNames) {
        if (run.cancelled() || bindFailed.get()) return;
        PortScanner.Result r;
        try {
            r = PortScanner.probe(inet(h.address), port, ScanMath.LAN_TIMEOUT_MS, link.network);
        } catch (IOException e) {
            bindFailed.set(true);
            return;
        }
        boolean changed = false;
        if (r != PortScanner.Result.SILENT) {
            synchronized (lock) {
                changed = !h.present || r == PortScanner.Result.OPEN;
                h.present = true;
                if (r == PortScanner.Result.OPEN) h.open.add(port);
            }
        }
        run.advance(1);
        long now = System.nanoTime();
        long last = lastPartial.get();
        if (changed && now - last >= ScanMath.PROGRESS_EVERY_MS * 1_000_000L && lastPartial.compareAndSet(last, now)) {
            run.partial(result(hosts, lock, otherNames));
        }
    }

    /** An address of the subnet as an InetAddress, without any name lookup. */
    private static InetAddress inet(int address) {
        try {
            return InetAddress.getByAddress(ScanMath.toBytes(address));
        } catch (UnknownHostException e) {
            // getByAddress throws only for a length other than 4 or 16
            throw new IllegalStateException(e);
        }
    }

    /**
     * Adds the names mDNS resolved inside the subnet to their hosts, which
     * they mark present, and keeps the others, unresolved or outside the
     * subnet, in {@code otherNames}. The phone's own address names nothing.
     */
    private void mergeNames(Map<String, List<String>> announced, Host[] hosts, Object lock, List<String> otherNames) {
        if (announced == null) return;
        int self = link.addressInt();
        synchronized (lock) {
            for (Map.Entry<String, List<String>> e : announced.entrySet()) {
                Host h = e.getKey().isEmpty() ? null : find(hosts, e.getKey());
                if (h != null) {
                    h.present = true;
                    for (String n : e.getValue()) if (!h.names.contains(n)) h.names.add(n);
                } else if (!e.getKey().equals(ScanMath.dotted(self))) {
                    for (String n : e.getValue()) if (!otherNames.contains(n)) otherNames.add(n);
                }
            }
        }
    }

    /** The host of a dotted address, found by binary search in the ascending list; null outside it. */
    private static Host find(Host[] hosts, String dotted) {
        byte[] b;
        try {
            b = InetAddress.getByName(dotted).getAddress();
        } catch (UnknownHostException e) {
            return null;
        }
        if (b.length != 4) return null;
        long target = Integer.toUnsignedLong(ScanMath.toInt(b));
        int lo = 0;
        int hi = hosts.length - 1;
        while (lo <= hi) {
            int mid = (lo + hi) >>> 1;
            long v = Integer.toUnsignedLong(hosts[mid].address);
            if (v == target) return hosts[mid];
            if (v < target) lo = mid + 1;
            else hi = mid - 1;
        }
        return null;
    }

    /** The result so far: the present hosts, ascending, each port with its service and risk rule. */
    private JSObject result(Host[] hosts, Object lock, List<String> otherNames) {
        String gateway = link.gateway == null ? null : ScanMath.dotted(ScanMath.toInt(link.gateway.getAddress()));
        JSArray list = new JSArray();
        JSArray others;
        synchronized (lock) {
            for (Host h : hosts) {
                if (!h.present) continue;
                JSObject o = new JSObject();
                String address = ScanMath.dotted(h.address);
                o.put("address", address);
                o.put("names", new JSArray(h.names));
                o.put("gateway", address.equals(gateway));
                JSArray ports = new JSArray();
                for (int port : h.open) {
                    JSObject p = new JSObject();
                    p.put("port", port);
                    DeviceStatsPlugin.putOrNull(p, "service", ScanMath.service(port));
                    DeviceStatsPlugin.putOrNull(p, "rule", ScanMath.lanRule(port));
                    ports.put(p);
                }
                o.put("ports", ports);
                list.put(o);
            }
            others = new JSArray(Collections.unmodifiableList(new ArrayList<>(otherNames)));
        }
        JSObject out = new JSObject();
        out.put("cidr", link.cidr());
        out.put("gateway", gateway == null ? JSONObject.NULL : gateway);
        out.put("ssid", link.ssid == null ? JSONObject.NULL : link.ssid);
        out.put("hosts", list);
        out.put("otherNames", others);
        return out;
    }

    /**
     * Lets the queued probes drain, drops them with shutdownNow once the
     * scan is cancelled or a bind failed, and waits until every probe
     * thread has ended. Each probe ends within its connect timeout, so the
     * wait is bounded. An interrupt of the calling thread drops the queue
     * too and the wait goes on; the interrupt is restored afterwards.
     */
    private static void awaitEnd(ExecutorService pool, SecurityScans.Run run, AtomicBoolean bindFailed) {
        pool.shutdown();
        boolean interrupted = false;
        while (true) {
            if (run.cancelled() || bindFailed.get() || interrupted) pool.shutdownNow();
            try {
                if (pool.awaitTermination(ScanMath.PROGRESS_EVERY_MS, TimeUnit.MILLISECONDS)) break;
            } catch (InterruptedException e) {
                interrupted = true;
            }
        }
        pool.shutdownNow();
        if (interrupted) Thread.currentThread().interrupt();
    }

    /**
     * Waits for the mDNS listen, which ends within its discovery and
     * resolve budgets, or sooner once the scan is cancelled; its
     * discoveries are stopped before it returns.
     */
    private static void joinListen(Thread listen) {
        boolean interrupted = false;
        while (listen.isAlive()) {
            try {
                listen.join(ScanMath.PROGRESS_EVERY_MS);
            } catch (InterruptedException e) {
                interrupted = true;
            }
        }
        if (interrupted) Thread.currentThread().interrupt();
    }
}
