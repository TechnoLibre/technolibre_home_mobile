package ca.erplibre.home.streamdeck;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Turns one HID IN report into the deck events DeckSession emits; free of
 * Android types so JUnit covers every layout.
 *
 * Every report of interest has report id 0x01. Decks with several report
 * kinds (the Plus, the Neo) tell them apart by byte 1: 0x00 keys, 0x02
 * Plus LCD touch, 0x03 Plus dials, 0x04 Neo touch points. The others
 * only send key reports, and their byte 1 belongs to the header.
 *
 *   keys:        one byte per key, non-zero pressed, from offset 1 on gen 1
 *                (TransportKind.V1), 4 on gen 2.
 *   Plus dials:  byte 4 is 0 for a press (bytes 5.. are each dial's state)
 *                or 1 for a rotation (bytes 5.. are signed deltas, 0 none).
 *   Plus touch:  byte 4 is 1 short, 2 long, 3 drag; x and y are LE u16 at
 *                6 and 8, a drag's end at 10 and 12.
 *   Neo touch:   byte 5 is a bitmask, bit n set for touch point n pressed.
 */
final class InputReportParser {

    /** One event; the fields its kind does not use stay at their default. */
    static final class Event {
        enum Kind { KEY, DIAL_PRESS, DIAL_ROTATE, LCD_TOUCH, NEO_TOUCH }

        final Kind kind;
        /** Key, dial or touch point index; 0 for an LCD touch. */
        final int index;
        final boolean pressed;
        /** DIAL_ROTATE: signed steps, never 0. */
        final int delta;
        /** LCD_TOUCH: "short", "long" or "drag". */
        final String touchType;
        final int x, y;
        /** LCD_TOUCH of kind drag: xEnd and yEnd are set. */
        final boolean hasEnd;
        final int xEnd, yEnd;

        private Event(Kind kind, int index, boolean pressed, int delta, String touchType,
                      int x, int y, boolean hasEnd, int xEnd, int yEnd) {
            this.kind = kind;
            this.index = index;
            this.pressed = pressed;
            this.delta = delta;
            this.touchType = touchType;
            this.x = x;
            this.y = y;
            this.hasEnd = hasEnd;
            this.xEnd = xEnd;
            this.yEnd = yEnd;
        }

        static Event pressed(Kind kind, int index, boolean pressed) {
            return new Event(kind, index, pressed, 0, null, 0, 0, false, 0, 0);
        }
    }

    private InputReportParser() {}

    /**
     * The events of the first {@code len} bytes of {@code buf}. Key events
     * are transitions only: {@code lastKeyPressed}, one entry per key, holds
     * the state last reported and is updated; null reports every key the
     * report carries. Dial and touch reports read their fixed offsets in
     * {@code buf}, which the readers size for the largest report.
     */
    static List<Event> parse(DeckSpec spec, byte[] buf, int len, boolean[] lastKeyPressed) {
        if (len < 2) return Collections.emptyList();
        int reportId = buf[0] & 0xFF;
        if (reportId != 0x01) return Collections.emptyList();
        int subType = buf[1] & 0xFF;
        boolean hasReportSubtypes = spec.dialCount > 0 || spec.touchPoints > 0;
        List<Event> out = new ArrayList<>();

        if (!hasReportSubtypes || subType == 0x00) {
            int offset = (spec.transport == DeckSpec.TransportKind.V2) ? 4 : 1;
            for (int k = 0; k < spec.keyCount; k++) {
                if (offset + k >= len) break;
                boolean pressed = buf[offset + k] != 0;
                if (lastKeyPressed != null && k < lastKeyPressed.length) {
                    if (lastKeyPressed[k] == pressed) continue;
                    lastKeyPressed[k] = pressed;
                }
                out.add(Event.pressed(Event.Kind.KEY, k, pressed));
            }
        } else if (subType == 0x03 && spec.dialCount > 0) {
            int kind = buf[4] & 0xFF;
            for (int d = 0; d < spec.dialCount; d++) {
                int v = buf[5 + d] & 0xFF;
                if (kind == 0x00) {
                    out.add(Event.pressed(Event.Kind.DIAL_PRESS, d, v != 0));
                } else if (kind == 0x01) {
                    int delta = (v >= 0x80) ? v - 0x100 : v;
                    if (delta == 0) continue;
                    out.add(new Event(Event.Kind.DIAL_ROTATE, d, false, delta, null,
                        0, 0, false, 0, 0));
                }
            }
        } else if (subType == 0x02 && spec.lcdW > 0) {
            int kind = buf[4] & 0xFF;
            String type = kind == 1 ? "short" : kind == 2 ? "long" : "drag";
            boolean drag = kind == 3;
            out.add(new Event(Event.Kind.LCD_TOUCH, 0, false, 0, type,
                le16(buf, 6), le16(buf, 8),
                drag, drag ? le16(buf, 10) : 0, drag ? le16(buf, 12) : 0));
        } else if (subType == 0x04 && spec.touchPoints > 0) {
            int mask = buf[5] & 0xFF;
            for (int t = 0; t < spec.touchPoints; t++) {
                out.add(Event.pressed(Event.Kind.NEO_TOUCH, t, (mask & (1 << t)) != 0));
            }
        }
        return out;
    }

    private static int le16(byte[] b, int off) {
        return (b[off] & 0xFF) | ((b[off + 1] & 0xFF) << 8);
    }
}
