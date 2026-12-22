package ca.erplibre.home.call;

/**
 * The one call the app holds at a time, across all accounts, by call id
 * ("<configId>/<channelId>"). begin claims a free slot, end frees it only
 * for the call that holds it. Thread-safe; get() is the process-wide
 * instance.
 */
public final class CallRegistry {

    private static final CallRegistry INSTANCE = new CallRegistry();

    private String current;

    CallRegistry() {}

    public static CallRegistry get() {
        return INSTANCE;
    }

    /**
     * True when the slot was free: callId now holds it. False when the slot
     * is taken, by callId itself included (current() tells which), or the
     * id is null; the slot is then left as it is.
     */
    public synchronized boolean begin(String callId) {
        if (callId == null || current != null) return false;
        current = callId;
        return true;
    }

    /** Frees the slot if callId holds it; another id changes nothing. */
    public synchronized void end(String callId) {
        if (callId != null && callId.equals(current)) current = null;
    }

    /** The call id holding the slot, or null. */
    public synchronized String current() {
        return current;
    }
}
