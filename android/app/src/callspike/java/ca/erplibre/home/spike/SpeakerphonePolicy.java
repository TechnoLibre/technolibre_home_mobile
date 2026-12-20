package ca.erplibre.home.spike;

import java.util.ArrayDeque;

/**
 * Call probe (phase 0): decides when the app re-asserts AudioManager's
 * speakerphone flag against Telecom's route, and when it asks Telecom
 * again for the route the page chose. Pure logic, no Android call: routes
 * are CallAudioState.ROUTE_* values and times are milliseconds.
 *
 * Below Android 12, AudioService keeps one speakerphone request per
 * client, keyed by the binder of each AudioManager instance, and during a
 * call applies the newest request of the process that owns the audio
 * mode. The app's process owns it as soon as the WebView opens a
 * microphone, and the WebView then requests speakerphone on, so Telecom's
 * own request is outvoted: the hardware stays on the loudspeaker while
 * Telecom reports EARPIECE. A request the app sends afterwards is the
 * mode owner's newest and applies, through whichever AudioManager
 * instance; a later request of the WebView takes over again.
 *
 * Two bounded corrections, so that the app never fights forever:
 * <ul>
 *   <li>speakerphone: the flag must equal (route == SPEAKER); at most
 *       {@link #MAX_CORRECTIONS} corrections between two route changes
 *       Telecom reports, and at most {@link #MAX_CORRECTIONS_IN_WINDOW} in
 *       {@link #CORRECTION_WINDOW_MS} whatever the routes, so that Telecom
 *       answering each correction with a new route cannot reset the count
 *       forever;</li>
 *   <li>route: when Telecom leaves the route the page asked for and lands
 *       on SPEAKER (the WebView's speakerphone request reaches Telecom
 *       through the speakerphone broadcast), the wanted route is asked
 *       again while it is still supported, at most {@link #MAX_RESTORES}
 *       times in {@link #RESTORE_WINDOW_MS}; past that the wanted route is
 *       dropped and Telecom's route stands.</li>
 * </ul>
 *
 * Checks are debounced. A check takes a ticket from
 * {@link #scheduleCheck()}; a later schedule or a route change voids it,
 * and {@link #checkStands} also refuses it when the route the connection's
 * latest CallAudioState carries is not the one {@link #onRoute} recorded.
 * A correction takes a ticket from {@link #correctionTicket()} that only a
 * route change voids, so that the speakerphone broadcast the correction
 * itself sends does not cancel its readback: a value read back right after
 * the request is judged again once settled before it is called
 * ineffective (see {@link #readBack}). The tickets order the checks of one
 * policy, which serves one connection; a guard whose connection is no
 * longer the live call stops itself (see {@link SpikeAudioGuard}).
 */
final class SpeakerphonePolicy {

    // The values of CallAudioState.ROUTE_*, copied so that the class runs
    // on a plain JVM.
    static final int ROUTE_EARPIECE = 0x1;
    static final int ROUTE_BLUETOOTH = 0x2;
    static final int ROUTE_WIRED_HEADSET = 0x4;
    static final int ROUTE_SPEAKER = 0x8;
    static final int NO_ROUTE = 0;

    static final int MAX_CORRECTIONS = 3;
    static final int MAX_CORRECTIONS_IN_WINDOW = 6;
    static final long CORRECTION_WINDOW_MS = 10000;
    static final int MAX_RESTORES = 3;
    static final long RESTORE_WINDOW_MS = 5000;

    /** What to do with the speakerphone flag for the current route. */
    enum Speaker {
        /** The flag already matches the route. */
        MATCH,
        /** Set the flag to {@link #wantedSpeakerphone(int)}. */
        CORRECT,
        /** The flag is wrong but the corrections of this route are spent. */
        LIMIT
    }

    /** What to do with Telecom's new route. */
    enum Restore {
        NONE,
        /** Ask Telecom for {@link #wanted()} again. */
        REQUEST,
        /** The restores are spent: the wanted route is dropped. */
        GIVE_UP
    }

    /** What the guard does with the speakerphone flag read back after a correction. */
    enum Readback {
        /** The flag matches the corrected route. */
        CORRECTED,
        /** It still differs right after the request: read it again once settled. */
        SETTLE,
        /** It still differs once settled. */
        INEFFECTIVE,
        /** Telecom reported another route since the correction: that route's own check decides. */
        SUPERSEDED
    }

    /** What one check after the call does with the app's speakerphone request. */
    enum Clear {
        /** Another call is live: its own guard decides. */
        SKIP,
        /** Request "off" and log it: the first request after the call. */
        SEND_LOGGED,
        /** Request "off" again, without a log line. */
        SEND
    }

