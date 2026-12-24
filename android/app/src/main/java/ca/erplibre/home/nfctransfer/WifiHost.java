package ca.erplibre.home.nfctransfer;

import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;
import java.util.function.Predicate;

/**
 * The sender's Wi-Fi Direct: answers GET_WIFI and runs the group and its
 * pump for the session that asked. The first GET_WIFI of a session starts
 * a group on the executor and is answered WAIT 2, as are the next ones
 * until the group is formed; then every GET_WIFI gets the same WIFI_INFO,
 * sealed once under this host's next attempt index (ssid, passphrase, the
 * server socket's port), and WifiPump.serve takes the receiver's
 * connection. The pump waits for it acceptTimeoutMs from the first
 * WIFI_INFO handed out, so a receiver that comes back late for its
 * credentials still has the time to join; a group whose credentials nobody
 * asks for closes acceptTimeoutMs after it formed. A group that cannot form
 * is answered WIFI_UNAVAILABLE and tells the sender, which lets NFC carry
 * the segments. The group is removed (Radio.stop) once its pump returns,
 * whatever the outcome. stop, which the session's end calls (cancel,
 * expiry, takeover, NFC taking over), closes the server socket and the
 * connection of the pump through its PumpSocket, so serve returns even
 * while a peer keeps a read or a write waiting.
 *
 * State is read and written under the sender's lock, which getWifi and
 * stop are called with; the group's start and the pump run on the
 * executor, never under it.
 */
final class WifiHost implements TransferSender.Hook {

    /** The radio part, TransferRadio on the phone and a loopback socket in JUnit. */
    interface Radio {
        /** Forms a group owned by this phone and binds its server socket; may block. */
        WifiGroup start() throws TransferFailure;

        /** Removes the group; never throws. */
        void stop();
    }

    private enum Phase { IDLE, STARTING, READY, FAILED }

    /** When one group formed and when its WIFI_INFO first went out (-1: not yet); under the sender's lock. */
    private static final class Attempt {
        long formedAt;
        long infoAt = -1;

        long deadline(long acceptTimeoutMs) {
            return (infoAt < 0 ? formedAt : infoAt) + acceptTimeoutMs;
        }
    }

    private final Radio radio;
    private final Executor executor;
    private final Clock clock;
    /** How long the pump waits for the receiver's connection; tests shorten it. */
    long acceptTimeoutMs = TransferProtocol.WIFI_ACCEPT_TIMEOUT_MS;
    int connectTimeoutMs = TransferProtocol.WIFI_CONNECT_TIMEOUT_MS;
    int readTimeoutMs = TransferProtocol.WIFI_READ_TIMEOUT_MS;
    /** How long a pump at work keeps its socket after stop; tests change it. */
    long stopGraceMs = PumpSocket.GRACE_MS;
    /** Tells an address of this phone, whose connections serve drops unread; tests replace it. */
    Predicate<InetAddress> ownAddress = WifiPump::ownAddress;

    private String sessionHex;
    private Phase phase = Phase.IDLE;
    /** The next WIFI_INFO index: every group gets a new one, so no index carries two bodies. */
    private long attempts;
    private byte[] info;
    private ServerSocket server;
    /** The connection of the group READY now, which stop takes away from its pump. */
    private PumpSocket held;
    /** The group READY now, whose WIFI_INFO getWifi hands out. */
    private Attempt ready;

    WifiHost(Radio radio, Executor executor, Clock clock) {
        this.radio = radio;
        this.executor = executor;
        this.clock = clock;
    }

    @Override
    public byte[] getWifi(TransferSender sender) {
        String id = sender.sessionIdHex();
        if (id == null) return unavailable();
        if (!id.equals(sessionHex)) {
            sessionHex = id;
            phase = Phase.IDLE;
            info = null;
            ready = null;
        }
        switch (phase) {
            case IDLE: {
                long attempt = attempts++;
                phase = Phase.STARTING;
                try {
                    executor.execute(() -> run(sender, id, attempt));
                } catch (RejectedExecutionException e) {
                    phase = Phase.FAILED;
                    return unavailable();
                }
                return starting();
            }
            case STARTING:
                return starting();
            case READY:
                if (ready.infoAt < 0) ready.infoAt = clock.now();
                return info;
            default:
                return unavailable();
        }
    }

    /**
     * Called under the sender's lock: no new connection; a connection still
     * reading its first frame closes at once, and that of a pump at work
     * after stopGraceMs unless the pump ends first. Never waits.
     */
    @Override
    public void stop(TransferSender sender) {
        phase = Phase.FAILED;
        closeQuietly(server);
        if (held != null) held.stop();
    }

    private void run(TransferSender sender, String id, long attempt) {
        WifiGroup g = null;
        try {
            g = radio.start();
            Attempt a = new Attempt();
            PumpSocket p = new PumpSocket(executor, stopGraceMs);
            synchronized (sender) {
                byte[] sealed = phase == Phase.STARTING && id.equals(sessionHex)
                    ? sender.sealWifiInfo(id, attempt, new Frames.WifiBody(g.ssid, g.pass, g.server.getLocalPort()))
                    : null;
                if (sealed == null) return;
                info = sealed;
                server = g.server;
                held = p;
                a.formedAt = clock.now();
                ready = a;
                phase = Phase.READY;
            }
            long accept = acceptTimeoutMs;
            WifiPump.serve(g.server, sender, id, clock, () -> {
                synchronized (sender) {
                    return a.deadline(accept);
                }
            }, connectTimeoutMs, readTimeoutMs, p, ownAddress);
        } catch (TransferFailure | RuntimeException e) {
            synchronized (sender) {
                if (id.equals(sessionHex)) phase = Phase.FAILED;
            }
            sender.pumpEnded(id);
        } finally {
            if (g != null) closeQuietly(g.server);
            radio.stop();
        }
    }

    private static byte[] starting() {
        return new Frames.Wait(TransferProtocol.WAIT_WIFI_STARTING).encode();
    }

    private static byte[] unavailable() {
        return new Frames.Error(TransferProtocol.E_WIFI_UNAVAILABLE).encode();
    }

    private static void closeQuietly(ServerSocket s) {
        if (s == null) return;
        try {
            s.close();
        } catch (IOException ignored) {
            // A socket that will not close is dropped with the group.
        }
    }
}
