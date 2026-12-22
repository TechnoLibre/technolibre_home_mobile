package ca.erplibre.home.call;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.telecom.CallAudioState;

import org.junit.Test;

public class CallSpeakerPolicyTest {

    private static final int EARPIECE = CallSpeakerPolicy.ROUTE_EARPIECE;
    private static final int BLUETOOTH = CallSpeakerPolicy.ROUTE_BLUETOOTH;
    private static final int SPEAKER = CallSpeakerPolicy.ROUTE_SPEAKER;
    private static final int ALL = EARPIECE | SPEAKER | BLUETOOTH;

    @Test
    public void routeConstantsAreTelecoms() {
        assertEquals(CallAudioState.ROUTE_EARPIECE, CallSpeakerPolicy.ROUTE_EARPIECE);
        assertEquals(CallAudioState.ROUTE_BLUETOOTH, CallSpeakerPolicy.ROUTE_BLUETOOTH);
        assertEquals(CallAudioState.ROUTE_WIRED_HEADSET, CallSpeakerPolicy.ROUTE_WIRED_HEADSET);
        assertEquals(CallAudioState.ROUTE_SPEAKER, CallSpeakerPolicy.ROUTE_SPEAKER);
    }

    @Test
    public void flagFollowsTheRoute() {
        CallSpeakerPolicy p = new CallSpeakerPolicy();
        assertEquals(CallSpeakerPolicy.Speaker.MATCH, p.check(true, 0));
        p.onRoute(EARPIECE, ALL, 0);
        assertEquals(CallSpeakerPolicy.Speaker.MATCH, p.check(false, 0));
        assertEquals(CallSpeakerPolicy.Speaker.CORRECT, p.check(true, 0));
        p.onRoute(BLUETOOTH, ALL, 0);
        assertEquals(CallSpeakerPolicy.Speaker.CORRECT, p.check(true, 0));
        p.onRoute(SPEAKER, ALL, 0);
        assertEquals(CallSpeakerPolicy.Speaker.MATCH, p.check(true, 0));
        assertEquals(CallSpeakerPolicy.Speaker.CORRECT, p.check(false, 0));
    }

    @Test
    public void correctionsAreBoundedPerRoute() {
        CallSpeakerPolicy p = new CallSpeakerPolicy();
        p.onRoute(EARPIECE, ALL, 0);
        for (int i = 0; i < CallSpeakerPolicy.MAX_CORRECTIONS; i++) {
            assertEquals(CallSpeakerPolicy.Speaker.CORRECT, p.check(true, i));
        }
        assertEquals(CallSpeakerPolicy.Speaker.LIMIT, p.check(true, 10));
        p.onRoute(EARPIECE, ALL, 20);
        assertEquals("same route: no new budget", CallSpeakerPolicy.Speaker.LIMIT, p.check(true, 20));
        p.onRoute(SPEAKER, ALL, 30);
        assertEquals(CallSpeakerPolicy.Speaker.CORRECT, p.check(false, 30));
    }

    @Test
    public void alternatingRoutesCannotResetTheBudgetForever() {
        CallSpeakerPolicy p = new CallSpeakerPolicy();
        int granted = 0;
        for (int i = 0; i < 40; i++) {
            int route = i % 2 == 0 ? EARPIECE : SPEAKER;
            p.onRoute(route, ALL, i * 10L);
            if (p.check(route == EARPIECE, i * 10L) == CallSpeakerPolicy.Speaker.CORRECT) granted++;
        }
        assertEquals(CallSpeakerPolicy.MAX_CORRECTIONS_IN_WINDOW, granted);
        p.onRoute(EARPIECE, ALL, CallSpeakerPolicy.CORRECTION_WINDOW_MS + 400);
        assertEquals(CallSpeakerPolicy.Speaker.CORRECT, p.check(true, CallSpeakerPolicy.CORRECTION_WINDOW_MS + 400));
    }

    @Test
    public void noRestoreWithoutARequest() {
        CallSpeakerPolicy p = new CallSpeakerPolicy();
        assertEquals(CallSpeakerPolicy.Restore.NONE, p.onRoute(EARPIECE, ALL, 0));
        assertEquals(CallSpeakerPolicy.Restore.NONE, p.onRoute(SPEAKER, ALL, 10));
    }

