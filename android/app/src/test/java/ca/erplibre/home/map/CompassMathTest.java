package ca.erplibre.home.map;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/**
 * CompassMath turns a rotation matrix (device to world East, North, Up)
 * and the display rotation into the heading the screen faces.
 */
public class CompassMathTest {

    private static final double EPS = 0.01;

    /** Device flat, screen up, its top turned clockwise by {@code deg} from north. */
    private static float[] flat(double deg) {
        float c = (float) Math.cos(Math.toRadians(deg));
        float s = (float) Math.sin(Math.toRadians(deg));
        return new float[] {c, s, 0, -s, c, 0, 0, 0, 1};
    }

    /** Device upright, back camera turned clockwise by {@code deg} from north. */
    private static float[] upright(double deg) {
        float c = (float) Math.cos(Math.toRadians(deg));
        float s = (float) Math.sin(Math.toRadians(deg));
        return new float[] {c, 0, -s, -s, 0, -c, 0, 1, 0};
    }

    @Test
    public void flat_device_in_portrait_faces_its_top() {
        for (double deg : new double[] {0, 90, 180, 270}) {
            assertEquals("theta " + deg, deg, CompassMath.headingDeg(flat(deg), 0), EPS);
        }
    }

    @Test
    public void flat_device_in_landscape_faces_the_screen_top() {
        float[] identity = flat(0);
        // Rotation 1: screen-up is device -X, which points west.
        assertEquals(270, CompassMath.headingDeg(identity, 1), EPS);
        // Rotation 3: screen-up is device +X, which points east.
        assertEquals(90, CompassMath.headingDeg(identity, 3), EPS);
    }

    @Test
    public void upright_device_faces_its_back_camera() {
        assertEquals(30, CompassMath.headingDeg(upright(30), 0), EPS);
    }

    @Test
    public void accuracy_label_maps_every_sensor_status() {
        assertEquals("unknown", CompassMath.accuracyLabel(-1));
        assertEquals("unreliable", CompassMath.accuracyLabel(0));
        assertEquals("low", CompassMath.accuracyLabel(1));
        assertEquals("medium", CompassMath.accuracyLabel(2));
        assertEquals("high", CompassMath.accuracyLabel(3));
        assertEquals("unknown", CompassMath.accuracyLabel(7));
    }

    @Test
    public void normalize_brings_degrees_into_0_360() {
        assertEquals(350, CompassMath.normalizeDeg(-10), EPS);
        assertEquals(10, CompassMath.normalizeDeg(370), EPS);
        assertEquals(0, CompassMath.normalizeDeg(360), EPS);
    }
}
