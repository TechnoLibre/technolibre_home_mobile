package ca.erplibre.home.streamdeck;

import static org.junit.Assert.*;
import org.junit.Test;

/** Bytes of the SET_REPORT feature reports DeckSession sends on EP0. */
public class FeatureReportsTest {

    private static final DeckSpec.TransportKind V1 = DeckSpec.TransportKind.V1;
    private static final DeckSpec.TransportKind V2 = DeckSpec.TransportKind.V2;

    private static void assertStarts(byte[] expected, byte[] actual) {
        for (int i = 0; i < expected.length; i++) {
            assertEquals("byte " + i, expected[i], actual[i]);
        }
        for (int i = expected.length; i < actual.length; i++) {
            assertEquals("padding byte " + i, 0, actual[i]);
        }
    }

    @Test
    public void every_report_is_a_hid_set_report_on_the_feature_type() {
        assertEquals(0x21, FeatureReports.REQUEST_TYPE);
        assertEquals(0x09, FeatureReports.REQUEST);
    }

    @Test
    public void v2_brightness_is_03_08_percent() {
        FeatureReports.Report r = FeatureReports.brightness(V2, 42);
        assertEquals(32, r.bytes.length);
        assertStarts(new byte[] {0x03, 0x08, 42}, r.bytes);
        assertEquals(0x0303, r.wValue);
    }

    @Test
    public void brightness_is_clamped_to_0_100() {
        assertEquals(100, FeatureReports.brightness(V2, 250).bytes[2]);
        assertEquals(0, FeatureReports.brightness(V2, -5).bytes[2]);
        assertEquals(100, FeatureReports.brightness(V1, 101).bytes[5]);
        assertEquals(0, FeatureReports.brightness(V1, -1).bytes[5]);
    }

    @Test
    public void v2_reset_is_03_02() {
        FeatureReports.Report r = FeatureReports.reset(V2);
        assertEquals(32, r.bytes.length);
        assertStarts(new byte[] {0x03, 0x02}, r.bytes);
        assertEquals(0x0303, r.wValue);
    }

    @Test
    public void v1_brightness_is_05_55_aa_d1_01_percent() {
        FeatureReports.Report r = FeatureReports.brightness(V1, 70);
        assertEquals(17, r.bytes.length);
        assertStarts(new byte[] {0x05, 0x55, (byte) 0xAA, (byte) 0xD1, 0x01, 70}, r.bytes);
        assertEquals(0x0305, r.wValue);
    }

    @Test
    public void v1_reset_is_0b_63() {
        FeatureReports.Report r = FeatureReports.reset(V1);
        assertEquals(17, r.bytes.length);
        assertStarts(new byte[] {0x0B, 0x63}, r.bytes);
        assertEquals(0x030B, r.wValue);
    }
}
