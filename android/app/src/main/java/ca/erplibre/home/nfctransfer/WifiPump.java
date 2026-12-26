package ca.erplibre.home.nfctransfer;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.Closeable;
import java.io.DataInputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.util.function.LongSupplier;
import java.util.function.Predicate;

/**
 * The segments of an accepted session over a TCP socket of the Wi-Fi Direct
 * group: the same sealed DATA frames as over NFC, CRC32 included, so a
 * Wi-Fi failure resumes over NFC at the first missing segment.
 *
 * Framing: « len u32 ‖ frame », len at most MAX_TCP_FRAME (a longer one is
 * an IOException and ends the link). The receiver opens with STREAM (sealed
 * with kR2S, index = first segment wanted); the sender then writes DATA in
 * order, at most WIFI_WINDOW ahead of the last cumulative ACK; the receiver
 * stores only the segment it expects next, ACKs every WIFI_ACK_EVERY
 * segments and at the end, and answers a failed check with NAK i, after
 * which the sender writes again from i and the receiver skips the frames
 * still in flight. The receiver ends with DONE_R (or CANCEL_R), answered OK
 * as over NFC.
 *
 * Liveness: the receiver reads its session's state at every frame, skipped
 * or not, so an end on its side is seen at the next frame; it skips at
 * most WIFI_WINDOW frames after a NAK, all past the segment expected, and
 * any other frame out of order is a lost link. The sender takes an ACK
 * only when it moves forward and stops as soon as its session is no longer
 * the accepted one. The sides hold their socket in a PumpSocket, which the
 * session's end closes.
 *
 * Every socket read has a timeout (readTimeoutMs, VERIFY_WAIT_MS while the
 * receiver hashes the whole file), and the first frame of a connection and
 * the answer to the receiver's last frame each have one deadline for all
 * their bytes, so a peer that trickles bytes holds nothing past it. The
 * first frame must announce the length of a STREAM, and its deadline is
 * the earlier of WIFI_CONNECT_TIMEOUT_MS from the connection and the
 * accept deadline. The sender reads one connection at a time, so a
 * connection from an address of the sending phone itself, where its other
 * apps can reach the group's port, is closed unread at once: idle ones
 * would otherwise hold the receiver's connection in the backlog past its
 * read timeout and push the transfer back to NFC. No read or write
 * happens under the sender's or the session's lock: their methods return
 * the bytes and the pump writes them.
 */
public final class WifiPump {

    /**
     * The sender's wait for DONE_R once every segment is acknowledged: the
     * receiver decrypts and hashes the whole file first.
     */
    static final int VERIFY_WAIT_MS = 120_000;

    /**
     * The longest accept wait before the deadline is read again: a deadline
     * that moves later (the first WIFI_INFO handed out) is seen within it.
     */
    static final int ACCEPT_POLL_MS = 500;

    /**
     * Frames the receiver reads, after its last frame, before the sender's
     * answer: the DATA the sender wrote before it read that frame, at most
     * one window, and one more window after a go-back.
     */
    static final int ANSWER_FRAMES_MAX = 2 * TransferProtocol.WIFI_WINDOW + 2;

    /** The length of every STREAM: header and tag around an empty body. */
    static final int STREAM_FRAME_BYTES = TransferProtocol.HEADER_BYTES + TransferProtocol.GCM_TAG_BYTES;

    private WifiPump() {}

    /**
     * True for an address of this phone: none, loopback, any-local, or the
     * address of one of its interfaces. An interface list that cannot be
     * read answers false, so the receiver is still served.
     */
    static boolean ownAddress(InetAddress a) {
        if (a == null || a.isLoopbackAddress() || a.isAnyLocalAddress()) return true;
        try {
            return NetworkInterface.getByInetAddress(a) != null;
        } catch (SocketException e) {
            return false;
        }
    }

    // ------------------------------------------------------------------
    // Sender side

