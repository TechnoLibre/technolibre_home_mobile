package ca.erplibre.home.track;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * Fix filtering: accuracy above 30 m is dropped, and so is a fix closer than
 * 5 m to the last accepted one. Latitude offsets convert metres with the
 * filter's earth radius, so 1 m north is 1 / R radians.
 */
public class TrackFilterTest {

    private static final double LAT = 10.0;
    private static final double LON = 20.0;

    private static double northOf(double lat, double metres) {
        return lat + Math.toDegrees(metres / TrackFilter.EARTH_RADIUS_M);
    }

    @Test
    public void accuracy_above_the_maximum_is_rejected() {
        TrackFilter filter = new TrackFilter(30f, 5f);
        assertFalse(filter.accept(LAT, LON, 31f));
    }

    @Test
    public void accuracy_at_the_maximum_is_accepted() {
        TrackFilter filter = new TrackFilter(30f, 5f);
        assertTrue(filter.accept(LAT, LON, 30f));
    }

    @Test
    public void a_fix_closer_than_the_minimum_distance_is_rejected() {
        TrackFilter filter = new TrackFilter(30f, 5f);
        assertTrue(filter.accept(LAT, LON, 5f));
        assertFalse(filter.accept(northOf(LAT, 4), LON, 5f));
    }

    @Test
    public void a_fix_beyond_the_minimum_distance_is_accepted() {
        TrackFilter filter = new TrackFilter(30f, 5f);
        assertTrue(filter.accept(LAT, LON, 5f));
        assertTrue(filter.accept(northOf(LAT, 6), LON, 5f));
    }

    @Test
    public void distance_is_measured_from_the_last_accepted_fix() {
        TrackFilter filter = new TrackFilter(30f, 5f);
        assertTrue(filter.accept(LAT, LON, 5f));
        assertFalse(filter.accept(northOf(LAT, 3), LON, 5f));
        // 6 m from the first fix, 3 m from the rejected one.
        assertTrue(filter.accept(northOf(LAT, 6), LON, 5f));
    }

    @Test
    public void a_rejected_accuracy_does_not_move_the_last_fix() {
        TrackFilter filter = new TrackFilter(30f, 5f);
        assertTrue(filter.accept(LAT, LON, 5f));
        assertFalse(filter.accept(northOf(LAT, 100), LON, 50f));
        assertFalse(filter.accept(northOf(LAT, 4), LON, 5f));
    }

    @Test
    public void after_reset_the_next_fix_is_accepted() {
        TrackFilter filter = new TrackFilter(30f, 5f);
        assertTrue(filter.accept(LAT, LON, 5f));
        filter.reset();
        assertTrue(filter.accept(northOf(LAT, 1), LON, 5f));
    }
}
