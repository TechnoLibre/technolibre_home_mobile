package ca.erplibre.home.nfctransfer;

import java.util.Collections;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;

/**
 * The receiver that reader mode hands each contact to: the plugin sets it
 * when the receive screen starts, the reader callback reads it. At most one
 * receiver exists per process.
 */
public final class ReceiveSlot {

    private static final AtomicReference<ReceiveSession> SLOT = new AtomicReference<>();

    private ReceiveSlot() {}

    /** The receiver, or null. */
    public static ReceiveSession get() {
        return SLOT.get();
    }

    public static void set(ReceiveSession session) {
        SLOT.set(session);
    }

    public static void clear() {
        SLOT.set(null);
    }

    /**
     * The ids (hex) of the sessions whose files must survive a sweep of the
     * work directory: the current session of the receiver, live or ended
     * with its last frame still to deliver.
     */
    public static Set<String> liveIds() {
        ReceiveSession r = SLOT.get();
        String id = r == null ? null : r.sessionIdHex();
        return id == null ? Collections.emptySet() : Collections.singleton(id);
    }
}