    private int route = NO_ROUTE;
    private boolean clearLogged = false;
    private int corrections = 0;
    private int wanted = NO_ROUTE;
    /** Bumped by every scheduled check and every route change: a check runs only with the latest. */
    private int checkGeneration = 0;
    /** Bumped by every route change: voids the readbacks of the corrections sent before. */
    private int routeGeneration = 0;
    private final ArrayDeque<Long> restores = new ArrayDeque<>();
    private final ArrayDeque<Long> recentCorrections = new ArrayDeque<>();

    static boolean wantedSpeakerphone(int route) {
        return route == ROUTE_SPEAKER;
    }

    /** Ticket of a check about to be scheduled: every check scheduled before it no longer runs. */
    int scheduleCheck() {
        return ++checkGeneration;
    }

    /**
     * Whether a check scheduled with this ticket still runs: no check was
     * scheduled and no route change recorded since, and currentRoute, the
     * route of Telecom's latest CallAudioState read when the check runs, is
     * the route {@link #onRoute} recorded and not NO_ROUTE.
     */
    boolean checkStands(int ticket, int currentRoute) {
        return ticket == checkGeneration && currentRoute != NO_ROUTE && currentRoute == route;
    }

    /** Ticket of the correction just sent for the current route; a route change voids it. */
    int correctionTicket() {
        return routeGeneration;
    }

    /**
     * Judges the flag read back after a correction: on, the value
     * isSpeakerphoneOn() reads; currentRoute, the route of Telecom's latest
     * CallAudioState at the same moment; settled, false for the read made
     * right after the request and true for the one made once AudioService
     * has applied it. A line never reports the requested value as the
     * effective one, and never judges a route Telecom has left.
     */
    Readback readBack(int ticket, int currentRoute, boolean on, boolean settled) {
        if (ticket != routeGeneration || currentRoute != route) return Readback.SUPERSEDED;
        if (on == wantedSpeakerphone(route)) return Readback.CORRECTED;
        return settled ? Readback.INEFFECTIVE : Readback.SETTLE;
    }

    /** The route the page last asked for, or NO_ROUTE. */
    int wanted() {
        return wanted;
    }

    /** Records the page's choice: a new choice gets a fresh restore budget. */
    void requested(int wantedRoute) {
        wanted = wantedRoute;
        restores.clear();
    }

    /**
     * Records the route Telecom reports and decides whether to ask for the
     * wanted route again. A route different from the previous one resets
     * the speakerphone corrections and voids the pending check and
     * readback tickets.
     */
    Restore onRoute(int newRoute, int supportedMask, long now) {
        if (newRoute != route) {
            route = newRoute;
            corrections = 0;
            checkGeneration++;
            routeGeneration++;
        }
        if (wanted == NO_ROUTE || newRoute == wanted || newRoute != ROUTE_SPEAKER
            || (supportedMask & wanted) == 0) {
            return Restore.NONE;
        }
        forget(restores, now, RESTORE_WINDOW_MS);
        if (restores.size() >= MAX_RESTORES) {
            wanted = NO_ROUTE;
            restores.clear();
            return Restore.GIVE_UP;
        }
        restores.addLast(now);
        return Restore.REQUEST;
    }

    /** Number of restores counted in the current window, the one just granted included. */
    int restoreAttempts() {
        return restores.size();
    }

    /** Decides on the speakerphone flag for the last route {@link #onRoute} recorded. */
    Speaker check(boolean speakerphoneOn, long now) {
        if (route == NO_ROUTE || speakerphoneOn == wantedSpeakerphone(route)) return Speaker.MATCH;
        forget(recentCorrections, now, CORRECTION_WINDOW_MS);
        if (corrections >= MAX_CORRECTIONS || recentCorrections.size() >= MAX_CORRECTIONS_IN_WINDOW) {
            return Speaker.LIMIT;
        }
        corrections++;
        recentCorrections.addLast(now);
        return Speaker.CORRECT;
    }

    /**
     * Decides one check after the call. The request "off" is sent at every
     * check while no call is live, whatever isSpeakerphoneOn() reads: below
     * API 31 that reads the effective state, decided by the newest request
     * of the process that owns the audio mode, not the request this client
     * keeps. Once the WebView restores its saved "on" and gives the mode
     * back, the effective state reads off while that stale request stays
     * stored, and it can apply again the next time the app's process owns
     * the mode.
     */
    Clear afterCall(boolean callLive) {
        if (callLive) return Clear.SKIP;
        if (clearLogged) return Clear.SEND;
        clearLogged = true;
        return Clear.SEND_LOGGED;
    }

    /** Drops the times older than the window from the head of the queue. */
    private static void forget(ArrayDeque<Long> times, long now, long windowMs) {
        while (!times.isEmpty() && now - times.peekFirst() >= windowMs) times.pollFirst();
    }

    /** The route last recorded by {@link #onRoute}, or NO_ROUTE. */
    int route() {
        return route;
    }
}
