package ca.erplibre.home;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/** Pure conversions behind HardwarePlugin, run without Android. */
public class HardwareMathTest {

    @Test
    public void facing_names_each_lens() {
        assertEquals("front", HardwareMath.facing(0));
        assertEquals("back", HardwareMath.facing(1));
        assertEquals("external", HardwareMath.facing(2));
        assertEquals("unknown", HardwareMath.facing(7));
    }

    @Test
    public void hardware_level_names_each_level() {
        assertEquals("legacy", HardwareMath.hardwareLevel(2));
        assertEquals("limited", HardwareMath.hardwareLevel(0));
        assertEquals("full", HardwareMath.hardwareLevel(1));
        assertEquals("level_3", HardwareMath.hardwareLevel(3));
        assertEquals("external", HardwareMath.hardwareLevel(4));
        assertEquals("unknown", HardwareMath.hardwareLevel(9));
    }

    @Test
    public void capabilities_keep_a_fixed_order() {
        assertEquals(
            Arrays.asList("raw", "depth", "logical_multi_camera", "motion_tracking",
                "ultra_high_resolution", "monochrome"),
            HardwareMath.capabilities(new int[] {1, 12, 16, 11, 10, 8, 3, 0}));
        assertEquals(Collections.emptyList(), HardwareMath.capabilities(null));
    }

    @Test
    public void previewable_needs_backward_compatible() {
        assertTrue(HardwareMath.previewable(new int[] {0, 8}));
        assertFalse(HardwareMath.previewable(new int[] {8}));
        assertFalse(HardwareMath.previewable(null));
    }

    @Test
    public void megapixels_one_decimal() {
        assertEquals(12.2, HardwareMath.megapixels(4032, 3024), 0.0);
        assertNull(HardwareMath.megapixels(0, 3024));
    }

    @Test
    public void fov_from_sensor_width_and_focal() {
        assertEquals(77.3, HardwareMath.horizontalFovDeg(6.4, 4.0), 0.05);
        assertNull(HardwareMath.horizontalFovDeg(0, 4));
        assertNull(HardwareMath.horizontalFovDeg(6.4, 0));
    }

    @Test
    public void strength_only_api33_and_more_than_one_level() {
        assertTrue(HardwareMath.strengthAdjustable(33, 5));
        assertFalse(HardwareMath.strengthAdjustable(32, 5));
        assertFalse(HardwareMath.strengthAdjustable(33, 1));
    }

    @Test
    public void clamp_strength() {
        assertEquals(5, HardwareMath.clampStrength(7, 5, 3));
        assertEquals(1, HardwareMath.clampStrength(0, 5, 3));
        assertEquals(2, HardwareMath.clampStrength(2.9, 5, 3));
        assertEquals(3, HardwareMath.clampStrength("x", 5, 3));
        assertEquals(3, HardwareMath.clampStrength(null, 5, 3));
    }

    @Test
    public void clamp_vibration() {
        assertEquals(300L, HardwareMath.clampVibrateMs(null));
        assertEquals(10L, HardwareMath.clampVibrateMs(5));
        assertEquals(1000L, HardwareMath.clampVibrateMs(5000));
        assertEquals(120L, HardwareMath.clampVibrateMs(120));
        assertEquals(-1, HardwareMath.clampAmplitude(null));
        assertEquals(1, HardwareMath.clampAmplitude(0));
        assertEquals(255, HardwareMath.clampAmplitude(300));
        assertEquals(128, HardwareMath.clampAmplitude(128));
    }

    @Test
    public void hold_loops_from_an_off_entry_under_a_30_s_cap() {
        assertEquals(30_000L, HardwareMath.HOLD_MAX_MS);
        // The API 24-25 loop reads the repeat entry as an off: it must be an even, zero-length one
        assertEquals(0, HardwareMath.HOLD_REPEAT % 2);
        assertEquals(0L, HardwareMath.HOLD_TIMINGS[HardwareMath.HOLD_REPEAT]);
        assertEquals(2, HardwareMath.HOLD_TIMINGS.length);
        assertTrue(HardwareMath.HOLD_TIMINGS[1] > 0);
    }

    @Test
    public void pattern_is_three_pulses_played_once() {
        long[] t = HardwareMath.PATTERN_TIMINGS;
        assertEquals(6, t.length);
        assertEquals(0L, t[0]);
        for (int i = 1; i < t.length; i += 2) assertTrue(t[i] > 0);
        assertEquals(-1, HardwareMath.NO_REPEAT);
    }

    @Test
    public void on_off_amplitudes_silence_the_off_entries() {
        assertArrayEquals(new int[] {0, 80, 0, 80, 0, 80},
            HardwareMath.onOffAmplitudes(HardwareMath.PATTERN_TIMINGS, 80));
        assertArrayEquals(new int[] {0, -1},
            HardwareMath.onOffAmplitudes(HardwareMath.HOLD_TIMINGS, HardwareMath.DEFAULT_AMPLITUDE));
    }

    @Test
    public void audio_kind_groups_types() {
        assertEquals("speaker", HardwareMath.audioKind(2));
        assertEquals("earpiece", HardwareMath.audioKind(1));
        assertEquals("builtin_mic", HardwareMath.audioKind(15));
        assertEquals("wired", HardwareMath.audioKind(4));
        assertEquals("usb", HardwareMath.audioKind(22));
        assertEquals("bluetooth", HardwareMath.audioKind(8));
        assertEquals("bluetooth", HardwareMath.audioKind(26));
        assertEquals("hdmi", HardwareMath.audioKind(9));
        assertEquals("telephony", HardwareMath.audioKind(18));
        assertEquals("hearing_aid", HardwareMath.audioKind(23));
        assertEquals("other", HardwareMath.audioKind(99));
    }

    @Test
    public void vendor_sensor_by_type_or_string() {
        assertFalse(HardwareMath.isVendorSensor(1, "android.sensor.accelerometer"));
        assertTrue(HardwareMath.isVendorSensor(65537, "com.example.sensor.squeeze"));
        assertTrue(HardwareMath.isVendorSensor(70000, null));
        assertFalse(HardwareMath.isVendorSensor(5, ""));
    }

    @Test
    public void presence_keys_in_ui_order() {
        List<String> keys = new ArrayList<>();
        for (String[] row : HardwareMath.PRESENCE_FEATURES) keys.add(row[0]);
        assertEquals(
            Arrays.asList("fingerprint", "face", "iris", "infrared", "uwb", "bluetooth_le",
                "wifi_rtt", "wifi_aware", "usb_host", "usb_accessory", "nfc"),
            keys);
    }

    @Test
    public void watch_set_registers_on_first_owner_and_unregisters_on_last() {
        HardwareMath.WatchSet set = new HardwareMath.WatchSet();
        assertTrue(set.add("a"));
        assertFalse(set.add("a"));
        assertFalse(set.add("b"));
        assertFalse(set.remove("a"));
        assertTrue(set.remove("b"));
        assertFalse(set.remove("b"));
        assertFalse(set.add(null));
        assertTrue(set.isEmpty());
    }
}
