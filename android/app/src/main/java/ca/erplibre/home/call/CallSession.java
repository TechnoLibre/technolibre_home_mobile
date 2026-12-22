package ca.erplibre.home.call;

import ca.erplibre.home.chatpush.NativeSession;

import java.security.SecureRandom;
import java.util.Locale;

/**
 * What native code keeps in memory about the one call of the app: its id,
 * account and channel, the name and texts its notifications show, its
 * direction, and the account session the page handed over for a native
 * leave_call (CallForegroundService.onTaskRemoved). Never written to disk,
 * never logged: toString() names the call only. hold() replaces the
 * previous call; drop() forgets it, only for the call that holds it.
 *
 * The call's Telecom address carries {@link #token}, random digits made for
 * the call, never the call id: Telecom hands a self-managed call's address
 * to other InCallServices (a Bluetooth car kit, a watch), and the call id
 * holds the account's server URL, login and database.
 */
public final class CallSession {

    private static CallSession current;

    public final String callId;
    /** The account of the call: callId up to its last "/". */
    public final String configId;
    /** The channel of the call: callId after its last "/", -1 when not a number. */
    public final long channelId;
    public final String name;
    public final CallLabels labels;
    public final boolean incoming;
    /** An invitation shown without ringing (a muted conversation, quiet hours). */
    public final boolean silent;
    /** 32 random hex digits naming the call outside the app, its Telecom address included. */
    public final String token;
    private final NativeSession session;

    private CallSession(String callId, String name, CallLabels labels, boolean incoming, boolean silent,
            NativeSession session) {
        this.callId = callId;
        this.configId = configOf(callId);
        this.channelId = channelOf(callId);
        this.name = name == null ? "" : name;
        this.labels = labels == null ? CallLabels.from(null) : labels;
        this.incoming = incoming;
        this.silent = silent;
        this.token = newToken();
        this.session = session;
    }

    private static final SecureRandom RANDOM = new SecureRandom();

    private static String newToken() {
        byte[] b = new byte[16];
        RANDOM.nextBytes(b);
        StringBuilder sb = new StringBuilder();
        for (byte x : b) sb.append(String.format(Locale.ROOT, "%02x", x & 0xff));
        return sb.toString();
    }

    /**
     * Holds callId as the app's call. The session is kept only when odooUrl,
     * database and sessionId are all given.
     */
    public static synchronized void hold(String callId, String name, CallLabels labels, boolean incoming,
            boolean silent, String odooUrl, String database, String sessionId) {
        NativeSession s = odooUrl == null || database == null || sessionId == null
            ? null
            : NativeSession.forCall(configOf(callId), odooUrl, database, sessionId);
        current = new CallSession(callId, name, labels, incoming, silent, s);
    }

    /** The call held now, or null. */
    public static synchronized CallSession current() {
        return current;
    }

    /** The id of the call held now, or null. */
    public static synchronized String currentId() {
        return current == null ? null : current.callId;
    }

    /** The session of the call held now, or null when there is no call or it came without one. */
    public static synchronized NativeSession live() {
        return current == null ? null : current.session;
    }

    /** The id of the call held now when token is its token, else null. */
    public static synchronized String callIdOfToken(String token) {
        return current != null && current.token.equals(token) ? current.callId : null;
    }

    /** Forgets the call, session included, when callId is the one held; another id changes nothing. */
    public static synchronized void drop(String callId) {
        if (current != null && current.callId.equals(callId)) current = null;
    }

    /** The account part of a call id, or null. */
    public static String configOf(String callId) {
        if (callId == null) return null;
        int at = callId.lastIndexOf('/');
        return at < 0 ? callId : callId.substring(0, at);
    }

    /** The channel part of a call id, -1 when it has none or it is not a number. */
    public static long channelOf(String callId) {
        if (callId == null) return -1;
        int at = callId.lastIndexOf('/');
        if (at < 0) return -1;
        try {
            return Long.parseLong(callId.substring(at + 1));
        } catch (NumberFormatException e) {
            return -1;
        }
    }

    @Override
    public String toString() {
        return "CallSession{" + channelId + "}";
    }
}