    /**
     * Accepts connections on server until one opens with a valid STREAM of
     * the sender's current session, or deadline: any other connection (one
     * from an address of this phone, a first frame of another length than
     * STREAM_FRAME_BYTES, or not read
     * whole within WIFI_CONNECT_TIMEOUT_MS nor before deadline, another
     * frame, a STREAM that does not open) is closed with nothing written,
     * so a stranger on the group or a port scan cannot take the receiver's
     * place. Then pumps the segments. A pump that ends before its session
     * tells the sender, which lets NFC take over. Closes the server socket
     * when it returns.
     */
    public static void serve(ServerSocket server, TransferSender sender, Clock clock, long deadline) {
        serve(server, sender, sender.sessionIdHex(), clock, () -> deadline, TransferProtocol.WIFI_CONNECT_TIMEOUT_MS,
            TransferProtocol.WIFI_READ_TIMEOUT_MS, null, WifiPump::ownAddress);
    }

    /**
     * serve for session id, with the timeouts given; deadline is read again
     * at least every ACCEPT_POLL_MS while no connection comes, so it may
     * move. Each connection is held in held (null: none), whose stop closes
     * it, so the end of the session ends a wait for a first frame at once.
     * A connection whose peer address ownAddress accepts is closed unread.
     */
    static void serve(ServerSocket server, TransferSender sender, String id, Clock clock, LongSupplier deadline,
        int connectTimeoutMs, int readTimeoutMs, PumpSocket held, Predicate<InetAddress> ownAddress) {
        try {
            while (true) {
                long left = deadline.getAsLong() - clock.now();
                if (left <= 0) return;
                Socket c;
                try {
                    server.setSoTimeout((int) Math.min(left, ACCEPT_POLL_MS));
                    c = server.accept();
                } catch (SocketTimeoutException e) {
                    continue;
                } catch (IOException e) {
                    // The group stopped (the server socket closed).
                    return;
                }
                try {
                    if (ownAddress.test(c.getInetAddress())) continue;
                    if (held != null && !held.hold(c)) continue;
                    c.setTcpNoDelay(true);
                    InputStream in = new BufferedInputStream(c.getInputStream());
                    long budget = Math.min(connectTimeoutMs, deadline.getAsLong() - clock.now());
                    if (budget <= 0) continue;
                    byte[] first;
                    try {
                        first = readFrameWithin(c, in, System.nanoTime() + budget * 1_000_000L, STREAM_FRAME_BYTES);
                    } catch (IOException e) {
                        continue;
                    }
                    long start = sender.openStream(id, first);
                    if (start < 0) continue;
                    if (held != null) held.pumping();
                    pump(c, in, sender, id, start, readTimeoutMs);
                    return;
                } catch (IOException e) {
                    // A connection whose socket options fail is dropped like a stranger's.
                } finally {
                    if (held != null) held.release(c);
                    closeQuietly(c);
                }
            }
        } finally {
            closeQuietly(server);
            // A no-op once the session ended; else NFC carries the rest.
            sender.pumpEnded(id);
        }
    }

    /**
     * DATA from start within the window until DONE_R or CANCEL_R is answered,
     * or the link fails; serve then tells the sender, which ignores it once
     * the session has ended. An ACK that does not move forward is a link
     * failure, and an ACK or NAK that finds the session no longer accepted
     * ends the pump, with CANCEL_S first when this side cancelled it.
     */
    private static void pump(Socket c, InputStream in, TransferSender sender, String id, long start,
        int readTimeoutMs) {
        OutputStream out;
        try {
            out = new BufferedOutputStream(c.getOutputStream(), 4 * TransferProtocol.MAX_TCP_FRAME);
        } catch (IOException e) {
            return;
        }
        long count = sender.segmentCount(id);
        if (count < 0) return;
        long next = start;
        long acked = start;
        try {
            while (true) {
                while (next < count && next < acked + TransferProtocol.WIFI_WINDOW) {
                    writeFrame(out, sender.dataFrame(id, next));
                    next++;
                }
                out.flush();
                c.setSoTimeout(acked >= count ? VERIFY_WAIT_MS : readTimeoutMs);
                byte[] f = readFrame(in);
                int type = Frames.type(f);
                if (type == TransferProtocol.T_ACK) {
                    long a = Frames.Ack.decode(f).next;
                    if (a <= acked || a > next) return;
                    acked = a;
                    if (!sender.streamAck(id, a)) {
                        endedHere(c, in, out, sender, id, readTimeoutMs);
                        return;
                    }
                } else if (type == TransferProtocol.T_NAK) {
                    long i = Frames.Nak.decode(f).index;
                    if (i < acked || i >= next) return;
                    next = i;
                    if (!sender.streamAck(id, acked)) {
                        endedHere(c, in, out, sender, id, readTimeoutMs);
                        return;
                    }
                } else {
                    byte[] answer = sender.onStreamFrame(id, f);
                    if (answer != null) {
                        writeFrame(out, answer);
                        out.flush();
                    }
                    return;
                }
            }
        } catch (IllegalStateException e) {
            // dataFrame: the session is no longer the accepted one.
            endedHere(c, in, out, sender, id, readTimeoutMs);
        } catch (IOException | FrameException e) {
            // A link failure: serve tells the sender.
        }
    }

