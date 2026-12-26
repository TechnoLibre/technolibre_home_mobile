package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.security.MessageDigest;
import java.security.SecureRandom;

import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/**
 * Over whole transfers, both sides included, no key ever seals one nonce
 * with two plaintexts: frames sent again, a resume, a resume over a smaller
 * frame, the sender's code check, a cancel made apart, a refusal, and a
 * Wi-Fi Direct pump cut then resumed over NFC (WIFI_INFO polled, STREAM,
 * DATA sent again after the fallback) all reuse the bytes sealed the first
 * time.
 */
public class NonceLedgerTest {

    private static final SecureRandom RANDOM = new SecureRandom();
    private static final int SIZE = 5000;

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private ManualClock clock;
    private NonceLedger ledger;
    private int files;

    @Before
    public void setUp() {
        clock = new ManualClock(1_000_000L);
        ledger = NonceLedger.install();
    }

    @After
    public void tearDown() {
        ledger.close();
        TransferCrypto.sealObserver = null;
    }

    private TransferSender sender(boolean verify) throws IOException {
        byte[] content = ReceiveSessionTest.jpeg(SIZE);
        File f = tmp.newFile("out-" + (files++) + ".bin");
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(content);
        }
        SendFile sf;
        try {
            sf = new SendFile("s" + files, f, "Photo Exemple.jpg", "image/jpeg", content.length,
                MessageDigest.getInstance("SHA-256").digest(content));
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
        return new TransferSender(sf, verify, "Tablette Exemple", false, RANDOM, clock, new RecordingSenderListener());
    }

    private ReceiveSession receiver(RecordingReceiverListener events, Boolean accept) throws IOException {
        ReceiveSession r = new ReceiveSession(52_428_800L, 1_048_576L, "Téléphone Exemple", WifiReason.NO_WIFI_DIRECT, false,
            tmp.newFolder("in-" + (files++)), RANDOM, clock, events, new FakeSaver(tmp.newFolder("saved-" + (files++))));
        r.pingEveryMs = 10;
        r.waitPollMs = 5;
        if (accept != null) events.onOffer = () -> r.decide(r.sessionIdHex(), accept, "nfc");
        return r;
    }

    @Test
    public void the_ledger_sees_a_reused_nonce() {
        byte[] key = new byte[32];
        byte[] id = new byte[16];
        TransferCrypto.seal(key, TransferCrypto.DIR_S2R, TransferProtocol.T_DATA, 3, id, new byte[] {1});
        TransferCrypto.seal(key, TransferCrypto.DIR_S2R, TransferProtocol.T_DATA, 3, id, new byte[] {1});
        assertTrue(ledger.conflicts().isEmpty());
        TransferCrypto.seal(key, TransferCrypto.DIR_S2R, TransferProtocol.T_DATA, 3, id, new byte[] {2});
        assertEquals(1, ledger.conflicts().size());
    }

    @Test
    public void no_nonce_carries_two_plaintexts() throws Exception {
        RecordingReceiverListener events = new RecordingReceiverListener();

        // Full transfer.
        ReceiveSession full = receiver(events, true);
        assertEquals(ReceiveSession.Outcome.DONE, full.runOn(new FakeLink(sender(false))));

        // Resume after a cut, with DATA 5 requested on both contacts.
        TransferSender cutSender = sender(false);
        ReceiveSession cut = receiver(events, true);
        assertEquals(ReceiveSession.Outcome.LINK_LOST, cut.runOn(new FakeLink(cutSender)
            .loseAnswerWhen(f -> FakeLink.isReq(f, 5))));
        assertEquals(ReceiveSession.Outcome.DONE, cut.runOn(new FakeLink(cutSender)));

        // Resume large then short: DATA 1 sealed once, served whole then in slices.
        TransferSender large = sender(false);
        ReceiveSession resize = receiver(events, true);
        assertEquals(ReceiveSession.Outcome.LINK_LOST, resize.runOn(new FakeLink(large).extended(true)
            .loseAnswerWhen(f -> FakeLink.isReq(f, 1))));
        assertEquals(ReceiveSession.Outcome.DONE, resize.runOn(new FakeLink(large).extended(false)));

        // The sender's user checks the code while the receiver polls.
        TransferSender verifying = sender(true);
        ReceiveSession verify = receiver(events, true);
        FakeLink verifyLink = new FakeLink(verifying);
        int[] reqs = {0};
        verifyLink.onFrame(f -> FakeLink.isType(f, TransferProtocol.T_REQ) && ++reqs[0] == 2,
            () -> verifying.confirmCode(verifying.sessionIdHex(), true));
        assertEquals(ReceiveSession.Outcome.DONE, verify.runOn(verifyLink));
        verifyLink.awaitHooks();

        // A cancel made apart, its CANCEL_R sent on two contacts.
        TransferSender cancelSender = sender(false);
        ReceiveSession cancel = receiver(events, true);
        assertEquals(ReceiveSession.Outcome.LINK_LOST, cancel.runOn(new FakeLink(cancelSender).cutAfter(8)));
        cancel.cancel();
        assertEquals(ReceiveSession.Outcome.CANCELLED, cancel.runOn(new FakeLink(cancelSender)
            .loseAnswerWhen(f -> FakeLink.isType(f, TransferProtocol.T_CANCEL_R))));
        assertEquals(ReceiveSession.Outcome.CANCELLED, cancel.runOn(new FakeLink(cancelSender)));

        // A refusal, its REFUSE sent on two contacts.
        TransferSender refuseSender = sender(false);
        ReceiveSession refuse = receiver(events, false);
        assertEquals(ReceiveSession.Outcome.REFUSED, refuse.runOn(new FakeLink(refuseSender)
            .loseAnswerWhen(f -> FakeLink.isType(f, TransferProtocol.T_REFUSE))));
        assertEquals(ReceiveSession.Outcome.REFUSED, refuse.runOn(new FakeLink(refuseSender)));

        // Six scenarios: about 89 distinct (key, nonce) pairs.
        assertTrue("seals seen: " + ledger.pairs(), ledger.pairs() >= 80);
        assertTrue(ledger.conflicts().toString(), ledger.conflicts().isEmpty());
    }

    @Test
    public void wifi_then_nfc_fallback_reuses_every_seal() throws Exception {
        try (WifiRig rig = new WifiRig(tmp, 60_000, true, true)) {
            // DATA 12 fails once over Wi-Fi (sent again after the NAK), then the link is cut after 20 segments.
            rig.proxy.flipIndex = 12;
            rig.proxy.cutAfterData = 20;
            rig.firstContact();
            WifiRig.await("fallback", () -> rig.events.count("link:nfc:true") == 1);
            // The NFC contact asks the segments from 20, the ones the pump had written too.
            assertEquals(ReceiveSession.Outcome.DONE, rig.contact(new FakeLink(rig.sender).extended(true)));
            rig.assertFileVerifies();
            rig.assertStoredOnce();
        }
        assertTrue("seals seen: " + ledger.pairs(), ledger.pairs() >= 30);
        assertTrue(ledger.conflicts().toString(), ledger.conflicts().isEmpty());
    }
}
