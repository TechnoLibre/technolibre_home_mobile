package ca.erplibre.home.call;

/**
 * Which connection of CallConnectionService is the live one, apart from
 * Android: one at a time, each named by its call id. C is the connection's
 * type (CallConnection in the app). Thread-safe.
 *
 * {@link #made} decides what becomes of a connection Telecom just made: a
 * connection whose call the app no longer holds is ended at once and never
 * becomes current; otherwise it replaces the current one, which the caller
 * ends LOCAL. An answer asked before the connection exists
 * ({@link #answerWhenCreated}) is handed to the first connection made for
 * its call, once.
 */
final class CallConnections<C> {

    /** What the service does with a connection it just made. */
    static final class Made<C> {
        /** The app no longer holds the call: the connection is ended at once. */
        final boolean ended;
        /** The connection it replaced, to end LOCAL; null for none. */
        final C previous;
        /** Whether an answer waited for the connection: it is answered once Telecom has added it. */
        final boolean answer;

        Made(boolean ended, C previous, boolean answer) {
            this.ended = ended;
            this.previous = previous;
            this.answer = answer;
        }
    }

    private C current;
    private String currentId;
    /** The call whose connection is answered as soon as it exists; null for none. */
    private String answerOnCreate;

    /** Answers callId's connection once it is made. */
    synchronized void answerWhenCreated(String callId) {
        answerOnCreate = callId;
    }

    /** Drops the answer asked for callId while it still waits for its connection. */
    synchronized void dropAnswer(String callId) {
        if (callId != null && callId.equals(answerOnCreate)) answerOnCreate = null;
    }

    /**
     * The connection c, just made for callId, while held is the call the
     * app holds (CallRegistry): ended when callId is null or not held, and
     * then nothing changes; else c becomes current, and the waiting answer
     * of callId is handed to it.
     */
    synchronized Made<C> made(String callId, String held, C c) {
        if (callId == null || !callId.equals(held)) return new Made<>(true, null, false);
        C previous = current;
        current = c;
        currentId = callId;
        boolean answer = callId.equals(answerOnCreate);
        if (answer) answerOnCreate = null;
        return new Made<>(false, previous, answer);
    }

    /** Forgets c, the connection of callId, when it is current, and the answer waiting for callId. */
    synchronized void forget(C c, String callId) {
        if (current == c) {
            current = null;
            currentId = null;
        }
        dropAnswer(callId);
    }

    /** The current connection, or null. */
    synchronized C current() {
        return current;
    }

    /** The current connection when it is callId's, else null. */
    synchronized C of(String callId) {
        return callId != null && callId.equals(currentId) ? current : null;
    }
}
