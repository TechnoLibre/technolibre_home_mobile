package ca.erplibre.home.nfctransfer;

/**
 * The card side of one APDU: SELECT of the ERPLibre AID is answered with
 * the sender's SELECT data (ARMED off when no sender is armed), an EXCHANGE
 * with the sender's answer to its frame (ERROR NOT_ARMED when none), and an
 * APDU that cannot be read with its status word alone. Bounded work: at
 * most one segment read and one AES-GCM seal, no wait.
 */
public final class ApduRouter {

    private ApduRouter() {}

    /** The response APDU, data ‖ SW, for apdu; sender may be null. */
    public static byte[] handle(byte[] apdu, TransferSender sender) {
        Apdu.Command c = Apdu.parse(apdu);
        if (c.select) {
            byte[] data = sender == null ? Frames.selectResponse(false) : sender.selectResponse();
            return Apdu.respond(data, TransferProtocol.SW_OK);
        }
        if (!c.exchange) return Apdu.respond(null, c.sw);
        byte[] answer = sender == null
            ? new Frames.Error(TransferProtocol.E_NOT_ARMED).encode()
            : sender.onFrame(c.data);
        return Apdu.respond(answer, TransferProtocol.SW_OK);
    }
}
