package ca.erplibre.home.spike;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class PipAspectTest {

    @Test
    public void unknownSizeGivesSixteenByNine() {
        assertEquals("16:9", PipAspect.of(null, null).toString());
        assertEquals("16:9", PipAspect.of(0, 0).toString());
        assertEquals("16:9", PipAspect.of(640, 0).toString());
        assertEquals("16:9", PipAspect.of(-1, 480).toString());
    }

    @Test
    public void videoSizeIsReduced() {
        assertEquals("4:3", PipAspect.of(640, 480).toString());
        assertEquals("3:4", PipAspect.of(480, 640).toString());
        assertEquals("16:9", PipAspect.of(1280, 720).toString());
        assertEquals("1:1", PipAspect.of(500, 500).toString());
    }

    @Test
    public void ratioIsClampedToAndroidsBounds() {
        assertEquals("239:100", PipAspect.of(3000, 100).toString());
        assertEquals("100:239", PipAspect.of(100, 3000).toString());
        // Exactly on a bound: kept
        assertEquals("239:100", PipAspect.of(2390, 1000).toString());
        assertEquals("100:239", PipAspect.of(1000, 2390).toString());
    }

    @Test
    public void everyResultIsWithinTheBounds() {
        for (int w = 1; w <= 400; w += 7) {
            for (int h = 1; h <= 400; h += 11) {
                PipAspect a = PipAspect.of(w, h);
                float r = (float) a.num / a.den;
                assertTrue(a + " too wide", r <= 2.39f);
                assertTrue(a + " too tall", r >= 100f / 239f);
            }
        }
    }
}
