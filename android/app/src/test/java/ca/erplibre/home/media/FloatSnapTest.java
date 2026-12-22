package ca.erplibre.home.media;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * The floating video window's geometry: its size from the short edge of
 * the bounds and the video's aspect, its snap to the nearer side within
 * the bounds, the moves TalkBack asks, and what counts as a tap.
 */
public class FloatSnapTest {

    /** 144 px = 48 dp at a density of 3, on a 360 dp wide phone (1080 px). */
    private static final int BAR = 144;

    @Test
    public void the_window_is_under_half_of_the_short_edge_at_the_video_aspect() {
        assertArrayEquals(new int[] {486, 273 + BAR}, FloatSnap.size(1080, 2400, 1920, 1080, BAR, false));
        assertArrayEquals(new int[] {486, 273 + BAR}, FloatSnap.size(2400, 1080, null, null, BAR, false));
        assertArrayEquals(new int[] {486, 864 + BAR}, FloatSnap.size(1080, 2400, 1080, 1920, BAR, false));
    }

    /** 126 px = 48 dp at a density of 2.625, on a 411 dp wide phone (1080 px). */
    @Test
    public void the_reduced_window_is_a_quarter_of_the_short_edge() {
        assertArrayEquals(new int[] {270, 152 + 126}, FloatSnap.size(1080, 2400, 1920, 1080, 126, true));
        assertArrayEquals(new int[] {270, 480 + 126}, FloatSnap.size(1080, 2400, 1080, 1920, 126, true));
    }

    /** Below two buttons' width, the reduced window keeps that width. */
    @Test
    public void the_reduced_window_is_never_narrower_than_its_two_buttons() {
        assertArrayEquals(new int[] {288, 162 + BAR}, FloatSnap.size(1080, 2400, 1920, 1080, BAR, true));
        assertArrayEquals(new int[] {288, 512 + BAR}, FloatSnap.size(1080, 2400, 1080, 1920, BAR, true));
    }

    /**
     * The buttons sit in the bar above the video, so the whole video area
     * takes the drag and the tap: at least one bar tall and two bars wide.
     */
    @Test
    public void the_reduced_window_leaves_its_video_free_for_the_finger() {
        int[][] videos = {{1920, 1080}, {1080, 1920}, {2400, 1000}, {4, 3}};
        for (int bar : new int[] {BAR, 126, 96}) {
            for (int[] video : videos) {
                for (boolean reduced : new boolean[] {true, false}) {
                    int[] size = FloatSnap.size(1080, 2400, video[0], video[1], bar, reduced);
                    String at = bar + " " + video[0] + "x" + video[1] + " " + reduced;
                    assertTrue(at, size[0] >= 2 * bar);
                    assertTrue(at, size[1] - bar >= bar);
                }
            }
        }
    }

    @Test
    public void the_window_snaps_to_the_nearer_side() {
        assertArrayEquals(new int[] {24, 500}, FloatSnap.snap(100, 500, 486, 273, 1080, 2400, 24));
        assertArrayEquals(new int[] {570, 500}, FloatSnap.snap(700, 500, 486, 273, 1080, 2400, 24));
    }

    @Test
    public void the_window_stays_between_the_margins() {
        assertArrayEquals(new int[] {24, 24}, FloatSnap.snap(100, -50, 486, 273, 1080, 2400, 24));
        assertArrayEquals(new int[] {24, 2103}, FloatSnap.snap(100, 2300, 486, 273, 1080, 2400, 24));
    }

    /** 1080 × 2148: a 2400 px screen less an 84 px status bar and a 168 px gesture bar. */
    @Test
    public void the_window_stays_within_the_webview_bounds() {
        assertArrayEquals(new int[] {24, 1851}, FloatSnap.snap(100, 2300, 486, 273, 1080, 2148, 24));
        assertArrayEquals(new int[] {570, 500}, FloatSnap.toEdge(false, 500, 486, 273, 1080, 2148, 24));
        assertArrayEquals(new int[] {24, 1851}, FloatSnap.toEdge(true, 5000, 486, 273, 1080, 2148, 24));
    }

    @Test
    public void a_short_touch_that_barely_moves_is_a_tap() {
        assertTrue(FloatSnap.isTap(3f, -4f, 8, 120));
        assertFalse(FloatSnap.isTap(9f, 0f, 8, 120));
        assertFalse(FloatSnap.isTap(0f, 0f, 8, 300));
    }
}
