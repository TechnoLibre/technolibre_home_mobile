package ca.erplibre.home.nfctransfer;

/**
 * What the sender reports to its screen. Called on the thread that drives
 * the sender (the HCE thread, the plugin's scheduler or a plugin call),
 * while the sender's lock is held: an implementation only hands the event
 * on and never waits.
 *
 * waiting reasons: link_lost (the phones parted during a session),
 * peer_deciding (the receiver's user reads the offer or the code),
 * own_code (the receiver accepted and this phone's user must confirm the
 * code), wifi_starting, other_receiver (a second phone was answered BUSY),
 * arm_expired (ARM_TIMEOUT_MS since the user armed: new sessions are
 * refused), too_many_attempts (too many handshakes not accepted, or with
 * device verification not confirmed: new sessions are refused).
 * After the last two, a live session goes on until it ends; only a new
 * arming lets another phone in.
 * link tells the link that carries the segments: « wifi » once a Wi-Fi
 * Direct pump is connected, « nfc » with fallback true when NFC takes over
 * from Wi-Fi Direct.
 * nfcBecause tells, once per session, why a file the receiver would carry
 * over Wi-Fi Direct goes over NFC: a WifiReason name the receiver's ACCEPT
 * gave.
 * failed reasons are the TypeScript TransferFailure strings.
 */
public interface SenderListener {

    void connected(String sessionId, String peerName, String code, boolean resumed);

    void waiting(String reason);

    void progress(long done, long total, String link);

    void link(String link, boolean fallback);

    void nfcBecause(String reason);

    void refused();

    void done();

    void cancelled(boolean byPeer);

    /**
     * A new receiver's HELLO_R ended the live session, which was not
     * accepted or had sent no frame for TAKEOVER_AFTER_MS: the session is
     * gone without either user cancelling it. A listener that does not
     * tell it apart hears cancelled(false).
     */
    default void takenOver() {
        cancelled(false);
    }

    void failed(String reason);
}
