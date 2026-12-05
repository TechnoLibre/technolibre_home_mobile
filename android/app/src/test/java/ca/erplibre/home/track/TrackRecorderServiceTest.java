package ca.erplibre.home.track;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import ca.erplibre.home.R;

/**
 * Start commands: any intent may come from startForegroundService, so it
 * enters the foreground even when the preferences are already idle; a sticky
 * restart (null intent) enters it only to go on recording. The notification
 * title shows a journal error over the state.
 */
public class TrackRecorderServiceTest {

    @Test
    public void an_intent_on_idle_preferences_still_enters_the_foreground() {
        assertTrue(TrackRecorderService.mustEnterForeground(true, true));
    }

    @Test
    public void an_intent_on_a_recording_enters_the_foreground() {
        assertTrue(TrackRecorderService.mustEnterForeground(true, false));
    }

    @Test
    public void a_sticky_restart_of_a_recording_enters_the_foreground() {
        assertTrue(TrackRecorderService.mustEnterForeground(false, false));
    }

    @Test
    public void a_sticky_restart_on_idle_preferences_stops_without_the_foreground() {
        assertFalse(TrackRecorderService.mustEnterForeground(false, true));
    }

    @Test
    public void the_notification_title_follows_the_state() {
        assertEquals(R.string.track_recording, TrackRecorderService.notificationTitle(false, false));
        assertEquals(R.string.track_paused, TrackRecorderService.notificationTitle(true, false));
    }

    @Test
    public void a_journal_error_takes_over_the_notification_title() {
        assertEquals(R.string.track_journal_error, TrackRecorderService.notificationTitle(false, true));
        assertEquals(R.string.track_journal_error, TrackRecorderService.notificationTitle(true, true));
    }
}
