package ca.erplibre.home.media;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * A picture-in-picture window the person closes, told from one expanded
 * back to the app: the PiP ends and the activity stops, in either order,
 * with no resume between.
 */
public class PipExitTest {

    @Test
    public void closed_after_the_pip_ended() {
        PipExit exit = new PipExit();
        exit.pip(true);
        exit.pip(false);
        exit.stopped();
        assertTrue(exit.dismissed());
    }

    @Test
    public void closed_before_the_pip_ended() {
        PipExit exit = new PipExit();
        exit.pip(true);
        exit.stopped();
        exit.pip(false);
        assertTrue(exit.dismissed());
    }

    /** Home later is not a closed PiP. */
    @Test
    public void expanded_back_to_the_app() {
        PipExit exit = new PipExit();
        exit.pip(true);
        exit.pip(false);
        exit.resumed();
        exit.stopped();
        assertFalse(exit.dismissed());
    }

    @Test
    public void home_without_pip() {
        PipExit exit = new PipExit();
        exit.stopped();
        assertFalse(exit.dismissed());
    }

    /** A stop while the window still shows (the screen turned off) is undone by the start that follows. */
    @Test
    public void a_stop_undone_while_in_pip_is_not_a_close() {
        PipExit exit = new PipExit();
        exit.pip(true);
        exit.stopped();
        exit.resumed();
        exit.pip(false);
        assertFalse(exit.dismissed());
    }

    @Test
    public void the_pip_still_showing_is_not_a_close() {
        PipExit exit = new PipExit();
        exit.pip(true);
        exit.stopped();
        assertFalse(exit.dismissed());
    }

    @Test
    public void read_once() {
        PipExit exit = new PipExit();
        exit.pip(true);
        exit.pip(false);
        exit.stopped();
        assertTrue(exit.dismissed());
        assertFalse(exit.dismissed());
    }
}
