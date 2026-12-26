package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.security.KeyPair;
import java.security.interfaces.ECPublicKey;
import java.util.Random;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/**
 * The segments over Wi-Fi Direct, on loopback sockets with the real
 * TransferSender, WifiHost, ReceiveSession and WifiClient: a whole file,
 * a link cut then resumed over NFC, a forged STREAM or a stranger's
 * connection that gets nothing, a NAK that goes back, NFC contacts during
 * the pump that never turn it back into NFC, and both at once; a cancel of
 * either side during the pump that reaches the other one over the socket,
 * a stranger that trickles bytes, and the accept deadline. Liveness: an end
 * of the session seen between skipped frames, skips bounded by one window
 * after a NAK, an ACK without progress, a pump whose session ended, the
 * socket of a silent peer closed when the session ends on either side, and
 * a first frame of the wrong length or past the accept deadline.
 */
public class WifiPumpTest {

    private static final int SIZE = 200_000;

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    @Test
    public void full_stream_verifies() throws Exception {
        try (WifiRig rig = new WifiRig(tmp, SIZE, true, false)) {
            FakeLink first = rig.firstContact();
            rig.awaitDone();
            rig.assertFileVerifies();
            rig.assertStoredOnce();
            assertEquals(0, first.count(TransferProtocol.T_REQ));
            assertEquals(1, rig.events.count("link:wifi:false"));
            assertEquals(0, rig.events.count("link:nfc"));
            assertEquals(1, rig.senderEvents.count("link:wifi:false"));
            assertEquals(0, rig.senderEvents.count("link:nfc"));
            // The receiver's done comes once its file verifies, the sender's once
            // DONE_R reaches it on another thread: the latter is awaited.
            WifiRig.await("sender done", () -> rig.senderEvents.count("done") == 1);
            assertEquals("progress:" + SIZE + ":" + SIZE + ":wifi", rig.senderEvents.last("progress:"));
            // Done ends the offer of this arming, over Wi-Fi Direct as over NFC.
            assertFalse(rig.sender.acceptsNew());
            assertEquals(0, rig.events.count("waiting:link_lost"));
            assertEquals(0, rig.senderEvents.count("waiting:link_lost"));
            WifiRig.await("stub delivered", () -> !rig.receiver.live() && !rig.receiver.terminal());
            WifiRig.await("group removed", () -> rig.groupsStopped.get() == 1 && rig.joinsStopped.get() == 1);
        }
    }

    @Test
    public void cut_then_nfc_resumes() throws Exception {
        try (WifiRig rig = new WifiRig(tmp, SIZE, true, true)) {
            rig.proxy.cutAfterData = 40;
            rig.firstContact();
            WifiRig.await("fallback", () -> rig.events.count("link:nfc:true") == 1
                && rig.senderEvents.count("link:nfc:true") == 1);
            assertEquals(TransferSender.PumpState.FAILED, rig.sender.pumpState());
            assertEquals(1, rig.events.count("waiting:link_lost"));
            assertEquals(0, rig.events.count("done:"));
            FakeLink second = new FakeLink(rig.sender).extended(true);
            assertEquals(ReceiveSession.Outcome.DONE, rig.contact(second));
            int firstReq = second.firstOf(TransferProtocol.T_REQ);
            assertTrue(firstReq >= 0);
            assertEquals(40, FakeLink.index(second.sent.get(firstReq)));
            for (byte[] f : second.sent) {
                if (FakeLink.isType(f, TransferProtocol.T_REQ)) assertTrue(FakeLink.index(f) >= 40);
            }
            assertEquals(0, second.count(TransferProtocol.T_GET_WIFI));
            rig.assertFileVerifies();
            rig.assertStoredOnce();
            assertEquals("progress:" + SIZE + ":" + SIZE + ":nfc", rig.events.last("progress:"));
        }
    }

    @Test
    public void forged_stream_gets_nothing() throws Exception {
        try (WifiRig rig = new WifiRig(tmp, SIZE, false, false)) {
            rig.firstContact();
            assertEquals(0, readAll(forgedStream(rig)));
            assertEquals(TransferSender.PumpState.IDLE, rig.sender.pumpState());
            assertEquals(0, rig.senderEvents.count("link:wifi"));
        }
    }

    @Test
    public void go_back_on_nak() throws Exception {
        try (WifiRig rig = new WifiRig(tmp, SIZE, true, true)) {
            rig.proxy.flipIndex = 17;
            rig.firstContact();
            rig.awaitDone();
            assertEquals(1, rig.proxy.flipped.get());
            rig.assertFileVerifies();
            rig.assertStoredOnce();
            assertEquals(0, rig.events.count("link:nfc"));
            assertEquals(0, rig.events.count("failed:"));
        }
    }

