package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.IOException;
import java.util.Arrays;

import org.junit.Test;

public class ApduTest {

    private static byte[] hex(String s) {
        String t = s.replace(" ", "");
        byte[] out = new byte[t.length() / 2];
        for (int i = 0; i < out.length; i++) {
            out[i] = (byte) Integer.parseInt(t.substring(2 * i, 2 * i + 2), 16);
        }
        return out;
    }

    private static byte[] concat(byte[]... parts) {
        int n = 0;
        for (byte[] p : parts) n += p.length;
        byte[] out = new byte[n];
        int at = 0;
        for (byte[] p : parts) {
            System.arraycopy(p, 0, out, at, p.length);
            at += p.length;
        }
        return out;
    }

    private static byte[] helloR() {
        byte[] commit = new byte[32];
        Arrays.fill(commit, (byte) 0x11);
        return new Frames.HelloR(1, 1, TransferProtocol.F_WIFI_CAPABLE, 256, commit, "Téléphone Exemple", null).encode();
    }

    @Test
    public void select_apdu_is_exact() {
        assertArrayEquals(hex("00 A4 04 00 0A F0 45 52 50 4C 49 42 52 45 01 00"), Apdu.select());
        assertArrayEquals(hex("F0 45 52 50 4C 49 42 52 45 01"), TransferProtocol.aid());
        assertEquals("F04552504C4942524501", TransferProtocol.AID_HEX);

        Apdu.Command c = Apdu.parse(Apdu.select());
        assertTrue(c.select);
        assertFalse(c.exchange);
        assertEquals(TransferProtocol.SW_OK, c.sw);
        // Without Le (case 3) it is the same SELECT.
        Apdu.Command noLe = Apdu.parse(Arrays.copyOf(Apdu.select(), Apdu.select().length - 1));
        assertTrue(noLe.select);
        assertEquals(TransferProtocol.SW_OK, noLe.sw);
    }

    @Test
    public void short_and_extended_exchange() {
        byte[] frame = helloR();
        assertEquals(59, frame.length);

        byte[] shortApdu = Apdu.exchange(frame, false);
        assertArrayEquals(concat(hex("80 10 00 00 3B"), frame, hex("00")), shortApdu);
        byte[] extended = Apdu.exchange(frame, true);
        assertArrayEquals(concat(hex("80 10 00 00 00 00 3B"), frame, hex("00 00")), extended);

        Apdu.Command s = Apdu.parse(shortApdu);
        Apdu.Command e = Apdu.parse(extended);
        assertTrue(s.exchange);
        assertTrue(e.exchange);
        assertFalse(s.select);
        assertEquals(TransferProtocol.SW_OK, s.sw);
        assertEquals(TransferProtocol.SW_OK, e.sw);
        assertArrayEquals(frame, s.data);
        assertArrayEquals(frame, e.data);

        // Case 3 (no Le), short and extended.
        assertArrayEquals(frame, Apdu.parse(Arrays.copyOf(shortApdu, shortApdu.length - 1)).data);
        assertArrayEquals(frame, Apdu.parse(Arrays.copyOf(extended, extended.length - 2)).data);

        // A frame longer than 255 bytes needs the extended form.
        byte[] big = new byte[300];
        big[0] = 1;
        big[1] = (byte) TransferProtocol.T_PROBE;
        assertArrayEquals(big, Apdu.parse(Apdu.exchange(big, true)).data);
        try {
            Apdu.exchange(big, false);
            fail("a 300-byte frame in a short APDU");
        } catch (IllegalArgumentException expected) {
            // Lc is one byte in a short APDU
        }
    }

