package ca.erplibre.home.nfctransfer;

import java.io.IOException;
import java.net.Socket;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;

/**
 * The socket one Wi-Fi Direct side reads and writes for a session, held so
 * that the thread ending that session (cancel, expiry, replace, NFC taking
 * over) can take it away from the pump. stop closes a connection that is
 * still reading its first frame at once, and the socket of a pump at work
 * graceMs later: within the grace, a pump on a responsive link still
 * sends its last frame, reads the answer and releases the socket itself;
 * after it, a peer that is silent, trickles bytes or no longer reads holds
 * the pump's thread no longer, since a close ends a read or a write in
 * progress. A socket handed in after stop is closed at once. The delayed
 * close runs on the executor and never on the caller's thread, so stop
 * never waits and may be called under the sender's or the session's lock.
 */
final class PumpSocket {

    /** The time a pump at work keeps its socket after stop, to end the exchange itself. */
    static final long GRACE_MS = 2_000L;

    private final Executor executor;
    private final long graceMs;
    private Socket socket;
    private boolean pumping;
    private boolean stopped;

    PumpSocket(Executor executor, long graceMs) {
        this.executor = executor;
        this.graceMs = graceMs;
    }

    /** s is the connection read from now on; false, s closed, once stop has run. */
    boolean hold(Socket s) {
        synchronized (this) {
            if (!stopped) {
                socket = s;
                pumping = false;
                return true;
            }
        }
        closeQuietly(s);
        return false;
    }

    /** The held connection carries the session now: stop leaves it graceMs to end the exchange. */
    synchronized void pumping() {
        pumping = true;
    }

    /** The pump is done with s, which its caller closes; a delayed close then has nothing to do. */
    synchronized void release(Socket s) {
        if (socket == s) socket = null;
    }

    synchronized boolean stopped() {
        return stopped;
    }

    /** Takes the socket away from the pump, at once or after the grace; once only, never waits. */
    void stop() {
        Socket s;
        boolean later;
        synchronized (this) {
            if (stopped) return;
            stopped = true;
            s = socket;
            later = pumping;
        }
        if (s == null) return;
        if (!later) {
            closeQuietly(s);
            return;
        }
        try {
            executor.execute(() -> closeAfterGrace(s));
        } catch (RejectedExecutionException e) {
            closeQuietly(s);
        }
    }

    private void closeAfterGrace(Socket s) {
        try {
            Thread.sleep(graceMs);
        } catch (InterruptedException e) {
            // The executor shuts down: the socket closes now.
            Thread.currentThread().interrupt();
        }
        synchronized (this) {
            if (socket != s) return;
            socket = null;
        }
        closeQuietly(s);
    }

    static void closeQuietly(Socket s) {
        if (s == null) return;
        try {
            s.close();
        } catch (IOException ignored) {
            // A socket that will not close is dropped with the group.
        }
    }
}
