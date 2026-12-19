package ca.erplibre.home.spike;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.telecom.CallAudioState;

import org.junit.Test;

public class SpeakerphonePolicyTest {

    private static final int EARPIECE = SpeakerphonePolicy.ROUTE_EARPIECE;
    private static final int BLUETOOTH = SpeakerphonePolicy.ROUTE_BLUETOOTH;
    private static final int SPEAKER = SpeakerphonePolicy.ROUTE_SPEAKER;
    private static final int ALL = EARPIECE | SPEAKER | BLUETOOTH;

    @Test
    public void routeConstantsAreTelecoms() {
        assertEquals(CallAudioState.ROUTE_EARPIECE, SpeakerphonePolicy.ROUTE_EARPIECE);
        assertEquals(CallAudioState.ROUTE_BLUETOOTH, SpeakerphonePolicy.ROUTE_BLUETOOTH);
        assertEquals(CallAudioState.ROUTE_WIRED_HEADSET, SpeakerphonePolicy.ROUTE_WIRED_HEADSET);
        assertEquals(CallAudioState.ROUTE_SPEAKER, SpeakerphonePolicy.ROUTE_SPEAKER);
    }

    @Test
    public void flagFollowsTheRoute() {
        SpeakerphonePolicy p = new SpeakerphonePolicy();
        assertEquals(SpeakerphonePolicy.Speaker.MATCH, p.check(true, 0));
        p.onRoute(EARPIECE, ALL, 0);
        assertEquals(SpeakerphonePolicy.Speaker.MATCH, p.check(false, 0));
        assertEquals(SpeakerphonePolicy.Speaker.CORRECT, p.check(true, 0));
        p.onRoute(BLUETOOTH, ALL, 0);
        assertEquals(SpeakerphonePolicy.Speaker.CORRECT, p.check(true, 0));
        p.onRoute(SPEAKER, ALL, 0);
        assertEquals(SpeakerphonePolicy.Speaker.MATCH, p.check(true, 0));
        assertEquals(SpeakerphonePolicy.Speaker.CORRECT, p.check(false, 0));
    }

    @Test
    public void correctionsAreBoundedPerRoute() {
        SpeakerphonePolicy p = new SpeakerphonePolicy();
        p.onRoute(EARPIECE, ALL, 0);
        for (int i = 0; i < SpeakerphonePolicy.MAX_CORRECTIONS; i++) {
            assertEquals(SpeakerphonePolicy.Speaker.CORRECT, p.check(true, i));
        }
        assertEquals(SpeakerphonePolicy.Speaker.LIMIT, p.check(true, 10));
        p.onRoute(EARPIECE, ALL, 20);
        assertEquals("same route: no new budget", SpeakerphonePolicy.Speaker.LIMIT, p.check(true, 20));
        p.onRoute(SPEAKER, ALL, 30);
        assertEquals(SpeakerphonePolicy.Speaker.CORRECT, p.check(false, 30));
    }

    @Test
    public void alternatingRoutesCannotResetTheBudgetForever() {
        SpeakerphonePolicy p = new SpeakerphonePolicy();
        int granted = 0;
        for (int i = 0; i < 40; i++) {
            int route = i % 2 == 0 ? EARPIECE : SPEAKER;
            p.onRoute(route, ALL, i * 10L);
            if (p.check(route == EARPIECE, i * 10L) == SpeakerphonePolicy.Speaker.CORRECT) granted++;
        }
        assertEquals(SpeakerphonePolicy.MAX_CORRECTIONS_IN_WINDOW, granted);
        p.onRoute(EARPIECE, ALL, SpeakerphonePolicy.CORRECTION_WINDOW_MS + 400);
        assertEquals(SpeakerphonePolicy.Speaker.CORRECT, p.check(true, SpeakerphonePolicy.CORRECTION_WINDOW_MS + 400));
    }

    @Test
    public void noRestoreWithoutARequest() {
        SpeakerphonePolicy p = new SpeakerphonePolicy();
        assertEquals(SpeakerphonePolicy.Restore.NONE, p.onRoute(EARPIECE, ALL, 0));
        assertEquals(SpeakerphonePolicy.Restore.NONE, p.onRoute(SPEAKER, ALL, 10));
    }