    /** The session ended or changed meanwhile: a cancel of this side still reaches the receiver. */
    private static void endedHere(Socket c, InputStream in, OutputStream out, TransferSender sender, String id,
        int readTimeoutMs) {
        byte[] cancel = sender.streamCancel(id);
        if (cancel != null) tellCancel(c, in, out, sender, id, cancel, readTimeoutMs);
    }

    /**
     * Writes CANCEL_S, then reads within readTimeoutMs, past the ACK and
     * NAK still in flight, the receiver's sealed CANCEL_R that answers it:
     * onStreamFrame then counts the cancel as told, and the socket closes
     * only once the receiver has read it. Without that answer the sender
     * keeps telling it at the next NFC contact.
     */
    private static void tellCancel(Socket c, InputStream in, OutputStream out, TransferSender sender, String id,
        byte[] cancel, int readTimeoutMs) {
        try {
            writeFrame(out, cancel);
            out.flush();
            long until = System.nanoTime() + readTimeoutMs * 1_000_000L;
            for (int k = 0; k < ANSWER_FRAMES_MAX; k++) {
                byte[] f = readFrameWithin(c, in, until);
                int type = Frames.type(f);
                if (type == TransferProtocol.T_ACK || type == TransferProtocol.T_NAK) continue;
                if (type == TransferProtocol.T_CANCEL_R) sender.onStreamFrame(id, f);
                return;
            }
        } catch (IOException | FrameException ignored) {
            // The receiver learns it at its next NFC contact.
        }
    }

    // ------------------------------------------------------------------
    // Receiver side

    /** receive for the session's current id, with WIFI_READ_TIMEOUT_MS. */
    public static ReceiveSession.Outcome receive(Socket s, ReceiveSession session) {
        return receive(s, session, session.sessionIdHex(), TransferProtocol.WIFI_READ_TIMEOUT_MS);
    }

