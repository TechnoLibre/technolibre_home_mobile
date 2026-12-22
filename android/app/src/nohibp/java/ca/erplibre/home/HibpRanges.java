package ca.erplibre.home;

/**
 * The range fetch of a {@code -PnoHibp} build: it contacts nothing and
 * always fails {@code removed}. It names no host and uses no network
 * class, so the APK holds no call to the third-party service. Only the
 * signature SecurityPlugin calls exists here; the src/hibp class adds the
 * one its tests use.
 */
final class HibpRanges {

    private HibpRanges() {}

    static String fetch(String prefix) throws HibpMath.Failure {
        throw new HibpMath.Failure("removed");
    }
}