    @Test
    public void leavingTheWantedRouteForSpeakerAsksItAgain() {
        CallSpeakerPolicy p = new CallSpeakerPolicy();
        p.requested(EARPIECE);
        assertEquals(CallSpeakerPolicy.Restore.NONE, p.onRoute(EARPIECE, ALL, 0));
        assertEquals(CallSpeakerPolicy.Restore.REQUEST, p.onRoute(SPEAKER, ALL, 100));
        assertEquals(1, p.restoreAttempts());
        assertEquals(EARPIECE, p.wanted());
    }

    @Test
    public void onlyALandingOnSpeakerIsUndone() {
        CallSpeakerPolicy p = new CallSpeakerPolicy();
        p.requested(SPEAKER);
        assertEquals("a headset taking over is kept", CallSpeakerPolicy.Restore.NONE, p.onRoute(BLUETOOTH, ALL, 0));
        p.requested(BLUETOOTH);
        assertEquals("the wanted route is gone", CallSpeakerPolicy.Restore.NONE,
            p.onRoute(SPEAKER, EARPIECE | SPEAKER, 10));
        p.requested(BLUETOOTH);
        assertEquals(CallSpeakerPolicy.Restore.NONE, p.onRoute(EARPIECE, ALL, 20));
    }

    @Test
    public void restoresAreBoundedThenTheRouteStands() {
        CallSpeakerPolicy p = new CallSpeakerPolicy();
        p.requested(EARPIECE);
        for (int i = 0; i < CallSpeakerPolicy.MAX_RESTORES; i++) {
            assertEquals(CallSpeakerPolicy.Restore.REQUEST, p.onRoute(SPEAKER, ALL, i * 1000L));
            p.onRoute(EARPIECE, ALL, i * 1000L + 500);
        }
        assertEquals(CallSpeakerPolicy.Restore.DROP, p.onRoute(SPEAKER, ALL, 3500));
        assertEquals(CallSpeakerPolicy.NO_ROUTE, p.wanted());
        assertEquals(CallSpeakerPolicy.Restore.NONE, p.onRoute(EARPIECE, ALL, 3600));
        assertEquals(CallSpeakerPolicy.Restore.NONE, p.onRoute(SPEAKER, ALL, 3700));
    }

    @Test
    public void restoreWindowSlides() {
        CallSpeakerPolicy p = new CallSpeakerPolicy();
        p.requested(EARPIECE);
        for (int i = 0; i < CallSpeakerPolicy.MAX_RESTORES; i++) {
            assertEquals(CallSpeakerPolicy.Restore.REQUEST, p.onRoute(SPEAKER, ALL, i * 100L));
            p.onRoute(EARPIECE, ALL, i * 100L + 50);
        }
        assertEquals(CallSpeakerPolicy.Restore.REQUEST,
            p.onRoute(SPEAKER, ALL, CallSpeakerPolicy.RESTORE_WINDOW_MS + 1));
    }

    @Test
    public void aNewRequestGetsAFreshRestoreBudget() {
        CallSpeakerPolicy p = new CallSpeakerPolicy();
        p.requested(EARPIECE);
        for (int i = 0; i < CallSpeakerPolicy.MAX_RESTORES; i++) {
            p.onRoute(SPEAKER, ALL, i);
            p.onRoute(EARPIECE, ALL, i);
        }
        p.requested(EARPIECE);
        assertEquals(CallSpeakerPolicy.Restore.REQUEST, p.onRoute(SPEAKER, ALL, 10));
    }

    @Test
    public void aStaleCheckIsIgnored() {
        CallSpeakerPolicy p = new CallSpeakerPolicy();
        p.onRoute(EARPIECE, ALL, 0);
        int first = p.scheduleCheck();
        int second = p.scheduleCheck();
        assertFalse("a later schedule voids the earlier", p.checkStands(first, EARPIECE));
        assertTrue(p.checkStands(second, EARPIECE));
        CallSpeakerPolicy fresh = new CallSpeakerPolicy();
        assertFalse("no route yet", fresh.checkStands(fresh.scheduleCheck(), CallSpeakerPolicy.NO_ROUTE));
    }

    @Test
    public void aRouteChangeCancelsTheCheckOfThePreviousRoute() {
        CallSpeakerPolicy p = new CallSpeakerPolicy();
        p.onRoute(EARPIECE, ALL, 0);
        int ticket = p.scheduleCheck();
        p.onRoute(SPEAKER, ALL, 100);
        assertFalse(p.checkStands(ticket, SPEAKER));
        assertFalse(p.checkStands(ticket, EARPIECE));
        p.onRoute(SPEAKER, ALL, 150);
        int next = p.scheduleCheck();
        assertTrue("the same route again keeps the check", p.checkStands(next, SPEAKER));
    }

