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
 * failed reasons are the TypeScript TransferFailure strings, among them
 * not_erplibre, version, bad_offer, no_space, link, expired, sha_mismatch,
 * type_mismatch, not_media, save_failed and storage_denied.
 */
public interface ReceiverListener {

    void connected(String sessionId, String peerName, String code, boolean resumed);

    /**
     * The checked offer, shown for the user to decide. tooLarge: above this
     * phone's maximum, only a refusal is possible. suggestedLink is « nfc »
     * or « wifi ».
     */
    void offer(String sessionId, String name, String mime, String family, long size, String peerName, String code,
        boolean tooLarge, boolean wifiOffered, String suggestedLink);

    void waiting(String reason);

    void progress(long done, long total, String link);

    void link(String link, boolean fallback);

    void done(Saver.Saved s);

    void failed(String reason);

    void cancelled(boolean byPeer);
}
