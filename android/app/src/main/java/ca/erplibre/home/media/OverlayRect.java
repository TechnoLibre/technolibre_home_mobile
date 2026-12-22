package ca.erplibre.home.media;

/**
 * The page's video box as pixels of the overlay's host.
 *
 * The page measures the box in CSS px from the WebView's top-left corner;
 * toPixels scales it by the display density and shifts it by the WebView's
 * position in the host, which offset gives as the difference of their
 * locations in the window, so a margin or an offset of the content view is
 * counted once. Every value is rounded to the nearest pixel. Plain Java.
 */
final class OverlayRect {

    private OverlayRect() {}

    /** {web.x - host.x, web.y - host.y}: where the WebView lies in the host. */
    static int[] offset(int[] webInWindow, int[] hostInWindow) {
        return new int[] {webInWindow[0] - hostInWindow[0], webInWindow[1] - hostInWindow[1]};
    }

    /** {left, top, width, height} in host pixels of a box of CSS px from the WebView's corner. */
    static int[] toPixels(double cssX, double cssY, double cssW, double cssH, float density,
                          int offsetLeft, int offsetTop) {
        return new int[] {
            (int) Math.round(cssX * density) + offsetLeft,
            (int) Math.round(cssY * density) + offsetTop,
            (int) Math.round(cssW * density),
            (int) Math.round(cssH * density),
        };
    }
}
