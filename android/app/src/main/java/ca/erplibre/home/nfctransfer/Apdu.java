package ca.erplibre.home.nfctransfer;

import java.io.IOException;
import java.util.Arrays;
import java.util.Locale;

/**
 * ISO 7816-4 APDUs that carry the transfer frames.
 *
 * The receiver (reader) sends SELECT of the ERPLibre AID
 * (« 00 A4 04 00 0A <AID> 00 »), then one EXCHANGE per frame: short
 * « 80 10 00 00 Lc <frame> 00 » while its frame size is SHORT_FRAME, or
 * extended « 80 10 00 00 00 LcHi LcLo <frame> 00 00 » once a PROBE has
 * shown that LARGE_FRAME passes. The sender (card) answers « <frame> 90 00 ».
 * Protocol errors travel in an ERROR frame with 90 00; the status words
 * below 9000 are only for an APDU that cannot be read.
 */
public final class Apdu {

    private Apdu() {}

    private static final int HEADER = 4;
    private static final int MAX_SHORT_LC = 255;

    /** The SELECT of the ERPLibre AID, with Le = 00. */
    public static byte[] select() {
        byte[] aid = TransferProtocol.aid();
        byte[] out = new byte[HEADER + 1 + aid.length + 1];
        out[0] = (byte) TransferProtocol.CLA_ISO;
        out[1] = (byte) TransferProtocol.INS_SELECT;
        out[2] = (byte) TransferProtocol.P1_SELECT_BY_NAME;
        out[3] = 0x00;
        out[4] = (byte) aid.length;
        System.arraycopy(aid, 0, out, 5, aid.length);
        return out;
    }

    /**
     * An EXCHANGE carrying one frame. Short form: Lc of one byte (frame of
     * 1..255 bytes) and Le = 00; extended form: Lc of three bytes and Le =
     * 00 00. A frame too long for the form asked → IllegalArgumentException.
     */
    public static byte[] exchange(byte[] frame, boolean extended) {
        if (frame == null || frame.length == 0) throw new IllegalArgumentException("empty frame");
        if (!extended && frame.length > MAX_SHORT_LC) {
            throw new IllegalArgumentException("frame of " + frame.length + " bytes in a short APDU");
        }
        if (frame.length > 0xFFFF) throw new IllegalArgumentException("frame of " + frame.length + " bytes");
        int lcBytes = extended ? 3 : 1;
        int leBytes = extended ? 2 : 1;
        byte[] out = new byte[HEADER + lcBytes + frame.length + leBytes];
        out[0] = (byte) TransferProtocol.CLA_PROPRIETARY;
        out[1] = (byte) TransferProtocol.INS_EXCHANGE;
        if (extended) {
            out[4] = 0x00;
            out[5] = (byte) (frame.length >>> 8);
            out[6] = (byte) frame.length;
        } else {
            out[4] = (byte) frame.length;
        }
        System.arraycopy(frame, 0, out, HEADER + lcBytes, frame.length);
        return out;
    }

    /**
     * A command APDU as the card reads it. select: a SELECT of the ERPLibre
     * AID. exchange: an EXCHANGE whose frame is data. Otherwise sw names
     * why it is refused, and data is null; sw is SW_OK for both accepted
     * kinds.
     */
    public static final class Command {
        public final boolean select;
        public final boolean exchange;
        /** The frame of an EXCHANGE, the AID of a SELECT, null for a refused APDU. */
        public final byte[] data;
        public final int sw;

        private Command(boolean select, boolean exchange, byte[] data, int sw) {
            this.select = select;
            this.exchange = exchange;
            this.data = data;
            this.sw = sw;
        }

        private static Command refused(int sw) {
            return new Command(false, false, null, sw);
        }
    }

