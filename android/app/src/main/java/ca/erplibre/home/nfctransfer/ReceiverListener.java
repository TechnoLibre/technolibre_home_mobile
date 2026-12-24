package ca.erplibre.home.nfctransfer;

/**
 * What the receiver reports to its screen. Called on the thread of the
 * contact or of a plugin call, while the session's lock is held: an
 * implementation only hands the event on and never waits.
 *
 * waiting reasons: link_lost (the phones parted during a session),
 * not_sending (the phone touched sends nothing to this one), peer_code
 * (the sender's user checks the code), wifi_starting, other_sender (a
 * resume met another sending phone: the partial file is kept until
 * replace or expiry).
 * nfcBecause tells, at the acceptance, why a file above this phone's
 * threshold goes over NFC: the WifiReason name its ACCEPT carries.
 * failed reasons are the TypeScript TransferFailure strings, among them
 * not_erplibre, version, bad_offer, no_space, link, expired, sha_mismatch,
 * type_mismatch, not_media, save_failed and storage_denied.
 */
public interface ReceiverListener {

    void connected(String sessionId, String peerName, String code, boolean resumed);

    /**
     * The checked offer, shown for the user to decide. tooLarge: above this
     * phone's maximum, only a refusal is possible. suggestedLink is « nfc »
     * or « wifi ». wifiReason: why a file above the threshold is suggested
     * over NFC (a WifiReason name, the permission not counted yet), else
     * null.
     */
    void offer(String sessionId, String name, String mime, String family, long size, String peerName, String code,
        boolean tooLarge, boolean wifiOffered, String suggestedLink, String wifiReason);

    void waiting(String reason);

    void progress(long done, long total, String link);

    void link(String link, boolean fallback);

    void nfcBecause(String reason);

    void done(Saver.Saved s);

    void failed(String reason);

    void cancelled(boolean byPeer);
}