    @Test
    public void leavingTheWantedRouteForSpeakerAsksItAgain() {
        SpeakerphonePolicy p = new SpeakerphonePolicy();
        p.requested(EARPIECE);
        assertEquals(SpeakerphonePolicy.Restore.NONE, p.onRoute(EARPIECE, ALL, 0));
        assertEquals(SpeakerphonePolicy.Restore.REQUEST, p.onRoute(SPEAKER, ALL, 100));
        assertEquals(1, p.restoreAttempts());
        assertEquals(EARPIECE, p.wanted());
    }

    @Test
    public void onlyALandingOnSpeakerIsUndone() {
        SpeakerphonePolicy p = new SpeakerphonePolicy();
        p.requested(SPEAKER);
        assertEquals("a headset taking over is kept", SpeakerphonePolicy.Restore.NONE, p.onRoute(BLUETOOTH, ALL, 0));
        p.requested(BLUETOOTH);
        assertEquals("the wanted route is gone", SpeakerphonePolicy.Restore.NONE,
            p.onRoute(SPEAKER, EARPIECE | SPEAKER, 10));
        p.requested(BLUETOOTH);
        assertEquals(SpeakerphonePolicy.Restore.NONE, p.onRoute(EARPIECE, ALL, 20));
    }

    @Test
    public void restoresAreBoundedThenTheRouteStands() {
        SpeakerphonePolicy p = new SpeakerphonePolicy();
        p.requested(EARPIECE);
        for (int i = 0; i < SpeakerphonePolicy.MAX_RESTORES; i++) {
            assertEquals(SpeakerphonePolicy.Restore.REQUEST, p.onRoute(SPEAKER, ALL, i * 1000L));
            p.onRoute(EARPIECE, ALL, i * 1000L + 500);
        }
        assertEquals(SpeakerphonePolicy.Restore.GIVE_UP, p.onRoute(SPEAKER, ALL, 3500));
        assertEquals(SpeakerphonePolicy.NO_ROUTE, p.wanted());
        assertEquals(SpeakerphonePolicy.Restore.NONE, p.onRoute(EARPIECE, ALL, 3600));
        assertEquals(SpeakerphonePolicy.Restore.NONE, p.onRoute(SPEAKER, ALL, 3700));
    }

    @Test
    public void restoreWindowSlides() {
        SpeakerphonePolicy p = new SpeakerphonePolicy();
        p.requested(EARPIECE);
        for (int i = 0; i < SpeakerphonePolicy.MAX_RESTORES; i++) {
            assertEquals(SpeakerphonePolicy.Restore.REQUEST, p.onRoute(SPEAKER, ALL, i * 100L));
            p.onRoute(EARPIECE, ALL, i * 100L + 50);
        }
        assertEquals(SpeakerphonePolicy.Restore.REQUEST,
            p.onRoute(SPEAKER, ALL, SpeakerphonePolicy.RESTORE_WINDOW_MS + 1));
    }

    @Test
    public void aNewRequestGetsAFreshRestoreBudget() {
        SpeakerphonePolicy p = new SpeakerphonePolicy();
        p.requested(EARPIECE);
        for (int i = 0; i < SpeakerphonePolicy.MAX_RESTORES; i++) {
            p.onRoute(SPEAKER, ALL, i);
            p.onRoute(EARPIECE, ALL, i);
        }
        p.requested(EARPIECE);
        assertEquals(SpeakerphonePolicy.Restore.REQUEST, p.onRoute(SPEAKER, ALL, 10));
    }

    @Test
    public void aStaleCheckIsIgnored() {
        SpeakerphonePolicy p = new SpeakerphonePolicy();
        p.onRoute(EARPIECE, ALL, 0);
        int first = p.scheduleCheck();
        int second = p.scheduleCheck();
        assertFalse("a later schedule voids the earlier", p.checkStands(first, EARPIECE));
        assertTrue(p.checkStands(second, EARPIECE));
        SpeakerphonePolicy fresh = new SpeakerphonePolicy();
        assertFalse("no route yet", fresh.checkStands(fresh.scheduleCheck(), SpeakerphonePolicy.NO_ROUTE));
    }