    @Test
    public void aCheckIsJudgedOnTheRouteTelecomCarriesWhenItRuns() {
        CallSpeakerPolicy p = new CallSpeakerPolicy();
        p.onRoute(EARPIECE, ALL, 0);
        int ticket = p.scheduleCheck();
        assertFalse("Telecom moved to SPEAKER before its callback reached the policy",
            p.checkStands(ticket, SPEAKER));
    }

    @Test
    public void aCorrectionIsJudgedOnTheValueReadBackOnceSettled() {
        CallSpeakerPolicy p = new CallSpeakerPolicy();
        p.onRoute(EARPIECE, ALL, 0);
        assertEquals(CallSpeakerPolicy.Speaker.CORRECT, p.check(true, 0));
        int ticket = p.correctionTicket();
        assertEquals(CallSpeakerPolicy.Readback.CORRECTED, p.readBack(ticket, EARPIECE, false, false));
        assertEquals("not applied yet: read again", CallSpeakerPolicy.Readback.SETTLE,
            p.readBack(ticket, EARPIECE, true, false));
        assertEquals(CallSpeakerPolicy.Readback.CORRECTED, p.readBack(ticket, EARPIECE, false, true));
        assertEquals(CallSpeakerPolicy.Readback.INEFFECTIVE, p.readBack(ticket, EARPIECE, true, true));
        p.scheduleCheck();
        assertEquals("the correction's own broadcast keeps the readback",
            CallSpeakerPolicy.Readback.INEFFECTIVE, p.readBack(ticket, EARPIECE, true, true));
    }

    @Test
    public void aReadbackForARouteTelecomLeftIsSuperseded() {
        CallSpeakerPolicy p = new CallSpeakerPolicy();
        p.onRoute(EARPIECE, ALL, 0);
        p.check(true, 0);
        int ticket = p.correctionTicket();
        assertEquals("callback not delivered yet", CallSpeakerPolicy.Readback.SUPERSEDED,
            p.readBack(ticket, SPEAKER, true, true));
        p.onRoute(SPEAKER, ALL, 100);
        assertEquals(CallSpeakerPolicy.Readback.SUPERSEDED, p.readBack(ticket, SPEAKER, true, true));
        p.onRoute(EARPIECE, ALL, 200);
        assertEquals("back on the same route, the old ticket stays void",
            CallSpeakerPolicy.Readback.SUPERSEDED, p.readBack(ticket, EARPIECE, true, true));
    }

    @Test
    public void readBackFollowsTheRoute() {
        int[][] cases = {{EARPIECE, 0}, {BLUETOOTH, 0}, {SPEAKER, 1}};
        for (int[] c : cases) {
            CallSpeakerPolicy p = new CallSpeakerPolicy();
            p.onRoute(c[0], ALL, 0);
            int t = p.correctionTicket();
            boolean wanted = c[1] == 1;
            assertEquals(CallSpeakerPolicy.Readback.CORRECTED, p.readBack(t, c[0], wanted, true));
            assertEquals(CallSpeakerPolicy.Readback.INEFFECTIVE, p.readBack(t, c[0], !wanted, true));
        }
    }

    @Test
    public void afterTheCallOffIsSentAtEveryCheckAndLoggedOnce() {
        CallSpeakerPolicy p = new CallSpeakerPolicy();
        assertEquals(CallSpeakerPolicy.Clear.SEND_LOGGED, p.afterCall(false));
        assertEquals(CallSpeakerPolicy.Clear.SEND, p.afterCall(false));
        assertEquals(CallSpeakerPolicy.Clear.SEND, p.afterCall(false));
    }

    @Test
    public void afterTheCallALiveCallIsLeftAlone() {
        CallSpeakerPolicy p = new CallSpeakerPolicy();
        assertEquals(CallSpeakerPolicy.Clear.SKIP, p.afterCall(true));
        assertEquals("a skipped check logs nothing", CallSpeakerPolicy.Clear.SEND_LOGGED, p.afterCall(false));
        assertEquals(CallSpeakerPolicy.Clear.SKIP, p.afterCall(true));
    }
}
