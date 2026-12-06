package ca.erplibre.home;

import java.util.Locale;

/**
 * Arithmetic and page script of the soft keyboard's overlap on the WebView
 * (MainActivity.publishImeOverlap), free of Android classes for JUnit.
 *
 * The keyboard plugin's keyboardHeight is the IME's bottom inset, counted
 * from the window's bottom: it includes the navigation bar, and whatever
 * else lies between the WebView's bottom and the window's bottom. The
 * overlap counts from the WebView's own bottom instead, so the page gets
 * the height of its viewport the keyboard really covers.
 */
final class ImeOverlap {

    /** The window event the page hears; its detail is {overlap: CSS px}. */
    static final String EVENT = "erplibre:imeoverlap";
    /** The window property that holds the last overlap sent, for a screen mounted later. */
    static final String PROPERTY = "erplibreImeOverlap";

    private ImeOverlap() {}

    /**
     * The height, in CSS px, of the WebView's bottom the IME covers: the
     * distance from the IME's top (windowHeightPx - imeBottomPx, in window
     * coordinates) down to the WebView's bottom (viewBottomPx, in window
     * coordinates), divided by the density and rounded. 0 when the IME is
     * hidden, reports no bottom inset (a floating keyboard) or ends above
     * the WebView's bottom; never negative.
     */
    static int overlapCssPx(int viewBottomPx, int windowHeightPx, int imeBottomPx, boolean imeVisible, float density) {
        if (!imeVisible || imeBottomPx <= 0 || density <= 0) return 0;
        int imeTop = windowHeightPx - imeBottomPx;
        return Math.max(0, Math.round((viewBottomPx - imeTop) / density));
    }

    /** The script that stores the overlap in PROPERTY and dispatches EVENT with it; it never throws. */
    static String script(int overlap) {
        return String.format(
            Locale.US,
            "try{window.%s=%d;window.dispatchEvent(new CustomEvent(\"%s\",{detail:{overlap:%d}}));}catch(e){}",
            PROPERTY, overlap, EVENT, overlap);
    }
}
