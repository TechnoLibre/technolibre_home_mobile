package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;

import org.junit.rules.TemporaryFolder;

/**
 * A sender and a receiver wired for Wi-Fi Direct over loopback sockets: the
 * sender's WifiHost forms a « group » that is a ServerSocket on 127.0.0.1,
 * the receiver accepts every offer over « wifi » and its WifiClient joins
 * by connecting to that port (through a TcpProxy when asked). With
 * realJoin false the receiver's join only keeps the WIFI_INFO (captured),
 * and the test drives the socket. The first NFC contact ends as soon as
 * the join is handed off, as phones parted after the touch.
 */
final class WifiRig implements AutoCloseable {

    static final SecureRandom RANDOM = new SecureRandom();
    static final String SSID = "DIRECT-EL-ab12";
    static final String PASS = "MotDePasse12345A";
    /** The receiver's threshold: the files of the rig are above it. */
    static final long THRESHOLD = 10_000L;

    /** A receiver that records every index stored. */
    static final class Spy extends ReceiveSession {
        final List<Long> puts = new ArrayList<>();

        Spy(File inDir, Clock clock, ReceiverListener l, Saver saver) {
            super(52_428_800L, THRESHOLD, "Téléphone Exemple", WifiReason.NONE, false, inDir, RANDOM, clock, l, saver);
            pingEveryMs = 10;
            waitPollMs = 5;
        }

        @Override
        void store(PartialStore p, long i, byte[] sealedBody) throws IOException {
            synchronized (puts) {
                puts.add(i);
            }
            super.store(p, i, sealedBody);
        }
    }

    final ManualClock clock = new ManualClock(1_000_000L);
    final RecordingSenderListener senderEvents = new RecordingSenderListener();
    final RecordingReceiverListener events = new RecordingReceiverListener();
    final ExecutorService executor = Executors.newCachedThreadPool();
    final byte[] content;
    final TransferSender sender;
    final WifiHost host;
    final Spy receiver;
    final FakeSaver saver;
    final TcpProxy proxy;
    final WifiClient client;
    final AtomicInteger groupsStarted = new AtomicInteger();
    final AtomicInteger groupsStopped = new AtomicInteger();
    final AtomicInteger joinsStopped = new AtomicInteger();
    /** The WIFI_INFO the receiver's join was handed last. */
    volatile Frames.WifiBody captured;
    /** The link of the contact running now. */
    private volatile FakeLink current;

    WifiRig(TemporaryFolder tmp, int size, boolean realJoin, boolean viaProxy) throws IOException {
        content = ReceiveSessionTest.jpeg(size);
        File f = tmp.newFile();
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(content);
        }
        SendFile sf = new SendFile("w1", f, "Photo Exemple.jpg", "image/jpeg", content.length, sha256(content));
        sender = new TransferSender(sf, false, "Tablette Exemple", true, RANDOM, clock, senderEvents);
        host = new WifiHost(new WifiHost.Radio() {
            @Override
            public WifiGroup start() throws TransferFailure {
                try {
                    WifiGroup g = new WifiGroup(SSID, PASS, new ServerSocket(0, 1, InetAddress.getLoopbackAddress()));
                    groupsStarted.incrementAndGet();
                    return g;
                } catch (IOException e) {
                    throw new TransferFailure("wifi_failed", e);
                }
            }

            @Override
            public void stop() {
                groupsStopped.incrementAndGet();
            }
        }, executor, clock);
        host.acceptTimeoutMs = 5_000;
        host.connectTimeoutMs = 300;
        host.readTimeoutMs = 3_000;
        // The rig's receiver connects over loopback, which the sender's check of its own addresses would drop.
        host.ownAddress = a -> false;
        sender.wifi = host;
        saver = new FakeSaver(tmp.newFolder());
        receiver = new Spy(tmp.newFolder(), clock, events, saver);
        proxy = viaProxy ? new TcpProxy() : null;
        client = new WifiClient(new WifiClient.Radio() {
            @Override
            public Socket join(Frames.WifiBody info) throws TransferFailure {
                try {
                    if (proxy == null) return new Socket(InetAddress.getLoopbackAddress(), info.port);
                    proxy.target = info.port;
                    return new Socket(InetAddress.getLoopbackAddress(), proxy.port());
                } catch (IOException e) {
                    throw new TransferFailure("wifi_failed", e);
                }
            }

            @Override
            public void stop() {
                joinsStopped.incrementAndGet();
            }
        }, executor);
        client.readTimeoutMs = 3_000;
        receiver.wifi = new ReceiveSession.WifiJoin() {
            @Override
            public void join(ReceiveSession session, Frames.WifiBody info) {
                captured = info;
                FakeLink link = current;
                if (link != null) link.cutNow();
                if (realJoin) client.join(session, info);
            }

            @Override
            public void stop(ReceiveSession session) {
                client.stop(session);
            }
        };
        events.onOffer = () -> receiver.decide(receiver.sessionIdHex(), true, "wifi");
    }

    /** A contact on link, which the join cuts. */
    ReceiveSession.Outcome contact(FakeLink link) {
        current = link;
        try {
            return receiver.runOn(link);
        } finally {
            current = null;
        }
    }

    /** The first contact: the touch, the offer accepted over Wi-Fi Direct, WIFI_INFO handed to the join. */
    FakeLink firstContact() {
        FakeLink link = new FakeLink(sender).extended(true);
        contact(link);
        assertTrue("WIFI_INFO reached the join", captured != null);
        return link;
    }

    static void await(String what, BooleanSupplier done) throws InterruptedException {
        long until = System.currentTimeMillis() + 10_000;
        while (!done.getAsBoolean()) {
            if (System.currentTimeMillis() > until) throw new AssertionError("timed out waiting for " + what);
            Thread.sleep(5);
        }
    }

    void awaitDone() throws InterruptedException {
        await("done", () -> events.count("done:") == 1);
    }

    long segments() {
        return (content.length + TransferProtocol.MAX_SEGMENT - 1) / TransferProtocol.MAX_SEGMENT;
    }

    void assertStoredOnce() {
        synchronized (receiver.puts) {
            assertEquals("segments stored", segments(), receiver.puts.size());
            assertEquals("a segment stored twice", segments(), new HashSet<>(receiver.puts).size());
        }
    }

    void assertFileVerifies() {
        assertEquals(1, events.count("done:"));
        assertArrayEquals(content, saver.lastBytes);
    }

    @Override
    public void close() throws Exception {
        // The group's server socket closes, so a pump still waiting for a connection returns.
        synchronized (sender) {
            host.stop(sender);
        }
        if (proxy != null) proxy.close();
        executor.shutdownNow();
        executor.awaitTermination(5, TimeUnit.SECONDS);
    }

    static byte[] sha256(byte[] b) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(b);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