    @Test
    public void aRouteChangeCancelsTheCheckOfThePreviousRoute() {
        SpeakerphonePolicy p = new SpeakerphonePolicy();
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
        SpeakerphonePolicy p = new SpeakerphonePolicy();
        p.onRoute(EARPIECE, ALL, 0);
        int ticket = p.scheduleCheck();
        assertFalse("Telecom moved to SPEAKER before its callback reached the policy",
            p.checkStands(ticket, SPEAKER));
    }

    @Test
    public void aCorrectionIsJudgedOnTheValueReadBackOnceSettled() {
        SpeakerphonePolicy p = new SpeakerphonePolicy();
        p.onRoute(EARPIECE, ALL, 0);
        assertEquals(SpeakerphonePolicy.Speaker.CORRECT, p.check(true, 0));
        int ticket = p.correctionTicket();
        assertEquals(SpeakerphonePolicy.Readback.CORRECTED, p.readBack(ticket, EARPIECE, false, false));
        assertEquals("not applied yet: read again", SpeakerphonePolicy.Readback.SETTLE,
            p.readBack(ticket, EARPIECE, true, false));
        assertEquals(SpeakerphonePolicy.Readback.CORRECTED, p.readBack(ticket, EARPIECE, false, true));
        assertEquals(SpeakerphonePolicy.Readback.INEFFECTIVE, p.readBack(ticket, EARPIECE, true, true));
        p.scheduleCheck();
        assertEquals("the correction's own broadcast keeps the readback",
            SpeakerphonePolicy.Readback.INEFFECTIVE, p.readBack(ticket, EARPIECE, true, true));
    }

    @Test
    public void aReadbackForARouteTelecomLeftIsSuperseded() {
        SpeakerphonePolicy p = new SpeakerphonePolicy();
        p.onRoute(EARPIECE, ALL, 0);
        p.check(true, 0);
        int ticket = p.correctionTicket();
        assertEquals("callback not delivered yet", SpeakerphonePolicy.Readback.SUPERSEDED,
            p.readBack(ticket, SPEAKER, true, true));
        p.onRoute(SPEAKER, ALL, 100);
        assertEquals(SpeakerphonePolicy.Readback.SUPERSEDED, p.readBack(ticket, SPEAKER, true, true));
        p.onRoute(EARPIECE, ALL, 200);
        assertEquals("back on the same route, the old ticket stays void",
            SpeakerphonePolicy.Readback.SUPERSEDED, p.readBack(ticket, EARPIECE, true, true));
    }

    @Test
    public void readBackFollowsTheRoute() {
        int[][] cases = {{EARPIECE, 0}, {BLUETOOTH, 0}, {SPEAKER, 1}};
        for (int[] c : cases) {
            SpeakerphonePolicy p = new SpeakerphonePolicy();
            p.onRoute(c[0], ALL, 0);
            int t = p.correctionTicket();
            boolean wanted = c[1] == 1;
            assertEquals(SpeakerphonePolicy.Readback.CORRECTED, p.readBack(t, c[0], wanted, true));
            assertEquals(SpeakerphonePolicy.Readback.INEFFECTIVE, p.readBack(t, c[0], !wanted, true));
        }
    }

    @Test
    public void afterTheCallOffIsSentAtEveryCheckAndLoggedOnce() {
        SpeakerphonePolicy p = new SpeakerphonePolicy();
        assertEquals(SpeakerphonePolicy.Clear.SEND_LOGGED, p.afterCall(false));
        assertEquals(SpeakerphonePolicy.Clear.SEND, p.afterCall(false));
        assertEquals(SpeakerphonePolicy.Clear.SEND, p.afterCall(false));
    }

    @Test
    public void afterTheCallALiveCallIsLeftAlone() {
        SpeakerphonePolicy p = new SpeakerphonePolicy();
        assertEquals(SpeakerphonePolicy.Clear.SKIP, p.afterCall(true));
        assertEquals("a skipped check logs nothing", SpeakerphonePolicy.Clear.SEND_LOGGED, p.afterCall(false));
        assertEquals(SpeakerphonePolicy.Clear.SKIP, p.afterCall(true));
    }
}
