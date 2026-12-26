package ca.erplibre.home.nfctransfer;

import android.nfc.cardemulation.HostApduService;
import android.os.Bundle;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;

/**
 * The card a receiving phone reads: the NFC service routes every APDU of
 * the ERPLibre AID here, and ApduRouter answers it with the sender the
 * plugin armed in OutgoingSlot (SELECT says ARMED off when none). The
 * service is always enabled; with nothing armed it only says « ERPLibre,
 * not sending ». A -PnoNfcTransfer build leaves it out
 * (src/nonfctransfer/AndroidManifest.xml removes its entry).
 *
 * processCommandApdu runs on the main thread, which the WebView and the
 * bridge share: it hands the APDU to the single apdu thread and returns
 * null, and that thread routes it and calls sendResponseApdu, which any
 * thread may call. The field's loss goes through the same thread, so it
 * reaches the sender after the last APDU of the contact.
 */
public final class TransferHceService extends HostApduService {

    private final ExecutorService apdu =
        Executors.newSingleThreadExecutor(r -> new Thread(r, "apdu"));

    @Override
    public byte[] processCommandApdu(byte[] command, Bundle extras) {
        try {
            apdu.execute(() -> answer(command));
        } catch (RejectedExecutionException e) {
            // The service is being destroyed: the reader's transceive times out.
        }
        return null;
    }

    /**
     * Routes one APDU on the apdu thread and sends its response. A failure
     * of the route still answers, with « no precise diagnosis », so the
     * reader gets a status word instead of a timeout.
     */
    private void answer(byte[] command) {
        byte[] response;
        try {
            response = ApduRouter.handle(command, OutgoingSlot.get());
        } catch (RuntimeException e) {
            response = Apdu.respond(null, TransferProtocol.SW_UNKNOWN);
        }
        sendResponseApdu(response);
    }

    /** Link loss and deselection alike end the contact; a live session waits for the next one. */
    @Override
    public void onDeactivated(int reason) {
        try {
            apdu.execute(() -> {
                TransferSender sender = OutgoingSlot.get();
                if (sender != null) sender.linkLost();
            });
        } catch (RejectedExecutionException e) {
            // The service is being destroyed: no contact is left to end.
        }
    }

    @Override
    public void onDestroy() {
        apdu.shutdown();
        super.onDestroy();
    }
}
