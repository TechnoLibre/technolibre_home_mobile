package ca.erplibre.home.map;

/**
 * Heading arithmetic of {@link CompassPlugin}, free of Android classes so
 * plain JUnit runs it.
 *
 * A rotation matrix is the row-major 3x3 matrix of
 * {@code SensorManager.getRotationMatrixFromVector}: it maps device
 * coordinates (X right, Y top, Z out of the screen) to world coordinates
 * (East, North, Up), so column j is device axis j in the world.
 */
final class CompassMath {

    /** cos 45°: below it, the device z-axis is closer to horizontal than to vertical. */
    private static final double UPRIGHT_LIMIT = 0.7071;

    private CompassMath() {
    }

    /**
     * Returns the heading, in degrees clockwise from magnetic north in
     * [0, 360), that the user faces.
     *
     * A device held upright (its z-axis within 45° of horizontal) faces
     * where its back camera points, the device direction (0, 0, -1),
     * whatever the display rotation. A device held flat faces the top of
     * the screen as displayed: device +Y in portrait, +X for
     * {@code displayRotation} 1, -Y for 2, -X for 3 (the
     * {@code Surface.ROTATION_*} values). Rotation 1 is the device turned
     * 90° counter-clockwise from its natural orientation, its top to the
     * left, so the screen's top is the device's right edge, +X; this is
     * the axis {@code remapCoordinateSystem(AXIS_Y, AXIS_MINUS_X)} takes
     * as the new Y.
     *
     * @param r row-major 3x3 rotation matrix, device to world
     * @param displayRotation 0 to 3; any other value counts as 0
     */
    static double headingDeg(float[] r, int displayRotation) {
        double e;
        double n;
        if (Math.abs(r[8]) < UPRIGHT_LIMIT) {
            e = -r[2];
            n = -r[5];
        } else {
            double ux;
            double uy;
            switch (displayRotation) {
                case 1:
                    ux = 1;
                    uy = 0;
                    break;
                case 2:
                    ux = 0;
                    uy = -1;
                    break;
                case 3:
                    ux = -1;
                    uy = 0;
                    break;
                default:
                    ux = 0;
                    uy = 1;
                    break;
            }
            e = r[0] * ux + r[1] * uy;
            n = r[3] * ux + r[4] * uy;
        }
        return normalizeDeg(Math.toDegrees(Math.atan2(e, n)));
    }

    /**
     * Returns the label of a {@code SensorManager.SENSOR_STATUS_*} value:
     * -1 (no report yet) "unknown", 0 "unreliable", 1 "low", 2 "medium",
     * 3 "high"; any other value "unknown".
     */
    static String accuracyLabel(int status) {
        switch (status) {
            case 0:
                return "unreliable";
            case 1:
                return "low";
            case 2:
                return "medium";
            case 3:
                return "high";
            default:
                return "unknown";
        }
    }

    /** Returns {@code deg} brought into [0, 360). */
    static double normalizeDeg(double deg) {
        double d = deg % 360.0;
        if (d < 0) d += 360.0;
        // -1e-15 % 360 + 360 rounds to 360.0.
        return d >= 360.0 ? 0.0 : d;
    }
}