    /**
     * Reads a command APDU (cases 3 and 4, short and extended; a command
     * without data is refused). Checks, in this order: at least 4 bytes
     * (SW_WRONG_LENGTH); CLA 00 with INS A4 is a SELECT, any other CLA 00
     * or a CLA other than 80 → SW_CLA_NOT_SUPPORTED; CLA 80 with an INS
     * other than 10 → SW_INS_NOT_SUPPORTED; P1 P2 other than 00 00 →
     * SW_WRONG_P1P2; Lc and Le that do not account for every byte, or no
     * data → SW_WRONG_LENGTH. A SELECT other than by name (P1 04) or of
     * another AID → SW_FILE_NOT_FOUND.
     */
    public static Command parse(byte[] apdu) {
        if (apdu == null || apdu.length < HEADER) return Command.refused(TransferProtocol.SW_WRONG_LENGTH);
        int cla = apdu[0] & 0xFF;
        int ins = apdu[1] & 0xFF;
        int p1 = apdu[2] & 0xFF;
        int p2 = apdu[3] & 0xFF;
        boolean isSelect = cla == TransferProtocol.CLA_ISO && ins == TransferProtocol.INS_SELECT;
        if (!isSelect) {
            if (cla != TransferProtocol.CLA_PROPRIETARY) return Command.refused(TransferProtocol.SW_CLA_NOT_SUPPORTED);
            if (ins != TransferProtocol.INS_EXCHANGE) return Command.refused(TransferProtocol.SW_INS_NOT_SUPPORTED);
            if (p1 != 0 || p2 != 0) return Command.refused(TransferProtocol.SW_WRONG_P1P2);
        }
        byte[] data = body(apdu);
        if (data == null) return Command.refused(TransferProtocol.SW_WRONG_LENGTH);
        if (isSelect) {
            if (p1 != TransferProtocol.P1_SELECT_BY_NAME || !Arrays.equals(data, TransferProtocol.aid())) {
                return Command.refused(TransferProtocol.SW_FILE_NOT_FOUND);
            }
            return new Command(true, false, data, TransferProtocol.SW_OK);
        }
        return new Command(false, true, data, TransferProtocol.SW_OK);
    }

    /**
     * The command data after the 4 header bytes, or null when Lc and Le do
     * not account for every byte or when there is no data (case 1 or 2).
     * Short: Lc ≠ 00, then Lc bytes, then an optional one-byte Le. Extended:
     * 00, Lc of two bytes ≠ 0, then Lc bytes, then an optional two-byte Le.
     */
    private static byte[] body(byte[] apdu) {
        int rest = apdu.length - HEADER;
        if (rest < 2) return null;
        int b = apdu[HEADER] & 0xFF;
        int start;
        int lc;
        int leBytes;
        if (b != 0) {
            start = HEADER + 1;
            lc = b;
            leBytes = 1;
        } else {
            if (rest < 3) return null;
            lc = ((apdu[HEADER + 1] & 0xFF) << 8) | (apdu[HEADER + 2] & 0xFF);
            if (lc == 0) return null;
            start = HEADER + 3;
            leBytes = 2;
        }
        int after = apdu.length - start - lc;
        if (after != 0 && after != leBytes) return null;
        return Arrays.copyOfRange(apdu, start, start + lc);
    }

    /** A response APDU: data (none when null) then the two bytes of sw. */
    public static byte[] respond(byte[] data, int sw) {
        int n = data == null ? 0 : data.length;
        byte[] out = new byte[n + 2];
        if (n > 0) System.arraycopy(data, 0, out, 0, n);
        out[n] = (byte) (sw >>> 8);
        out[n + 1] = (byte) sw;
        return out;
    }

    /**
     * The data of a response APDU once its status word is 90 00. Another
     * status word → IOException « sw:XXXX » (four upper-case hex digits); a
     * response too short to hold one → IOException « sw:none ».
     */
    public static byte[] dataOf(byte[] response) throws IOException {
        if (response == null || response.length < 2) throw new IOException("sw:none");
        int n = response.length - 2;
        int sw = ((response[n] & 0xFF) << 8) | (response[n + 1] & 0xFF);
        if (sw != TransferProtocol.SW_OK) throw new IOException(String.format(Locale.ROOT, "sw:%04X", sw));
        return Arrays.copyOf(response, n);
    }
}