    @Test
    public void parse_errors() {
        byte[] frame = helloR();
        byte[] apdu = Apdu.exchange(frame, false);

        byte[] cla00 = apdu.clone();
        cla00[0] = 0x00;
        assertEquals(TransferProtocol.SW_CLA_NOT_SUPPORTED, Apdu.parse(cla00).sw);
        byte[] claOther = apdu.clone();
        claOther[0] = (byte) 0x90;
        assertEquals(TransferProtocol.SW_CLA_NOT_SUPPORTED, Apdu.parse(claOther).sw);

        byte[] ins20 = apdu.clone();
        ins20[1] = 0x20;
        assertEquals(TransferProtocol.SW_INS_NOT_SUPPORTED, Apdu.parse(ins20).sw);

        byte[] p1 = apdu.clone();
        p1[2] = 0x01;
        assertEquals(TransferProtocol.SW_WRONG_P1P2, Apdu.parse(p1).sw);

        // Lc larger than the data, short and extended.
        byte[] lcShort = Arrays.copyOf(apdu, apdu.length - 2);
        assertEquals(TransferProtocol.SW_WRONG_LENGTH, Apdu.parse(lcShort).sw);
        byte[] ext = Apdu.exchange(frame, true);
        assertEquals(TransferProtocol.SW_WRONG_LENGTH, Apdu.parse(Arrays.copyOf(ext, ext.length - 3)).sw);
        // Data longer than Lc and Le.
        assertEquals(TransferProtocol.SW_WRONG_LENGTH, Apdu.parse(concat(apdu, hex("00"))).sw);
        // No data at all (case 1 and case 2).
        assertEquals(TransferProtocol.SW_WRONG_LENGTH, Apdu.parse(hex("80 10 00 00")).sw);
        assertEquals(TransferProtocol.SW_WRONG_LENGTH, Apdu.parse(hex("80 10 00 00 00")).sw);
        assertEquals(TransferProtocol.SW_WRONG_LENGTH, Apdu.parse(hex("80 10 00 00 00 00 00")).sw);

        Apdu.Command other = Apdu.parse(hex("00 A4 04 00 07 A0 00 00 00 03 10 10 00"));
        assertEquals(TransferProtocol.SW_FILE_NOT_FOUND, other.sw);
        assertFalse(other.select);
        assertFalse(other.exchange);
        // A SELECT that is not by name.
        assertEquals(TransferProtocol.SW_FILE_NOT_FOUND, Apdu.parse(hex("00 A4 00 00 02 3F 00")).sw);
        // A prefix of the AID is another AID.
        assertEquals(TransferProtocol.SW_FILE_NOT_FOUND, Apdu.parse(hex("00 A4 04 00 09 F0 45 52 50 4C 49 42 52 45 00")).sw);

        Apdu.Command tiny = Apdu.parse(hex("80 10 00"));
        assertEquals(TransferProtocol.SW_WRONG_LENGTH, tiny.sw);
        assertFalse(tiny.select);
        assertFalse(tiny.exchange);
        assertNull(tiny.data);
        assertEquals(TransferProtocol.SW_WRONG_LENGTH, Apdu.parse(null).sw);
    }

    @Test
    public void data_of_checks_the_status() throws IOException {
        byte[] data = hex("45 4C 01 01 01");
        assertArrayEquals(data, Apdu.dataOf(Apdu.respond(data, TransferProtocol.SW_OK)));
        assertArrayEquals(hex("45 4C 01 01 01 90 00"), Apdu.respond(data, TransferProtocol.SW_OK));
        assertArrayEquals(hex("6A 82"), Apdu.respond(null, TransferProtocol.SW_FILE_NOT_FOUND));
        assertArrayEquals(new byte[0], Apdu.dataOf(hex("90 00")));
        try {
            Apdu.dataOf(concat(data, hex("6A 82")));
            fail("6A82 accepted");
        } catch (IOException e) {
            assertEquals("sw:6A82", e.getMessage());
        }
        try {
            Apdu.dataOf(hex("90"));
            fail("one byte accepted");
        } catch (IOException e) {
            assertEquals("sw:none", e.getMessage());
        }
    }
}
