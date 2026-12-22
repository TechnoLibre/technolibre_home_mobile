package ca.erplibre.home.call;

/**
 * The state of CallForegroundService, apart from Android: the call the
 * service is wanted for, the call it is in the foreground for and with
 * which types, the starts that still owe their startForeground, and the
 * native leave_call on its way. Thread-safe: every method holds the slot's
 * lock.
 *
 * It upholds one rule: stopService is allowed only while no start owes its
 * startForeground and no native leave_call is on its way. Stopping a
 * service that still owes startForeground crashes the app; the pending
 * onStartCommand stops it instead ({@link #served}).
 */
final class CallServiceSlot {

    /** What onStartCommand does once its start is served. */
    enum After {
        /** The service stays in the foreground for its call. */
        KEEP,
        /** A native leave_call is on its way: the service stays until it answers. */
        WAIT_FOR_LEAVE,
        /** The service leaves the foreground and stops itself. */
        STOP,
    }

    /** Puts the service in the foreground, with the microphone type when mic; false when Android refuses. */
    interface Foreground {
        boolean enter(boolean mic);
    }

    private String wanted;
    private String serving;
    private boolean servingMic;
    private boolean micLive;
    private boolean muted;
    private int pending;
    private boolean leaving;

    /**
     * Wants the service for callId, with the microphone type when mic. True
     * when the service must be started (its call or its types change), and
     * then the start is counted as owed; false when posting the
     * notification again is enough.
     */
    synchronized boolean want(String callId, boolean mic) {
        micLive = mic;
        wanted = callId;
        if (callId.equals(serving) && servingMic == mic) return false;
        pending++;
        return true;
    }

    /** startForegroundService threw: the start counted by want is not owed. */
    synchronized void startRefused() {
        pending--;
    }

    /** Whether the service is wanted for callId. */
    synchronized boolean wants(String callId) {
        return callId != null && callId.equals(wanted);
    }

    synchronized boolean muted() {
        return muted;
    }

    synchronized void setMuted(boolean value) {
        muted = value;
    }

    /** Runs r while the service is in the foreground for callId; nothing otherwise. */
    synchronized void whileServing(String callId, Runnable r) {
        if (serving != null && serving.equals(callId)) r.run();
    }

    /**
     * Puts the service in the foreground for callId with the types of
     * micLive. A service already in the foreground for callId keeps the
     * types it holds when Android refuses the new ones; one that is not
     * falls back to phoneCall alone. False when it is not in the foreground
     * for callId after all.
     */
    synchronized boolean enter(String callId, Foreground f) {
        boolean mic = micLive;
        boolean held = callId.equals(serving);
        if (f.enter(mic)) {
            serving = callId;
            servingMic = mic;
            return true;
        }
        if (held) return true;
        if (mic && f.enter(false)) {
            serving = callId;
            servingMic = false;
            return true;
        }
        return false;
    }

    /**
     * onStartCommand served the start for callId; inForeground says whether
     * it is in the foreground for that call. The service is kept only when
     * the call is still the one wanted.
     */
    synchronized After served(String callId, boolean inForeground) {
        pending--;
        if (inForeground && callId != null && callId.equals(wanted)) return After.KEEP;
        serving = null;
        return leaving ? After.WAIT_FOR_LEAVE : After.STOP;
    }

    /** No call is wanted any more; true when stopService may run now. */
    synchronized boolean stop() {
        wanted = null;
        muted = false;
        micLive = false;
        serving = null;
        return mayStop();
    }

    /** A native leave_call starts: the service outlives the call's end until it answers. */
    synchronized void leaveStarted() {
        leaving = true;
    }

    /** The native leave_call answered or failed; true when stopService may run now. */
    synchronized boolean leaveDone() {
        leaving = false;
        return mayStop();
    }

    /** The service was destroyed: it is in the foreground for no call. */
    synchronized void destroyed() {
        serving = null;
    }

    private boolean mayStop() {
        return !leaving && pending == 0;
    }
}