    @Test
    public void oversized_frame_closes() throws Exception {
        int over = TransferProtocol.MAX_TCP_FRAME + 1;
        byte[] wire = new byte[4 + over];
        wire[2] = (byte) (over >>> 8);
        wire[3] = (byte) over;
        try {
            WifiPump.readFrame(new ByteArrayInputStream(wire));
            fail("a frame above MAX_TCP_FRAME read");
        } catch (IOException expected) {
            // refused
        }
        try {
            WifiPump.readFrame(new ByteArrayInputStream(new byte[] {0, 0, 0, 0}));
            fail("an empty frame read");
        } catch (IOException expected) {
            // refused
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try {
            WifiPump.writeFrame(out, new byte[TransferProtocol.MAX_TCP_FRAME + 1]);
            fail("a frame above MAX_TCP_FRAME written");
        } catch (IOException expected) {
            assertEquals(0, out.size());
        }
        WifiPump.writeFrame(out, new byte[] {1, 2, 3});
        assertArrayEquals(new byte[] {1, 2, 3}, WifiPump.readFrame(new ByteArrayInputStream(out.toByteArray())));
    }

    @Test
    public void stranger_connection_then_real_receiver() throws Exception {
        try (WifiRig rig = new WifiRig(tmp, SIZE, false, false)) {
            rig.firstContact();
            int port = rig.captured.port;
            // A connection that says nothing is closed after the connect timeout, with nothing written.
            try (Socket silent = new Socket(InetAddress.getLoopbackAddress(), port)) {
                silent.setSoTimeout(5_000);
                assertEquals(0, readAll(silent));
            }
            assertEquals(0, readAll(forgedStream(rig)));
            assertEquals(TransferSender.PumpState.IDLE, rig.sender.pumpState());
            try (Socket real = new Socket(InetAddress.getLoopbackAddress(), port)) {
                assertEquals(ReceiveSession.Outcome.DONE, WifiPump.receive(real, rig.receiver));
            }
            rig.assertFileVerifies();
            rig.assertStoredOnce();
        }
    }

    @Test
    public void nfc_contact_during_wifi_does_not_fall_back() throws Exception {
        try (WifiRig rig = new WifiRig(tmp, SIZE, true, true)) {
            rig.proxy.delayMs = 4;
            rig.firstContact();
            WifiRig.await("wifi active", () -> rig.events.count("link:wifi:false") == 1);
            FakeLink during = new FakeLink(rig.sender).extended(true);
            ReceiveSession.Outcome o = rig.receiver.runOn(during);
            assertEquals(ReceiveSession.Outcome.DONE, o);
            assertTrue("pings sent", during.count(TransferProtocol.T_PING) > 0);
            for (byte[] f : during.sent) {
                int type = f[1] & 0xFF;
                assertTrue("frame type " + type, type == TransferProtocol.T_HELLO_R || type == TransferProtocol.T_PING
                    || type == TransferProtocol.T_DONE_R);
                if (type == TransferProtocol.T_PING) {
                    assertEquals(TransferProtocol.PING_JOINING_WIFI, Frames.Ping.decode(f).phase);
                }
            }
            rig.awaitDone();
            rig.assertFileVerifies();
            rig.assertStoredOnce();
            assertEquals(0, rig.events.count("link:nfc"));
            assertEquals(0, rig.senderEvents.count("link:nfc"));
            assertEquals(0, rig.events.count("waiting:link_lost"));
        }
    }

    @Test
    public void nfc_req_while_pump_connected_waits() throws Exception {
        try (WifiRig rig = new WifiRig(tmp, SIZE, false, false)) {
            Driver d = new Driver(rig.sender);
            d.acceptWifi();
            Frames.WifiBody info = d.wifiInfo();
            assertEquals(WifiRig.SSID, info.ssid);
            // The field goes away while Wi-Fi Direct starts: no « phones apart » for the sender's screen.
            rig.sender.linkLost();
            assertEquals(0, rig.senderEvents.count("waiting:link_lost"));
            d.contact();
            try (Socket c = new Socket(InetAddress.getLoopbackAddress(), info.port)) {
                OutputStream out = c.getOutputStream();
                WifiPump.writeFrame(out, d.sealed(TransferProtocol.T_STREAM, 0, new byte[0]));
                out.flush();
                WifiRig.await("pump connected", () -> rig.sender.pumpState() == TransferSender.PumpState.CONNECTED);
                byte[] wait = d.req(0);
                assertEquals(TransferProtocol.T_WAIT, Frames.type(wait));
                assertEquals(TransferProtocol.WAIT_WIFI_STARTING, Frames.Wait.decode(wait).reason);
                assertEquals(0, rig.senderEvents.count("link:nfc"));
            }
            WifiRig.await("pump failed", () -> rig.sender.pumpState() == TransferSender.PumpState.FAILED);
            assertEquals(1, rig.senderEvents.count("link:nfc:true"));
            byte[] data = d.req(0);
            assertEquals(TransferProtocol.T_DATA, Frames.type(data));
            assertEquals(1, rig.senderEvents.count("link:nfc:true"));
            assertEquals(TransferProtocol.E_WIFI_UNAVAILABLE,
                Frames.Error.decode(d.send(new Frames.GetWifi().encode())).code);
        }
    }

    @Test
    public void nfc_contact_and_pump_same_session() throws Exception {
        for (int seed = 0; seed < 50; seed++) {
            Random rnd = new Random(seed);
            try (WifiRig rig = new WifiRig(tmp, 40_000, true, true)) {
                rig.proxy.cutAfterData = rnd.nextBoolean() ? 1 + rnd.nextInt(19) : -1;
                rig.proxy.delayMs = rnd.nextInt(3);
                rig.firstContact();
                long until = System.currentTimeMillis() + 15_000;
                while (rig.events.count("done:") == 0) {
                    assertTrue("seed " + seed + " finishes", System.currentTimeMillis() < until);
                    rig.receiver.runOn(new FakeLink(rig.sender).extended(true).cutAfter(3 + rnd.nextInt(10)));
                    Thread.sleep(rnd.nextInt(4));
                }
                assertEquals("seed " + seed, 0, rig.events.count("failed:"));
                rig.assertFileVerifies();
                rig.assertStoredOnce();
            }
        }
    }

    @Test
    public void receiver_cancel_mid_pump_reaches_the_sender() throws Exception {
        try (WifiRig rig = new WifiRig(tmp, SIZE, true, true)) {
            rig.proxy.delayMs = 4;
            rig.firstContact();
            WifiRig.await("data flowing", () -> rig.proxy.dataForwarded.get() >= 5);
            rig.receiver.cancel();
            WifiRig.await("sender told", () -> rig.senderEvents.count("cancelled:true") == 1);
            WifiRig.await("stub answered", () -> !rig.receiver.live() && !rig.receiver.terminal());
            assertEquals(1, rig.events.count("cancelled:false"));
            assertEquals(0, rig.senderEvents.count("link:nfc"));
            assertEquals(0, rig.events.count("link:nfc"));
            assertEquals(0, rig.senderEvents.count("failed:"));
        }
    }

    @Test
    public void receiver_stub_kept_until_the_sender_answers() throws Exception {
        try (WifiRig rig = new WifiRig(tmp, SIZE, false, false);
            ServerSocket fake = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            rig.firstContact();
            String id = rig.receiver.sessionIdHex();
            Socket mine = new Socket(InetAddress.getLoopbackAddress(), fake.getLocalPort());
            Future<ReceiveSession.Outcome> pump = rig.executor.submit(() -> {
                try {
                    return WifiPump.receive(mine, rig.receiver, id, 3_000);
                } finally {
                    mine.close();
                }
            });
            try (Socket peer = fake.accept()) {
                peer.setSoTimeout(5_000);
                InputStream in = peer.getInputStream();
                OutputStream out = peer.getOutputStream();
                assertEquals(TransferProtocol.T_STREAM, Frames.type(WifiPump.readFrame(in)));
                for (long i = 0; i < 3; i++) WifiPump.writeFrame(out, rig.sender.dataFrame(i));
                out.flush();
                WifiRig.await("three stored", () -> {
                    synchronized (rig.receiver.puts) {
                        return rig.receiver.puts.size() == 3;
                    }
                });
                rig.receiver.cancel();
                // DATA written before the sender reads CANCEL_R: none of it answers the stub.
                for (long i = 3; i < 10; i++) WifiPump.writeFrame(out, rig.sender.dataFrame(i));
                out.flush();
                byte[] cancel = WifiPump.readFrame(in);
                assertEquals(TransferProtocol.T_CANCEL_R, Frames.type(cancel));
                Thread.sleep(300);
                assertTrue("stub kept until the sender answers", rig.receiver.terminal());
                byte[] ok = rig.sender.onStreamFrame(rig.sender.sessionIdHex(), cancel);
                assertEquals(TransferProtocol.T_OK, Frames.type(ok));
                WifiPump.writeFrame(out, ok);
                out.flush();
                assertEquals(ReceiveSession.Outcome.CANCELLED, pump.get(5, TimeUnit.SECONDS));
            }
            assertFalse(rig.receiver.terminal());
            assertFalse(rig.receiver.live());
            assertEquals(1, rig.senderEvents.count("cancelled:true"));
        }
    }

    @Test
    public void sender_cancel_mid_pump_reaches_the_receiver() throws Exception {
        try (WifiRig rig = new WifiRig(tmp, SIZE, true, true)) {
            rig.proxy.delayMs = 4;
            rig.firstContact();
            WifiRig.await("data flowing", () -> rig.proxy.dataForwarded.get() >= 5);
            rig.sender.cancel();
            WifiRig.await("receiver told", () -> rig.events.count("cancelled:true") == 1);
            WifiRig.await("cancel acknowledged", rig.sender::cancelAcknowledged);
            assertFalse(rig.receiver.live());
            assertFalse(rig.receiver.terminal());
            assertEquals(0, rig.events.count("link:nfc"));
            assertEquals(0, rig.events.count("waiting:link_lost"));
            assertEquals(0, rig.senderEvents.count("link:nfc"));
        }
    }

    @Test
    public void sender_cancel_counts_once_the_receiver_answers() throws Exception {
        try (WifiRig rig = new WifiRig(tmp, SIZE, false, false)) {
            Driver d = new Driver(rig.sender);
            d.acceptWifi();
            Frames.WifiBody info = d.wifiInfo();
            try (Socket c = new Socket(InetAddress.getLoopbackAddress(), info.port)) {
                c.setSoTimeout(5_000);
                InputStream in = c.getInputStream();
                OutputStream out = c.getOutputStream();
                WifiPump.writeFrame(out, d.sealed(TransferProtocol.T_STREAM, 0, new byte[0]));
                out.flush();
                assertEquals(TransferProtocol.T_DATA, Frames.type(WifiPump.readFrame(in)));
                rig.sender.cancel();
                // The pump waits for an ACK with its window full: this one wakes it.
                WifiPump.writeFrame(out, new Frames.Ack(1).encode());
                out.flush();
                byte[] f;
                do {
                    f = WifiPump.readFrame(in);
                } while (Frames.type(f) == TransferProtocol.T_DATA);
                assertEquals(TransferProtocol.T_CANCEL_S, Frames.type(f));
                assertFalse("written is not read", rig.sender.cancelAcknowledged());
                WifiPump.writeFrame(out, d.sealed(TransferProtocol.T_CANCEL_R, 0, new byte[0]));
                out.flush();
                WifiRig.await("cancel acknowledged", rig.sender::cancelAcknowledged);
                assertEquals(-1, in.read());
            }
        }
    }

    @Test
    public void trickling_stranger_does_not_hold_the_real_receiver() throws Exception {
        try (WifiRig rig = new WifiRig(tmp, SIZE, false, false)) {
            rig.firstContact();
            int port = rig.captured.port;
            int step = rig.host.connectTimeoutMs / 2;
            Future<?> stranger = rig.executor.submit(() -> {
                try (Socket s = new Socket(InetAddress.getLoopbackAddress(), port)) {
                    OutputStream out = s.getOutputStream();
                    byte[] wire = {0, 0, 0x07, (byte) 0xD0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1};
                    for (byte b : wire) {
                        out.write(b);
                        out.flush();
                        Thread.sleep(step);
                    }
                } catch (IOException | InterruptedException e) {
                    // Closed by the sender: expected.
                }
                return null;
            });
            Thread.sleep(100);
            try (Socket real = new Socket(InetAddress.getLoopbackAddress(), port)) {
                assertEquals(ReceiveSession.Outcome.DONE,
                    WifiPump.receive(real, rig.receiver, rig.receiver.sessionIdHex(), 1_500));
            }
            stranger.get(10, TimeUnit.SECONDS);
            rig.assertFileVerifies();
        }
    }

    @Test
    public void accept_deadline_counts_from_the_first_wifi_info() throws Exception {
        try (WifiRig rig = new WifiRig(tmp, SIZE, false, false)) {
            Driver d = new Driver(rig.sender);
            d.acceptWifi();
            assertEquals(TransferProtocol.T_WAIT, Frames.type(d.send(new Frames.GetWifi().encode())));
            WifiRig.await("group formed", () -> rig.groupsStarted.get() == 1);
            Thread.sleep(100);
            // The receiver comes back for its credentials late in the group's first window.
            rig.clock.advance(rig.host.acceptTimeoutMs - 1_000);
            Frames.WifiBody info = d.wifiInfo();
            rig.clock.advance(2_000);
            Thread.sleep(2 * WifiPump.ACCEPT_POLL_MS);
            try (Socket c = new Socket(InetAddress.getLoopbackAddress(), info.port)) {
                OutputStream out = c.getOutputStream();
                WifiPump.writeFrame(out, d.sealed(TransferProtocol.T_STREAM, 0, new byte[0]));
                out.flush();
                WifiRig.await("pump connected", () -> rig.sender.pumpState() == TransferSender.PumpState.CONNECTED);
            }
        }
    }

    @Test
    public void group_whose_wifi_info_nobody_asks_closes() throws Exception {
        try (WifiRig rig = new WifiRig(tmp, SIZE, false, false)) {
            Driver d = new Driver(rig.sender);
            d.acceptWifi();
            assertEquals(TransferProtocol.T_WAIT, Frames.type(d.send(new Frames.GetWifi().encode())));
            WifiRig.await("group formed", () -> rig.groupsStarted.get() == 1);
            Thread.sleep(100);
            rig.clock.advance(rig.host.acceptTimeoutMs + 1);
            WifiRig.await("group removed", () -> rig.groupsStopped.get() == 1);
            assertEquals(1, rig.senderEvents.count("link:nfc:true"));
            assertEquals(TransferProtocol.E_WIFI_UNAVAILABLE,
                Frames.Error.decode(d.send(new Frames.GetWifi().encode())).code);
        }
    }

    @Test
    public void receiver_notices_an_end_between_skipped_frames() throws Exception {
        try (WifiRig rig = new WifiRig(tmp, SIZE, false, false); FakeSender f = new FakeSender(rig, 20_000)) {
            f.data(0);
            f.bad(1);
            assertEquals(TransferProtocol.T_NAK, Frames.type(WifiPump.readFrame(f.in)));
            rig.receiver.cancel();
            // Written before the sender read the NAK, so skipped: the cancel is still seen at this frame.
            f.data(2);
            assertEquals(TransferProtocol.T_CANCEL_R, Frames.type(WifiPump.readFrame(f.in)));
            WifiPump.writeFrame(f.out, new Frames.Ok().encode());
            f.out.flush();
            assertEquals(ReceiveSession.Outcome.CANCELLED, f.pump.get(3, TimeUnit.SECONDS));
        }
    }

    @Test
    public void out_of_order_frame_without_nak_is_a_lost_link() throws Exception {
        try (WifiRig rig = new WifiRig(tmp, SIZE, false, false); FakeSender f = new FakeSender(rig, 20_000)) {
            f.data(0);
            f.data(2);
            assertEquals(ReceiveSession.Outcome.LINK_LOST, f.pump.get(3, TimeUnit.SECONDS));
            assertEquals(1, rig.events.count("link:nfc:true"));
            assertTrue("NFC carries the rest", rig.receiver.live());
        }
    }

    @Test
    public void skips_after_a_nak_stop_at_the_window() throws Exception {
        try (WifiRig rig = new WifiRig(tmp, SIZE, false, false); FakeSender f = new FakeSender(rig, 20_000)) {
            f.data(0);
            f.bad(1);
            assertEquals(TransferProtocol.T_NAK, Frames.type(WifiPump.readFrame(f.in)));
            // One frame more than a window can hold in flight, and never segment 1 again.
            try {
                for (long i = 2; i < 3 + TransferProtocol.WIFI_WINDOW; i++) f.data(i);
            } catch (IOException e) {
                // The receiver closed its socket first.
            }
            assertEquals(ReceiveSession.Outcome.LINK_LOST, f.pump.get(3, TimeUnit.SECONDS));
            assertEquals(1, rig.events.count("link:nfc:true"));
        }
    }

    @Test
    public void ack_without_progress_ends_the_pump() throws Exception {
        try (WifiRig rig = new WifiRig(tmp, SIZE, false, false)) {
            rig.host.readTimeoutMs = 20_000;
            Driver d = new Driver(rig.sender);
            d.acceptWifi();
            Frames.WifiBody info = d.wifiInfo();
            try (Socket c = new Socket(InetAddress.getLoopbackAddress(), info.port)) {
                c.setSoTimeout(5_000);
                OutputStream out = c.getOutputStream();
                WifiPump.writeFrame(out, d.sealed(TransferProtocol.T_STREAM, 0, new byte[0]));
                out.flush();
                assertEquals(TransferProtocol.T_DATA, Frames.type(WifiPump.readFrame(c.getInputStream())));
                WifiPump.writeFrame(out, new Frames.Ack(1).encode());
                WifiPump.writeFrame(out, new Frames.Ack(1).encode());
                out.flush();
                readToEnd(c);
            }
            WifiRig.await("NFC takes over", () -> rig.senderEvents.count("link:nfc:true") == 1);
        }
    }

    @Test
    public void pump_stops_once_the_session_is_no_longer_accepted() throws Exception {
        try (WifiRig rig = new WifiRig(tmp, 20_000, false, false)) {
            // The group's own close comes too late to end this pump: only the ACK's answer can.
            rig.host.stopGraceMs = 60_000;
            Driver d = new Driver(rig.sender);
            d.acceptWifi();
            Frames.WifiBody info = d.wifiInfo();
            long count = rig.sender.segmentCount(rig.sender.sessionIdHex());
            assertTrue(count < TransferProtocol.WIFI_WINDOW);
            try (Socket c = new Socket(InetAddress.getLoopbackAddress(), info.port)) {
                c.setSoTimeout(5_000);
                InputStream in = c.getInputStream();
                OutputStream out = c.getOutputStream();
                WifiPump.writeFrame(out, d.sealed(TransferProtocol.T_STREAM, 0, new byte[0]));
                out.flush();
                for (long i = 0; i < count; i++) {
                    assertEquals(TransferProtocol.T_DATA, Frames.type(WifiPump.readFrame(in)));
                }
                rig.sender.abandonLive();
                // Every segment acknowledged: without this answer the pump would wait VERIFY_WAIT_MS for DONE_R.
                WifiPump.writeFrame(out, new Frames.Ack(count).encode());
                out.flush();
                readToEnd(c);
            }
        }
    }

    @Test
    public void sender_cancel_closes_the_socket_of_a_silent_receiver() throws Exception {
        try (WifiRig rig = new WifiRig(tmp, SIZE, false, false)) {
            rig.host.readTimeoutMs = 20_000;
            rig.host.stopGraceMs = 200;
            Driver d = new Driver(rig.sender);
            d.acceptWifi();
            Frames.WifiBody info = d.wifiInfo();
            try (Socket c = new Socket(InetAddress.getLoopbackAddress(), info.port)) {
                c.setSoTimeout(5_000);
                OutputStream out = c.getOutputStream();
                WifiPump.writeFrame(out, d.sealed(TransferProtocol.T_STREAM, 0, new byte[0]));
                out.flush();
                WifiRig.await("pump connected", () -> rig.sender.pumpState() == TransferSender.PumpState.CONNECTED);
                // This receiver never acknowledges: the pump waits on its read when the cancel comes.
                rig.sender.cancel();
                readToEnd(c);
            }
            WifiRig.await("group removed", () -> rig.groupsStopped.get() == 1);
        }
    }

    @Test
    public void receiver_end_closes_the_socket_of_a_silent_sender() throws Exception {
        String[] ends = {"cancel", "replace", "expiry"};
        for (String end : ends) {
            try (WifiRig rig = new WifiRig(tmp, SIZE, false, false);
                ServerSocket fake = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
                rig.firstContact();
                AtomicInteger left = new AtomicInteger();
                WifiClient client = new WifiClient(new WifiClient.Radio() {
                    @Override
                    public Socket join(Frames.WifiBody info) throws TransferFailure {
                        try {
                            return new Socket(InetAddress.getLoopbackAddress(), fake.getLocalPort());
                        } catch (IOException e) {
                            throw new TransferFailure("wifi_failed", e);
                        }
                    }

                    @Override
                    public void stop() {
                        left.incrementAndGet();
                    }
                }, rig.executor);
                client.readTimeoutMs = 20_000;
                client.stopGraceMs = 200;
                synchronized (rig.receiver) {
                    rig.receiver.wifi = client;
                    client.join(rig.receiver, rig.captured);
                }
                try (Socket peer = fake.accept()) {
                    peer.setSoTimeout(5_000);
                    InputStream in = peer.getInputStream();
                    assertEquals(end, TransferProtocol.T_STREAM, Frames.type(WifiPump.readFrame(in)));
                    // This sender writes nothing more: the receiver's pump waits on its read.
                    if (end.equals("cancel")) {
                        rig.receiver.cancel();
                    } else if (end.equals("replace")) {
                        rig.receiver.replace();
                    } else {
                        rig.clock.advance(TransferProtocol.SESSION_IDLE_MS + 1);
                        assertTrue(rig.receiver.expired());
                    }
                    readToEnd(peer);
                }
                WifiRig.await(end + ": group left", () -> left.get() == 1);
            }
        }
    }

    @Test
    public void first_frame_of_another_length_is_dropped_at_once() throws Exception {
        try (WifiRig rig = new WifiRig(tmp, SIZE, false, false)) {
            rig.host.connectTimeoutMs = 20_000;
            rig.host.acceptTimeoutMs = 60_000;
            Driver d = new Driver(rig.sender);
            d.acceptWifi();
            Frames.WifiBody info = d.wifiInfo();
            try (Socket c = new Socket(InetAddress.getLoopbackAddress(), info.port)) {
                c.setSoTimeout(5_000);
                // 23 bytes announced, where every STREAM is HEADER_BYTES + GCM_TAG_BYTES = 22; none follows.
                OutputStream out = c.getOutputStream();
                out.write(new byte[] {0, 0, 0, 23});
                out.flush();
                assertEquals(0, readAll(c));
            }
            try (Socket c = new Socket(InetAddress.getLoopbackAddress(), info.port)) {
                OutputStream out = c.getOutputStream();
                WifiPump.writeFrame(out, d.sealed(TransferProtocol.T_STREAM, 0, new byte[0]));
                out.flush();
                WifiRig.await("pump connected", () -> rig.sender.pumpState() == TransferSender.PumpState.CONNECTED);
            }
        }
    }

    @Test
    public void first_frame_wait_ends_at_the_accept_deadline() throws Exception {
        try (WifiRig rig = new WifiRig(tmp, SIZE, false, false)) {
            rig.host.connectTimeoutMs = 20_000;
            Driver d = new Driver(rig.sender);
            d.acceptWifi();
            Frames.WifiBody info = d.wifiInfo();
            rig.clock.advance(rig.host.acceptTimeoutMs - 300);
            try (Socket c = new Socket(InetAddress.getLoopbackAddress(), info.port)) {
                c.setSoTimeout(5_000);
                // A connection that says nothing is cut when the accept deadline comes, before its own timeout.
                assertEquals(0, readAll(c));
            }
            rig.clock.advance(1_000);
            WifiRig.await("group removed", () -> rig.groupsStopped.get() == 1);
            assertEquals(1, rig.senderEvents.count("link:nfc:true"));
        }
    }

    @Test
    public void connections_from_this_phone_are_dropped_unread() throws Exception {
        // 127.0.0.2 stands for an address of the sending phone itself, where its other apps connect from.
        InetAddress own = InetAddress.getByName("127.0.0.2");
        try (WifiRig rig = new WifiRig(tmp, SIZE, false, false)) {
            rig.host.connectTimeoutMs = 20_000;
            rig.host.acceptTimeoutMs = 60_000;
            rig.host.ownAddress = own::equals;
            Driver d = new Driver(rig.sender);
            d.acceptWifi();
            Frames.WifiBody info = d.wifiInfo();
            InetAddress server = InetAddress.getLoopbackAddress();
            try (Socket idle1 = new Socket(server, info.port, own, 0);
                 Socket idle2 = new Socket(server, info.port, own, 0)) {
                // Idle connections of another app on this phone, ahead of the receiver's in the backlog.
                try (Socket c = new Socket(server, info.port)) {
                    OutputStream out = c.getOutputStream();
                    WifiPump.writeFrame(out, d.sealed(TransferProtocol.T_STREAM, 0, new byte[0]));
                    out.flush();
                    WifiRig.await("pump connected", () -> rig.sender.pumpState() == TransferSender.PumpState.CONNECTED);
                }
                idle1.setSoTimeout(5_000);
                assertEquals(0, readAll(idle1));
            }
        }
    }

    @Test
    public void own_address_names_this_host_only() throws Exception {
        assertTrue(WifiPump.ownAddress(null));
        assertTrue(WifiPump.ownAddress(InetAddress.getLoopbackAddress()));
        assertTrue(WifiPump.ownAddress(InetAddress.getByName("0.0.0.0")));
        // 192.0.2.0/24 is reserved for documentation: no interface of the test host holds it.
        assertFalse(WifiPump.ownAddress(InetAddress.getByName("192.0.2.17")));
    }

    @Test
    public void stop_unblocks_a_connection_reading_its_first_frame() throws Exception {
        try (WifiRig rig = new WifiRig(tmp, SIZE, false, false)) {
            rig.host.connectTimeoutMs = 20_000;
            rig.host.acceptTimeoutMs = 60_000;
            Driver d = new Driver(rig.sender);
            d.acceptWifi();
            Frames.WifiBody info = d.wifiInfo();
            try (Socket c = new Socket(InetAddress.getLoopbackAddress(), info.port)) {
                c.setSoTimeout(5_000);
                // Taken by the pump, which waits for its first frame.
                Thread.sleep(200);
                rig.sender.cancel();
                assertEquals(0, readAll(c));
            }
            WifiRig.await("group removed", () -> rig.groupsStopped.get() == 1);
        }
    }

    // ------------------------------------------------------------------

    /** Connects to the rig's group and sends a STREAM sealed with a random key; answers the socket. */
    private static Socket forgedStream(WifiRig rig) throws IOException {
        byte[] key = new byte[32];
        WifiRig.RANDOM.nextBytes(key);
        byte[] forged = TransferCrypto.seal(key, TransferCrypto.DIR_R2S, TransferProtocol.T_STREAM, 0,
            unhex(rig.sender.sessionIdHex()), new byte[0]);
        Socket s = new Socket(InetAddress.getLoopbackAddress(), rig.captured.port);
        s.setSoTimeout(5_000);
        OutputStream out = s.getOutputStream();
        WifiPump.writeFrame(out, forged);
        out.flush();
        return s;
    }

    /** Reads until the peer closes the socket (end of stream or reset); a read timeout is a failure. */
    private static void readToEnd(Socket s) throws IOException {
        InputStream in = s.getInputStream();
        byte[] buf = new byte[4096];
        try {
            while (in.read(buf) >= 0) {
                // DATA still in flight.
            }
        } catch (SocketTimeoutException e) {
            throw e;
        } catch (SocketException e) {
            // Reset by the peer: closed as well.
        }
    }

    /**
     * WifiPump.receive of the rig's receiver on a socket this test plays
     * the sender on, past the receiver's STREAM; the receiver's pump runs
     * on the rig's executor with readTimeoutMs.
     */
    private static final class FakeSender implements AutoCloseable {
        final WifiRig rig;
        final ServerSocket server;
        final Socket peer;
        final InputStream in;
        final OutputStream out;
        final Future<ReceiveSession.Outcome> pump;

        FakeSender(WifiRig rig, int readTimeoutMs) throws Exception {
            this.rig = rig;
            rig.firstContact();
            String id = rig.receiver.sessionIdHex();
            server = new ServerSocket(0, 1, InetAddress.getLoopbackAddress());
            Socket mine = new Socket(InetAddress.getLoopbackAddress(), server.getLocalPort());
            pump = rig.executor.submit(() -> {
                try {
                    return WifiPump.receive(mine, rig.receiver, id, readTimeoutMs);
                } finally {
                    mine.close();
                }
            });
            peer = server.accept();
            peer.setSoTimeout(5_000);
            in = peer.getInputStream();
            out = peer.getOutputStream();
            assertEquals(TransferProtocol.T_STREAM, Frames.type(WifiPump.readFrame(in)));
        }

        void data(long i) throws IOException {
            WifiPump.writeFrame(out, rig.sender.dataFrame(i));
            out.flush();
        }

        /** DATA i with one ciphertext byte changed: its CRC and its tag fail. */
        void bad(long i) throws IOException {
            byte[] f = rig.sender.dataFrame(i).clone();
            f[TransferProtocol.HEADER_BYTES + 4] ^= 1;
            WifiPump.writeFrame(out, f);
            out.flush();
        }

        @Override
        public void close() throws IOException {
            peer.close();
            server.close();
        }
    }

    /** Bytes read until the peer closes; a read timeout is a failure. */
    private static int readAll(Socket s) throws IOException {
        try (InputStream in = s.getInputStream()) {
            int n = 0;
            byte[] buf = new byte[4096];
            int r;
            while ((r = in.read(buf)) >= 0) n += r;
            return n;
        } finally {
            s.close();
        }
    }

    private static byte[] unhex(String hex) {
        byte[] out = new byte[hex.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(hex.substring(2 * i, 2 * i + 2), 16);
        return out;
    }

    /** A receiver built from Frames and TransferCrypto, driving the sender's onFrame directly. */
    private static final class Driver {
        final TransferSender s;
        final KeyPair kp = TransferCrypto.newKeyPair(WifiRig.RANDOM);
        final byte[] pub = TransferCrypto.encodePublic((ECPublicKey) kp.getPublic());
        final byte[] nonce = new byte[TransferProtocol.NONCE_R_BYTES];
        final byte[] commit;
        Frames.HelloS helloS;
        SessionKeys keys;

        Driver(TransferSender s) {
            this.s = s;
            WifiRig.RANDOM.nextBytes(nonce);
            commit = TransferCrypto.commit(pub, nonce);
        }

        byte[] send(byte[] frame) {
            return s.onFrame(frame);
        }

        void acceptWifi() throws Exception {
            s.selectResponse();
            byte[] helloR = new Frames.HelloR(1, 1, TransferProtocol.F_WIFI_CAPABLE, TransferProtocol.LARGE_FRAME,
                commit, "Téléphone Exemple", null).encode();
            byte[] a = send(helloR);
            helloS = Frames.HelloS.decode(a);
            assertTrue((helloS.flags & TransferProtocol.F_WIFI_OFFERED) != 0);
            byte[] keyR = new Frames.KeyR(pub, nonce).encode();
            assertEquals(TransferProtocol.T_OK, Frames.type(send(keyR)));
            ECPublicKey peer = TransferCrypto.decodePublic(helloS.pub, TransferCrypto.params(kp));
            keys = TransferCrypto.derive(helloS.sessionId, TransferCrypto.transcript(helloR, a, keyR),
                TransferCrypto.sharedSecret(kp.getPrivate(), peer));
            assertEquals(TransferProtocol.T_OFFER, Frames.type(send(new Frames.GetOffer().encode())));
            assertEquals(TransferProtocol.T_OK, Frames.type(send(sealed(TransferProtocol.T_ACCEPT, 0,
                new byte[] {(byte) TransferProtocol.LINK_WIFI, 0}))));
        }

        /** A new contact of the same session: SELECT, then HELLO_R RESUME. */
        void contact() throws FrameException {
            s.selectResponse();
            byte[] a = send(new Frames.HelloR(1, 1, TransferProtocol.F_RESUME | TransferProtocol.F_WIFI_CAPABLE,
                TransferProtocol.LARGE_FRAME, commit, "Téléphone Exemple", helloS.sessionId).encode());
            assertEquals(TransferProtocol.T_HELLO_S, Frames.type(a));
        }

        /** GET_WIFI polled through WAIT 2 until WIFI_INFO, opened. */
        Frames.WifiBody wifiInfo() throws Exception {
            for (int k = 0; k < 2_000; k++) {
                byte[] a = send(new Frames.GetWifi().encode());
                if (Frames.type(a) == TransferProtocol.T_WIFI_INFO) {
                    long index = Frames.Sealed.split(a).index;
                    return Frames.WifiBody.decode(TransferCrypto.open(keys.s2r, TransferCrypto.DIR_S2R,
                        helloS.sessionId, a, TransferProtocol.T_WIFI_INFO, index));
                }
                assertEquals(TransferProtocol.WAIT_WIFI_STARTING, Frames.Wait.decode(a).reason);
                Thread.sleep(5);
            }
            throw new AssertionError("no WIFI_INFO");
        }

        byte[] req(long i) {
            return send(new Frames.Req(i).encode());
        }

        byte[] sealed(int type, long index, byte[] plain) {
            return TransferCrypto.seal(keys.r2s, TransferCrypto.DIR_R2S, type, index, helloS.sessionId, plain);
        }
    }

    @Test
    public void wifi_info_is_the_same_bytes_every_time() throws Exception {
        try (WifiRig rig = new WifiRig(tmp, SIZE, false, false)) {
            Driver d = new Driver(rig.sender);
            d.acceptWifi();
            assertNotNull(d.wifiInfo());
            byte[] a = d.send(new Frames.GetWifi().encode());
            byte[] b = d.send(new Frames.GetWifi().encode());
            assertArrayEquals(a, b);
            assertFalse(rig.senderEvents.count("waiting:wifi_starting") > 1);
        }
    }
}