    /**
     * Sends STREAM (the first missing segment), stores each DATA checked as
     * over NFC, ACKs and NAKs, then has the session verify and save the file
     * and sends its DONE_R. Answers DONE or FAILED (the file's checks), or
     * CANCELLED (either side); any link fault ends Wi-Fi Direct for the
     * session (wifiFailed: NFC takes over) and answers LINK_LOST. The
     * caller closes the socket.
     */
    static ReceiveSession.Outcome receive(Socket sock, ReceiveSession session, String id, int readTimeoutMs) {
        try {
            sock.setSoTimeout(readTimeoutMs);
            sock.setTcpNoDelay(true);
            InputStream in = new BufferedInputStream(sock.getInputStream());
            OutputStream out = new BufferedOutputStream(sock.getOutputStream());
            long count = session.wifiSegmentCount(id);
            byte[] stream = count < 0 ? null : session.streamFrame(id);
            if (stream == null) return lost(session, id);
            writeFrame(out, stream);
            out.flush();
            long expected = indexOf(stream);
            int sinceAck = 0;
            long failIndex = -1;
            int failCount = 0;
            // Frames the sender may still have in flight after the last NAK.
            int skips = 0;
            boolean active = false;
            while (true) {
                byte[] f = readFrame(in);
                int type = Frames.type(f);
                if (!active) {
                    if (!session.wifiActive(id)) return ended(session, id, sock, in, out, readTimeoutMs);
                    active = true;
                } else if (session.wifiSegmentCount(id) < 0) {
                    // Cancelled, replaced or expired on this side since the last frame.
                    return ended(session, id, sock, in, out, readTimeoutMs);
                }
                if (type == TransferProtocol.T_CANCEL_S) {
                    byte[] ack = session.cancelledOverWifi(id, f);
                    if (ack == null) return lost(session, id);
                    // The sender keeps its slot until this answer is read.
                    try {
                        writeFrame(out, ack);
                        out.flush();
                    } catch (IOException ignored) {
                        // The sender's slot then waits for its own expiry.
                    }
                    return ReceiveSession.Outcome.CANCELLED;
                }
                if (type != TransferProtocol.T_DATA || f.length < TransferProtocol.HEADER_BYTES) {
                    return lost(session, id);
                }
                long i = indexOf(f);
                if (i != expected) {
                    // Written before the sender read the NAK: skipped until the segment expected comes again.
                    if (skips == 0 || i < expected) return lost(session, id);
                    skips--;
                    continue;
                }
                skips = 0;
                int r = session.takeWifi(id, i, f);
                if (r == ReceiveSession.WIFI_GONE) return ended(session, id, sock, in, out, readTimeoutMs);
                if (r == ReceiveSession.WIFI_BAD) {
                    failCount = i == failIndex ? failCount + 1 : 1;
                    failIndex = i;
                    if (failCount >= TransferProtocol.MAX_SEGMENT_RETRIES) return lost(session, id);
                    writeFrame(out, new Frames.Nak(i).encode());
                    out.flush();
                    skips = TransferProtocol.WIFI_WINDOW;
                    continue;
                }
                failIndex = -1;
                failCount = 0;
                expected++;
                sinceAck++;
                boolean all = expected >= count;
                if (sinceAck >= TransferProtocol.WIFI_ACK_EVERY || all) {
                    writeFrame(out, new Frames.Ack(expected).encode());
                    out.flush();
                    sinceAck = 0;
                }
                if (all) {
                    byte[] last = session.finishWifi(id);
                    if (last == null) return lost(session, id);
                    deliver(session, id, last, sock, in, out, readTimeoutMs);
                    return session.outcomeOf(id, ReceiveSession.Outcome.DONE);
                }
            }
        } catch (IOException | FrameException e) {
            return lost(session, id);
        }
    }

    /** The session ended on this side meanwhile (cancel, expiry): its last frame goes over the socket. */
    private static ReceiveSession.Outcome ended(ReceiveSession session, String id, Socket sock, InputStream in,
        OutputStream out, int readTimeoutMs) {
        ReceiveSession.Outcome o = session.outcomeOf(id, ReceiveSession.Outcome.CANCELLED);
        byte[] last = session.stubFrame(id);
        if (last != null) deliver(session, id, last, sock, in, out, readTimeoutMs);
        return o;
    }

    /**
     * Sends the session's last frame and reads the sender's answer within
     * readTimeoutMs: the DATA still in flight, written before the sender
     * read that frame, is skipped (at most ANSWER_FRAMES_MAX frames), and
     * the stub goes only on an answer of the sender (stubAnswered). A link
     * failure, a timeout or any other frame leaves the stub for the next
     * NFC contact, and the socket stays open until the answer is read, so
     * the sender is not cut off before it reads that frame.
     */
    private static void deliver(ReceiveSession session, String id, byte[] last, Socket sock, InputStream in,
        OutputStream out, int readTimeoutMs) {
        try {
            writeFrame(out, last);
            out.flush();
            long until = System.nanoTime() + readTimeoutMs * 1_000_000L;
            for (int k = 0; k < ANSWER_FRAMES_MAX; k++) {
                byte[] f = readFrameWithin(sock, in, until);
                if (Frames.type(f) == TransferProtocol.T_DATA) continue;
                session.stubAnswered(id, f);
                return;
            }
        } catch (IOException | FrameException e) {
            // The stub stays; the next NFC contact sends it again.
        }
    }

