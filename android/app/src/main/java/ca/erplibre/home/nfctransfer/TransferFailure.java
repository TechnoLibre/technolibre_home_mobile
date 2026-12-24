package ca.erplibre.home.nfctransfer;

/**
 * A radio step of the transfer that did not happen (a Wi-Fi Direct group
 * not formed, a join that timed out, a build without the radio code).
 * reason is a TransferFailure string of the TypeScript side: wifi_failed,
 * wifi_denied (Android refused the permission the step needs) or removed.
 */
public final class TransferFailure extends Exception {

    private static final long serialVersionUID = 1L;

    public final String reason;

    public TransferFailure(String reason) {
        super(reason, null, false, false);
        this.reason = reason;
    }

    public TransferFailure(String reason, Throwable cause) {
        super(reason, cause, false, false);
        this.reason = reason;
    }
}
