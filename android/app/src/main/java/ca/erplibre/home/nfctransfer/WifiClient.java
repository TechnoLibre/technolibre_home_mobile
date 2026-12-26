package ca.erplibre.home.nfctransfer;

import java.net.Socket;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;

/**
 * The receiver's Wi-Fi Direct: join hands the WIFI_INFO of an accepted
 * session to the executor, which joins the group (Radio.join), runs
 * WifiPump.receive on the socket, then removes the group whatever the
 * outcome. A join that fails, or a pump that loses the link, gives Wi-Fi
 * Direct up for the session (wifiFailed), and NFC carries the segments
 * still missing at the next contact. The session's socket is held in a
 * PumpSocket, which stop closes when the session ends here (cancel,
 * replace, expiry), so a silent sender holds neither the thread nor the
 * group.
 */
final class WifiClient implements ReceiveSession.WifiJoin {

    /** The radio part, TransferRadio on the phone and a loopback socket in JUnit. */
    interface Radio {
        /** Joins the group of info and connects to its port; may block. */
        Socket join(Frames.WifiBody info) throws TransferFailure;

        /** Leaves the group; never throws. */
        void stop();
    }

    private final Radio radio;
    private final Executor executor;
    /** The socket's read timeout; tests shorten it. */
    int readTimeoutMs = TransferProtocol.WIFI_READ_TIMEOUT_MS;
    /** How long a pump at work keeps its socket after stop; tests change it. */
    long stopGraceMs = PumpSocket.GRACE_MS;
    /** The socket of the session joining or joined now, and that session's id; under this object's lock. */
    private PumpSocket held;
    private String heldId;

    WifiClient(Radio radio, Executor executor) {
        this.radio = radio;
        this.executor = executor;
    }

    /** Called under the session's lock: only hands the work to the executor. */
    @Override
    public void join(ReceiveSession session, Frames.WifiBody info) {
        String id = session.sessionIdHex();
        PumpSocket p = new PumpSocket(executor, stopGraceMs);
        synchronized (this) {
            held = p;
            heldId = id;
        }
        try {
            executor.execute(() -> run(session, id, info, p));
        } catch (RejectedExecutionException e) {
            session.wifiFailed(id);
        }
    }

    /**
     * Called under the session's lock when the session ends or is dropped on
     * this side: the socket of its pump closes after stopGraceMs unless the
     * pump ends first, and one that the join hands over later closes at
     * once. Never waits.
     */
    @Override
    public void stop(ReceiveSession session) {
        String id = session.sessionIdHex();
        PumpSocket p;
        synchronized (this) {
            if (held == null || !heldId.equals(id)) return;
            p = held;
            held = null;
            heldId = null;
        }
        p.stop();
    }

    private void run(ReceiveSession session, String id, Frames.WifiBody info, PumpSocket p) {
        Socket s = null;
        try {
            if (p.stopped()) return;
            s = radio.join(info);
            if (!p.hold(s)) return;
            p.pumping();
            WifiPump.receive(s, session, id, readTimeoutMs);
        } catch (TransferFailure | RuntimeException e) {
            session.wifiFailed(id);
        } finally {
            if (s != null) {
                p.release(s);
                PumpSocket.closeQuietly(s);
            }
            synchronized (this) {
                if (held == p) {
                    held = null;
                    heldId = null;
                }
            }
            radio.stop();
        }
    }
}
