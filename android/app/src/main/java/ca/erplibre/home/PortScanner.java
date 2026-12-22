package ca.erplibre.home;

import android.net.Network;
import android.system.ErrnoException;
import android.system.OsConstants;

import java.io.IOException;
import java.net.ConnectException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;

/**
 * One TCP connect with a timeout, the probe every security scan is made
 * of. It sends nothing: the connection closes as soon as it opens.
 */
final class PortScanner {

    private PortScanner() {}

    /**
     * OPEN: the connection was accepted. CLOSED: the host refused it (a
     * TCP reset, ECONNREFUSED), so the host is there. SILENT: no answer
     * within the timeout, or any other connect error (unreachable network,
     * connect not permitted), which says nothing of the host.
     */
    enum Result { OPEN, CLOSED, SILENT }

    /**
     * Connects to {@code addr:port} within {@code timeoutMs}. With
     * {@code bindTo}, the socket is bound to that network first, and a
     * failed bind throws its IOException to the caller, which never falls
     * back to the default network. The socket is always closed.
     */
    static Result probe(InetAddress addr, int port, int timeoutMs, Network bindTo) throws IOException {
        Socket socket = new Socket();
        try {
            if (bindTo != null) bindTo.bindSocket(socket);
            try {
                socket.connect(new InetSocketAddress(addr, port), timeoutMs);
                return Result.OPEN;
            } catch (ConnectException e) {
                return refused(e) ? Result.CLOSED : Result.SILENT;
            } catch (IOException e) {
                // SocketTimeoutException and the other connect errors: nothing answered
                return Result.SILENT;
            }
        } finally {
            try {
                socket.close();
            } catch (IOException ignored) {
                // closing a socket that never connected has nothing to release
            }
        }
    }

    /**
     * Whether a ConnectException is a refusal. Android throws it for every
     * connect errno but EHOSTUNREACH and EADDRNOTAVAIL, with the errno as
     * its cause. The JVM, where the unit tests run, throws it without a
     * cause and maps the other connect errors to other exceptions, so a
     * ConnectException without an errno reads as a refusal.
     */
    static boolean refused(ConnectException e) {
        Throwable cause = e.getCause();
        if (!(cause instanceof ErrnoException)) return refusal(null, 0);
        return refusal(((ErrnoException) cause).errno, OsConstants.ECONNREFUSED);
    }

    /** A connect errno is a refusal when it is {@code econnrefused}; no errno is one too (see {@link #refused}). */
    static boolean refusal(Integer errno, int econnrefused) {
        return errno == null || errno == econnrefused;
    }
}
