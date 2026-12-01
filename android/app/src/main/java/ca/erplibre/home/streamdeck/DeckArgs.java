package ca.erplibre.home.streamdeck;

/**
 * Guards of the plugin's info screen and LCD calls, free of Android types
 * so JUnit covers them per model. Each returns the plugin's rejection
 * code, or null when the call may go on.
 */
final class DeckArgs {

    private DeckArgs() {}

    /** "unsupported:no_infobar" on a deck without an info screen,
     *  "missing:index", "invalid_index:N" outside 0..infoBarCount-1. */
    static String infoBar(DeckSpec spec, Integer index) {
        if (spec.infoBarCount == 0) return "unsupported:no_infobar";
        if (index == null) return "missing:index";
        if (index < 0 || index >= spec.infoBarCount) return "invalid_index:" + index;
        return null;
    }

    /** "unsupported:no_lcd" on a deck without the Plus touch strip. */
    static String lcd(DeckSpec spec) {
        return spec.lcdW == 0 ? "unsupported:no_lcd" : null;
    }

    /** lcd(spec), then "missing:x_y_w_h" when a side is absent. Bounds
     *  are LcdEncoder's, checked when the job runs. */
    static String lcdRegion(DeckSpec spec, Integer x, Integer y, Integer w, Integer h) {
        String err = lcd(spec);
        if (err != null) return err;
        if (x == null || y == null || w == null || h == null) return "missing:x_y_w_h";
        return null;
    }
}
