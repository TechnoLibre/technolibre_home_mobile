package ca.erplibre.home.nfctransfer;

import java.io.IOException;

/**
 * What a SELECT of the ERPLibre AID told about the card: whether it is an
 * ERPLibre phone at all, whether it is sending (ARMED), and the protocol
 * versions it speaks.
 */
public final class SelectInfo {

    public final boolean erplibre;
    public final boolean armed;
    public final int minVer;
    public final int maxVer;

    public SelectInfo(boolean erplibre, boolean armed, int minVer, int maxVer) {
        this.erplibre = erplibre;
        this.armed = armed;
        this.minVer = minVer;
        this.maxVer = maxVer;
    }

    /** A card that is not an ERPLibre phone. */
    public static final SelectInfo NOT_ERPLIBRE = new SelectInfo(false, false, 0, 0);

    /**
     * Reads a SELECT response APDU (data ‖ SW). 90 00 with the ERPLibre
     * answer « E L minVer maxVer flags » → an ERPLibre phone; any other
     * status word (6A82 when the AID is unknown) or any other data → not
     * one.
     */
    public static SelectInfo fromResponse(byte[] response) {
        try {
            Frames.Select s = Frames.decodeSelect(Apdu.dataOf(response));
            return new SelectInfo(true, s.armed, s.minVer, s.maxVer);
        } catch (IOException | FrameException e) {
            return NOT_ERPLIBRE;
        }
    }
}
