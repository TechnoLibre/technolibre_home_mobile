package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * A call the audio mode shows pauses a playing player; its end resumes
 * only what the call paused, and a command of the person in between
 * cancels that resume and stands until the call ends. Headphones gone or
 * the audio focus lost for good during the call cancel the resume too.
 */
public class CallPauseTest {

    @Test
    public void the_call_modes_are_calls() {
        for (int mode : new int[] {2, 3, 4, 5, 6}) assertTrue("mode " + mode, CallPause.isCall(mode));
        for (int mode : new int[] {0, 1, -1}) assertFalse("mode " + mode, CallPause.isCall(mode));
    }

    @Test
    public void a_call_pauses_a_playing_player_and_its_end_resumes_it() {
        CallPause pause = new CallPause();
        assertEquals(CallPause.Action.PAUSE, pause.onMode(3, true));
        assertTrue(pause.pausedByCall());
        assertEquals(CallPause.Action.NONE, pause.onMode(3, false));
        assertEquals(CallPause.Action.RESUME, pause.onMode(0, false));
        assertFalse(pause.pausedByCall());
        assertEquals(CallPause.Action.NONE, pause.onMode(0, true));
    }

    @Test
    public void a_call_while_paused_resumes_nothing() {
        CallPause pause = new CallPause();
        assertEquals(CallPause.Action.NONE, pause.onMode(2, false));
        assertFalse(pause.pausedByCall());
        assertEquals(CallPause.Action.NONE, pause.onMode(0, false));
    }

    @Test
    public void a_command_during_the_call_cancels_the_resume() {
        CallPause pause = new CallPause();
        assertEquals(CallPause.Action.PAUSE, pause.onMode(3, true));
        pause.onCommand(3);
        assertFalse(pause.pausedByCall());
        assertEquals(CallPause.Action.NONE, pause.onMode(3, false));
        assertEquals(CallPause.Action.NONE, pause.onMode(0, false));
        assertFalse(pause.watching());
    }

    @Test
    public void a_play_during_the_call_is_not_paused_again() {
        CallPause pause = new CallPause();
        assertEquals(CallPause.Action.PAUSE, pause.onMode(3, true));
        pause.onCommand(3);
        assertEquals(CallPause.Action.NONE, pause.onMode(3, true));
        assertTrue(pause.watching());
        assertEquals(CallPause.Action.NONE, pause.onMode(0, true));
        assertFalse(pause.watching());
    }

    @Test
    public void a_play_while_a_call_is_under_way_is_not_paused() {
        CallPause pause = new CallPause();
        pause.onCommand(3);
        assertEquals(CallPause.Action.NONE, pause.onMode(3, true));
        assertEquals(CallPause.Action.NONE, pause.onMode(0, true));
    }

    @Test
    public void the_next_call_pauses_again() {
        CallPause pause = new CallPause();
        assertEquals(CallPause.Action.PAUSE, pause.onMode(3, true));
        pause.onCommand(3);
        assertEquals(CallPause.Action.NONE, pause.onMode(0, true));
        assertEquals(CallPause.Action.PAUSE, pause.onMode(2, true));
    }

    @Test
    public void a_command_outside_a_call_leaves_the_next_call_to_pause() {
        CallPause pause = new CallPause();
        pause.onCommand(0);
        assertFalse(pause.watching());
        assertEquals(CallPause.Action.PAUSE, pause.onMode(3, true));
    }

    @Test
    public void headphones_unplugged_during_the_call_resume_nothing() {
        CallPause pause = new CallPause();
        assertEquals(CallPause.Action.PAUSE, pause.onMode(3, true));
        pause.cancelResume();
        assertFalse(pause.pausedByCall());
        assertFalse(pause.watching());
        assertEquals(CallPause.Action.NONE, pause.onMode(0, false));
    }

    @Test
    public void a_cancelled_resume_keeps_the_persons_play_during_the_call() {
        CallPause pause = new CallPause();
        assertEquals(CallPause.Action.PAUSE, pause.onMode(3, true));
        pause.onCommand(3);
        pause.cancelResume();
        assertTrue(pause.watching());
        assertEquals(CallPause.Action.NONE, pause.onMode(3, true));
        assertEquals(CallPause.Action.NONE, pause.onMode(0, false));
        assertEquals(CallPause.Action.PAUSE, pause.onMode(2, true));
    }

    @Test
    public void the_mode_is_polled_every_second() {
        assertEquals(1_000L, CallPause.POLL_MS);
    }
}
