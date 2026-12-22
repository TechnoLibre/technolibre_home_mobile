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

    // ── Display ──────────────────────────────────────────────────────────────

    @Test
    public void diagonal_from_pixels_and_densities() {
        // 1440 × 2880 at 538 dpi: 2.68 in × 5.35 in.
        assertEquals(5.99, HardwareMath.diagonalInches(1440, 2880, 538.0, 538.0), 0.001);
    }

    @Test
    public void diagonal_refuses_densities_it_cannot_believe() {
        assertNull(HardwareMath.diagonalInches(1440, 2880, 0, 538));
        assertNull(HardwareMath.diagonalInches(1440, 2880, 538, -1));
        assertNull(HardwareMath.diagonalInches(0, 2880, 538, 538));
        assertNull(HardwareMath.diagonalInches(1440, 2880, Double.NaN, 538));
        // xdpi and ydpi more than 10 % apart
        assertNull(HardwareMath.diagonalInches(1440, 2880, 400, 538));
        // A diagonal below 2.5 in or above 16 in
        assertNull(HardwareMath.diagonalInches(1440, 2880, 2000, 2000));
        assertNull(HardwareMath.diagonalInches(1440, 2880, 100, 100));
        assertEquals(6.0, HardwareMath.diagonalInches(1440, 2880, 510, 560), 0.5);
    }

    @Test
    public void refresh_rates_rounded_distinct_ascending() {
        assertEquals(Arrays.asList(60, 90),
            HardwareMath.refreshRates(new float[] {90.0f, 59.94f, 60.0f, 0f, -1f}));
        assertEquals(Collections.emptyList(), HardwareMath.refreshRates(null));
    }

    @Test
    public void hdr_types_named_in_a_fixed_order() {
        assertEquals(Arrays.asList("hdr10", "hdr10_plus", "hlg", "dolby_vision"),
            HardwareMath.hdrTypes(new int[] {1, 3, 4, 2, 2, 9}));
        assertEquals(Collections.emptyList(), HardwareMath.hdrTypes(null));
    }

    @Test
    public void cutout_sides_in_order() {
        assertEquals(Arrays.asList("top"), HardwareMath.cutoutSides(true, false, false, false));
        assertEquals(Arrays.asList("top", "bottom", "left", "right"),
            HardwareMath.cutoutSides(true, true, true, true));
        assertEquals(Collections.emptyList(), HardwareMath.cutoutSides(false, false, false, false));
    }

    @Test
    public void natural_orientation_undoes_a_quarter_turn() {
        assertEquals("portrait", HardwareMath.naturalOrientation(0, 1080, 2160));
        assertEquals("portrait", HardwareMath.naturalOrientation(1, 2160, 1080));
        assertEquals("portrait", HardwareMath.naturalOrientation(2, 1080, 2160));
        assertEquals("landscape", HardwareMath.naturalOrientation(0, 2560, 1600));
        assertEquals("landscape", HardwareMath.naturalOrientation(3, 1600, 2560));
        assertEquals("portrait", HardwareMath.naturalOrientation(0, 1000, 1000));
    }

    @Test
    public void multitouch_names_the_strongest_feature() {
        assertEquals("five_plus", HardwareMath.multitouch(true, true, true, true));
        assertEquals("two_distinct", HardwareMath.multitouch(false, true, true, true));
        assertEquals("two", HardwareMath.multitouch(false, false, true, true));
        assertEquals("single", HardwareMath.multitouch(false, false, false, true));
        assertEquals("none", HardwareMath.multitouch(false, false, false, false));
    }

    // ── Battery ──────────────────────────────────────────────────────────────

    @Test
    public void design_capacity_ignores_the_aosp_placeholder_and_zero() {
        assertEquals("unreadable", HardwareMath.designCapacitySource(null));
        assertEquals("not_set", HardwareMath.designCapacitySource(0.0));
        assertEquals("not_set", HardwareMath.designCapacitySource(-5.0));
        assertEquals("not_set", HardwareMath.designCapacitySource(Double.NaN));
        assertEquals("not_set", HardwareMath.designCapacitySource(1000.0));
        assertEquals("profile", HardwareMath.designCapacitySource(3520.0));
        assertNull(HardwareMath.designCapacityMah(1000.0));
        assertNull(HardwareMath.designCapacityMah(null));
        assertEquals(Integer.valueOf(3521), HardwareMath.designCapacityMah(3520.6));
    }

    @Test
    public void charge_counter_and_cycles_unsupported_read_null() {
        assertNull(HardwareMath.chargeCounterUah(Integer.MIN_VALUE));
        assertNull(HardwareMath.chargeCounterUah(0));
        assertEquals(Integer.valueOf(2_400_000), HardwareMath.chargeCounterUah(2_400_000));
        assertNull(HardwareMath.cycleCount(-1));
        assertEquals(Integer.valueOf(0), HardwareMath.cycleCount(0));
        assertEquals(Integer.valueOf(412), HardwareMath.cycleCount(412));
    }

    @Test
    public void estimated_full_capacity_only_from_half_charge_and_in_range() {
        assertEquals(Integer.valueOf(3000), HardwareMath.estimatedFullMah(2_400_000, 80));
        assertEquals(Integer.valueOf(2900), HardwareMath.estimatedFullMah(2_900_000, 100));
        assertNull(HardwareMath.estimatedFullMah(1_000_000, 49));
        assertNull(HardwareMath.estimatedFullMah(2_400_000, 101));
        assertNull(HardwareMath.estimatedFullMah(null, 80));
        assertNull(HardwareMath.estimatedFullMah(2_400_000, null));
        // Below 500 mAh or above 30 000 mAh
        assertNull(HardwareMath.estimatedFullMah(200_000, 50));
        assertNull(HardwareMath.estimatedFullMah(40_000_000, 100));
    }

    @Test
    public void estimated_health_needs_both_capacities() {
        assertEquals(Integer.valueOf(82), HardwareMath.estimatedHealthPct(2870, 3520));
        assertNull(HardwareMath.estimatedHealthPct(null, 3520));
        assertNull(HardwareMath.estimatedHealthPct(2870, null));
        assertNull(HardwareMath.estimatedHealthPct(2870, 0));
    }

    // ── Chip ─────────────────────────────────────────────────────────────────

    @Test
    public void core_parts_from_the_kernel_table() {
        assertEquals("Cortex-A53", HardwareMath.corePart(0x41, 0xd03));
        assertEquals("Cortex-X4", HardwareMath.corePart(0x41, 0xd82));
        assertEquals("Kryo 2xx Gold", HardwareMath.corePart(0x51, 0x800));
        assertEquals("Kryo 2xx Silver", HardwareMath.corePart(0x51, 0x801));
        assertEquals("Kryo 3xx Gold", HardwareMath.corePart(0x51, 0x802));
        assertEquals("Kryo 4xx Silver", HardwareMath.corePart(0x51, 0x805));
        assertNull(HardwareMath.corePart(0x51, 0xd03));
        assertNull(HardwareMath.corePart(0x41, 0x800));
        assertNull(HardwareMath.corePart(null, 0xd03));
        assertNull(HardwareMath.corePart(0x41, null));
        assertEquals(25, HardwareMath.corePartCount());
    }

    @Test
    public void known_or_null_drops_build_unknown_and_blanks() {
        assertNull(HardwareMath.knownOrNull(null));
        assertNull(HardwareMath.knownOrNull(" "));
        assertNull(HardwareMath.knownOrNull("unknown"));
        assertNull(HardwareMath.knownOrNull("UNKNOWN"));
        assertEquals("SM8250", HardwareMath.knownOrNull(" SM8250 "));
    }

    @Test
    public void cpu_list_ranges_and_singles() {
        assertEquals(Arrays.asList(0, 1, 2, 3, 4, 5, 6, 7), HardwareMath.parseCpuList("0-7\n"));
        assertEquals(Arrays.asList(0, 1, 2, 3, 6), HardwareMath.parseCpuList("0-3,6"));
        assertEquals(Arrays.asList(0), HardwareMath.parseCpuList("0"));
        assertEquals(Collections.emptyList(), HardwareMath.parseCpuList(null));
        assertEquals(Collections.emptyList(), HardwareMath.parseCpuList("x"));
        assertEquals(Collections.emptyList(), HardwareMath.parseCpuList("3-1"));
        assertEquals(Collections.emptyList(), HardwareMath.parseCpuList("0-100000"));
    }

    @Test
    public void cpuinfo_keeps_hardware_and_parts_only() {
        String text = "processor\t: 0\nBogoMIPS\t: 38.40\nFeatures\t: fp asimd\n"
            + "CPU implementer\t: 0x51\nCPU architecture: 8\nCPU part\t: 0x801\n\n"
            + "processor\t: 4\nCPU implementer\t: 0x51\nCPU part\t: 0x800\n\n"
            + "Hardware\t: Example Chip X1\n";
        HardwareMath.Cpuinfo info = HardwareMath.parseCpuinfo(text);
        assertEquals("Example Chip X1", info.hardware);
        assertEquals(Arrays.asList(0, 4), new ArrayList<>(info.parts.keySet()));
        assertArrayEquals(new Integer[] {0x51, 0x801}, info.parts.get(0));
        assertArrayEquals(new Integer[] {0x51, 0x800}, info.parts.get(4));
    }

    @Test
    public void cpuinfo_without_hardware_line_or_parts() {
        // The mainline arm64 kernel writes no Hardware line; a 32-bit one names "Processor".
        HardwareMath.Cpuinfo info = HardwareMath.parseCpuinfo(
            "Processor\t: AArch64 Processor rev 4\nprocessor\t: 0\nCPU part\t: zz\n");
        assertNull(info.hardware);
        assertArrayEquals(new Integer[] {null, null}, info.parts.get(0));
        assertNull(HardwareMath.parseCpuinfo(null).hardware);
    }

    @Test
    public void clusters_group_by_frequency_and_name_fastest_first() {
        List<HardwareMath.Core> cores = new ArrayList<>();
        for (int i = 0; i < 4; i++) cores.add(new HardwareMath.Core(i, 300_000L, 1_900_800L, "Kryo 2xx Silver"));
        for (int i = 4; i < 8; i++) cores.add(new HardwareMath.Core(i, 300_000L, 2_457_600L, "Kryo 2xx Gold"));
        cores.add(new HardwareMath.Core(8, null, null, null));
        List<HardwareMath.Cluster> groups = HardwareMath.coreClusters(cores);
        assertEquals(3, groups.size());
        assertEquals(4, groups.get(0).count);
        assertEquals(Long.valueOf(2_457_600L), groups.get(0).maxKhz);
        assertEquals("Kryo 2xx Gold", groups.get(0).name);
        assertEquals("Kryo 2xx Silver", groups.get(1).name);
        assertEquals(1, groups.get(2).count);
        assertNull(groups.get(2).maxKhz);
        assertEquals(Collections.emptyList(), HardwareMath.coreClusters(new ArrayList<>()));
    }

    @Test
    public void khz_reads_a_positive_number_only() {
        assertEquals(Long.valueOf(1_900_800L), HardwareMath.khz("1900800\n"));
        assertNull(HardwareMath.khz("0"));
        assertNull(HardwareMath.khz("abc"));
        assertNull(HardwareMath.khz(null));
    }

    @Test
    public void vulkan_version_decodes_major_and_minor() {
        // VK_MAKE_API_VERSION(0, 1, 1, 0) and (0, 1, 3, 0)
        assertEquals("1.1", HardwareMath.vulkanVersion((1 << 22) | (1 << 12)));
        assertEquals("1.3", HardwareMath.vulkanVersion((1 << 22) | (3 << 12) | 250));
        // The variant bits 29-31 never reach the major.
        assertEquals("1.0", HardwareMath.vulkanVersion((1 << 29) | (1 << 22)));
        assertNull(HardwareMath.vulkanVersion(0));
    }

    // ── Memory ───────────────────────────────────────────────────────────────

    @Test
    public void installed_ram_rounds_up_to_a_sold_size() {
        long gib = 1L << 30;
        assertEquals(Long.valueOf(4 * gib), HardwareMath.installedRamEstimate((long) (3.7 * gib)));
        assertEquals(Long.valueOf(4 * gib), HardwareMath.installedRamEstimate(4 * gib));
        assertEquals(Long.valueOf((long) (1.5 * gib)), HardwareMath.installedRamEstimate((long) (1.3 * gib)));
        assertEquals(Long.valueOf(6 * gib), HardwareMath.installedRamEstimate((long) (5.5 * gib)));
        assertEquals(Long.valueOf(12 * gib), HardwareMath.installedRamEstimate((long) (11.2 * gib)));
        assertEquals(Long.valueOf(33 * gib), HardwareMath.installedRamEstimate((long) (32.5 * gib)));
        assertNull(HardwareMath.installedRamEstimate(0));
    }

    // ── Boot properties ──────────────────────────────────────────────────────

    @Test
    public void boot_props_whitelist_in_output_order() {
        assertEquals(
            Arrays.asList("ro.boot.verifiedbootstate", "ro.boot.flash.locked",
                "ro.boot.vbmeta.device_state", "ro.boot.veritymode", "ro.oem_unlock_supported",
                "sys.oem_unlock_allowed", "ro.bootloader", "ro.board.platform", "ro.soc.model",
                "ro.boot.slot_suffix", "ro.treble.enabled", "ro.boot.dynamic_partitions"),
            Arrays.asList(HardwareMath.BOOT_PROPS));
        assertTrue(HardwareMath.isBootProp("ro.boot.verifiedbootstate"));
        assertFalse(HardwareMath.isBootProp("ro.serialno"));
        assertFalse(HardwareMath.isBootProp(null));
    }

    @Test
    public void only_read_only_props_are_cached() {
        assertTrue(HardwareMath.cacheable("ro.boot.flash.locked"));
        assertFalse(HardwareMath.cacheable("sys.oem_unlock_allowed"));
        assertFalse(HardwareMath.cacheable(null));
    }

    @Test
    public void empty_prop_reads_null() {
        assertNull(HardwareMath.propValue(""));
        assertNull(HardwareMath.propValue("  "));
        assertNull(HardwareMath.propValue(null));
        assertEquals("green", HardwareMath.propValue("green"));
    }

    @Test
    public void getprop_lines_outside_the_whitelist_are_dropped() {
        assertArrayEquals(new String[] {"ro.boot.verifiedbootstate", "orange"},
            HardwareMath.getpropEntry("[ro.boot.verifiedbootstate]: [orange]"));
        assertArrayEquals(new String[] {"ro.boot.slot_suffix", ""},
            HardwareMath.getpropEntry("[ro.boot.slot_suffix]: []"));
        assertArrayEquals(new String[] {"ro.bootloader", "a]b"},
            HardwareMath.getpropEntry("[ro.bootloader]: [a]b]"));
        assertNull(HardwareMath.getpropEntry("[ro.serialno]: [X1Y2Z3]"));
        assertNull(HardwareMath.getpropEntry("[persist.sys.timezone]: [Etc/UTC]"));
        assertNull(HardwareMath.getpropEntry("[ro.bootloader]: ["));
        assertNull(HardwareMath.getpropEntry("garbage"));
        assertNull(HardwareMath.getpropEntry(null));
    }

    // ── Screen settings ──────────────────────────────────────────────────────

    @Test
    public void brightness_to_write_is_rounded_and_clamped() {
        assertEquals(Integer.valueOf(0), HardwareMath.clampBrightness(-4, 255));
        assertEquals(Integer.valueOf(128), HardwareMath.clampBrightness(127.6, 255));
        assertEquals(Integer.valueOf(255), HardwareMath.clampBrightness(400, 255));
        assertNull(HardwareMath.clampBrightness("128", 255));
        assertNull(HardwareMath.clampBrightness(Double.NaN, 255));
        assertNull(HardwareMath.clampBrightness(null, 255));
    }

    @Test
    public void brightness_ceiling_follows_a_wider_scale_like_the_slider() {
        // A level above 255 is a wider scale: a write below it stays as asked
        int wide = HardwareMath.brightnessCeiling(1500);
        assertEquals(1500, wide);
        assertEquals(Integer.valueOf(1200), HardwareMath.clampBrightness(1200, wide));
        assertEquals(Integer.valueOf(1500), HardwareMath.clampBrightness(4000, wide));
        assertEquals(HardwareMath.BRIGHTNESS_MAX, HardwareMath.brightnessCeiling(200));
        assertEquals(HardwareMath.BRIGHTNESS_MAX, HardwareMath.brightnessCeiling(null));
    }

    @Test
    public void brightness_read_keeps_a_wider_scale_and_drops_negatives() {
        assertEquals(Integer.valueOf(1023), HardwareMath.brightness(1023));
        assertEquals(Integer.valueOf(0), HardwareMath.brightness(0));
        assertNull(HardwareMath.brightness(-1));
        assertNull(HardwareMath.brightness(null));
    }

    @Test
    public void brightness_mode_reads_and_writes_one_for_automatic() {
        assertEquals(Boolean.TRUE, HardwareMath.autoBrightness(1));
        assertEquals(Boolean.FALSE, HardwareMath.autoBrightness(0));
        assertNull(HardwareMath.autoBrightness(2));
        assertNull(HardwareMath.autoBrightness(null));
        assertEquals(1, HardwareMath.brightnessMode(true));
        assertEquals(0, HardwareMath.brightnessMode(false));
    }

    @Test
    public void flags_and_timeout_are_null_when_unread() {
        assertEquals(Boolean.TRUE, HardwareMath.flag(1));
        assertEquals(Boolean.FALSE, HardwareMath.flag(0));
        assertNull(HardwareMath.flag(null));
        assertEquals(Integer.valueOf(30_000), HardwareMath.screenTimeoutMs(30_000));
        assertNull(HardwareMath.screenTimeoutMs(0));
        assertNull(HardwareMath.screenTimeoutMs(-1));
        assertNull(HardwareMath.screenTimeoutMs(null));
    }

    @Test
    public void night_mode_and_night_bits_are_named() {
        assertEquals("auto", HardwareMath.nightMode(0));
        assertEquals("off", HardwareMath.nightMode(1));
        assertEquals("on", HardwareMath.nightMode(2));
        assertEquals("custom", HardwareMath.nightMode(3));
        assertNull(HardwareMath.nightMode(-1));
        // UI_MODE_TYPE_NORMAL (0x01) with each night value
        assertEquals(Boolean.TRUE, HardwareMath.nightActive(0x21));
        assertEquals(Boolean.FALSE, HardwareMath.nightActive(0x11));
        assertNull(HardwareMath.nightActive(0x01));
    }

    @Test
    public void font_scale_refresh_and_lux_round_and_reject_nonsense() {
        assertEquals(Double.valueOf(1.15), HardwareMath.fontScale(1.149f));
        assertNull(HardwareMath.fontScale(0f));
        assertNull(HardwareMath.fontScale(Float.NaN));
        assertEquals(Double.valueOf(90.0), HardwareMath.refreshHz(90.00001f));
        assertNull(HardwareMath.refreshHz(-60f));
        assertEquals(Double.valueOf(12.3), HardwareMath.lux(12.34f));
        assertEquals(Double.valueOf(0.0), HardwareMath.lux(0f));
        assertNull(HardwareMath.lux(-1f));
        assertNull(HardwareMath.lux(Float.POSITIVE_INFINITY));
    }

    @Test
    public void light_events_wait_for_the_rest_of_the_interval() {
        assertEquals(0, HardwareMath.lightDelayMs(-1, 5_000));
        assertEquals(150, HardwareMath.lightDelayMs(5_000, 5_100));
        assertEquals(0, HardwareMath.lightDelayMs(5_000, 5_000 + HardwareMath.LIGHT_INTERVAL_MS));
        assertEquals(0, HardwareMath.lightDelayMs(5_000, 9_000));
    }

    // ── Sound settings ───────────────────────────────────────────────────────

    @Test
    public void sound_streams_add_accessibility_from_api_26() {
        assertArrayEquals(new int[] {3, 2, 4, 5, 0, 1}, HardwareMath.soundStreams(25));
        assertArrayEquals(new int[] {3, 2, 4, 5, 0, 1, 10}, HardwareMath.soundStreams(26));
        assertArrayEquals(new int[] {3, 2, 4, 5, 0, 1, 10}, HardwareMath.soundStreams(35));
    }

    @Test
    public void stream_keys_go_both_ways() {
        assertEquals("music", HardwareMath.streamKey(3));
        assertEquals("ring", HardwareMath.streamKey(2));
        assertEquals("voice_call", HardwareMath.streamKey(0));
        assertEquals("accessibility", HardwareMath.streamKey(10));
        assertNull(HardwareMath.streamKey(8));
        for (int stream : HardwareMath.soundStreams(26)) {
            assertEquals(Integer.valueOf(stream), HardwareMath.streamOf(HardwareMath.streamKey(stream), 26));
        }
        assertNull(HardwareMath.streamOf("accessibility", 25));
        assertEquals(Integer.valueOf(1), HardwareMath.streamOf("system", 24));
        assertNull(HardwareMath.streamOf("dtmf", 30));
        assertNull(HardwareMath.streamOf(null, 30));
    }

    @Test
    public void volume_write_dropped_in_silence_reads_back_unchanged() {
        // Accessibility without its permission: 8 stays 8 when 3 is asked
        assertFalse(HardwareMath.volumeApplied(8, 8, 3));
        assertTrue(HardwareMath.volumeApplied(8, 3, 3));
        // Already there, or moved elsewhere (a safe media volume caps it)
        assertTrue(HardwareMath.volumeApplied(5, 5, 5));
        assertTrue(HardwareMath.volumeApplied(5, 10, 12));
        // Unread on either side: nothing to compare
        assertTrue(HardwareMath.volumeApplied(null, 8, 3));
        assertTrue(HardwareMath.volumeApplied(8, null, 3));
    }

    @Test
    public void volume_to_write_is_rounded_and_clamped_to_the_stream() {
        assertEquals(Integer.valueOf(7), HardwareMath.clampVolume(6.6, 0, 15));
        assertEquals(Integer.valueOf(1), HardwareMath.clampVolume(0, 1, 7));
        assertEquals(Integer.valueOf(15), HardwareMath.clampVolume(40, 0, 15));
        assertNull(HardwareMath.clampVolume("5", 0, 15));
        assertNull(HardwareMath.clampVolume(Double.NaN, 0, 15));
        assertNull(HardwareMath.clampVolume(null, 0, 15));
        assertNull(HardwareMath.clampVolume(3, 8, 7));
        assertEquals(Integer.valueOf(0), HardwareMath.volumeIndex(0));
        assertNull(HardwareMath.volumeIndex(-1));
        assertNull(HardwareMath.volumeIndex(null));
    }

    @Test
    public void ringer_mode_and_interruption_filter_are_named() {
        assertEquals("silent", HardwareMath.ringerMode(0));
        assertEquals("vibrate", HardwareMath.ringerMode(1));
        assertEquals("normal", HardwareMath.ringerMode(2));
        assertNull(HardwareMath.ringerMode(3));
        for (int mode = 0; mode <= 2; mode++) {
            assertEquals(Integer.valueOf(mode), HardwareMath.ringerModeValue(HardwareMath.ringerMode(mode)));
        }
        assertNull(HardwareMath.ringerModeValue("loud"));
        assertNull(HardwareMath.ringerModeValue(null));
        assertEquals("all", HardwareMath.interruptionFilter(1));
        assertEquals("priority", HardwareMath.interruptionFilter(2));
        assertEquals("none", HardwareMath.interruptionFilter(3));
        assertEquals("alarms", HardwareMath.interruptionFilter(4));
        assertNull(HardwareMath.interruptionFilter(0));
    }

    // ── Microphones ──────────────────────────────────────────────────────────

    @Test
    public void mic_inputs_leave_tuners_telephony_and_loopbacks_out() {
        assertTrue(HardwareMath.isMicInput(15));
        assertTrue(HardwareMath.isMicInput(3));
        assertTrue(HardwareMath.isMicInput(7));
        assertTrue(HardwareMath.isMicInput(22));
        for (int type : new int[] {16, 17, 18, 25, 28}) assertFalse(String.valueOf(type), HardwareMath.isMicInput(type));
    }

    @Test
    public void mic_location_directionality_and_levels_are_named_or_null() {
        assertEquals("mainbody", HardwareMath.micLocation(1));
        assertEquals("mainbody_movable", HardwareMath.micLocation(2));
        assertEquals("peripheral", HardwareMath.micLocation(3));
        assertNull(HardwareMath.micLocation(0));
        assertEquals(1, HardwareMath.deviceMicLocation(15));
        assertEquals(3, HardwareMath.deviceMicLocation(3));
        assertEquals(3, HardwareMath.deviceMicLocation(7));
        assertEquals(3, HardwareMath.deviceMicLocation(22));
        assertEquals(0, HardwareMath.deviceMicLocation(21));
        assertEquals("omni", HardwareMath.micDirectionality(1));
        assertEquals("cardioid", HardwareMath.micDirectionality(3));
        assertEquals("super_cardioid", HardwareMath.micDirectionality(5));
        assertNull(HardwareMath.micDirectionality(0));
        assertNull(HardwareMath.micDirectionality(9));
        assertEquals(Double.valueOf(-37.5), HardwareMath.micLevel(-37.46f));
        assertEquals(Double.valueOf(120.0), HardwareMath.micLevel(120f));
        assertNull(HardwareMath.micLevel(-Float.MAX_VALUE));
        assertNull(HardwareMath.micLevel(Float.NaN));
    }

    @Test
    public void mic_position_and_orientation_drop_their_unknown_values() {
        float u = -Float.MAX_VALUE;
        assertNull(HardwareMath.micPosition(u, u, u));
        assertNull(HardwareMath.micPosition(0.03f, u, 0.004f));
        assertNull(HardwareMath.micPosition(0, 0, 0));
        assertArrayEquals(new float[] {0.03f, 0.01f, 0.004f}, HardwareMath.micPosition(0.03f, 0.01f, 0.004f), 0f);
        assertNull(HardwareMath.micOrientation(0, 0, 0));
        assertNull(HardwareMath.micOrientation(Float.NaN, 1, 0));
        assertArrayEquals(new float[] {0, -1, 0}, HardwareMath.micOrientation(0, -1, 0), 0f);
    }

    private static String[] places(int[] locations, float[][] positions, float[][] orientations) {
        return HardwareMath.micPlaces(locations, positions, orientations);
    }

    @Test
    public void mic_places_come_from_the_positions_first() {
        // Three microphones of the body: bottom edge, middle of the back, top
        String[] p = places(new int[] {1, 1, 1},
            new float[][] {{0.035f, 0.004f, 0.005f}, {0.050f, 0.080f, 0.001f}, {0.040f, 0.150f, 0.008f}},
            new float[][] {null, {0, 0, -1}, null});
        assertArrayEquals(new String[] {"bottom", "back", "top"}, p);
    }

    @Test
    public void mic_places_fall_back_on_the_orientation_then_the_location() {
        assertArrayEquals(new String[] {"bottom", "top", "front", "back", "side", "body", "unknown"},
            places(new int[] {1, 1, 1, 1, 1, 1, 0},
                new float[][] {null, null, null, null, null, null, null},
                new float[][] {{0, -1, 0}, {0.2f, 0.9f, 0}, {0, 0, 1}, {0, 0.3f, -0.9f}, {1, 0, 0}, {0.6f, 0.6f, 0.5f}, null}));
    }

    @Test
    public void mic_places_name_peripherals_and_movable_parts_first() {
        assertArrayEquals(new String[] {"peripheral", "movable"},
            places(new int[] {3, 2}, new float[][] {{0, 0.001f, 0}, {0, 0.001f, 0}}, new float[][] {{0, -1, 0}, null}));
    }

    @Test
    public void mic_places_ignore_positions_that_all_sit_at_one_point() {
        // Two microphones reported at the same point: a filler, so the orientation decides
        assertArrayEquals(new String[] {"top", "body"},
            places(new int[] {1, 1}, new float[][] {{0.01f, 0.01f, 0}, {0.01f, 0.01f, 0}},
                new float[][] {{0, 1, 0}, null}));
        // A lone microphone 3 cm up says nothing about top or bottom
        assertArrayEquals(new String[] {"body"}, places(new int[] {1}, new float[][] {{0.03f, 0.03f, 0}}, new float[][] {null}));
        // Two microphones closer than MIC_SPAN_M in height: positions do not decide
        assertArrayEquals(new String[] {"body", "body"},
            places(new int[] {1, 1}, new float[][] {{0.01f, 0.05f, 0}, {0.02f, 0.07f, 0}}, new float[][] {null, null}));
        assertArrayEquals(new String[0], places(new int[0], new float[0][], new float[0][]));
    }

    @Test
    public void dbfs_floors_silence_and_rounds() {
        assertEquals(0.0, HardwareMath.dbfs(1.0), 0);
        assertEquals(-6.0, HardwareMath.dbfs(0.5), 0);
        assertEquals(-20.0, HardwareMath.dbfs(0.1), 0);
        assertEquals(HardwareMath.DB_FLOOR, HardwareMath.dbfs(0), 0);
        assertEquals(HardwareMath.DB_FLOOR, HardwareMath.dbfs(1e-9), 0);
        assertEquals(HardwareMath.DB_FLOOR, HardwareMath.dbfs(Double.NaN), 0);
    }

    @Test
    public void levels_give_rms_and_peak_of_the_samples_read() {
        short[] square = {16384, -16384, 16384, -16384, 0, 0};
        double[] lv = HardwareMath.levels(square, 4);
        assertEquals(-6.0, lv[0], 0);
        assertEquals(-6.0, lv[1], 0);
        short[] full = {-32768, 0, 0, 0};
        lv = HardwareMath.levels(full, 4);
        assertEquals(0.0, lv[1], 0);
        assertEquals(-6.0, lv[0], 0);
        assertArrayEquals(new double[] {HardwareMath.DB_FLOOR, HardwareMath.DB_FLOOR},
            HardwareMath.levels(new short[] {0, 0}, 2), 0);
        assertArrayEquals(new double[] {HardwareMath.DB_FLOOR, HardwareMath.DB_FLOOR},
            HardwareMath.levels(new short[] {100}, 0), 0);
        // A count past the buffer reads the buffer only
        assertEquals(-6.0, HardwareMath.levels(new short[] {16384}, 10)[1], 0);
    }

    // ── Buttons ──────────────────────────────────────────────────────────────

    @Test
    public void button_keys_map_both_ways_in_catalog_order() {
        int[] codes = HardwareMath.buttonKeyCodes();
        assertEquals(HardwareMath.BUTTON_KEYS.length, codes.length);
        assertEquals(24, codes[0]);
        assertEquals(25, codes[1]);
        assertEquals("volume_up", HardwareMath.buttonKey(24));
        assertEquals("power", HardwareMath.buttonKey(26));
        assertEquals("headsethook", HardwareMath.buttonKey(79));
        assertEquals("back", HardwareMath.buttonKey(HardwareMath.KEYCODE_BACK));
        assertNull(HardwareMath.buttonKey(29));
        // Home (3) and the recent apps (187) never reach an app: not in the catalog
        assertNull(HardwareMath.buttonKey(3));
        assertNull(HardwareMath.buttonKey(187));
        for (int code : codes) assertEquals(code, (int) HardwareMath.BUTTON_KEYS[indexOf(codes, code)][1]);
    }

    private static int indexOf(int[] values, int wanted) {
        for (int i = 0; i < values.length; i++) if (values[i] == wanted) return i;
        return -1;
    }

    @Test
    public void button_keys_read_the_has_array_against_the_catalog() {
        boolean[] has = new boolean[HardwareMath.BUTTON_KEYS.length];
        has[0] = true;
        has[3] = true;
        assertEquals(Arrays.asList("volume_up", "power"), HardwareMath.buttonKeys(has));
        assertEquals(Collections.emptyList(), HardwareMath.buttonKeys(null));
        // A shorter answer reads what it has
        assertEquals(Collections.singletonList("volume_up"), HardwareMath.buttonKeys(new boolean[] {true}));
    }

    @Test
    public void relay_lets_buttons_and_non_printing_keys_through_only() {
        assertTrue(HardwareMath.relayKey(24, false));
        assertTrue(HardwareMath.relayKey(79, false));
        // A vendor key outside the catalog writes nothing: relayed
        assertTrue(HardwareMath.relayKey(1082, false));
        // A letter or a digit never leaves the activity
        assertFalse(HardwareMath.relayKey(29, true));
        assertFalse(HardwareMath.relayKey(8, true));
        // Back comes through Capacitor's backButton; unknown is no key
        assertFalse(HardwareMath.relayKey(HardwareMath.KEYCODE_BACK, false));
        assertFalse(HardwareMath.relayKey(0, false));
    }

    @Test
    public void key_action_names_down_and_up_only() {
        assertEquals("down", HardwareMath.keyAction(0));
        assertEquals("up", HardwareMath.keyAction(1));
        assertNull(HardwareMath.keyAction(2));
    }

    @Test
    public void input_sources_need_every_bit_of_a_source() {
        // A power key device: keyboard
        assertEquals(Collections.singletonList("keyboard"), HardwareMath.inputSources(0x101));
        assertEquals(Collections.singletonList("touchscreen"), HardwareMath.inputSources(0x1002));
        // A Bluetooth stylus is also a stylus
        assertEquals(Arrays.asList("stylus", "bluetooth_stylus"), HardwareMath.inputSources(0xC002));
        // A gamepad with sticks: keyboard and gamepad bits, joystick
        assertEquals(Arrays.asList("keyboard", "gamepad", "joystick"),
            HardwareMath.inputSources(0x101 | 0x401 | 0x01000010));
        // The class bit alone names nothing
        assertEquals(Collections.emptyList(), HardwareMath.inputSources(0x1));
        assertEquals(Collections.emptyList(), HardwareMath.inputSources(0));
    }

    @Test
    public void keyboard_type_names_each_type() {
        assertEquals("none", HardwareMath.keyboardType(0));
        assertEquals("non_alphabetic", HardwareMath.keyboardType(1));
        assertEquals("alphabetic", HardwareMath.keyboardType(2));
        assertNull(HardwareMath.keyboardType(5));
    }

    // ── USB port ─────────────────────────────────────────────────────────────

    @Test
    public void battery_status_names_each_status() {
        assertEquals("charging", HardwareMath.batteryStatus(2));
        assertEquals("discharging", HardwareMath.batteryStatus(3));
        assertEquals("not_charging", HardwareMath.batteryStatus(4));
        assertEquals("full", HardwareMath.batteryStatus(5));
        assertEquals("unknown", HardwareMath.batteryStatus(1));
        assertEquals("unknown", HardwareMath.batteryStatus(-1));
    }

    @Test
    public void current_keeps_the_makers_sign_and_drops_the_unmeasured_value() {
        assertEquals(Integer.valueOf(-350_000), HardwareMath.currentUa(-350_000, "discharging"));
        assertEquals(Integer.valueOf(1_200_000), HardwareMath.currentUa(1_200_000, "charging"));
        assertEquals(Integer.valueOf(0), HardwareMath.currentUa(0, "charging"));
        assertNull(HardwareMath.currentUa(Integer.MIN_VALUE, "charging"));
        // A phone that reports mA: 1500 while charging is 1.5 A, not 1.5 mA
        assertEquals(Integer.valueOf(1_500_000), HardwareMath.currentUa(1500, "charging"));
        assertEquals(Integer.valueOf(-420_000), HardwareMath.currentUa(-420, "discharging"));
        // Full or plugged without charging, a small current is real µA
        assertEquals(Integer.valueOf(1500), HardwareMath.currentUa(1500, "full"));
        assertEquals(Integer.valueOf(1500), HardwareMath.currentUa(1500, "not_charging"));
        assertEquals(Integer.valueOf(1500), HardwareMath.currentUa(1500, "unknown"));
    }

    @Test
    public void current_scaled_follows_the_milliamp_rule() {
        assertTrue(HardwareMath.currentScaled(1200, "charging"));
        assertTrue(HardwareMath.currentScaled(-400, "discharging"));
        assertFalse(HardwareMath.currentScaled(1_200_000, "charging"));
        assertFalse(HardwareMath.currentScaled(0, "charging"));
        assertFalse(HardwareMath.currentScaled(1200, "full"));
        assertFalse(HardwareMath.currentScaled(1200, "not_charging"));
        assertFalse(HardwareMath.currentScaled(Integer.MIN_VALUE, "charging"));
        // The flag says exactly when currentUa changed the raw value
        int[] raws = {1200, -400, 1_200_000, 0, Integer.MIN_VALUE, 9_999, 10_000, -10_000};
        String[] statuses = {"charging", "discharging", "full", "not_charging", "unknown"};
        for (int raw : raws) {
            for (String st : statuses) {
                Integer ua = HardwareMath.currentUa(raw, st);
                boolean changed = ua != null && ua != raw;
                assertEquals(raw + " " + st, changed, HardwareMath.currentScaled(raw, st));
            }
        }
    }

    @Test
    public void usb_functions_keep_the_catalog_order() {
        List<String> on = Arrays.asList("adb", "mtp", "midi");
        assertEquals(Arrays.asList("mtp", "midi", "adb"), HardwareMath.usbFunctions(on::contains));
        assertEquals(Collections.emptyList(), HardwareMath.usbFunctions(f -> false));
        assertEquals(Arrays.asList(HardwareMath.USB_FUNCTIONS), HardwareMath.usbFunctions(f -> true));
    }

    @Test
    public void usb_link_needs_a_connection_to_be_configured() {
        assertEquals("configured", HardwareMath.usbLink(true, true));
        assertEquals("connected", HardwareMath.usbLink(true, false));
        assertEquals("disconnected", HardwareMath.usbLink(false, false));
        // configured without connected: a stale extra, no link
        assertEquals("disconnected", HardwareMath.usbLink(false, true));
    }

    @Test
    public void usb_classes_name_the_device_then_its_interfaces_once_each() {
        assertEquals("hid", HardwareMath.usbClass(0x03));
        assertEquals("mass_storage", HardwareMath.usbClass(0x08));
        assertEquals("vendor", HardwareMath.usbClass(0xFF));
        assertEquals("other", HardwareMath.usbClass(0x42));
        // A keyboard declaring its class per interface: two HID interfaces
        assertEquals(Collections.singletonList("hid"), HardwareMath.usbClasses(0, new int[] {3, 3}));
        // A headset built of functions (0xEF): audio and HID interfaces
        assertEquals(Arrays.asList("audio", "hid"), HardwareMath.usbClasses(0xEF, new int[] {1, 1, 3}));
        // A hub states its own class
        assertEquals(Collections.singletonList("hub"), HardwareMath.usbClasses(9, new int[] {9}));
        assertEquals(Collections.emptyList(), HardwareMath.usbClasses(0, new int[0]));
    }

    @Test
    public void usb_ids_read_as_four_hex_digits() {
        assertEquals("046d", HardwareMath.usbId(0x046D));
        assertEquals("c52b", HardwareMath.usbId(0xC52B));
        assertEquals("0000", HardwareMath.usbId(0));
        assertEquals("ffff", HardwareMath.usbId(-1));
    }
}
