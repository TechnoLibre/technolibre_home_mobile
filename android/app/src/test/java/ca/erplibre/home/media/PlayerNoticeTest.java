package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import ca.erplibre.home.ForegroundNotice;

import org.junit.Test;

/** The player's notification: its own id and low channel, titled by the tag or the file name. */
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
    public void title_prefers_the_tag() {
        assertEquals("Deux", PlayerNotice.title("Deux", "2 - Deux").toString());
        assertEquals("2 - Deux", PlayerNotice.title(null, "2 - Deux").toString());
        assertEquals("x", PlayerNotice.title("  ", "x").toString());
        assertEquals("", PlayerNotice.title(null, null).toString());
        assertEquals("", PlayerNotice.title(" ", " ").toString());
    }
}
