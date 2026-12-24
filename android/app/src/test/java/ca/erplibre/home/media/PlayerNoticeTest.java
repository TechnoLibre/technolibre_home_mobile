package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;

import ca.erplibre.home.ForegroundNotice;

import org.junit.Test;

/**
 * The player's notification: its own id and low channel; the notice of a resume Android refused and the
 * notice of a media tag that could not act each have an id of their own.
 */
public class PlayerNoticeTest {

    @Test
    public void channel_is_low_and_its_own() {
        ForegroundNotice.Channel c = PlayerNotice.channel("Lecture de médias");
        assertEquals("erplibre_media", c.id);
        assertEquals("Lecture de médias", c.name);
        assertEquals(2, c.importance);
        assertNull(c.description);
        assertEquals(9401, PlayerNotice.ID);
        assertEquals("erplibre_media", PlayerNotice.CHANNEL_ID);
    }

    @Test
    public void the_resume_notice_has_its_own_id() {
        assertEquals(9402, PlayerNotice.RESUME_FAILED_ID);
        assertNotEquals(PlayerNotice.ID, PlayerNotice.RESUME_FAILED_ID);
    }

    @Test
    public void tag_notice_id_is_9403_and_differs() {
        assertEquals(9403, PlayerNotice.TAG_FAILED_ID);
        assertNotEquals(PlayerNotice.ID, PlayerNotice.TAG_FAILED_ID);
        assertNotEquals(PlayerNotice.RESUME_FAILED_ID, PlayerNotice.TAG_FAILED_ID);
    }
}
