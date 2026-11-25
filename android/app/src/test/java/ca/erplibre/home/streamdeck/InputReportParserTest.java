package ca.erplibre.home.streamdeck;

import static org.junit.Assert.*;
import org.junit.Test;

import java.util.List;

import ca.erplibre.home.streamdeck.InputReportParser.Event;

/**
 * HID IN reports to deck events. The offsets are python-elgato-streamdeck's
 * and DeckSession's; the hardware matrix confirms them per model.
 */
public class InputReportParserTest {

    private static DeckSpec mini() { return DeckRegistry.lookup(0x0063); }
    private static DeckSpec mk2()  { return DeckRegistry.lookup(0x0080); }
    private static DeckSpec plus() { return DeckRegistry.lookup(0x0084); }
    private static DeckSpec neo()  { return DeckRegistry.lookup(0x009a); }

    /** A 512-byte report, as the readers allocate, starting with {@code head}. */
    private static byte[] report(int... head) {
        byte[] b = new byte[512];
        for (int i = 0; i < head.length; i++) b[i] = (byte) head[i];
        return b;
    }

    private static List<Event> parse(DeckSpec spec, byte[] buf, boolean[] last) {
        return InputReportParser.parse(spec, buf, buf.length, last);
    }

    // ── keys ───────────────────────────────────────────────────────────

    @Test
    public void v1_keys_start_at_offset_1() {
        byte[] b = report(0x01, 0, 1);              // key 1 pressed
        List<Event> ev = parse(mini(), b, new boolean[6]);
        assertEquals(1, ev.size());
        assertEquals(Event.Kind.KEY, ev.get(0).kind);
        assertEquals(1, ev.get(0).index);
        assertTrue(ev.get(0).pressed);
    }

    @Test
    public void v2_keys_start_at_offset_4() {
        byte[] b = report(0x01, 0x00, 0x0F, 0x00, 0, 0, 1);   // key 2 pressed
        List<Event> ev = parse(mk2(), b, new boolean[15]);
        assertEquals(1, ev.size());
        assertEquals(2, ev.get(0).index);
        assertTrue(ev.get(0).pressed);
    }

    @Test
    public void only_transitions_are_reported() {
        boolean[] last = new boolean[15];
        byte[] down = report(0x01, 0x00, 0x0F, 0x00, 1);
        assertEquals(1, parse(mk2(), down, last).size());
        assertTrue(parse(mk2(), down, last).isEmpty());          // same snapshot
        List<Event> up = parse(mk2(), report(0x01, 0x00, 0x0F, 0x00, 0), last);
        assertEquals(1, up.size());
        assertEquals(0, up.get(0).index);
        assertFalse(up.get(0).pressed);
    }

    @Test
    public void without_a_snapshot_every_key_is_reported() {
        assertEquals(15, parse(mk2(), report(0x01, 0x00), null).size());
    }

    @Test
    public void a_short_report_stops_at_its_length() {
        byte[] b = report(0x01, 0x00, 0x0F, 0x00, 1, 1, 1);
        assertEquals(2, InputReportParser.parse(mk2(), b, 6, new boolean[15]).size());
        assertTrue(InputReportParser.parse(mk2(), b, 1, new boolean[15]).isEmpty());
    }

    /** A deck with a single report kind ignores byte 1. */
    @Test
    public void a_deck_without_subtypes_reads_any_byte_1_as_keys() {
        List<Event> ev = parse(mk2(), report(0x01, 0x03, 0x0F, 0x00, 1), new boolean[15]);
        assertEquals(1, ev.size());
        assertEquals(Event.Kind.KEY, ev.get(0).kind);
    }

    @Test
    public void a_report_id_other_than_1_is_ignored() {
        assertTrue(parse(mk2(), report(0x02, 0x00, 0, 0, 1), new boolean[15]).isEmpty());
    }

    // ── Plus dials ─────────────────────────────────────────────────────

    @Test
    public void plus_dial_press_reports_every_dial() {
        List<Event> ev = parse(plus(), report(0x01, 0x03, 0, 0, 0x00, 0, 1, 0, 0), new boolean[8]);
        assertEquals(4, ev.size());
        assertEquals(Event.Kind.DIAL_PRESS, ev.get(1).kind);
        assertEquals(1, ev.get(1).index);
        assertTrue(ev.get(1).pressed);
        assertFalse(ev.get(0).pressed);
    }

    @Test
    public void plus_dial_rotation_is_a_signed_delta_and_zero_is_skipped() {
        List<Event> ev = parse(plus(), report(0x01, 0x03, 0, 0, 0x01, 0xFF, 0, 3, 0x80), new boolean[8]);
        assertEquals(3, ev.size());
        assertEquals(Event.Kind.DIAL_ROTATE, ev.get(0).kind);
        assertEquals(0, ev.get(0).index);
        assertEquals(-1, ev.get(0).delta);
        assertEquals(2, ev.get(1).index);
        assertEquals(3, ev.get(1).delta);
        assertEquals(3, ev.get(2).index);
        assertEquals(-128, ev.get(2).delta);
    }

    @Test
    public void plus_subtype_0_is_a_key_report() {
        List<Event> ev = parse(plus(), report(0x01, 0x00, 8, 0, 0, 0, 0, 1), new boolean[8]);
        assertEquals(1, ev.size());
        assertEquals(Event.Kind.KEY, ev.get(0).kind);
        assertEquals(3, ev.get(0).index);
    }

    // ── Plus LCD touch ─────────────────────────────────────────────────

    @Test
    public void plus_lcd_short_and_long_touch_carry_x_and_y() {
        Event e = parse(plus(), report(0x01, 0x02, 0, 0, 1, 0, 0x20, 0x03, 50, 0), null).get(0);
        assertEquals(Event.Kind.LCD_TOUCH, e.kind);
        assertEquals("short", e.touchType);
        assertEquals(800, e.x);
        assertEquals(50, e.y);
        assertFalse(e.hasEnd);
        assertEquals("long", parse(plus(), report(0x01, 0x02, 0, 0, 2), null).get(0).touchType);
    }

    @Test
    public void plus_lcd_drag_carries_its_end() {
        Event e = parse(plus(),
            report(0x01, 0x02, 0, 0, 3, 0, 10, 0, 20, 0, 0x2C, 0x01, 90, 0), null).get(0);
        assertEquals("drag", e.touchType);
        assertEquals(10, e.x);
        assertEquals(20, e.y);
        assertTrue(e.hasEnd);
        assertEquals(300, e.xEnd);
        assertEquals(90, e.yEnd);
    }

    @Test
    public void lcd_touch_needs_an_lcd() {
        // The Neo has subtypes but no LCD: 0x02 reports nothing.
        assertTrue(parse(neo(), report(0x01, 0x02, 0, 0, 1), new boolean[8]).isEmpty());
    }

    // ── Neo touch points ───────────────────────────────────────────────

    @Test
    public void neo_touch_points_follow_the_bitmask_of_byte_5() {
        List<Event> ev = parse(neo(), report(0x01, 0x04, 0, 0, 0, 0b10), new boolean[8]);
        assertEquals(2, ev.size());
        assertEquals(Event.Kind.NEO_TOUCH, ev.get(0).kind);
        assertEquals(0, ev.get(0).index);
        assertFalse(ev.get(0).pressed);
        assertEquals(1, ev.get(1).index);
        assertTrue(ev.get(1).pressed);
    }

    @Test
    public void dial_reports_need_dials() {
        assertTrue(parse(neo(), report(0x01, 0x03, 0, 0, 0, 1), new boolean[8]).isEmpty());
    }
}
