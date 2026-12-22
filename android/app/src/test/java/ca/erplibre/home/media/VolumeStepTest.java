package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

import org.junit.Test;

/** "up" raises the music stream by one step, "down" lowers it, any other name is refused. */
public class VolumeStepTest {

    @Test
    public void up_raises_and_down_lowers() {
        assertEquals(1, VolumeStep.adjustOf("up"));
        assertEquals(-1, VolumeStep.adjustOf("down"));
    }

    @Test
    public void any_other_direction_is_refused() {
        assertThrows(IllegalArgumentException.class, () -> VolumeStep.adjustOf("UP"));
        assertThrows(IllegalArgumentException.class, () -> VolumeStep.adjustOf(null));
    }
}
