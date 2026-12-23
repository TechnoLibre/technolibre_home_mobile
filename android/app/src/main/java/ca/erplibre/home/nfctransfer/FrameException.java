package ca.erplibre.home.nfctransfer;

/**
 * A frame that cannot be read: its code is the TransferProtocol E_* error the
 * peer is answered with (E_BAD_FRAME for a layout or bound fault, E_VERSION
 * for a version outside the supported range).
 */
public final class FrameException extends Exception {

    private static final long serialVersionUID = 1L;

    public final int code;

    public FrameException(int code, String message) {
        super(message);
        this.code = code;
    }

    static FrameException bad(String message) {
        return new FrameException(TransferProtocol.E_BAD_FRAME, message);
    }
}
