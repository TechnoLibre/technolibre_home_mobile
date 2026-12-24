package ca.erplibre.home.nfctransfer;

/**
 * The link the receiver suggests for an offer: Wi-Fi Direct only for a file
 * strictly above the receiver's threshold (a file of exactly the threshold
 * stays on NFC), when the sender's HELLO_S offers it and this phone can
 * join a group; NFC in every other case. A file above the threshold that
 * goes over NFC has a WifiReason, which ACCEPT carries to the sender.
 */
public final class LinkChoice {

    public static final String NFC = "nfc";
    public static final String WIFI = "wifi";

    private LinkChoice() {}

    public static String choose(long size, long threshold, boolean senderOffers, boolean receiverCan) {
        return size > threshold && senderOffers && receiverCan ? WIFI : NFC;
    }

    /**
     * The WifiReason an offer goes over NFC for, before the user answers:
     * NONE at or below the threshold; above it, receiverBlock (this phone's
     * own reason, see WifiAccess.block) first, then SENDER_CANNOT when the
     * sender offers no Wi-Fi Direct, else NONE.
     */
    public static int reason(long size, long threshold, boolean senderOffers, int receiverBlock) {
        if (size <= threshold) return WifiReason.NONE;
        if (receiverBlock != WifiReason.NONE) return receiverBlock;
        return senderOffers ? WifiReason.NONE : WifiReason.SENDER_CANNOT;
    }

    /**
     * The WifiReason an ACCEPT carries: NONE when it chose Wi-Fi Direct;
     * otherwise reason(), and PERMISSION when reason() gives none, since a
     * phone that can use Wi-Fi Direct and a sender that offers it leave the
     * permission as the only cause of an NFC answer.
     */
    public static int acceptReason(boolean wifiChosen, long size, long threshold, boolean senderOffers,
        int receiverBlock) {
        if (wifiChosen || size <= threshold) return WifiReason.NONE;
        int r = reason(size, threshold, senderOffers, receiverBlock);
        return r == WifiReason.NONE ? WifiReason.PERMISSION : r;
    }
}
