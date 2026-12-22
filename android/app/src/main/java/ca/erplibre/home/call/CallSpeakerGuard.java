package ca.erplibre.home.call;

/**
 * Keeps AudioManager's speakerphone flag in line with the route Telecom
 * reports for the live call, and asks Telecom again for the route the user
 * chose when it lands on SPEAKER (see {@link CallSpeakerPolicy}). Plain
 * JVM: every Android call goes through {@link Host}, which runs the
 * guard's tasks on the main looper, like the Connection callbacks.
 *
 * One guard per connection, numbered by its id. A guard acts only while its
 * connection is the live call ({@link Host#isLive()}): the speakerphone
 * broadcast reaches every registered receiver, and a guard left registered
 * past its call would judge each broadcast against the route of a call that
 * is over, and set the flag for it. At its next event, a guard whose
 * connection is no longer live logs guard_stale and stops itself.
 *
 * The flag is checked {@link #SETTLE_MS} after the last route Telecom
 * reports or the last speakerphone broadcast ({@link Host#listen}, API 29+;
 * below, the check after the route is the only one): Telecom answers the
 * WebView's speakerphone request by moving to SPEAKER, and a check before
 * that answer would undo a change Telecom is about to report. A new
 * schedule replaces the pending check, and a route change voids the
 * pending check and readback. After a correction the flag is read back at
 * once and, when it still differs, again {@link #READBACK_SETTLE_MS}
 * later, since AudioService applies the request through its device broker
 * and not within the call. From Android 12 on, Telecom and the WebView
 * select the device with setCommunicationDevice: the flag is only logged,
 * never set, during the call and after it.
 *
 * Log lines, through {@link Host#log}:
 * {"kind":"speakerphone","guard":n,"on":bool,"route":type,"by":"telecom|corrected|ineffective|limit|cleared"}
 * — telecom: the flag already matches the route; corrected: the app set it
 * and the value read back, at once or once settled, matches the route;
 * ineffective: the value read back once settled still differs; limit: it
 * is wrong and stays so (corrections spent, or Android 12+); cleared: the
 * app requested it off after the call, logged at the first request only.
 * "route" is the route the line was judged on, "on" the value read, never
 * the value requested. A correction whose route Telecom left before the
 * readback logs no line: the new route's check does.
 * {"kind":"guard_stale","guard":n} when a guard stops itself.
 * {"kind":"route_restore","guard":n,"wanted":type,"from":type,"attempt":n}
 * and {"kind":"route_restore","guard":n,"wanted":type,"dropped":true}.
 */
public final class CallSpeakerGuard {

    /** The guard's connection and the platform, as the guard sees them. */
    public interface Host {
        /**
         * Whether the connection is still the live call: the service's
         * current connection, not disconnected. Called with the guard's
         * lock held: must not take the connection's lock.
         */
        boolean isLive();

        /**
         * The route of the latest CallAudioState Telecom delivered to the
         * connection, or NO_ROUTE before the first. Called with the
         * guard's lock held: must not take the connection's lock.
         */
        int telecomRoute();

        /** Asks Telecom again for the route the user chose. */
        void restoreRoute();

        /** AudioManager.isSpeakerphoneOn(). */
        boolean speakerphoneOn();

        /** AudioManager.setSpeakerphoneOn(on). */
        void setSpeakerphoneOn(boolean on);

        /** Whether any call of the app is live now, this guard's or another. */
        boolean anyCallLive();

        /** Calls onSpeakerphoneChanged at each speakerphone broadcast (API 29+; below, never). */
        void listen(Runnable onSpeakerphoneChanged);

        /** Stops what {@link #listen} started; harmless when nothing listens. */
        void unlisten();

        /** Runs r on the main looper delayMs from now; the token cancels it. */
        Object post(Runnable r, long delayMs);

        void cancel(Object token);

        /** Wall-clock time in milliseconds. */
        long now();

        void log(String line);
    }

