package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.FileOutputStream;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class ApduRouterTest {

    private static final SecureRandom RANDOM = new SecureRandom();

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private static int sw(byte[] response) {
        int n = response.length;
        return ((response[n - 2] & 0xFF) << 8) | (response[n - 1] & 0xFF);
    }

    private static byte[] data(byte[] response) {
        return Arrays.copyOf(response, response.length - 2);
    }

    private TransferSender sender() throws Exception {
        byte[] content = new byte[1000];
        RANDOM.nextBytes(content);
        content[0] = (byte) 0xFF;
        content[1] = (byte) 0xD8;
        content[2] = (byte) 0xFF;
        File f = tmp.newFile();
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(content);
        }
        SendFile sf = new SendFile("c3", f, "Photo Exemple.jpg", "image/jpeg", content.length,
            MessageDigest.getInstance("SHA-256").digest(content));
        return new TransferSender(sf, false, "Tablette Exemple", false, RANDOM, new ManualClock(0),
            new RecordingSenderListener());
    }

    private static byte[] helloR(int maxFrame) {
        byte[] commit = new byte[TransferProtocol.COMMIT_BYTES];
        RANDOM.nextBytes(commit);
        return new Frames.HelloR(1, 1, 0, maxFrame, commit, "Téléphone Exemple", null).encode();
    }

    @Test
    public void select_without_sender_says_not_armed() throws Exception {
        byte[] r = ApduRouter.handle(Apdu.select(), null);
        assertEquals(TransferProtocol.SW_OK, sw(r));
        Frames.Select sel = Frames.decodeSelect(data(r));
        assertFalse(sel.armed);
        assertEquals(TransferProtocol.MIN_VERSION, sel.minVer);
        assertEquals(TransferProtocol.MAX_VERSION, sel.maxVer);
    }

    @Test
    public void exchange_without_sender_not_armed() throws Exception {
        byte[] r = ApduRouter.handle(Apdu.exchange(helloR(TransferProtocol.SHORT_FRAME), false), null);
        assertEquals(TransferProtocol.SW_OK, sw(r));
        assertEquals(TransferProtocol.E_NOT_ARMED, Frames.Error.decode(data(r)).code);
    }

    @Test
    public void select_then_exchange_through_apdus() throws Exception {
        TransferSender s = sender();
        byte[] sel = ApduRouter.handle(Apdu.select(), s);
        assertEquals(TransferProtocol.SW_OK, sw(sel));
        assertTrue(Frames.decodeSelect(data(sel)).armed);

        // The same frame in a short and in an extended APDU reaches the sender alike.
        byte[] probe = new Frames.Probe(TransferProtocol.LARGE_FRAME).encode();
        byte[] viaExtended = ApduRouter.handle(Apdu.exchange(probe, true), s);
        assertEquals(TransferProtocol.SW_OK, sw(viaExtended));
        assertArrayEquals(s.onFrame(probe), data(viaExtended));
        assertArrayEquals(data(viaExtended), data(ApduRouter.handle(Apdu.exchange(probe, false), s)));

        byte[] hello = helloR(TransferProtocol.SHORT_FRAME);
        byte[] first = ApduRouter.handle(Apdu.exchange(hello, false), s);
        assertEquals(TransferProtocol.SW_OK, sw(first));
        assertEquals(TransferProtocol.T_HELLO_S, Frames.type(data(first)));
        // The same HELLO_R again in an extended APDU gets the same HELLO_S.
        assertArrayEquals(first, ApduRouter.handle(Apdu.exchange(hello, true), s));
    }

    @Test
    public void select_of_a_paused_sender() throws Exception {
        TransferSender s = sender();
        s.stopAcceptingNew();
        assertFalse(Frames.decodeSelect(data(ApduRouter.handle(Apdu.select(), s))).armed);
    }

    @Test
    public void wrong_aid_6a82() {
        byte[] apdu = {0x00, (byte) 0xA4, 0x04, 0x00, 0x07, (byte) 0xA0, 0x00, 0x00, 0x00, 0x03, 0x10, 0x10, 0x00};
        byte[] r = ApduRouter.handle(apdu, null);
        assertEquals(2, r.length);
        assertEquals(TransferProtocol.SW_FILE_NOT_FOUND, sw(r));
    }

    @Test
    public void bad_apdu_status_words() throws Exception {
        TransferSender s = sender();
        byte[] ex = Apdu.exchange(helloR(TransferProtocol.SHORT_FRAME), false);
        byte[] cla = ex.clone();
        cla[0] = 0x00;
        assertEquals(TransferProtocol.SW_CLA_NOT_SUPPORTED, sw(ApduRouter.handle(cla, s)));
        byte[] ins = ex.clone();
        ins[1] = 0x20;
        assertEquals(TransferProtocol.SW_INS_NOT_SUPPORTED, sw(ApduRouter.handle(ins, s)));
        byte[] lc = ex.clone();
        lc[4] = (byte) 0xF0;
        assertEquals(TransferProtocol.SW_WRONG_LENGTH, sw(ApduRouter.handle(lc, s)));
        assertEquals(TransferProtocol.SW_WRONG_LENGTH, sw(ApduRouter.handle(new byte[] {(byte) 0x80, 0x10}, s)));
        assertEquals(TransferProtocol.SW_WRONG_LENGTH, sw(ApduRouter.handle(null, s)));
        // A refused APDU carries no data and changes nothing on the sender.
        assertEquals(2, ApduRouter.handle(cla, s).length);
        assertFalse(s.hasLiveSession());
    }
}
