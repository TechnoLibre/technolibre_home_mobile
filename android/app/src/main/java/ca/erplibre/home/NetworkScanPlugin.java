package ca.erplibre.home;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.IOException;
import java.io.InputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.FutureTask;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Capacitor plugin that looks for SSH services (TCP 22) on the phone's own
 * Wi-Fi subnet and reports each host found as it answers.
 *
 * The guards are those of the local network scan: the subnet is the one
 * of the Wi-Fi network ({@link WifiLink}), never mobile data or a VPN;
 * a subnet larger than /{@value ScanMath#MIN_PREFIX} or without any other
 * host is refused; the caller passes the network the user confirmed, as
 * SecurityPlugin.getWifiTarget named it (subnet, gateway and Network
 * handle), and another current network is refused even when its subnet is
 * the same ({@link ScanMath#sameTarget}). Every socket is bound to the Wi-Fi
 * network before it connects, and a failed bind ends the scan rather than
 * going through another network. One scan runs at a time across this
 * plugin and the security scans ({@link ScanLock}, owner {@code "ssh"}).
 *
 * JavaScript surface:
 *   scan({ cidr, gateway, network, timeoutMs? }) → { hosts: [{ host, port, banner, hostname? }] }
 *     rejects no_wifi, subnet_too_large, no_hosts, network_changed, busy
 *     or bind_failed, each code also as the message
 *   cancelScan()               → void
 *   listInterfaces()           → { interfaces: [...] }
 *
 * Events:
 *   "hostFound" → { host, port, banner, hostname? }
 */
@CapacitorPlugin(name = "NetworkScanPlugin")
public class NetworkScanPlugin extends Plugin {

    private static final String TAG      = "NetworkScanPlugin";
    private static final int    SSH_PORT = 22;

    /**
     * The longest wait for the reverse DNS name of a host found. The
     * lookup has no timeout of its own; past this one the host keeps its
     * address as its name.
     */
    static final int DNS_TIMEOUT_MS = 1000;

    /** The scan in progress, which cancelScan stops; null between scans. */
    private volatile Job current;

    /** One scan: its probe pool and whether it was asked to stop. */
    private static final class Job {
        final ExecutorService pool = Executors.newFixedThreadPool(ScanMath.LAN_THREADS);
        final AtomicBoolean cancelled = new AtomicBoolean(false);
    }

    // ─────────────────────────────────────────────────────────────────────────

    @PluginMethod
    public void scan(PluginCall call) {
        final int timeoutMs = call.getInt("timeoutMs", 500);
        final ScanMath.Target confirmed = new ScanMath.Target(call.getString("cidr"), call.getString("gateway"),
            call.getString("network"));
        final WifiLink link = WifiLink.read(getContext());
        if (link == null) {
            reject(call, "no_wifi");
            return;
        }
        final String refusal = ScanMath.refusal(link.prefix);
        if (refusal != null) {
            reject(call, refusal);
            return;
        }
        if (!ScanMath.sameTarget(confirmed, link.scanTarget())) {
            reject(call, "network_changed");
            return;
        }
        if (!ScanLock.tryAcquire("ssh")) {
            reject(call, "busy");
            return;
        }
        final int[] hosts = ScanMath.hosts(link.addressInt(), link.prefix);
        Log.i(TAG, "Scanning " + hosts.length + " addresses of the Wi-Fi subnet on port " + SSH_PORT);
        final Job job = new Job();
        current = job;
        new Thread(() -> runScan(call, job, link, hosts, timeoutMs), "ssh-discovery").start();
    }

    @PluginMethod
    public void cancelScan(PluginCall call) {
        final Job job = current;
        if (job != null) {
            job.cancelled.set(true);
            job.pool.shutdownNow();
        }
        call.resolve();
    }

    // ── Private helpers ───────────────────────────────────────────────────────

    private static void reject(PluginCall call, String code) {
        call.reject(code, code);
    }

    /**
     * Probes every host on {@link ScanMath#LAN_THREADS} threads, then
     * resolves the hosts found, or rejects {@code bind_failed}. One host
     * costs up to the connect timeout, the banner read and the reverse
     * DNS, which bounds the wait. Once the wait expires, the scan is
     * cancelled or a bind failed, the queued probes are dropped
     * (shutdownNow does not interrupt a blocking connect), and the lock is
     * released only after every probe thread has ended.
     */
    private void runScan(PluginCall call, Job job, WifiLink link, int[] hosts, int timeoutMs) {
        final List<JSObject> results = Collections.synchronizedList(new ArrayList<>());
        final AtomicBoolean bindFailed = new AtomicBoolean(false);
        final boolean reverseDns = isDefaultNetwork(link.network);
        try {
            for (int address : hosts) {
                if (job.cancelled.get() || bindFailed.get()) break;
                job.pool.submit(() -> {
                    if (job.cancelled.get() || bindFailed.get()) return;
                    try {
                        JSObject found = probeHost(link.network, address, timeoutMs, reverseDns);
                        if (found != null && !job.cancelled.get()) {
                            results.add(found);
                            notifyListeners("hostFound", found);
                        }
                    } catch (IOException e) {
                        bindFailed.set(true);
                    }
                });
            }
        } catch (RejectedExecutionException e) {
            // cancelScan shut the pool down while probes were being queued
        } finally {
            long budget = ScanMath.estimateMs(hosts.length, ScanMath.LAN_THREADS, 2 * timeoutMs + DNS_TIMEOUT_MS) + 1000;
            awaitEnd(job, bindFailed, System.currentTimeMillis() + budget);
            current = null;
            ScanLock.release("ssh");
        }

        if (bindFailed.get()) {
            Log.w(TAG, "Scan stopped: a socket could not be bound to the Wi-Fi network");
            reject(call, "bind_failed");
            return;
        }
        JSArray arr = new JSArray();
        synchronized (results) {
            for (JSObject o : results) arr.put(o);
        }
        JSObject result = new JSObject();
        result.put("hosts", arr);
        call.resolve(result);
        Log.i(TAG, "Scan complete — " + arr.length() + " SSH host(s) found");
    }

    /**
     * Lets the queued probes run until {@code deadline}, drops them with
     * shutdownNow once the deadline passes, the scan is cancelled or a
     * bind failed, and waits until every probe thread has ended. Each
     * probe ends within two timeouts and {@link #DNS_TIMEOUT_MS}, so the
     * wait is bounded. An interrupt of the calling thread drops the queue
     * too and the wait goes on; the interrupt is restored afterwards.
     */
    private static void awaitEnd(Job job, AtomicBoolean bindFailed, long deadline) {
        job.pool.shutdown();
        boolean interrupted = false;
        while (true) {
            if (job.cancelled.get() || bindFailed.get() || interrupted || System.currentTimeMillis() >= deadline) {
                job.pool.shutdownNow();
            }
            try {
                if (job.pool.awaitTermination(ScanMath.PROGRESS_EVERY_MS, TimeUnit.MILLISECONDS)) break;
            } catch (InterruptedException e) {
                interrupted = true;
            }
        }
        if (interrupted) Thread.currentThread().interrupt();
    }

    /**
     * The host found at {@code address}, or null when no SSH service
     * answers. A failed bind to {@code network} throws its IOException.
     * The reverse DNS name is looked up only when {@code reverseDns} is
     * true, since the lookup goes through the default network.
     */
    private static JSObject probeHost(Network network, int address, int timeoutMs, boolean reverseDns)
            throws IOException {
        InetAddress addr = InetAddress.getByAddress(ScanMath.toBytes(address));
        String banner = probeSsh(network, addr, timeoutMs);
        if (banner == null) return null;
        String host = ScanMath.dotted(address);
        JSObject found = new JSObject();
        found.put("host",   host);
        found.put("port",   SSH_PORT);
        found.put("banner", banner);
        String hostname = reverseDns ? reverseName(addr, host) : null;
        if (hostname != null) found.put("hostname", hostname);
        return found;
    }

    /**
     * Connects to {@code addr}:22 through {@code network} and reads the SSH
     * banner. Returns the banner, cut to 64 characters, when the service
     * answers with "SSH-", null otherwise. The bind happens before the
     * connect; its IOException reaches the caller.
     */
    private static String probeSsh(Network network, InetAddress addr, int timeoutMs) throws IOException {
        Socket socket = new Socket();
        try {
            network.bindSocket(socket);
            try {
                socket.connect(new InetSocketAddress(addr, SSH_PORT), timeoutMs);
                socket.setSoTimeout(timeoutMs);
                InputStream in = socket.getInputStream();
                byte[] buf = new byte[256];
                int n = in.read(buf);
                if (n > 0) {
                    String banner = new String(buf, 0, n, StandardCharsets.UTF_8).trim();
                    if (banner.startsWith("SSH-")) {
                        return banner.length() > 64 ? banner.substring(0, 64) : banner;
                    }
                }
            } catch (IOException e) {
                // no answer, a refusal or a read timeout: no SSH service there
            }
            return null;
        } finally {
            try {
                socket.close();
            } catch (IOException ignored) {
                // closing a socket that never connected has nothing to release
            }
        }
    }

    /**
     * The reverse DNS name of {@code addr}, within {@link #DNS_TIMEOUT_MS};
     * null when there is none, when it is the address itself, or past the
     * wait. The lookup runs on a daemon thread that a late answer ends.
     */
    private static String reverseName(InetAddress addr, String host) {
        FutureTask<String> lookup = new FutureTask<>(addr::getCanonicalHostName);
        Thread thread = new Thread(lookup, "ssh-discovery-lookup");
        thread.setDaemon(true);
        thread.start();
        try {
            String name = lookup.get(DNS_TIMEOUT_MS, TimeUnit.MILLISECONDS);
            return name == null || name.equals(host) ? null : name;
        } catch (InterruptedException e) {
            lookup.cancel(true);
            Thread.currentThread().interrupt();
            return null;
        } catch (Exception e) {
            lookup.cancel(true);
            return null;
        }
    }

    /** Whether {@code network} is the app's default network, which the reverse DNS goes through. */
    private boolean isDefaultNetwork(Network network) {
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            return cm != null && network.equals(cm.getActiveNetwork());
        } catch (RuntimeException e) {
            return false;
        }
    }

    /**
     * Enumerates every active network interface on the device and the
     * IPv4 / IPv6 addresses bound to it. No permission required —
     * NetworkInterface enumeration goes through the Java NIO stack.
     *
     * Each entry: { name, displayName, up, loopback, mac (or ""),
     * addresses: [{ ip, family ("ipv4"|"ipv6"), prefixLength }] }
     */
    @PluginMethod
    public void listInterfaces(PluginCall call) {
        JSArray out = new JSArray();
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            if (ifaces != null) {
                while (ifaces.hasMoreElements()) {
                    NetworkInterface iface = ifaces.nextElement();
                    JSObject row = new JSObject();
                    row.put("name", iface.getName());
                    row.put("displayName", iface.getDisplayName() != null ? iface.getDisplayName() : "");
                    boolean up = false;
                    try { up = iface.isUp(); } catch (Throwable ignored) { /* permission edge case */ }
                    row.put("up", up);
                    boolean loopback = false;
                    try { loopback = iface.isLoopback(); } catch (Throwable ignored) {}
                    row.put("loopback", loopback);
                    String mac = "";
                    try {
                        byte[] hw = iface.getHardwareAddress();
                        if (hw != null) {
                            StringBuilder sb = new StringBuilder();
                            for (int i = 0; i < hw.length; i++) {
                                if (i > 0) sb.append(":");
                                sb.append(String.format("%02x", hw[i] & 0xFF));
                            }
                            mac = sb.toString();
                        }
                    } catch (Throwable ignored) {}
                    row.put("mac", mac);
                    JSArray addrs = new JSArray();
                    try {
                        for (java.net.InterfaceAddress ia : iface.getInterfaceAddresses()) {
                            InetAddress a = ia.getAddress();
                            if (a == null) continue;
                            JSObject ao = new JSObject();
                            String host = a.getHostAddress();
                            if (host == null) continue;
                            // Strip the IPv6 zone id ("fe80::1%wlan0" → "fe80::1").
                            int pct = host.indexOf('%');
                            if (pct >= 0) host = host.substring(0, pct);
                            ao.put("ip", host);
                            ao.put("family", (a instanceof Inet4Address) ? "ipv4" : "ipv6");
                            ao.put("prefixLength", ia.getNetworkPrefixLength());
                            addrs.put(ao);
                        }
                    } catch (Throwable ignored) {}
                    row.put("addresses", addrs);
                    out.put(row);
                }
            }
        } catch (Exception e) {
            Log.e(TAG, "listInterfaces failed", e);
            call.reject("listInterfaces:" + e.getMessage());
            return;
        }
        JSObject r = new JSObject();
        r.put("interfaces", out);
        call.resolve(r);
    }
}