    /** The prefix of every log line, ahead of its JSON object. */
    public static final String LINE_PREFIX = "[call] ";
    static final long SETTLE_MS = 400;
    /** Delay before the flag is read again after a correction that did not show at once. */
    static final long READBACK_SETTLE_MS = 300;
    /** Delays after the call ends at which the speakerphone is requested off. */
    private static final long[] CLEAR_DELAYS_MS = {0, 2000, 5000};

    private final Host host;
    private final int id;
    private final boolean corrects;
    private final CallSpeakerPolicy policy = new CallSpeakerPolicy();
    /** The token of the check posted last; its ticket voids it anyway. */
    private Object pendingCheck;
    /** The token of the settled readback posted last; a route change voids its ticket. */
    private Object pendingReadback;
    private boolean started = false;
    private boolean stopped = false;

    /** A guard numbered id in its lines; it corrects the flag only when sdk is below 31. */
    public CallSpeakerGuard(Host host, int id, int sdk) {
        this.host = host;
        this.id = id;
        this.corrects = sdk < 31;
    }

    /** Starts listening to the speakerphone broadcast; once per guard. */
    public synchronized void start() {
        if (started || stopped) return;
        started = true;
        host.listen(this::scheduleCheck);
    }

    /** The user asked for this CallAudioState route. */
    public synchronized void requested(int route) {
        policy.requested(route);
    }

    /**
     * Telecom reports a new audio state: asks the wanted route again when
     * Telecom left it for SPEAKER, and checks the flag once the routes
     * settle.
     */
    public synchronized void onAudioState(int route, int supportedMask) {
        if (!acts()) return;
        int wanted = policy.wanted();
        switch (policy.onRoute(route, supportedMask, host.now())) {
            case REQUEST:
                host.log(LINE_PREFIX + "{\"kind\":\"route_restore\",\"guard\":" + id + ",\"wanted\":\""
                    + typeOfRoute(wanted) + "\",\"from\":\"" + typeOfRoute(route) + "\",\"attempt\":"
                    + policy.restoreAttempts() + ",\"t\":" + host.now() + "}");
                host.restoreRoute();
                break;
            case DROP:
                host.log(LINE_PREFIX + "{\"kind\":\"route_restore\",\"guard\":" + id + ",\"wanted\":\""
                    + typeOfRoute(wanted) + "\",\"dropped\":true,\"t\":" + host.now() + "}");
                break;
            default:
                break;
        }
        scheduleCheck();
    }

    /**
     * Whether the guard still acts: not stopped, and its connection is the
     * live call. A guard whose connection is no longer live logs
     * guard_stale and stops itself.
     */
    private boolean acts() {
        if (stopped) return false;
        if (host.isLive()) return true;
        host.log(staleLine(id, host.now()));
        stop();
        return false;
    }

    /** Runs {@link #checkSpeakerphone} {@link #SETTLE_MS} from now, replacing a pending check. */
    private synchronized void scheduleCheck() {
        if (!acts()) return;
        if (pendingCheck != null) host.cancel(pendingCheck);
        int ticket = policy.scheduleCheck();
        pendingCheck = host.post(() -> checkSpeakerphone(ticket), SETTLE_MS);
    }

    /**
     * One debounced check: dropped when its ticket is void or the
     * connection's route is not the one recorded; otherwise corrects or
     * logs the flag against that route.
     */
    private synchronized void checkSpeakerphone(int ticket) {
        if (!acts()) return;
        int route = host.telecomRoute();
        if (!policy.checkStands(ticket, route)) return;
        boolean on = host.speakerphoneOn();
        CallSpeakerPolicy.Speaker decision;
        if (corrects) decision = policy.check(on, host.now());
        else if (on == CallSpeakerPolicy.wantedSpeakerphone(route)) decision = CallSpeakerPolicy.Speaker.MATCH;
        else decision = CallSpeakerPolicy.Speaker.LIMIT;
        if (decision == CallSpeakerPolicy.Speaker.CORRECT) {
            host.setSpeakerphoneOn(CallSpeakerPolicy.wantedSpeakerphone(route));
            readBack(policy.correctionTicket(), false);
            return;
        }
        logSpeakerphone(on, route, decision == CallSpeakerPolicy.Speaker.LIMIT ? "limit" : "telecom");
    }

