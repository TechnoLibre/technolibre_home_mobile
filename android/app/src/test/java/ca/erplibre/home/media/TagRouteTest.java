package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/**
 * Volume steps never need the player's service; next and previous do
 * nothing without one; play/pause and an album always go to the session,
 * which resumes or loads what they name.
 */
public class TagRouteTest {

    @Test
    public void volume_never_needs_the_service() {
        for (boolean running : new boolean[] {true, false}) {
            assertEquals(TagRoute.Kind.UP, TagRoute.of(MediaTag.Action.VOLUME_UP, running));
            assertEquals(TagRoute.Kind.DOWN, TagRoute.of(MediaTag.Action.VOLUME_DOWN, running));
        }
    }

    @Test
    public void next_and_previous_without_a_service_do_nothing() {
        assertEquals(TagRoute.Kind.NOTHING, TagRoute.of(MediaTag.Action.NEXT, false));
        assertEquals(TagRoute.Kind.NOTHING, TagRoute.of(MediaTag.Action.PREVIOUS, false));
        assertEquals(TagRoute.Kind.SESSION, TagRoute.of(MediaTag.Action.NEXT, true));
        assertEquals(TagRoute.Kind.SESSION, TagRoute.of(MediaTag.Action.PREVIOUS, true));
    }

    @Test
    public void toggle_and_album_go_to_the_session_even_without_a_service() {
        for (boolean running : new boolean[] {true, false}) {
            assertEquals(TagRoute.Kind.SESSION, TagRoute.of(MediaTag.Action.TOGGLE, running));
            assertEquals(TagRoute.Kind.SESSION, TagRoute.of(MediaTag.Action.ALBUM, running));
        }
    }
}
