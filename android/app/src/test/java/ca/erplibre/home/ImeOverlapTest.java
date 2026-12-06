package ca.erplibre.home;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class ImeOverlapTest {

    // A 2880 px window at density 3.5: status bar 98 px, navigation bar 168 px.
    private static final int WINDOW = 2880;
    private static final float DENSITY = 3.5f;

    @Test
    public void webViewAboveTheNavigationBarCountsFromItsOwnBottom() {
        // The WebView ends above the 3-button bar; the IME inset counts from the window's bottom
        int webViewBottom = WINDOW - 168;
        int ime = 1176;
        // IME top at 1704 px: 1008 px of the WebView covered, 288 CSS px, not ime / density (336)
        assertEquals(288, ImeOverlap.overlapCssPx(webViewBottom, WINDOW, ime, true, DENSITY));
    }

    @Test
    public void webViewDownToTheWindowBottomGetsTheWholeImeHeight() {
        // Gesture navigation, or a bottom margin dropped while the IME shows
        assertEquals(336, ImeOverlap.overlapCssPx(WINDOW, WINDOW, 1176, true, DENSITY));
    }

    @Test
    public void tallerImeRaisesTheOverlapByTheSameAmount() {
        // An emoji panel or a suggestion strip: 140 px more of IME, 40 CSS px more covered
        int webViewBottom = WINDOW - 168;
        assertEquals(328, ImeOverlap.overlapCssPx(webViewBottom, WINDOW, 1176 + 140, true, DENSITY));
    }

    @Test
    public void hiddenOrFloatingImeCoversNothing() {
        assertEquals(0, ImeOverlap.overlapCssPx(WINDOW - 168, WINDOW, 1176, false, DENSITY));
        assertEquals(0, ImeOverlap.overlapCssPx(WINDOW - 168, WINDOW, 0, true, DENSITY));
    }

    @Test
    public void imeShorterThanTheBandBelowTheWebViewCoversNothing() {
        assertEquals(0, ImeOverlap.overlapCssPx(WINDOW - 168, WINDOW, 100, true, DENSITY));
    }

    @Test
    public void noDensityCoversNothing() {
        assertEquals(0, ImeOverlap.overlapCssPx(WINDOW, WINDOW, 1176, true, 0f));
    }

    @Test
    public void scriptStoresAndDispatchesTheOverlap() {
        String s = ImeOverlap.script(288);
        assertTrue(s.contains("window.erplibreImeOverlap=288;"));
        assertTrue(s.contains("new CustomEvent(\"erplibre:imeoverlap\",{detail:{overlap:288}})"));
        assertTrue(s.startsWith("try{") && s.endsWith("}catch(e){}"));
    }
}