    /**
     * Reads the flag and Telecom's route after a correction: logs
     * "corrected" or "ineffective" for that route, posts the settled read
     * when the first one still differs, and logs nothing once Telecom has
     * reported another route.
     */
    private synchronized void readBack(int ticket, boolean settled) {
        if (!acts()) return;
        int route = host.telecomRoute();
        boolean on = host.speakerphoneOn();
        switch (policy.readBack(ticket, route, on, settled)) {
            case CORRECTED:
                logSpeakerphone(on, route, "corrected");
                break;
            case INEFFECTIVE:
                logSpeakerphone(on, route, "ineffective");
                break;
            case SETTLE:
                if (pendingReadback != null) host.cancel(pendingReadback);
                pendingReadback = host.post(() -> readBack(ticket, true), READBACK_SETTLE_MS);
                break;
            default:
                break;
        }
    }

    private void logSpeakerphone(boolean on, int route, String by) {
        host.log(speakerphoneLine(id, on, typeOfRoute(route), by, host.now()));
    }

    /** The speakerphone line of guard {@code guard} (see the class comment), {@code t} in epoch ms. */
    static String speakerphoneLine(int guard, boolean on, String route, String by, long t) {
        return LINE_PREFIX + "{\"kind\":\"speakerphone\",\"guard\":" + guard + ",\"on\":" + on + ",\"route\":\""
            + route + "\",\"by\":\"" + by + "\",\"t\":" + t + "}";
    }

    /** The line of guard {@code guard} stopping itself, its connection no longer live. */
    static String staleLine(int guard, long t) {
        return LINE_PREFIX + "{\"kind\":\"guard_stale\",\"guard\":" + guard + ",\"t\":" + t + "}";
    }

    /** The name of a CallAudioState route in the log lines. */
    static String typeOfRoute(int route) {
        switch (route) {
            case CallSpeakerPolicy.ROUTE_EARPIECE: return "earpiece";
            case CallSpeakerPolicy.ROUTE_BLUETOOTH: return "bluetooth";
            case CallSpeakerPolicy.ROUTE_WIRED_HEADSET: return "wired";
            case CallSpeakerPolicy.ROUTE_SPEAKER: return "speaker";
            case CallSpeakerPolicy.NO_ROUTE: return "none";
            default: return "other";
        }
    }

    /**
     * The call ended, or the guard's connection is no longer live: stops
     * listening, drops the pending check and readback and, below Android
     * 12, requests the speakerphone off now and at {@link #CLEAR_DELAYS_MS}
     * while no call is live (see {@link CallSpeakerPolicy#afterCall}). The
     * WebView restores the flag it saved when its microphone stream closes,
     * after the call; without this, the app's stored request "on" makes the
     * next call start on the loudspeaker whatever Telecom routes.
     * Idempotent.
     */
    public synchronized void stop() {
        if (stopped) return;
        stopped = true;
        if (pendingCheck != null) host.cancel(pendingCheck);
        if (pendingReadback != null) host.cancel(pendingReadback);
        pendingCheck = null;
        pendingReadback = null;
        host.unlisten();
        if (!corrects) return;
        for (long delay : CLEAR_DELAYS_MS) host.post(this::clearAfterCall, delay);
    }

    /** One request after the call: the speakerphone off, unless a call is live. */
    private synchronized void clearAfterCall() {
        CallSpeakerPolicy.Clear decision = policy.afterCall(host.anyCallLive());
        if (decision == CallSpeakerPolicy.Clear.SKIP) return;
        host.setSpeakerphoneOn(false);
        if (decision != CallSpeakerPolicy.Clear.SEND_LOGGED) return;
        host.log(speakerphoneLine(id, false, "none", "cleared", host.now()));
    }
}
