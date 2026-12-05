package ca.erplibre.home.track;

/**
 * Decides which location fixes become track points.
 *
 * A fix is dropped when its horizontal accuracy exceeds {@code maxAccuracyM},
 * or when it lies closer than {@code minDistanceM} to the last accepted fix.
 * Only accepted fixes move the reference point, so a slow walk still
 * produces a point once it has covered the minimum distance. {@link #reset()}
 * forgets the reference: the next fix with a good accuracy is accepted,
 * which is what a resumed segment needs. Not thread-safe; the recorder
 * calls it from the main looper only.
 */
public final class TrackFilter {

    /** Mean earth radius, the same as the app's track statistics. */
    static final double EARTH_RADIUS_M = 6_371_008.8;

    private final float maxAccuracyM;
    private final float minDistanceM;
    private boolean hasLast = false;
    private double lastLat;
    private double lastLon;

    public TrackFilter(float maxAccuracyM, float minDistanceM) {
        this.maxAccuracyM = maxAccuracyM;
        this.minDistanceM = minDistanceM;
    }

    /** True when the fix is kept; a kept fix becomes the new reference. */
    public boolean accept(double lat, double lon, float accuracyM) {
        if (!(accuracyM <= maxAccuracyM)) {
            return false;
        }
        if (hasLast && distanceM(lastLat, lastLon, lat, lon) < minDistanceM) {
            return false;
        }
        hasLast = true;
        lastLat = lat;
        lastLon = lon;
        return true;
    }

    public void reset() {
        hasLast = false;
    }

    /** Great-circle distance in metres (haversine). */
    public static double distanceM(double lat1, double lon1, double lat2, double lon2) {
        double dLat = Math.toRadians(lat2 - lat1);
        double dLon = Math.toRadians(lon2 - lon1);
        double h = Math.sin(dLat / 2) * Math.sin(dLat / 2)
                + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2))
                * Math.sin(dLon / 2) * Math.sin(dLon / 2);
        return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
    }
}
