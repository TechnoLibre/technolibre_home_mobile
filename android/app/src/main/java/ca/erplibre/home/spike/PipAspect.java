package ca.erplibre.home.spike;

/**
 * Aspect ratio of the call spike's picture-in-picture window, as a reduced
 * numerator and denominator, from the remote video's size in pixels.
 *
 * enterPictureInPictureMode throws IllegalArgumentException for a ratio
 * outside 1:2.39 to 2.39:1, so a wider or taller video is clamped to the
 * nearer bound (239:100 or 100:239). A missing or non-positive size, the
 * case before the first remote frame, gives 16:9. Plain Java, so the JVM
 * tests run it without the Android Rational.
 */
final class PipAspect {

    /** Android's widest PiP ratio, 2.39:1, as 239:100. */
    static final int WIDE_NUM = 239;
    static final int WIDE_DEN = 100;

    final int num;
    final int den;

    private PipAspect(int num, int den) {
        int g = gcd(num, den);
        this.num = num / g;
        this.den = den / g;
    }

    static PipAspect of(Integer width, Integer height) {
        if (width == null || height == null || width <= 0 || height <= 0) return new PipAspect(16, 9);
        long w = width;
        long h = height;
        if (w * WIDE_DEN > h * WIDE_NUM) return new PipAspect(WIDE_NUM, WIDE_DEN);
        if (w * WIDE_NUM < h * WIDE_DEN) return new PipAspect(WIDE_DEN, WIDE_NUM);
        return new PipAspect(width, height);
    }

    private static int gcd(int a, int b) {
        while (b != 0) {
            int t = a % b;
            a = b;
            b = t;
        }
        return a;
    }

    @Override
    public String toString() {
        return num + ":" + den;
    }
}