    private static ReceiveSession.Outcome lost(ReceiveSession session, String id) {
        session.wifiFailed(id);
        return ReceiveSession.Outcome.LINK_LOST;
    }

    // ------------------------------------------------------------------
    // Framing

    /** One « len u32 ‖ frame »; len 0 or above MAX_TCP_FRAME is an IOException, as is the end of the stream. */
    public static byte[] readFrame(InputStream in) throws IOException {
        DataInputStream d = new DataInputStream(in);
        long len = d.readInt() & 0xFFFFFFFFL;
        if (len < 1 || len > TransferProtocol.MAX_TCP_FRAME) throw new IOException("TCP frame of " + len + " bytes");
        byte[] frame = new byte[(int) len];
        d.readFully(frame);
        return frame;
    }

    /**
     * readFrame with one deadline (System.nanoTime) for all its bytes:
     * SO_TIMEOUT is set to the time left before each read, so a peer that
     * sends a byte now and then is cut at the deadline as one that sends
     * nothing. A SocketTimeoutException at the deadline.
     */
    static byte[] readFrameWithin(Socket s, InputStream in, long untilNanos) throws IOException {
        return readFrameWithin(s, in, untilNanos, -1);
    }

    /**
     * readFrameWithin of a frame of exactly length bytes (-1: any length
     * readFrame takes); another length is an IOException.
     */
    static byte[] readFrameWithin(Socket s, InputStream in, long untilNanos, int length) throws IOException {
        byte[] head = new byte[4];
        readFullyWithin(s, in, head, untilNanos);
        long len = ((head[0] & 0xFFL) << 24) | ((head[1] & 0xFFL) << 16) | ((head[2] & 0xFFL) << 8) | (head[3] & 0xFFL);
        if (len < 1 || len > TransferProtocol.MAX_TCP_FRAME) throw new IOException("TCP frame of " + len + " bytes");
        if (length >= 0 && len != length) {
            throw new IOException("TCP frame of " + len + " bytes, " + length + " expected");
        }
        byte[] frame = new byte[(int) len];
        readFullyWithin(s, in, frame, untilNanos);
        return frame;
    }

    private static void readFullyWithin(Socket s, InputStream in, byte[] b, long untilNanos) throws IOException {
        int off = 0;
        while (off < b.length) {
            long leftMs = (untilNanos - System.nanoTime()) / 1_000_000L;
            if (leftMs <= 0) throw new SocketTimeoutException("frame not read before its deadline");
            s.setSoTimeout((int) Math.min(leftMs, Integer.MAX_VALUE));
            int n = in.read(b, off, b.length - off);
            if (n < 0) throw new EOFException("end of stream inside a frame");
            off += n;
        }
    }

    /** Writes « len u32 ‖ frame »; a frame above MAX_TCP_FRAME is an IOException, nothing written. */
    public static void writeFrame(OutputStream out, byte[] frame) throws IOException {
        if (frame.length < 1 || frame.length > TransferProtocol.MAX_TCP_FRAME) {
            throw new IOException("TCP frame of " + frame.length + " bytes");
        }
        int n = frame.length;
        out.write(new byte[] {(byte) (n >>> 24), (byte) (n >>> 16), (byte) (n >>> 8), (byte) n});
        out.write(frame);
    }

    /** The u32 index at bytes 2..5 of a sealed frame. */
    private static long indexOf(byte[] frame) {
        return ((frame[2] & 0xFFL) << 24) | ((frame[3] & 0xFFL) << 16) | ((frame[4] & 0xFFL) << 8) | (frame[5] & 0xFFL);
    }

    private static void closeQuietly(Closeable c) {
        if (c == null) return;
        try {
            c.close();
        } catch (IOException ignored) {
            // Nothing to do with a socket that will not close.
        }
    }
}
