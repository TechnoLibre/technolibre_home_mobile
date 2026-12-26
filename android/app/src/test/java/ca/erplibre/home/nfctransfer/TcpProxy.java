package ca.erplibre.home.nfctransfer;

import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * A loopback TCP relay between the receiver's pump and the sender's group,
 * cutting the « len ‖ frame » stream from the sender into frames, so a test
 * can fault the Wi-Fi link: cutAfterData closes both sides once that many
 * DATA frames went through, flipIndex flips one ciphertext bit of the first
 * DATA of that index, delayMs slows every DATA. The receiver's bytes go
 * through untouched. target is the sender's port, set before a connection.
 */
final class TcpProxy implements Closeable {

    private final ServerSocket server;
    private final List<Socket> sockets = new ArrayList<>();
    private final Thread acceptor;

    volatile int target;
    volatile int cutAfterData = -1;
    volatile long flipIndex = -1;
    volatile int delayMs;
    final AtomicInteger dataForwarded = new AtomicInteger();
    final AtomicInteger flipped = new AtomicInteger();

    TcpProxy() throws IOException {
        server = new ServerSocket(0, 4, InetAddress.getLoopbackAddress());
        acceptor = new Thread(this::acceptLoop, "tcp-proxy");
        acceptor.setDaemon(true);
        acceptor.start();
    }

    int port() {
        return server.getLocalPort();
    }

    private void acceptLoop() {
        while (!server.isClosed()) {
            Socket down;
            Socket up;
            try {
                down = server.accept();
                up = new Socket(InetAddress.getLoopbackAddress(), target);
            } catch (IOException e) {
                return;
            }
            synchronized (sockets) {
                sockets.add(down);
                sockets.add(up);
            }
            start(() -> copy(down, up), "tcp-proxy-up");
            start(() -> frames(up, down), "tcp-proxy-down");
        }
    }

    private static void start(Runnable r, String name) {
        Thread t = new Thread(r, name);
        t.setDaemon(true);
        t.start();
    }

    /** Receiver to sender: bytes as they come. */
    private void copy(Socket from, Socket to) {
        byte[] buf = new byte[8192];
        try {
            InputStream in = from.getInputStream();
            OutputStream out = to.getOutputStream();
            int n;
            while ((n = in.read(buf)) >= 0) {
                out.write(buf, 0, n);
                out.flush();
            }
        } catch (IOException e) {
            // Either side closed.
        }
        closeBoth(from, to);
    }

    /** Sender to receiver: frame by frame, with the faults asked. */
    private void frames(Socket from, Socket to) {
        try {
            InputStream in = from.getInputStream();
            OutputStream out = to.getOutputStream();
            while (true) {
                byte[] f = WifiPump.readFrame(in);
                boolean data = f.length > TransferProtocol.HEADER_BYTES && f[1] == TransferProtocol.T_DATA;
                if (data) {
                    if (delayMs > 0) Thread.sleep(delayMs);
                    if (FakeLink.index(f) == flipIndex && flipped.compareAndSet(0, 1)) {
                        f = f.clone();
                        f[TransferProtocol.HEADER_BYTES] ^= 0x01;
                    }
                }
                WifiPump.writeFrame(out, f);
                out.flush();
                if (data) {
                    int n = dataForwarded.incrementAndGet();
                    if (cutAfterData >= 0 && n >= cutAfterData) break;
                }
            }
        } catch (IOException e) {
            // Either side closed.
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        closeBoth(from, to);
    }

    private static void closeBoth(Socket a, Socket b) {
        for (Socket s : new Socket[] {a, b}) {
            try {
                s.close();
            } catch (IOException ignored) {
                // Already closed.
            }
        }
    }

    @Override
    public void close() throws IOException {
        server.close();
        synchronized (sockets) {
            for (Socket s : sockets) s.close();
        }
    }
}
