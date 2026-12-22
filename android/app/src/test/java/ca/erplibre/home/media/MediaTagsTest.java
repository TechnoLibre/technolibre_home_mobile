package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

/** MediaTags: a tag blank or absent reads null, NUL characters and outer spaces go; a duration is a non-negative long. */
public class MediaTagsTest {

    @Test
    public void clean_drops_blank_tags_and_nul_characters() {
        assertNull(MediaTags.clean(null));
        assertNull(MediaTags.clean("   "));
        assertNull(MediaTags.clean("\u0000"));
        assertEquals("Example Artist", MediaTags.clean(" Example Artist \u0000"));
    }

    @Test
    public void duration_is_a_non_negative_number_of_ms() {
        assertEquals(Long.valueOf(215000L), MediaTags.durationMs("215000"));
        assertNull(MediaTags.durationMs("-1"));
        assertNull(MediaTags.durationMs("abc"));
        assertNull(MediaTags.durationMs(null));
    }
}
