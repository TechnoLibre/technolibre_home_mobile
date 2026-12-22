package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/** The time a position is saved, in the form JavaScript's Date.toISOString() writes. */
public class IsoTimeTest {

    @Test
    public void utc_with_milliseconds() {
        assertEquals("1970-01-01T00:00:00.000Z", IsoTime.of(0));
        assertEquals("2026-01-01T00:00:00.000Z", IsoTime.of(1767225600000L));
        assertEquals("2026-01-01T00:00:00.123Z", IsoTime.of(1767225600123L));
    }
}
