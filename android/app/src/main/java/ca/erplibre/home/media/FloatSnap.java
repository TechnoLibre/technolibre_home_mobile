package ca.erplibre.home.media;

import ca.erplibre.home.PipAspect;

/**
 * Geometry of the floating video window, in pixels relative to the
 * overlay's host, whose bounds are the WebView's: boundsW and boundsH
 * already leave out the system bars and the display cutout.
 *
 * size: the window is a strip of bar pixels that holds its two buttons,
 * above the video's area, which no button covers, so the whole video
 * takes the finger's drag and tap. The width is FULL_RATIO of the bounds'
 * short edge, or REDUCED_RATIO once the person shrinks it, never less
 * than two bars (the buttons side by side); the video's height follows
 * its aspect (PipAspect: 16:9 while the size is unknown), never less than
 * one bar (a wider video is letterboxed). A window that would not fit the
 * bounds is scaled down at the same aspect. snap:
 * the window goes to the nearer left or right side, margin from the edge,
 * and its top is kept between the margins. toEdge: the same, to the side
 * asked (TalkBack's moves). isTap: a touch that moved less than the touch
 * slop and lasted less than TAP_MS. Plain Java.
 */
final class FloatSnap {

    /** A touch at least this long is not a tap. */
    static final long TAP_MS = 300;
    /** Width of the window, as a part of the bounds' short edge. */
    static final double FULL_RATIO = 0.45;
    /** Width of the shrunk window, as a part of the bounds' short edge. */
    static final double REDUCED_RATIO = 0.25;

    private FloatSnap() {}

    /**
     * {width, height} of the window for a video of videoW × videoH (null
     * while unknown): the height counts the bar above the video's area.
     */
    static int[] size(int boundsW, int boundsH, Integer videoW, Integer videoH, int bar, boolean reduced) {
        PipAspect aspect = PipAspect.of(videoW, videoH);
        double ratio = reduced ? REDUCED_RATIO : FULL_RATIO;
        double w = Math.max(Math.min(boundsW, boundsH) * ratio, 2.0 * bar);
        double h = w * aspect.den / aspect.num;
        double fit = Math.min(1.0, Math.min(boundsW / w, (boundsH - bar) / h));
        if (!(fit > 0)) fit = 1.0;
        long video = Math.max(Math.round(h * fit), bar);
        return new int[] {(int) Math.round(w * fit), (int) video + bar};
    }

    /** {x, y} of a w × h window left at (x, y): against the nearer side, its top between the margins. */
    static int[] snap(int x, int y, int w, int h, int boundsW, int boundsH, int margin) {
        boolean left = x + w / 2.0 < boundsW / 2.0;
        return toEdge(left, y, w, h, boundsW, boundsH, margin);
    }

    /** {x, y} of a w × h window moved against the left or right side, its top between the margins. */
    static int[] toEdge(boolean left, int y, int w, int h, int boundsW, int boundsH, int margin) {
        int x = left ? margin : boundsW - w - margin;
        int top = Math.max(margin, Math.min(y, boundsH - h - margin));
        return new int[] {Math.max(0, x), top};
    }

    /** Whether a touch that moved by (dx, dy) and lasted durationMs is a tap. */
    static boolean isTap(float dx, float dy, int slop, long durationMs) {
        return durationMs < TAP_MS && (double) dx * dx + (double) dy * dy <= (double) slop * slop;
    }
}
