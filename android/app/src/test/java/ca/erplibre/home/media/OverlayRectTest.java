package ca.erplibre.home.media;

import static org.junit.Assert.assertArrayEquals;

import org.junit.Test;

/** The page's video box, in CSS px from the WebView's corner, as pixels in the overlay's host. */
public class OverlayRectTest {

    @Test
    public void css_pixels_scale_by_the_density_and_shift_by_the_offset() {
        assertArrayEquals(new int[] {0, 234, 1080, 608}, OverlayRect.toPixels(0, 56, 360, 202.5, 3.0f, 0, 66));
        assertArrayEquals(new int[] {42, 0, 200, 100}, OverlayRect.toPixels(16, 0, 100, 50, 2.0f, 10, 0));
    }

    @Test
    public void the_host_offset_is_not_counted_twice() {
        assertArrayEquals(new int[] {0, 0}, OverlayRect.offset(new int[] {0, 84}, new int[] {0, 84}));
        assertArrayEquals(new int[] {10, 66}, OverlayRect.offset(new int[] {10, 150}, new int[] {0, 84}));
    }
}
