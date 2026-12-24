package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class ReceiveSessionTest {

    private static final SecureRandom RANDOM = new SecureRandom();
    private static final String RECEIVER_NAME = "Téléphone Exemple";
    private static final String SENDER_NAME = "Tablette Exemple";
    private static final int SIZE = 5000;
    private static final long MAX = 52_428_800L;

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private ManualClock clock;
    private RecordingSenderListener senderEvents;
    private RecordingReceiverListener events;
    private FakeSaver saver;
    private File inDir;
    private byte[] content;
    private int files;

    @Before
    public void setUp() throws Exception {
        clock = new ManualClock(1_000_000L);
        senderEvents = new RecordingSenderListener();
        events = new RecordingReceiverListener();
        saver = new FakeSaver(tmp.newFolder("saved"));
        inDir = tmp.newFolder("in");
        content = jpeg(SIZE);
    }

    // ------------------------------------------------------------------
    // Fixtures

    static byte[] jpeg(int n) {
        byte[] b = new byte[n];
        RANDOM.nextBytes(b);
        b[0] = (byte) 0xFF;
        b[1] = (byte) 0xD8;
        b[2] = (byte) 0xFF;
        return b;
    }

    private SendFile sendFile(byte[] bytes, String mime) throws IOException {
        File f = tmp.newFile("out-" + (files++) + ".bin");
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(bytes);
        }
        return new SendFile("s" + files, f, "Photo Exemple.jpg", mime, bytes.length, sha256(bytes));
    }

    private TransferSender sender(byte[] bytes, String mime, boolean verify) throws IOException {
        return new TransferSender(sendFile(bytes, mime), verify, SENDER_NAME, false, RANDOM, clock, senderEvents);
    }

    private TransferSender sender() throws IOException {
        return sender(content, "image/jpeg", false);
    }

    /** A receiver that records every index stored, in order. */
    static final class Spy extends ReceiveSession {
        final List<Long> puts = new ArrayList<>();

        Spy(long maxReceive, boolean verify, File inDir, Clock clock, ReceiverListener l, Saver saver) {
            this(maxReceive, 1_048_576L, WifiReason.NO_WIFI_DIRECT, verify, inDir, clock, l, saver);
        }

        Spy(long maxReceive, long threshold, int wifiBlock, boolean verify, File inDir, Clock clock, ReceiverListener l,
            Saver saver) {
            super(maxReceive, threshold, RECEIVER_NAME, wifiBlock, verify, inDir, RANDOM, clock, l, saver);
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

        void assertStoredOnce(long count) {
            synchronized (puts) {
                assertEquals("segments stored", count, puts.size());
                assertEquals("a segment stored twice", count, new HashSet<>(puts).size());
            }
        }
    }

    private Spy receiver(long maxReceive) {
        return new Spy(maxReceive, false, inDir, clock, events, saver);
    }

    private Spy receiver() {
        return receiver(MAX);
    }

    private Spy accepting() {
        Spy r = receiver();
        events.onOffer = () -> r.decide(r.sessionIdHex(), true, "nfc");
        return r;
    }

    private int inFiles() {
        String[] names = inDir.list();
        return names == null ? 0 : names.length;
    }

    private static byte[] sha256(byte[] b) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(b);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    // ------------------------------------------------------------------

    @Test
    public void wifi_capability_set_later_reaches_the_next_hello() throws Exception {
        TransferSender s = sender();
        Spy r = accepting();
        r.setWifiBlock(WifiReason.NONE);
        FakeLink link = new FakeLink(s);
        r.runOn(link);
        Frames.HelloR hello = Frames.HelloR.decode(link.sent.get(link.firstOf(TransferProtocol.T_HELLO_R)));
        assertTrue((hello.flags & TransferProtocol.F_WIFI_CAPABLE) != 0);
    }

    @Test
    public void full_transfer_saves_once() throws Exception {
        TransferSender s = sender();
        Spy r = accepting();
        FakeLink link = new FakeLink(s);
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(link));
        assertEquals(1, saver.calls.size());
        assertTrue(saver.calls.get(0), saver.calls.get(0).startsWith("image/jpeg:"));
        assertTrue(saver.calls.get(0), saver.calls.get(0).endsWith(".jpg"));
        assertArrayEquals(content, saver.lastBytes);
        r.assertStoredOnce(22);
        assertEquals(1, link.count(TransferProtocol.T_DONE_R));
        assertEquals(1, senderEvents.count("done"));
        assertEquals(1, events.count("done:"));
        assertEquals("progress:5000:5000:nfc", events.last("progress:"));
        assertEquals("offer:Photo Exemple.jpg:image/jpeg:image:5000:" + SENDER_NAME + ":false:false:nfc:null",
            events.last("offer:"));
        assertEquals(0, inFiles());
        assertFalse(r.live());
        assertFalse(r.terminal());
    }

    /** A transfer above a 1000-byte threshold, accepted with link, by a receiver blocked by block. */
    private void acceptAbove(int block, boolean senderOffers, String link) throws Exception {
        TransferSender s = new TransferSender(sendFile(content, "image/jpeg"), false, SENDER_NAME, senderOffers, RANDOM,
            clock, senderEvents);
        Spy r = new Spy(MAX, 1_000L, block, false, inDir, clock, events, saver);
        // A Wi-Fi Direct part that never joins: the decision alone is under test.
        r.wifi = (session, info) -> { };
        events.onOffer = () -> r.decide(r.sessionIdHex(), true, link);
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(new FakeLink(s)));
    }

    @Test
    public void receiver_reason_goes_with_the_offer_and_the_accept() throws Exception {
        acceptAbove(WifiReason.RECEIVER_OLD, true, "nfc");
        assertTrue(events.last("offer:"), events.last("offer:").endsWith(":false:true:nfc:receiver_old"));
        assertEquals("nfcBecause:receiver_old", events.last("nfcBecause:"));
        assertEquals("nfcBecause:receiver_old", senderEvents.last("nfcBecause:"));
        assertEquals(1, senderEvents.count("nfcBecause:"));
    }

    @Test
    public void sender_without_wifi_is_named_on_both_sides() throws Exception {
        acceptAbove(WifiReason.NONE, false, "wifi");
        assertTrue(events.last("offer:"), events.last("offer:").endsWith(":false:false:nfc:sender_cannot"));
        assertEquals("nfcBecause:sender_cannot", events.last("nfcBecause:"));
        assertEquals("nfcBecause:sender_cannot", senderEvents.last("nfcBecause:"));
    }

    @Test
    public void nfc_answer_to_a_wifi_offer_is_the_permission() throws Exception {
        acceptAbove(WifiReason.NONE, true, "nfc");
        assertTrue(events.last("offer:"), events.last("offer:").endsWith(":false:true:wifi:null"));
        assertEquals("nfcBecause:permission", events.last("nfcBecause:"));
        assertEquals("nfcBecause:permission", senderEvents.last("nfcBecause:"));
    }

    @Test
    public void file_at_the_threshold_tells_no_reason() throws Exception {
        TransferSender s = sender();
        Spy r = new Spy(MAX, SIZE, WifiReason.RECEIVER_OLD, false, inDir, clock, events, saver);
        events.onOffer = () -> r.decide(r.sessionIdHex(), true, "nfc");
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(new FakeLink(s)));
        assertTrue(events.last("offer:"), events.last("offer:").endsWith(":nfc:null"));
        assertEquals(0, events.count("nfcBecause:"));
        assertEquals(0, senderEvents.count("nfcBecause:"));
    }

    @Test
    public void no_req_before_decision() throws Exception {
        TransferSender s = sender();
        Spy r = receiver();
        FakeLink link = new FakeLink(s);
        int[] pings = {0};
        link.onFrame(f -> FakeLink.isType(f, TransferProtocol.T_PING) && ++pings[0] == 3,
            () -> r.decide(r.sessionIdHex(), true, "nfc"));
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(link));
        link.awaitHooks();
        int accept = link.firstOf(TransferProtocol.T_ACCEPT);
        int firstReq = link.firstOf(TransferProtocol.T_REQ);
        assertTrue(accept > 0);
        assertTrue("REQ before ACCEPT", firstReq > accept);
        int pingsBefore = 0;
        for (int k = 0; k < accept; k++) if (FakeLink.isType(link.sent.get(k), TransferProtocol.T_PING)) pingsBefore++;
        assertTrue("pings before the decision: " + pingsBefore, pingsBefore >= 3);
        r.assertStoredOnce(22);
    }

    @Test
    public void link_lost_while_undecided() throws Exception {
        TransferSender s = sender();
        Spy r = receiver();
        // 1 HELLO_R, 2 KEY_R, 3 GET_OFFER, 4 PING, 5 PING cut.
        assertEquals(ReceiveSession.Outcome.WAITING_USER, r.runOn(new FakeLink(s).cutAfter(5)));
        assertEquals("waiting:link_lost", events.last("waiting:"));
        assertTrue(r.live());
        r.decide(r.sessionIdHex(), true, "nfc");
        FakeLink again = new FakeLink(s);
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(again));
        Frames.HelloR h = Frames.HelloR.decode(again.sent.get(0));
        assertTrue(h.resume());
        assertTrue(FakeLink.isType(again.sent.get(1), TransferProtocol.T_ACCEPT));
        assertEquals(0, again.count(TransferProtocol.T_GET_OFFER));
        r.assertStoredOnce(22);
    }

    @Test
    public void refuse_sends_refuse_and_ends() throws Exception {
        TransferSender s = sender();
        Spy r = receiver();
        events.onOffer = () -> r.decide(r.sessionIdHex(), false, "nfc");
        FakeLink link = new FakeLink(s);
        assertEquals(ReceiveSession.Outcome.REFUSED, r.runOn(link));
        assertEquals(1, link.count(TransferProtocol.T_REFUSE));
        assertEquals(0, link.count(TransferProtocol.T_REQ));
        assertEquals(1, senderEvents.count("refused"));
        assertTrue(saver.calls.isEmpty());
        assertEquals(0, inFiles());
        assertFalse(r.live());
        assertFalse(r.terminal());
    }

    @Test
    public void sha_mismatch_saves_nothing_and_deletes() throws Exception {
        TransferSender s = new TransferSender(sendFile(content, "image/jpeg"), false, SENDER_NAME, false, RANDOM,
            clock, senderEvents) {
            @Override
            byte[] segmentPlain(SegmentSource src, long i, long offset, int len) throws IOException {
                byte[] b = super.segmentPlain(src, i, offset, len);
                if (i == 2) b[0] ^= 0x01;
                return b;
            }
        };
        Spy r = accepting();
        assertEquals(ReceiveSession.Outcome.FAILED, r.runOn(new FakeLink(s)));
        assertEquals("failed:sha_mismatch", events.last("failed:"));
        assertEquals("failed:sha_mismatch", senderEvents.last("failed:"));
        assertTrue(saver.calls.isEmpty());
        assertEquals(0, inFiles());
    }

    @Test
    public void wrong_family_saves_nothing() throws Exception {
        Spy r = accepting();
        assertEquals(ReceiveSession.Outcome.FAILED, r.runOn(new FakeLink(sender(content, "audio/mpeg", false))));
        assertEquals("failed:type_mismatch", events.last("failed:"));
        assertTrue(saver.calls.isEmpty());
        assertEquals(0, inFiles());
    }

    @Test
    public void not_media_saves_nothing() throws Exception {
        byte[] svg = new byte[SIZE];
        byte[] head = "<svg xmlns=\"http://www.w3.org/2000/svg\">".getBytes(StandardCharsets.US_ASCII);
        System.arraycopy(head, 0, svg, 0, head.length);
        Spy r = accepting();
        assertEquals(ReceiveSession.Outcome.FAILED, r.runOn(new FakeLink(sender(svg, "image/jpeg", false))));
        assertEquals("failed:not_media", events.last("failed:"));
        assertTrue(saver.calls.isEmpty());
        assertEquals(0, inFiles());
    }

    @Test
    public void bad_crc_rerequested() throws Exception {
        Spy r = accepting();
        FakeLink link = new FakeLink(sender()).flipBitIn(4);
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(link));
        assertEquals(2, link.countReq(4));
        r.assertStoredOnce(22);
        assertArrayEquals(content, saver.lastBytes);
    }

    @Test
    public void forged_tag_rerequested() throws Exception {
        Spy r = accepting();
        FakeLink link = new FakeLink(sender()).forgeTagIn(4);
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(link));
        assertEquals(2, link.countReq(4));
        r.assertStoredOnce(22);
        assertArrayEquals(content, saver.lastBytes);
    }

    @Test
    public void swapped_index_rerequested() throws Exception {
        Spy r = accepting();
        FakeLink link = new FakeLink(sender()).swapIndex(4, 6);
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(link));
        assertEquals(2, link.countReq(4));
        r.assertStoredOnce(22);
        assertArrayEquals(content, saver.lastBytes);
    }

    @Test
    public void wrong_length_data_rerequested() throws Exception {
        Spy r = accepting();
        FakeLink link = new FakeLink(sender()).resizeData(3, +1).resizeData(21, -1);
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(link));
        assertEquals(2, link.countReq(3));
        assertEquals(2, link.countReq(21));
        r.assertStoredOnce(22);
        assertArrayEquals(content, saver.lastBytes);
    }

    @Test
    public void three_failures_end_link() throws Exception {
        TransferSender s = sender();
        Spy r = accepting();
        FakeLink link = new FakeLink(s).flipBitIn(3, Integer.MAX_VALUE);
        assertEquals(ReceiveSession.Outcome.FAILED, r.runOn(link));
        assertEquals(TransferProtocol.MAX_SEGMENT_RETRIES, link.countReq(3));
        assertEquals("failed:link", events.last("failed:"));
        assertEquals(1, link.count(TransferProtocol.T_CANCEL_R));
        assertEquals("cancelled:true", senderEvents.last("cancelled:"));
        assertTrue(saver.calls.isEmpty());
        assertEquals(0, inFiles());
    }

    @Test
    public void resume_with_smaller_frame() throws Exception {
        TransferSender s = sender();
        Spy r = accepting();
        // 1 HELLO_R, 2 KEY_R, 3 GET_OFFER, 4 ACCEPT, 5 REQ 0, 6 REQ 1 cut: one segment of 2022 stored.
        assertEquals(ReceiveSession.Outcome.LINK_LOST, r.runOn(new FakeLink(s).extended(true).cutAfter(6)));
        r.assertStoredOnce(1);
        FakeLink small = new FakeLink(s).extended(false);
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(small));
        assertEquals(0, small.count(TransferProtocol.T_REQ));
        // DATA 1 (2048 bytes) in 9 slices of at most 246, DATA 2 (982 bytes) in 4.
        assertEquals(13, small.count(TransferProtocol.T_REQ_PART));
        r.assertStoredOnce(3);
        assertArrayEquals(content, saver.lastBytes);
    }

    @Test
    public void resume_after_cut_at_k() throws Exception {
        TransferSender s = sender();
        Spy r = accepting();
        // 1 HELLO_R, 2 KEY_R, 3 GET_OFFER, 4 ACCEPT, 5..9 REQ 0..4, 10 REQ 5 cut.
        assertEquals(ReceiveSession.Outcome.LINK_LOST, r.runOn(new FakeLink(s).cutAfter(10)));
        assertEquals("waiting:link_lost", events.last("waiting:"));
        r.assertStoredOnce(5);
        String id = r.sessionIdHex();
        assertNotNull(id);
        FakeLink again = new FakeLink(s);
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(again));
        Frames.HelloR h = Frames.HelloR.decode(again.sent.get(0));
        assertTrue(h.resume());
        assertEquals(id, TransferSender.hex(h.sessionId));
        byte[] firstReq = again.sent.get(again.firstOf(TransferProtocol.T_REQ));
        assertEquals(5, FakeLink.index(firstReq));
        assertEquals("connected:" + id + ":" + SENDER_NAME + ":" + s.keys().code + ":true",
            events.last("connected:"));
        r.assertStoredOnce(22);
        assertArrayEquals(content, saver.lastBytes);
    }

    @Test
    public void expiry_deletes_partial() throws Exception {
        Spy r = accepting();
        assertEquals(ReceiveSession.Outcome.LINK_LOST, r.runOn(new FakeLink(sender()).cutAfter(10)));
        assertEquals(1, inFiles());
        assertFalse(r.expired());
        clock.advance(TransferProtocol.SESSION_IDLE_MS + 1);
        assertTrue(r.expired());
        assertEquals(0, inFiles());
        assertEquals("failed:expired", events.last("failed:"));
        assertFalse(r.live());
        assertNull(r.sessionIdHex());
        FakeLink fresh = new FakeLink(sender());
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(fresh));
        assertFalse(Frames.HelloR.decode(fresh.sent.get(0)).resume());
    }

    @Test
    public void unknown_session_keeps_partial_until_replaced() throws Exception {
        TransferSender first = sender();
        Spy r = accepting();
        // 4 frames of handshake, then REQ 0..18 stored: cut at about 90 %.
        assertEquals(ReceiveSession.Outcome.LINK_LOST, r.runOn(new FakeLink(first).cutAfter(24)));
        byte[] other = jpeg(SIZE);
        TransferSender second = sender(other, "image/jpeg", false);
        assertEquals(ReceiveSession.Outcome.OTHER_SENDER, r.runOn(new FakeLink(second)));
        assertEquals("waiting:other_sender", events.last("waiting:"));
        assertEquals(1, inFiles());
        assertTrue(r.live());
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(new FakeLink(first)));
        assertArrayEquals(content, saver.lastBytes);

        // Second run: the user chooses to replace the reception in progress.
        TransferSender third = sender();
        Spy r2 = accepting();
        assertEquals(ReceiveSession.Outcome.LINK_LOST, r2.runOn(new FakeLink(third).cutAfter(24)));
        assertEquals(ReceiveSession.Outcome.OTHER_SENDER, r2.runOn(new FakeLink(second)));
        assertEquals(1, inFiles());
        r2.replace();
        assertEquals(0, inFiles());
        assertFalse(r2.live());
        FakeLink fresh = new FakeLink(second);
        assertEquals(ReceiveSession.Outcome.DONE, r2.runOn(fresh));
        assertFalse(Frames.HelloR.decode(fresh.sent.get(0)).resume());
        assertArrayEquals(other, saver.lastBytes);
        assertEquals(0, inFiles());
    }

    @Test
    public void not_armed_keeps_partial() throws Exception {
        TransferSender s = sender();
        Spy r = accepting();
        assertEquals(ReceiveSession.Outcome.LINK_LOST, r.runOn(new FakeLink(s).cutAfter(10)));
        assertEquals(ReceiveSession.Outcome.NOT_SENDING, r.runOn(new FakeLink(null)));
        assertEquals("waiting:not_sending", events.last("waiting:"));
        assertEquals(1, inFiles());
        assertTrue(r.live());
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(new FakeLink(s)));
        r.assertStoredOnce(22);
    }

    @Test
    public void terminal_stub_resent() throws Exception {
        // A cancel made while the phones are apart.
        TransferSender s = sender();
        Spy r = accepting();
        assertEquals(ReceiveSession.Outcome.LINK_LOST, r.runOn(new FakeLink(s).cutAfter(8)));
        r.cancel();
        assertEquals("cancelled:false", events.last("cancelled:"));
        assertTrue(r.terminal());
        assertEquals(0, inFiles());
        FakeLink second = new FakeLink(s).loseAnswerWhen(f -> FakeLink.isType(f, TransferProtocol.T_CANCEL_R));
        assertEquals(ReceiveSession.Outcome.CANCELLED, r.runOn(second));
        assertEquals(1, senderEvents.count("cancelled:true"));
        assertTrue(r.terminal());
        FakeLink third = new FakeLink(s);
        assertEquals(ReceiveSession.Outcome.CANCELLED, r.runOn(third));
        assertArrayEquals(second.lastOf(TransferProtocol.T_CANCEL_R), third.lastOf(TransferProtocol.T_CANCEL_R));
        assertEquals(1, senderEvents.count("cancelled:true"));
        assertFalse(r.terminal());
        assertEquals(1, events.count("cancelled:"));

        // A DONE_R whose answer was cut.
        TransferSender s2 = sender();
        Spy r2 = accepting();
        FakeLink cut = new FakeLink(s2).loseAnswerWhen(f -> FakeLink.isType(f, TransferProtocol.T_DONE_R));
        assertEquals(ReceiveSession.Outcome.DONE, r2.runOn(cut));
        assertTrue(r2.terminal());
        assertEquals(1, senderEvents.count("done"));
        FakeLink after = new FakeLink(s2);
        assertEquals(ReceiveSession.Outcome.DONE, r2.runOn(after));
        assertArrayEquals(cut.lastOf(TransferProtocol.T_DONE_R), after.lastOf(TransferProtocol.T_DONE_R));
        assertEquals(1, senderEvents.count("done"));
        assertFalse(r2.terminal());
        assertEquals(1, saver.calls.size());
    }

    @Test
    public void too_large_offer_only_refusable() throws Exception {
        Spy r = receiver(SIZE - 1);
        events.onOffer = () -> {
            r.decide(r.sessionIdHex(), true, "nfc");
            r.decide(r.sessionIdHex(), false, "nfc");
        };
        FakeLink link = new FakeLink(sender());
        assertEquals(ReceiveSession.Outcome.REFUSED, r.runOn(link));
        assertTrue(events.last("offer:"), events.last("offer:").contains(":true:false:nfc:null"));
        assertEquals(0, link.count(TransferProtocol.T_ACCEPT));
        assertEquals(1, link.count(TransferProtocol.T_REFUSE));
        assertEquals(1, senderEvents.count("refused"));
    }

    @Test
    public void bad_offer_cancels() throws Exception {
        TransferSender s = new TransferSender(sendFile(content, "image/jpeg"), false, SENDER_NAME, false, RANDOM,
            clock, senderEvents) {
            @Override
            Frames.OfferBody offerBody(int segmentSize, long segmentCount) {
                Frames.OfferBody b = super.offerBody(segmentSize, segmentCount);
                return new Frames.OfferBody(b.name, b.mime, b.size, b.segmentSize, b.segmentCount + 1, b.sha256);
            }
        };
        Spy r = accepting();
        FakeLink link = new FakeLink(s);
        assertEquals(ReceiveSession.Outcome.FAILED, r.runOn(link));
        assertEquals("failed:bad_offer", events.last("failed:"));
        assertEquals(0, events.count("offer:"));
        assertEquals(1, link.count(TransferProtocol.T_CANCEL_R));
        assertEquals("cancelled:true", senderEvents.last("cancelled:"));
        assertEquals(0, inFiles());
    }

    @Test
    public void extended_frame_gives_large_segments() throws Exception {
        Spy r = accepting();
        FakeLink link = new FakeLink(sender()).extended(true);
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(link));
        assertEquals(TransferProtocol.LARGE_FRAME, Frames.HelloR.decode(link.sent.get(0)).maxFrame);
        assertEquals(3, link.count(TransferProtocol.T_REQ));
        r.assertStoredOnce(3);
        assertArrayEquals(content, saver.lastBytes);
    }

    @Test
    public void peer_cancel() throws Exception {
        TransferSender s = sender();
        Spy r = accepting();
        FakeLink link = new FakeLink(s).onFrameNow(f -> FakeLink.isReq(f, 5), s::cancel);
        assertEquals(ReceiveSession.Outcome.CANCELLED, r.runOn(link));
        assertEquals("cancelled:true", events.last("cancelled:"));
        assertEquals(0, link.count(TransferProtocol.T_CANCEL_R));
        assertTrue(s.cancelAcknowledged());
        assertTrue(saver.calls.isEmpty());
        assertEquals(0, inFiles());
        assertFalse(r.live());
        assertFalse(r.terminal());
    }

    @Test
    public void not_sending_and_not_erplibre() throws Exception {
        TransferSender idle = sender();
        idle.stopAcceptingNew();
        Spy r = accepting();
        assertEquals(ReceiveSession.Outcome.NOT_SENDING, r.runOn(new FakeLink(idle)));
        assertEquals("waiting:not_sending", events.last("waiting:"));
        assertEquals(ReceiveSession.Outcome.NOT_SENDING, r.runOn(new FakeLink(null)));
        assertEquals(ReceiveSession.Outcome.FAILED, r.runOn(new FakeLink(sender()).foreignCard()));
        assertEquals("failed:not_erplibre", events.last("failed:"));
        assertFalse(r.live());
    }

    @Test
    public void sender_code_check_waits_then_data() throws Exception {
        TransferSender s = sender(content, "image/jpeg", true);
        Spy r = accepting();
        FakeLink link = new FakeLink(s);
        int[] reqs = {0};
        link.onFrame(f -> FakeLink.isType(f, TransferProtocol.T_REQ) && ++reqs[0] == 2,
            () -> s.confirmCode(s.sessionIdHex(), true));
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(link));
        link.awaitHooks();
        assertEquals(1, events.count("waiting:peer_code"));
        assertTrue(link.countReq(0) >= 2);
        r.assertStoredOnce(22);
    }

    @Test
    public void no_req_while_wifi_link_state() throws Exception {
        TransferSender s = sender();
        Spy r = accepting();
        r.setLinkState(ReceiveSession.LinkState.WIFI_ACTIVE);
        FakeLink link = new FakeLink(s);
        int[] pings = {0};
        link.onFrame(f -> FakeLink.isType(f, TransferProtocol.T_PING) && ++pings[0] == 2,
            () -> r.setLinkState(ReceiveSession.LinkState.NFC));
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(link));
        link.awaitHooks();
        int firstPing = link.firstOf(TransferProtocol.T_PING);
        assertTrue(firstPing > 0);
        assertEquals(TransferProtocol.PING_JOINING_WIFI, Frames.Ping.decode(link.sent.get(firstPing)).phase);
        assertTrue(link.firstOf(TransferProtocol.T_REQ) > firstPing + 1);
        r.assertStoredOnce(22);
    }

    @Test
    public void cancelled_stub_meets_another_sender() throws Exception {
        TransferSender first = sender();
        Spy r = accepting();
        assertEquals(ReceiveSession.Outcome.LINK_LOST, r.runOn(new FakeLink(first).cutAfter(8)));
        r.cancel();
        assertTrue(r.terminal());
        // A card that is not an ERPLibre phone is told as with no session; the stub stays.
        assertEquals(ReceiveSession.Outcome.FAILED, r.runOn(new FakeLink(first).foreignCard()));
        assertEquals("failed:not_erplibre", events.last("failed:"));
        assertTrue(r.terminal());
        byte[] other = jpeg(SIZE);
        FakeLink link = new FakeLink(sender(other, "image/jpeg", false));
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(link));
        assertEquals(0, events.count("waiting:other_sender"));
        assertTrue(Frames.HelloR.decode(link.sent.get(0)).resume());
        assertFalse(Frames.HelloR.decode(link.sent.get(1)).resume());
        assertEquals(0, link.count(TransferProtocol.T_CANCEL_R));
        assertArrayEquals(other, saver.lastBytes);
        assertEquals(1, saver.calls.size());
        assertFalse(r.live());
        assertFalse(r.terminal());
    }

    @Test
    public void done_stub_meets_another_sender() throws Exception {
        Spy r = accepting();
        FakeLink cut = new FakeLink(sender()).loseAnswerWhen(f -> FakeLink.isType(f, TransferProtocol.T_DONE_R));
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(cut));
        assertTrue(r.terminal());
        byte[] other = jpeg(SIZE);
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(new FakeLink(sender(other, "image/jpeg", false))));
        assertEquals(0, events.count("waiting:other_sender"));
        assertEquals(2, saver.calls.size());
        assertArrayEquals(other, saver.lastBytes);
        assertFalse(r.terminal());
    }

    @Test
    public void cancel_before_key_ok_reaches_sender() throws Exception {
        TransferSender s = sender();
        Spy r = accepting();
        FakeLink first = new FakeLink(s).loseAnswerWhen(f -> FakeLink.isType(f, TransferProtocol.T_KEY_R));
        assertEquals(ReceiveSession.Outcome.LINK_LOST, r.runOn(first));
        assertEquals(1, senderEvents.count("connected:"));
        assertEquals(0, events.count("connected:"));
        r.cancel();
        assertTrue(r.terminal());
        FakeLink again = new FakeLink(s);
        assertEquals(ReceiveSession.Outcome.CANCELLED, r.runOn(again));
        assertEquals(1, again.count(TransferProtocol.T_CANCEL_R));
        assertEquals(1, senderEvents.count("cancelled:true"));
        assertFalse(r.terminal());
    }

    @Test
    public void ok_with_trailing_byte_is_not_taken() throws Exception {
        TransferSender s = sender();
        Spy r = accepting();
        // The first OK answers KEY_R.
        assertEquals(ReceiveSession.Outcome.LINK_LOST, r.runOn(new FakeLink(s).padAnswer(TransferProtocol.T_OK, 1)));
        assertEquals(0, events.count("connected:"));
        assertEquals("waiting:link_lost", events.last("waiting:"));
        FakeLink again = new FakeLink(s);
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(again));
        assertTrue(FakeLink.isType(again.sent.get(1), TransferProtocol.T_KEY_R));
        r.assertStoredOnce(22);
        assertArrayEquals(content, saver.lastBytes);
    }

    @Test(timeout = 10_000)
    public void undecodable_wait_is_a_failed_check() throws Exception {
        TransferSender s = sender(content, "image/jpeg", true);
        Spy r = accepting();
        FakeLink link = new FakeLink(s).padAnswer(TransferProtocol.T_WAIT, Integer.MAX_VALUE);
        assertEquals(ReceiveSession.Outcome.FAILED, r.runOn(link));
        assertEquals("failed:link", events.last("failed:"));
        assertEquals(0, events.count("waiting:peer_code"));
        assertEquals(TransferProtocol.MAX_SEGMENT_RETRIES, link.countReq(0));
        assertEquals(1, link.count(TransferProtocol.T_CANCEL_R));
        assertEquals("cancelled:true", senderEvents.last("cancelled:"));
        assertEquals(0, inFiles());
    }

    @Test
    public void fault_inside_contact_ends_and_deletes() throws Exception {
        TransferSender s = sender();
        ReceiveSession r = new ReceiveSession(MAX, 1_048_576L, RECEIVER_NAME, WifiReason.NO_WIFI_DIRECT, false, inDir,
            RANDOM, clock, events, saver) {
            @Override
            void store(PartialStore p, long i, byte[] sealedBody) throws IOException {
                if (i == 3) throw new IllegalArgumentException("fault");
                super.store(p, i, sealedBody);
            }
        };
        r.pingEveryMs = 10;
        r.waitPollMs = 5;
        events.onOffer = () -> r.decide(r.sessionIdHex(), true, "nfc");
        FakeLink link = new FakeLink(s);
        assertEquals(ReceiveSession.Outcome.FAILED, r.runOn(link));
        assertEquals("failed:link", events.last("failed:"));
        assertEquals(1, link.count(TransferProtocol.T_CANCEL_R));
        assertEquals("cancelled:true", senderEvents.last("cancelled:"));
        assertTrue(saver.calls.isEmpty());
        assertEquals(0, inFiles());
        assertFalse(r.live());
        assertFalse(r.terminal());
    }

    @Test
    public void cut_while_wifi_carries_is_silent() throws Exception {
        Spy r = accepting();
        r.setLinkState(ReceiveSession.LinkState.WIFI_ACTIVE);
        // 1 HELLO_R, 2 KEY_R, 3 GET_OFFER, 4 ACCEPT, 5 PING, 6 PING cut: the phones may part while Wi-Fi carries.
        assertEquals(ReceiveSession.Outcome.LINK_LOST, r.runOn(new FakeLink(sender()).cutAfter(6)));
        assertEquals(0, events.count("waiting:link_lost"));
        assertTrue(r.live());
    }

    @Test
    public void unknown_session_mid_contact_is_link_lost() throws Exception {
        TransferSender s = sender();
        Spy r = accepting();
        // A SELECT reaching the sender in the middle of the contact starts a new contact there.
        FakeLink link = new FakeLink(s).onFrameNow(f -> FakeLink.isReq(f, 5), s::selectResponse);
        assertEquals(ReceiveSession.Outcome.LINK_LOST, r.runOn(link));
        assertEquals("waiting:link_lost", events.last("waiting:"));
        assertEquals(0, events.count("waiting:other_sender"));
        assertTrue(r.live());
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(new FakeLink(s)));
        r.assertStoredOnce(22);
        assertArrayEquals(content, saver.lastBytes);
    }

    @Test
    public void slot_lists_the_session_id() throws Exception {
        Spy r = accepting();
        assertEquals(ReceiveSession.Outcome.LINK_LOST, r.runOn(new FakeLink(sender()).cutAfter(10)));
        ReceiveSlot.set(r);
        try {
            Set<String> ids = ReceiveSlot.liveIds();
            assertEquals(1, ids.size());
            assertNotNull(r.sessionIdHex());
            assertTrue(ids.contains(r.sessionIdHex()));
            assertTrue(new File(inDir, r.sessionIdHex() + ".part").exists());
        } finally {
            ReceiveSlot.clear();
        }
        assertTrue(ReceiveSlot.liveIds().isEmpty());
    }

    /** A link to a phone that answers SELECT as an armed ERPLibre sender and every frame with ERROR code. */
    private static Link plaintextError(int code) {
        return new Link() {
            @Override
            public SelectInfo select() {
                return new SelectInfo(true, true, TransferProtocol.MIN_VERSION, TransferProtocol.MAX_VERSION);
            }

            @Override
            public int maxFrame() {
                return TransferProtocol.SHORT_FRAME;
            }

            @Override
            public byte[] exchange(byte[] frame) {
                return new Frames.Error(code).encode();
            }
        };
    }

    @Test
    public void forged_plaintext_error_on_resume_keeps_the_session() throws Exception {
        TransferSender s = sender();
        Spy r = accepting();
        assertEquals(ReceiveSession.Outcome.LINK_LOST, r.runOn(new FakeLink(s).cutAfter(10)));
        int[] codes = {TransferProtocol.E_EXPIRED, TransferProtocol.E_REFUSED, TransferProtocol.E_BAD_FRAME,
            TransferProtocol.E_VERSION, TransferProtocol.E_NOT_ACCEPTED};
        for (int code : codes) {
            assertEquals("code " + code, ReceiveSession.Outcome.NOT_SENDING, r.runOn(plaintextError(code)));
            assertEquals("waiting:not_sending", events.last("waiting:"));
            assertTrue("code " + code, r.live());
            assertEquals("code " + code, 1, inFiles());
        }
        assertEquals(0, events.count("failed:"));
        assertEquals(0, events.count("cancelled:"));
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(new FakeLink(s)));
        r.assertStoredOnce(22);
        assertArrayEquals(content, saver.lastBytes);
    }

    @Test
    public void plaintext_error_after_a_replayed_hello_s_keeps_the_session() throws Exception {
        TransferSender s = sender();
        Spy r = accepting();
        assertEquals(ReceiveSession.Outcome.LINK_LOST, r.runOn(new FakeLink(s).cutAfter(10)));
        int[] codes = {TransferProtocol.E_EXPIRED, TransferProtocol.E_REFUSED, TransferProtocol.E_BAD_FRAME,
            TransferProtocol.E_OUT_OF_RANGE, TransferProtocol.E_NOT_ACCEPTED, TransferProtocol.E_VERSION};
        for (int code : codes) {
            assertEquals("code " + code, ReceiveSession.Outcome.NOT_SENDING, r.runOn(replayedHelloThenError(s, code)));
            assertEquals("waiting:not_sending", events.last("waiting:"));
            assertTrue("code " + code, r.live());
            assertEquals("code " + code, 1, inFiles());
        }
        assertEquals(0, events.count("failed:"));
        assertEquals(0, events.count("cancelled:"));
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(new FakeLink(s)));
        r.assertStoredOnce(22);
        assertArrayEquals(content, saver.lastBytes);
    }

    /**
     * A phone that replays the session's RESUME to its real sender, which
     * gives back the session's own HELLO_S, then answers every later frame
     * with a plaintext ERROR code.
     */
    private static Link replayedHelloThenError(TransferSender sender, int code) {
        return new Link() {
            private boolean first = true;

            @Override
            public SelectInfo select() {
                sender.selectResponse();
                return new SelectInfo(true, true, TransferProtocol.MIN_VERSION, TransferProtocol.MAX_VERSION);
            }

            @Override
            public int maxFrame() {
                return TransferProtocol.SHORT_FRAME;
            }

            @Override
            public byte[] exchange(byte[] frame) {
                if (first) {
                    first = false;
                    return sender.onFrame(frame);
                }
                return new Frames.Error(code).encode();
            }
        };
    }

    @Test
    public void decision_for_another_session_changes_nothing() throws Exception {
        TransferSender s = sender();
        Spy r = receiver();
        // 1 HELLO_R, 2 KEY_R, 3 GET_OFFER, 4 PING, 5 PING cut.
        assertEquals(ReceiveSession.Outcome.WAITING_USER, r.runOn(new FakeLink(s).cutAfter(5)));
        String other = "00112233445566778899aabbccddeeff";
        r.decide(other, false, "nfc");
        r.decide(other, true, "nfc");
        r.decide(null, true, "nfc");
        assertTrue(r.live());
        assertFalse(r.accepted());
        r.decide(r.sessionIdHex(), true, "nfc");
        assertTrue(r.accepted());
        FakeLink again = new FakeLink(s);
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(again));
        assertTrue(FakeLink.isType(again.sent.get(1), TransferProtocol.T_ACCEPT));
        assertFalse(r.accepted());
    }

    @Test
    public void verify_needs_the_code_confirmed_before_accept() throws Exception {
        TransferSender s = sender();
        Spy r = new Spy(MAX, true, inDir, clock, events, saver);
        assertEquals(ReceiveSession.Outcome.WAITING_USER, r.runOn(new FakeLink(s).cutAfter(5)));
        String id = r.sessionIdHex();
        r.decide(id, true, "nfc");
        assertFalse("accepted before the code is confirmed", r.accepted());
        r.confirmCode("00112233445566778899aabbccddeeff", true);
        r.decide(id, true, "nfc");
        assertFalse("a confirm of another session counted", r.accepted());
        r.confirmCode(id, false);
        r.decide(id, true, "nfc");
        assertFalse(r.accepted());
        r.confirmCode(id, true);
        r.decide(id, true, "nfc");
        assertTrue(r.accepted());
        FakeLink again = new FakeLink(s);
        assertEquals(ReceiveSession.Outcome.DONE, r.runOn(again));
        assertEquals(1, again.count(TransferProtocol.T_ACCEPT));
        r.assertStoredOnce(22);
    }

    @Test
    public void verify_turned_on_later_gates_the_live_session() throws Exception {
        TransferSender s = sender();
        Spy r = receiver();
        assertEquals(ReceiveSession.Outcome.WAITING_USER, r.runOn(new FakeLink(s).cutAfter(5)));
        String id = r.sessionIdHex();
        r.setVerifyDevice(true);
        r.decide(id, true, "nfc");
        assertFalse(r.accepted());
        r.confirmCode(id, true);
        r.decide(id, true, "nfc");
        assertTrue(r.accepted());
    }

    @Test
    public void refusal_needs_no_code() throws Exception {
        Spy r = new Spy(MAX, true, inDir, clock, events, saver);
        events.onOffer = () -> r.decide(r.sessionIdHex(), false, "nfc");
        FakeLink link = new FakeLink(sender());
        assertEquals(ReceiveSession.Outcome.REFUSED, r.runOn(link));
        assertEquals(1, link.count(TransferProtocol.T_REFUSE));
        assertFalse(r.live());
    }
}
