package ca.erplibre.home.call;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.List;

import org.junit.Test;

/** The state of CallForegroundService: never stopped while a start is owed or a leave_call runs. */
public class CallServiceSlotTest {

    /** Records each startForeground the slot asks for, and accepts or refuses it. */
    private static final class Fg implements CallServiceSlot.Foreground {
        final List<Boolean> asked = new ArrayList<>();
        boolean acceptMic = true;
        boolean acceptPlain = true;

        @Override
        public boolean enter(boolean mic) {
            asked.add(mic);
            return mic ? acceptMic : acceptPlain;
        }
    }

    /** want, then the onStartCommand that serves the start in the foreground. */
    private static void started(CallServiceSlot slot, String callId, boolean mic) {
        assertTrue(slot.want(callId, mic));
        assertTrue(slot.enter(callId, new Fg()));
        assertEquals(CallServiceSlot.After.KEEP, slot.served(callId, true));
    }

    @Test
    public void aStartIsOwedUntilItsOnStartCommand() {
        CallServiceSlot slot = new CallServiceSlot();
        assertTrue(slot.want("a/1", false));
        assertFalse("a start still owes startForeground", slot.stop());
        // The pending onStartCommand finds no call wanted: bare foreground, then it stops itself.
        assertFalse(slot.wants("a/1"));
        assertEquals(CallServiceSlot.After.STOP, slot.served("a/1", false));
        assertTrue(slot.stop());
    }

    @Test
    public void aRefusedStartIsNotOwed() {
        CallServiceSlot slot = new CallServiceSlot();
        assertTrue(slot.want("a/1", false));
        slot.startRefused();
        assertTrue(slot.stop());
    }

    @Test
    public void theSameCallAndTypesOnlyRefresh() {
        CallServiceSlot slot = new CallServiceSlot();
        started(slot, "a/1", false);
        assertFalse(slot.want("a/1", false));
        assertTrue("the microphone type changes the types", slot.want("a/1", true));
        assertTrue(slot.enter("a/1", new Fg()));
        assertEquals(CallServiceSlot.After.KEEP, slot.served("a/1", true));
        assertFalse(slot.want("a/1", true));
        assertTrue("another call starts again", slot.want("a/2", true));
    }

    @Test
    public void aStaleStartStopsItselfAndTheNewestKeepsTheService() {
        CallServiceSlot slot = new CallServiceSlot();
        assertTrue(slot.want("a/1", false));
        assertTrue(slot.want("a/2", false));
        // The first onStartCommand serves a call that is no longer wanted.
        assertFalse(slot.wants("a/1"));
        assertEquals(CallServiceSlot.After.STOP, slot.served("a/1", false));
        assertFalse("the second start is still owed", slot.stop());
        assertEquals(CallServiceSlot.After.STOP, slot.served("a/2", false));
        assertTrue(slot.stop());
    }

    @Test
    public void aCallStoppedWhileItsStartEntersTheForegroundIsNotKept() {
        CallServiceSlot slot = new CallServiceSlot();
        assertTrue(slot.want("a/1", false));
        assertTrue(slot.wants("a/1"));
        assertTrue(slot.enter("a/1", new Fg()));
        assertFalse(slot.stop());
        assertEquals(CallServiceSlot.After.STOP, slot.served("a/1", true));
    }

    @Test
    public void aLeaveCallOnItsWayDelaysTheStop() {
        CallServiceSlot slot = new CallServiceSlot();
        started(slot, "a/1", true);
        slot.leaveStarted();
        assertFalse("leave_call is on its way", slot.stop());
        assertTrue(slot.leaveDone());
    }

    @Test
    public void aLeaveCallAndAPendingStartBothDelayTheStop() {
        CallServiceSlot slot = new CallServiceSlot();
        slot.leaveStarted();
        assertTrue(slot.want("a/1", false));
        assertFalse(slot.stop());
        assertFalse("the start is still owed", slot.leaveDone());
        assertEquals(CallServiceSlot.After.STOP, slot.served("a/1", false));
        assertTrue(slot.stop());
    }

    @Test
    public void aStartServedWhileLeavingWaitsForTheLeaveCall() {
        CallServiceSlot slot = new CallServiceSlot();
        assertTrue(slot.want("a/1", false));
        slot.leaveStarted();
        assertFalse(slot.stop());
        assertEquals(CallServiceSlot.After.WAIT_FOR_LEAVE, slot.served("a/1", false));
        assertTrue(slot.leaveDone());
    }

    @Test
    public void theMicrophoneTypeFallsBackToPhoneCallAlone() {
        CallServiceSlot slot = new CallServiceSlot();
        assertTrue(slot.want("a/1", true));
        Fg fg = new Fg();
        fg.acceptMic = false;
        assertTrue(slot.enter("a/1", fg));
        assertEquals(List.of(true, false), fg.asked);
        assertEquals(CallServiceSlot.After.KEEP, slot.served("a/1", true));
        // In the foreground without the microphone: wanting it starts again.
        assertTrue(slot.want("a/1", true));
    }

    @Test
    public void aServiceInTheForegroundKeepsItsTypesWhenRefusedNewOnes() {
        CallServiceSlot slot = new CallServiceSlot();
        started(slot, "a/1", false);
        assertTrue(slot.want("a/1", true));
        Fg fg = new Fg();
        fg.acceptMic = false;
        fg.acceptPlain = false;
        assertTrue(slot.enter("a/1", fg));
        assertEquals("no fallback once held", List.of(true), fg.asked);
        assertEquals(CallServiceSlot.After.KEEP, slot.served("a/1", true));
    }

    @Test
    public void aRefusedForegroundStopsTheService() {
        CallServiceSlot slot = new CallServiceSlot();
        assertTrue(slot.want("a/1", false));
        Fg fg = new Fg();
        fg.acceptPlain = false;
        assertFalse(slot.enter("a/1", fg));
        assertEquals(CallServiceSlot.After.STOP, slot.served("a/1", false));
    }

    @Test
    public void aRefreshRunsOnlyWhileServingItsCall() {
        CallServiceSlot slot = new CallServiceSlot();
        List<String> posted = new ArrayList<>();
        slot.whileServing("a/1", () -> posted.add("before"));
        started(slot, "a/1", false);
        slot.whileServing("a/2", () -> posted.add("other"));
        slot.whileServing("a/1", () -> posted.add("served"));
        slot.stop();
        slot.whileServing("a/1", () -> posted.add("stopped"));
        assertEquals(List.of("served"), posted);
    }

    @Test
    public void aDestroyedServiceServesNoCall() {
        CallServiceSlot slot = new CallServiceSlot();
        started(slot, "a/1", false);
        slot.destroyed();
        assertTrue("a destroyed service is started again", slot.want("a/1", false));
    }

    @Test
    public void stopForgetsMute() {
        CallServiceSlot slot = new CallServiceSlot();
        assertTrue(slot.want("a/1", true));
        slot.setMuted(true);
        assertTrue(slot.muted());
        slot.stop();
        assertFalse(slot.muted());
    }
}
