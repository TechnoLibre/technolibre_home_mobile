package ca.erplibre.home.nfctransfer;

import java.util.concurrent.atomic.AtomicReference;

/**
 * The sender the card emulation service answers with: the plugin sets it
 * when a file is armed, the service reads it for every APDU. At most one
 * sender exists per process.
 */
public final class OutgoingSlot {

    private static final AtomicReference<TransferSender> SLOT = new AtomicReference<>();

    private OutgoingSlot() {}

    /** The armed sender, or null. */
    public static TransferSender get() {
        return SLOT.get();
    }

    public static void set(TransferSender sender) {
        SLOT.set(sender);
    }

    public static void clear() {
        SLOT.set(null);
    }
}
