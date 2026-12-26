package ca.erplibre.home.nfctransfer;

/**
 * The keys of one transfer session, derived by TransferCrypto.derive on both
 * phones from the same handshake: s2r seals every sender → receiver frame,
 * r2s every receiver → sender frame, and code is the 4-digit verification
 * code (« 0000 » to « 9999 ») both screens show.
 */
public final class SessionKeys {

    public final byte[] s2r;
    public final byte[] r2s;
    public final String code;

    SessionKeys(byte[] s2r, byte[] r2s, String code) {
        this.s2r = s2r;
        this.r2s = r2s;
        this.code = code;
    }
}
