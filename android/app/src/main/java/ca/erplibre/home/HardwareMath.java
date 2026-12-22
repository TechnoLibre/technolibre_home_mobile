package ca.erplibre.home;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

/**
 * Pure conversions behind HardwarePlugin: camera characteristics, torch
 * strength, vibration bounds and waveforms, audio device kinds, vendor
 * sensors, the features probed for presence, the owner set of a watch,
 * the device sheet read by DeviceInfoReader: display size and modes,
 * battery capacity, CPU cores, installed memory and boot properties, the
 * screen settings of ScreenSettings: brightness, modes and ambient light,
 * the sound settings of SoundSettings: streams, ringer mode and Do Not
 * Disturb, the microphones of Microphones and MicMeter: their
 * characteristics, where each sits, and the level in dBFS, and the
 * buttons of Buttons and KeyTest: the keys checked, the input sources
 * and the key events relayed, and the USB port of UsbPort: the battery
 * status, the current, the USB functions and the USB classes.
 *
 * No android.* class is touched: the Android constants these methods
 * decode are written as their numeric values, which the platform never
 * changes once published, so plain JUnit runs them.
 */
final class HardwareMath {

    static final long VIBRATE_DEFAULT_MS = 300;
    static final long VIBRATE_MIN_MS = 10;
    static final long VIBRATE_MAX_MS = 1000;

    /** {@code VibrationEffect.DEFAULT_AMPLITUDE}: the vibrator's own strength. */
    static final int DEFAULT_AMPLITUDE = -1;

    private static final int AMPLITUDE_MIN = 1;
    private static final int AMPLITUDE_MAX = 255;

    /**
     * Longest hold vibration: HardwarePlugin cancels it by itself after
     * this delay, even when no stopVibration comes.
     */
    static final long HOLD_MAX_MS = 30_000;

    /**
     * Hold waveform, off and on alternating from an off: a zero-length off
     * then one second on, looped from {@link #HOLD_REPEAT}, index 0. The
     * legacy {@code Vibrator.vibrate(long[], int)} of API 24-25 reads the
     * entry at the repeat index as an off whatever its parity, so the loop
     * restarts on the zero-length off and the motor never pauses; an odd
     * index would make the on entry a silence from the second loop.
     * {@code VibrationEffect.createWaveform} with on/off amplitudes plays
     * the same loop on API 26+.
     */
    static final long[] HOLD_TIMINGS = {0, 1_000};
    static final int HOLD_REPEAT = 0;

    /** Pattern of vibratePattern, read like {@link #HOLD_TIMINGS}: three 120 ms pulses, 100 ms apart. */
    static final long[] PATTERN_TIMINGS = {0, 120, 100, 120, 100, 120};
    /** Repeat index that plays a waveform once. */
    static final int NO_REPEAT = -1;

    /**
     * Presence key → system feature, in the order the page lists them.
     * Written as string literals: {@code hasSystemFeature} answers false for
     * a feature its API level does not know, so no SDK check is needed.
     */
    static final String[][] PRESENCE_FEATURES = {
        {"fingerprint", "android.hardware.fingerprint"},
        {"face", "android.hardware.biometrics.face"},
        {"iris", "android.hardware.biometrics.iris"},
        {"infrared", "android.hardware.consumerir"},
        {"uwb", "android.hardware.uwb"},
        {"bluetooth_le", "android.hardware.bluetooth_le"},
        {"wifi_rtt", "android.hardware.wifi.rtt"},
        {"wifi_aware", "android.hardware.wifi.aware"},
        {"usb_host", "android.hardware.usb.host"},
        {"usb_accessory", "android.hardware.usb.accessory"},
        {"nfc", "android.hardware.nfc"},
    };

    /** {@code REQUEST_AVAILABLE_CAPABILITIES_*} value → name, in output order. */
    private static final Object[][] CAPABILITIES = {
        {3, "raw"},
        {8, "depth"},
        {11, "logical_multi_camera"},
        {10, "motion_tracking"},
        {16, "ultra_high_resolution"},
        {12, "monochrome"},
    };

    /** {@code REQUEST_AVAILABLE_CAPABILITIES_BACKWARD_COMPATIBLE}. */
    private static final int BACKWARD_COMPATIBLE = 0;

    private HardwareMath() {}

    // ── Cameras ──────────────────────────────────────────────────────────────

    /** {@code LENS_FACING}: 0 front, 1 back, 2 external. */
    static String facing(int lensFacing) {
        switch (lensFacing) {
            case 0: return "front";
            case 1: return "back";
            case 2: return "external";
            default: return "unknown";
        }
    }

    /** {@code INFO_SUPPORTED_HARDWARE_LEVEL}: 0 limited, 1 full, 2 legacy, 3 level 3, 4 external. */
    static String hardwareLevel(int level) {
        switch (level) {
            case 0: return "limited";
            case 1: return "full";
            case 2: return "legacy";
            case 3: return "level_3";
            case 4: return "external";
            default: return "unknown";
        }
    }

    /** The capabilities the page names, those present in {@code caps}, in a fixed order. */
    static List<String> capabilities(int[] caps) {
        List<String> out = new ArrayList<>();
        if (caps == null) return out;
        for (Object[] cap : CAPABILITIES) {
            if (contains(caps, (Integer) cap[0])) out.add((String) cap[1]);
        }
        return out;
    }

    /**
     * True when the camera offers the ordinary output streams a preview
     * binds to; a depth-only camera does not.
     */
    static boolean previewable(int[] caps) {
        return caps != null && contains(caps, BACKWARD_COMPATIBLE);
    }

    /** Pixel count in millions, one decimal; null when either side is unknown. */
    static Double megapixels(int width, int height) {
        if (width <= 0 || height <= 0) return null;
        return Math.round((double) width * height / 100_000.0) / 10.0;
    }

    /** Horizontal field of view {@code 2·atan(w / 2f)} in degrees, one decimal. */
    static Double horizontalFovDeg(double sensorWidthMm, double focalMm) {
        if (sensorWidthMm <= 0 || focalMm <= 0) return null;
        double deg = Math.toDegrees(2 * Math.atan(sensorWidthMm / (2 * focalMm)));
        return Math.round(deg * 10.0) / 10.0;
    }

    // ── Torch ────────────────────────────────────────────────────────────────

    /** The torch strength is settable from API 33, on a flash with more than one level. */
    static boolean strengthAdjustable(int sdk, int maxLevel) {
        return sdk >= 33 && maxLevel > 1;
    }

    /** A number truncated and clamped to 1..maxLevel; anything else gives {@code fallback}. */
    static int clampStrength(Object raw, int maxLevel, int fallback) {
        if (!(raw instanceof Number)) return fallback;
        int level = ((Number) raw).intValue();
        return Math.max(1, Math.min(maxLevel, level));
    }

    // ── Vibrator ─────────────────────────────────────────────────────────────

    /** Duration in ms clamped to {@link #VIBRATE_MIN_MS}..{@link #VIBRATE_MAX_MS}. */
    static long clampVibrateMs(Object raw) {
        if (!(raw instanceof Number)) return VIBRATE_DEFAULT_MS;
        long ms = ((Number) raw).longValue();
        return Math.max(VIBRATE_MIN_MS, Math.min(VIBRATE_MAX_MS, ms));
    }

    /** Amplitude clamped to 1..255; anything else gives {@link #DEFAULT_AMPLITUDE}. */
    static int clampAmplitude(Object raw) {
        if (!(raw instanceof Number)) return DEFAULT_AMPLITUDE;
        int amplitude = ((Number) raw).intValue();
        return Math.max(AMPLITUDE_MIN, Math.min(AMPLITUDE_MAX, amplitude));
    }

    /**
     * Amplitude of each entry of an off/on {@code timings}: 0 at the even
     * (off) indexes, {@code amplitude} at the odd (on) ones.
     */
    static int[] onOffAmplitudes(long[] timings, int amplitude) {
        int[] out = new int[timings.length];
        for (int i = 1; i < out.length; i += 2) out[i] = amplitude;
        return out;
    }

    // ── Audio ────────────────────────────────────────────────────────────────

    /** {@code AudioDeviceInfo.TYPE_*} grouped into the kinds the page shows. */
    static String audioKind(int type) {
        switch (type) {
            case 2: case 24: return "speaker";
            case 1: return "earpiece";
            case 15: return "builtin_mic";
            case 3: case 4: case 5: case 6: case 19: case 31: return "wired";
            case 7: case 8: case 26: case 27: case 30: return "bluetooth";
            case 11: case 12: case 22: return "usb";
            case 9: case 10: case 29: return "hdmi";
            case 18: return "telephony";
            case 23: return "hearing_aid";
            default: return "other";
        }
    }

    // ── Sensors ──────────────────────────────────────────────────────────────

    /**
     * A sensor outside the platform's list: a type at or above
     * {@code TYPE_DEVICE_PRIVATE_BASE} (65536), or a string type outside
     * the {@code android.sensor.} namespace.
     */
    static boolean isVendorSensor(int type, String stringType) {
        if (type >= 65536) return true;
        return stringType != null && !stringType.isEmpty()
            && !stringType.startsWith("android.sensor.");
    }

    // ── Watches ──────────────────────────────────────────────────────────────

    /**
     * The pages that watch one source. Each page passes its own owner, so a
     * page's late stop after another page's start leaves the source watched:
     * the callback is registered when the first owner arrives and removed
     * when the last one leaves. Not synchronized: the plugin calls it under
     * its own lock.
     */
    static final class WatchSet {
        private final Set<String> owners = new HashSet<>();

        /** True only when the set goes from empty to one owner. */
        boolean add(String owner) {
            if (owner == null || owner.isEmpty()) return false;
            boolean wasEmpty = owners.isEmpty();
            return owners.add(owner) && wasEmpty;
        }

        /** True only when the last owner leaves. */
        boolean remove(String owner) {
            if (owner == null || owner.isEmpty()) return false;
            return owners.remove(owner) && owners.isEmpty();
        }

        boolean isEmpty() {
            return owners.isEmpty();
        }

        void clear() {
            owners.clear();
        }
    }

    // ── Display ──────────────────────────────────────────────────────────────

    /** Smallest and largest diagonal believed, in inches: outside, xdpi/ydpi are taken as wrong. */
    static final double DIAGONAL_MIN_IN = 2.5;
    static final double DIAGONAL_MAX_IN = 16;
    /** Largest relative gap between xdpi and ydpi believed: square pixels give almost none. */
    static final double DPI_GAP_MAX = 0.10;

    /**
     * {@code Display.HdrCapabilities.HDR_TYPE_*} value → name, in output
     * order: 2 HDR10, 4 HDR10+, 3 HLG, 1 Dolby Vision.
     */
    private static final Object[][] HDR_TYPES = {
        {2, "hdr10"},
        {4, "hdr10_plus"},
        {3, "hlg"},
        {1, "dolby_vision"},
    };

    /**
     * Diagonal in inches, two decimals, from the pixel size and the
     * physical densities of the same orientation. Some manufacturers report
     * wrong xdpi/ydpi, so the result is null when either is not positive,
     * when they differ by more than {@link #DPI_GAP_MAX}, or when the
     * diagonal falls outside {@link #DIAGONAL_MIN_IN}..{@link #DIAGONAL_MAX_IN}.
     */
    static Double diagonalInches(int widthPx, int heightPx, double xdpi, double ydpi) {
        if (widthPx <= 0 || heightPx <= 0 || !(xdpi > 0) || !(ydpi > 0)) return null;
        if (Math.abs(xdpi - ydpi) / Math.max(xdpi, ydpi) > DPI_GAP_MAX) return null;
        double w = widthPx / xdpi;
        double h = heightPx / ydpi;
        double diagonal = Math.sqrt(w * w + h * h);
        if (diagonal < DIAGONAL_MIN_IN || diagonal > DIAGONAL_MAX_IN) return null;
        return Math.round(diagonal * 100.0) / 100.0;
    }

    /** Refresh rates rounded to the hertz, each once, ascending; zero and negative rates dropped. */
    static List<Integer> refreshRates(float[] rates) {
        TreeSet<Integer> out = new TreeSet<>();
        if (rates != null) {
            for (float r : rates) {
                if (r > 0) out.add(Math.round(r));
            }
        }
        return new ArrayList<>(out);
    }

    /** The HDR types named by {@link #HDR_TYPES}, each once, in its order; unknown values dropped. */
    static List<String> hdrTypes(int[] types) {
        List<String> out = new ArrayList<>();
        if (types == null) return out;
        for (Object[] row : HDR_TYPES) {
            if (contains(types, (Integer) row[0])) out.add((String) row[1]);
        }
        return out;
    }

    /**
     * Sides of the screen that hold a cutout, in the order top, bottom,
     * left, right; each flag is true when that side's bounding rectangle
     * is not empty. No side gives an empty list: a screen without a cutout.
     */
    static List<String> cutoutSides(boolean top, boolean bottom, boolean left, boolean right) {
        List<String> out = new ArrayList<>();
        if (top) out.add("top");
        if (bottom) out.add("bottom");
        if (left) out.add("left");
        if (right) out.add("right");
        return out;
    }

    /**
     * "portrait" or "landscape" at rotation 0, from the current rotation
     * ({@code Surface.ROTATION_*}: 0, 1 = 90°, 2 = 180°, 3 = 270°) and the
     * size in that rotation: a quarter turn swaps the sides. A square
     * screen reads portrait.
     */
    static String naturalOrientation(int rotation, int widthPx, int heightPx) {
        boolean quarter = rotation == 1 || rotation == 3;
        int naturalWidth = quarter ? heightPx : widthPx;
        int naturalHeight = quarter ? widthPx : heightPx;
        return naturalWidth > naturalHeight ? "landscape" : "portrait";
    }

    /**
     * Touch capability from the touchscreen features, the strongest first:
     * "five_plus" (jazzhand, 5 points or more tracked independently),
     * "two_distinct", "two", "single", "none".
     */
    static String multitouch(boolean jazzhand, boolean distinct, boolean multi, boolean touchscreen) {
        if (jazzhand) return "five_plus";
        if (distinct) return "two_distinct";
        if (multi) return "two";
        if (touchscreen) return "single";
        return "none";
    }

    // ── Battery ──────────────────────────────────────────────────────────────

    /**
     * {@code battery.capacity} of AOSP's power_profile.xml, a placeholder
     * the file itself calls deliberately incorrect: a device that ships it
     * did not set its capacity.
     */
    static final double AOSP_PLACEHOLDER_CAPACITY_MAH = 1000;

    /** Gauge estimates are believed only from this charge level up: below, the error grows too large. */
    static final int ESTIMATE_MIN_LEVEL_PCT = 50;
    static final int ESTIMATE_MIN_MAH = 500;
    static final int ESTIMATE_MAX_MAH = 30_000;

    /**
     * Where the design capacity stands: "unreadable" when the power profile
     * could not be read ({@code raw} null), "not_set" when it gives 0 or
     * less, or AOSP's placeholder, "profile" for a value the manufacturer
     * set.
     */
    static String designCapacitySource(Double raw) {
        if (raw == null) return "unreadable";
        if (!(raw > 0) || raw == AOSP_PLACEHOLDER_CAPACITY_MAH) return "not_set";
        return "profile";
    }

    /** The design capacity in mAh, rounded, only when {@link #designCapacitySource} is "profile". */
    static Integer designCapacityMah(Double raw) {
        if (!"profile".equals(designCapacitySource(raw))) return null;
        return (int) Math.round(raw);
    }

    /**
     * The charge counter in µAh: null for 0 or less, which
     * {@code BatteryManager.getIntProperty} returns when the gauge lacks
     * it ({@code Integer.MIN_VALUE} from target SDK 28, 0 before).
     */
    static Integer chargeCounterUah(int raw) {
        return raw > 0 ? raw : null;
    }

    /** {@code EXTRA_CYCLE_COUNT}: null when negative (the default of an absent extra). */
    static Integer cycleCount(int raw) {
        return raw >= 0 ? raw : null;
    }

    /**
     * Full capacity the gauge implies, in mAh: charge counter ÷ charge
     * level. Null below {@link #ESTIMATE_MIN_LEVEL_PCT}, above 100 %, or
     * outside {@link #ESTIMATE_MIN_MAH}..{@link #ESTIMATE_MAX_MAH}.
     */
    static Integer estimatedFullMah(Integer chargeUah, Integer levelPct) {
        if (chargeUah == null || levelPct == null) return null;
        if (levelPct < ESTIMATE_MIN_LEVEL_PCT || levelPct > 100) return null;
        double mah = chargeUah / 1000.0 / (levelPct / 100.0);
        if (mah < ESTIMATE_MIN_MAH || mah > ESTIMATE_MAX_MAH) return null;
        return (int) Math.round(mah);
    }

    /** Estimated full capacity as a rounded percentage of the design capacity; null when either is unknown. */
    static Integer estimatedHealthPct(Integer estimatedFullMah, Integer designMah) {
        if (estimatedFullMah == null || designMah == null || designMah <= 0) return null;
        return (int) Math.round(estimatedFullMah * 100.0 / designMah);
    }

    // ── Chip ─────────────────────────────────────────────────────────────────

    /**
     * Implementer and part number of a CPU core → name, from the
     * {@code ARM_CPU_PART_*} and {@code QCOM_CPU_PART_*} constants of the
     * Linux kernel's {@code arch/arm64/include/asm/cputype.h}. The file
     * also gives 0x800 to a server core (Falkor V1); on a phone it reads
     * Kryo 2xx Gold. The Qualcomm names stop at the family ("2xx"), the
     * only name the part number carries.
     */
    private static final Map<Integer, String> CORE_PARTS = new HashMap<>();

    static {
        Object[][] arm = {
            {0xd03, "Cortex-A53"}, {0xd04, "Cortex-A35"}, {0xd05, "Cortex-A55"},
            {0xd07, "Cortex-A57"}, {0xd08, "Cortex-A72"}, {0xd09, "Cortex-A73"},
            {0xd0a, "Cortex-A75"}, {0xd0b, "Cortex-A76"}, {0xd0d, "Cortex-A77"},
            {0xd41, "Cortex-A78"}, {0xd44, "Cortex-X1"}, {0xd46, "Cortex-A510"},
            {0xd47, "Cortex-A710"}, {0xd48, "Cortex-X2"}, {0xd4d, "Cortex-A715"},
            {0xd4e, "Cortex-X3"}, {0xd80, "Cortex-A520"}, {0xd81, "Cortex-A720"},
            {0xd82, "Cortex-X4"},
        };
        Object[][] qcom = {
            {0x800, "Kryo 2xx Gold"}, {0x801, "Kryo 2xx Silver"}, {0x802, "Kryo 3xx Gold"},
            {0x803, "Kryo 3xx Silver"}, {0x804, "Kryo 4xx Gold"}, {0x805, "Kryo 4xx Silver"},
        };
        for (Object[] row : arm) CORE_PARTS.put(partKey(0x41, (Integer) row[0]), (String) row[1]);
        for (Object[] row : qcom) CORE_PARTS.put(partKey(0x51, (Integer) row[0]), (String) row[1]);
    }

    private static int partKey(int implementer, int part) {
        return (implementer << 16) | part;
    }

    /** Core name from {@link #CORE_PARTS}; null when either number is unknown or not in the table. */
    static String corePart(Integer implementer, Integer part) {
        if (implementer == null || part == null) return null;
        return CORE_PARTS.get(partKey(implementer, part));
    }

    /** Number of entries of the core table, for its test. */
    static int corePartCount() {
        return CORE_PARTS.size();
    }

    /** {@code Build.UNKNOWN} ("unknown"), blank or null → null; anything else trimmed. */
    static String knownOrNull(String value) {
        if (value == null) return null;
        String v = value.trim();
        if (v.isEmpty() || "unknown".equalsIgnoreCase(v)) return null;
        return v;
    }

    /** Highest CPU index accepted from a CPU list, so a corrupt file cannot make a huge loop. */
    static final int CPU_INDEX_MAX = 255;

    /**
     * The CPU indexes of a kernel CPU list such as
     * {@code /sys/devices/system/cpu/possible}: "0-7", "0-3,6", "0".
     * Ascending, each once; an unreadable list gives an empty one.
     */
    static List<Integer> parseCpuList(String list) {
        TreeSet<Integer> out = new TreeSet<>();
        if (list == null) return new ArrayList<>();
        for (String part : list.trim().split(",")) {
            String p = part.trim();
            if (p.isEmpty()) continue;
            try {
                int dash = p.indexOf('-');
                int from = Integer.parseInt(dash < 0 ? p : p.substring(0, dash).trim());
                int to = dash < 0 ? from : Integer.parseInt(p.substring(dash + 1).trim());
                if (from < 0 || to < from || to > CPU_INDEX_MAX) return new ArrayList<>();
                for (int i = from; i <= to; i++) out.add(i);
            } catch (NumberFormatException e) {
                return new ArrayList<>();
            }
        }
        return new ArrayList<>(out);
    }

    /** What {@link #parseCpuinfo} keeps of {@code /proc/cpuinfo}. */
    static final class Cpuinfo {
        /** Value of the {@code Hardware} line some vendor kernels add; null when absent. */
        String hardware;
        /** Processor index → {implementer, part}, either null when its line is absent. */
        final Map<Integer, Integer[]> parts = new LinkedHashMap<>();
    }

    /**
     * Reads {@code /proc/cpuinfo}: the {@code Hardware} line, and the
     * {@code CPU implementer} and {@code CPU part} lines (hexadecimal) of
     * each block opened by a numeric {@code processor} line. Other lines
     * are ignored, so the kernel's other fields never reach the output.
     */
    static Cpuinfo parseCpuinfo(String text) {
        Cpuinfo out = new Cpuinfo();
        if (text == null) return out;
        Integer current = null;
        for (String line : text.split("\n")) {
            int colon = line.indexOf(':');
            if (colon < 0) continue;
            String key = line.substring(0, colon).trim();
            String value = line.substring(colon + 1).trim();
            if ("processor".equals(key)) {
                try {
                    current = Integer.parseInt(value);
                    out.parts.put(current, new Integer[] {null, null});
                } catch (NumberFormatException e) {
                    current = null;
                }
            } else if ("Hardware".equals(key)) {
                out.hardware = knownOrNull(value);
            } else if (current != null && "CPU implementer".equals(key)) {
                out.parts.get(current)[0] = hex(value);
            } else if (current != null && "CPU part".equals(key)) {
                out.parts.get(current)[1] = hex(value);
            }
        }
        return out;
    }

    private static Integer hex(String value) {
        try {
            return Integer.decode(value);
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /** One CPU core: index, frequencies in kHz (null when unreadable) and name (null when unknown). */
    static final class Core {
        final int id;
        final Long minKhz;
        final Long maxKhz;
        final String name;

        Core(int id, Long minKhz, Long maxKhz, String name) {
            this.id = id;
            this.minKhz = minKhz;
            this.maxKhz = maxKhz;
            this.name = name;
        }
    }

    /** Cores that share a highest frequency and a name. */
    static final class Cluster {
        final int count;
        final Long maxKhz;
        final String name;

        Cluster(int count, Long maxKhz, String name) {
            this.count = count;
            this.maxKhz = maxKhz;
            this.name = name;
        }
    }

    /**
     * Cores grouped by (highest frequency, name), the fastest group first;
     * a group without a known frequency comes last. Groups of the same
     * frequency keep the order of their first core.
     */
    static List<Cluster> coreClusters(List<Core> cores) {
        Map<String, int[]> counts = new LinkedHashMap<>();
        Map<String, Core> firsts = new LinkedHashMap<>();
        for (Core c : cores) {
            String key = c.maxKhz + "|" + c.name;
            int[] n = counts.get(key);
            if (n == null) {
                counts.put(key, new int[] {1});
                firsts.put(key, c);
            } else {
                n[0]++;
            }
        }
        List<Cluster> out = new ArrayList<>();
        for (Map.Entry<String, Core> e : firsts.entrySet()) {
            Core c = e.getValue();
            out.add(new Cluster(counts.get(e.getKey())[0], c.maxKhz, c.name));
        }
        // Collections.sort is stable: groups of equal frequency keep their order.
        Collections.sort(out, (a, b) -> {
            if (a.maxKhz == null) return b.maxKhz == null ? 0 : 1;
            if (b.maxKhz == null) return -1;
            return Long.compare(b.maxKhz, a.maxKhz);
        });
        return out;
    }

    /**
     * A kHz frequency file's value; null when unreadable, not a number or
     * not positive.
     */
    static Long khz(String line) {
        if (line == null) return null;
        try {
            long v = Long.parseLong(line.trim());
            return v > 0 ? v : null;
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /**
     * {@code android.hardware.vulkan.version} feature version, a
     * {@code VkPhysicalDeviceProperties::apiVersion}, as "major.minor":
     * bits 22-28 the major, bits 12-21 the minor (bits 29-31 hold the
     * variant). Null for 0 or less.
     */
    static String vulkanVersion(int version) {
        if (version <= 0) return null;
        int major = (version >> 22) & 0x7f;
        int minor = (version >> 12) & 0x3ff;
        return major + "." + minor;
    }

    // ── Memory ───────────────────────────────────────────────────────────────

    private static final long GIB = 1L << 30;

    /** Memory sizes phones are sold with, in GiB, ascending. */
    static final double[] RAM_TIERS_GIB = {1, 1.5, 2, 3, 4, 6, 8, 10, 12, 16, 18, 24, 32};

    /**
     * Installed memory guessed from {@code MemoryInfo.totalMem}, which the
     * kernel and firmware reservations keep below the physical size: the
     * smallest tier of {@link #RAM_TIERS_GIB} at or above it, or the next
     * whole GiB above the last tier. Null for 0 or less.
     */
    static Long installedRamEstimate(long totalBytes) {
        if (totalBytes <= 0) return null;
        for (double tier : RAM_TIERS_GIB) {
            long bytes = (long) (tier * GIB);
            if (totalBytes <= bytes) return bytes;
        }
        return ((totalBytes + GIB - 1) / GIB) * GIB;
    }

    // ── Boot properties ──────────────────────────────────────────────────────

    /**
     * The only system properties DeviceInfoReader reads, in output order.
     * Anything else of a property dump is dropped as it is parsed: the full
     * dump can carry values specific to one device.
     */
    static final String[] BOOT_PROPS = {
        "ro.boot.verifiedbootstate",
        "ro.boot.flash.locked",
        "ro.boot.vbmeta.device_state",
        "ro.boot.veritymode",
        "ro.oem_unlock_supported",
        "sys.oem_unlock_allowed",
        "ro.bootloader",
        "ro.board.platform",
        "ro.soc.model",
        "ro.boot.slot_suffix",
        "ro.treble.enabled",
        "ro.boot.dynamic_partitions",
    };

    private static final Set<String> BOOT_PROP_SET = new HashSet<>(Arrays.asList(BOOT_PROPS));

    static boolean isBootProp(String key) {
        return key != null && BOOT_PROP_SET.contains(key);
    }

    /**
     * True for a {@code ro.*} property: Android sets it once at boot, so a
     * value read once stays right for the whole process. Other properties
     * ({@code sys.oem_unlock_allowed}) change while the app runs.
     */
    static boolean cacheable(String key) {
        return key != null && key.startsWith("ro.");
    }

    /**
     * A property value: blank or null → null. An empty value means the
     * property is absent or the app's SELinux domain cannot read it; the
     * two are not told apart.
     */
    static String propValue(String raw) {
        if (raw == null) return null;
        String v = raw.trim();
        return v.isEmpty() ? null : v;
    }

    /**
     * One line of {@code getprop} output, {@code [key]: [value]}, as
     * {key, value} when the key is in {@link #BOOT_PROPS}; null for any
     * other key or a malformed line. The value runs to the line's last
     * {@code ]}.
     */
    static String[] getpropEntry(String line) {
        if (line == null || !line.startsWith("[")) return null;
        int sep = line.indexOf("]: [");
        int end = line.lastIndexOf(']');
        if (sep < 1 || end < sep + 4) return null;
        String key = line.substring(1, sep);
        if (!isBootProp(key)) return null;
        return new String[] {key, line.substring(sep + 4, end)};
    }

    // ── Screen settings ──────────────────────────────────────────────────────

    /** Top of {@code Settings.System.SCREEN_BRIGHTNESS}, the scale apps read and write. */
    static final int BRIGHTNESS_MAX = 255;

    /** Shortest gap between two ambient light events: four per second at most. */
    static final long LIGHT_INTERVAL_MS = 250;

    /**
     * A brightness to write: a number rounded and clamped to 0..max; null
     * when not a number. max is {@link #brightnessCeiling} of the current
     * level, the same top as the page's slider.
     */
    static Integer clampBrightness(Object raw, int max) {
        if (!(raw instanceof Number)) return null;
        double v = ((Number) raw).doubleValue();
        if (Double.isNaN(v)) return null;
        return (int) Math.max(0, Math.min(max, Math.round(v)));
    }

    /**
     * Top of the brightness a write may reach: BRIGHTNESS_MAX, or the
     * current level when a wider scale puts it above (the page's slider
     * then ends there too). null (unread) gives BRIGHTNESS_MAX.
     */
    static int brightnessCeiling(Integer current) {
        return current == null ? BRIGHTNESS_MAX : Math.max(BRIGHTNESS_MAX, current);
    }

    /**
     * A brightness read from the settings; null when unread or negative.
     * It is not clamped: a value above BRIGHTNESS_MAX means the phone uses
     * a wider scale, which the page shows as is.
     */
    static Integer brightness(Integer raw) {
        return raw == null || raw < 0 ? null : raw;
    }

    /** {@code SCREEN_BRIGHTNESS_MODE}: 1 automatic, 0 manual; null for anything else. */
    static Boolean autoBrightness(Integer mode) {
        if (mode == null) return null;
        if (mode == 1) return Boolean.TRUE;
        return mode == 0 ? Boolean.FALSE : null;
    }

    /** The {@code SCREEN_BRIGHTNESS_MODE} value to write. */
    static int brightnessMode(boolean auto) {
        return auto ? 1 : 0;
    }

    /** A 0/1 system flag ({@code ACCELEROMETER_ROTATION}); null when unread. */
    static Boolean flag(Integer raw) {
        return raw == null ? null : Boolean.valueOf(raw != 0);
    }

    /** {@code SCREEN_OFF_TIMEOUT} in ms; null when unread or not positive. */
    static Integer screenTimeoutMs(Integer raw) {
        return raw == null || raw <= 0 ? null : raw;
    }

    /**
     * {@code UiModeManager.getNightMode()}: 0 auto, 1 off, 2 on, 3 custom
     * (a schedule, API 30+); null for any other value.
     */
    static String nightMode(int mode) {
        switch (mode) {
            case 0: return "auto";
            case 1: return "off";
            case 2: return "on";
            case 3: return "custom";
            default: return null;
        }
    }

    /**
     * The night bits of {@code Configuration.uiMode}
     * ({@code UI_MODE_NIGHT_MASK} 0x30): 0x20 dark theme in effect, 0x10
     * not; null when undefined.
     */
    static Boolean nightActive(int uiMode) {
        int night = uiMode & 0x30;
        if (night == 0x20) return Boolean.TRUE;
        return night == 0x10 ? Boolean.FALSE : null;
    }

    /** {@code Configuration.fontScale} with two decimals; null when not a positive number. */
    static Double fontScale(float scale) {
        if (Float.isNaN(scale) || Float.isInfinite(scale) || scale <= 0) return null;
        return Math.round(scale * 100) / 100.0;
    }

    /** {@code Display.getRefreshRate()} with one decimal; null when not a positive number. */
    static Double refreshHz(float hz) {
        if (Float.isNaN(hz) || Float.isInfinite(hz) || hz <= 0) return null;
        return Math.round(hz * 10) / 10.0;
    }

    /** A light sensor value in lux, one decimal; null when not finite or negative. */
    static Double lux(float raw) {
        if (Float.isNaN(raw) || Float.isInfinite(raw) || raw < 0) return null;
        return Math.round(raw * 10) / 10.0;
    }

    /**
     * Wait before the next ambient light event goes out: none after no
     * event yet ({@code lastMs} negative), else what remains of
     * {@link #LIGHT_INTERVAL_MS} since the last one.
     */
    static long lightDelayMs(long lastMs, long nowMs) {
        if (lastMs < 0) return 0;
        return Math.max(0, lastMs + LIGHT_INTERVAL_MS - nowMs);
    }

    // ── Sound settings ───────────────────────────────────────────────────────

    /**
     * The volume streams of the Son section, in its order, as
     * {@code AudioManager.STREAM_*} values: music 3, ring 2, alarm 4,
     * notification 5, voice call 0, system 1, accessibility 10.
     */
    private static final int[] STREAMS = {3, 2, 4, 5, 0, 1, 10};
    /** Their keys on the bridge, index for index. */
    private static final String[] STREAM_KEYS = {
        "music", "ring", "alarm", "notification", "voice_call", "system", "accessibility",
    };
    /** {@code STREAM_ACCESSIBILITY} appears in API 26. */
    private static final int ACCESSIBILITY_STREAM = 10;
    private static final int ACCESSIBILITY_SDK = 26;

    /** The streams the section shows on {@code sdk}: the accessibility one from API 26 only. */
    static int[] soundStreams(int sdk) {
        int n = sdk >= ACCESSIBILITY_SDK ? STREAMS.length : STREAMS.length - 1;
        return Arrays.copyOf(STREAMS, n);
    }

    /** The bridge key of a stream; null for a stream the section does not show. */
    static String streamKey(int stream) {
        for (int i = 0; i < STREAMS.length; i++) {
            if (STREAMS[i] == stream) return STREAM_KEYS[i];
        }
        return null;
    }

    /** The stream of a bridge key on {@code sdk}; null when unknown or absent on that version. */
    static Integer streamOf(String key, int sdk) {
        if (key == null) return null;
        for (int i = 0; i < STREAM_KEYS.length; i++) {
            if (!STREAM_KEYS[i].equals(key)) continue;
            if (STREAMS[i] == ACCESSIBILITY_STREAM && sdk < ACCESSIBILITY_SDK) return null;
            return STREAMS[i];
        }
        return null;
    }

    /**
     * A volume index to write: a number rounded and clamped to
     * {@code min..max}; null when not a number or when min exceeds max.
     */
    static Integer clampVolume(Object raw, int min, int max) {
        if (!(raw instanceof Number) || min > max) return null;
        double v = ((Number) raw).doubleValue();
        if (Double.isNaN(v)) return null;
        return (int) Math.max(min, Math.min(max, Math.round(v)));
    }

    /**
     * False when a stream write was dropped: the index read after it is
     * still the one read before and not the one asked. Android drops some
     * writes without an error (the accessibility stream without
     * CHANGE_ACCESSIBILITY_VOLUME, the voice call at 0 without
     * MODIFY_PHONE_STATE). An index unread on either side, or one that
     * moved at all (a safe media volume that caps it), counts as applied.
     */
    static boolean volumeApplied(Integer before, Integer after, int asked) {
        return before == null || after == null || after == asked || !after.equals(before);
    }

    /** A volume index or bound read from AudioManager; null when unread or negative. */
    static Integer volumeIndex(Integer raw) {
        return raw == null || raw < 0 ? null : raw;
    }

    /** {@code AudioManager.getRingerMode()}: 0 silent, 1 vibrate, 2 normal; null for anything else. */
    static String ringerMode(int mode) {
        switch (mode) {
            case 0: return "silent";
            case 1: return "vibrate";
            case 2: return "normal";
            default: return null;
        }
    }

    /** The {@code RINGER_MODE_*} value of a bridge mode; null when unknown. */
    static Integer ringerModeValue(String mode) {
        if ("silent".equals(mode)) return 0;
        if ("vibrate".equals(mode)) return 1;
        if ("normal".equals(mode)) return 2;
        return null;
    }

    /**
     * {@code NotificationManager.getCurrentInterruptionFilter()}: 1 all
     * (Do Not Disturb off), 2 priority, 3 none, 4 alarms; null for 0
     * (unknown) and anything else.
     */
    static String interruptionFilter(int filter) {
        switch (filter) {
            case 1: return "all";
            case 2: return "priority";
            case 3: return "none";
            case 4: return "alarms";
            default: return null;
        }
    }

    // ── Microphones ──────────────────────────────────────────────────────────

    /**
     * {@code AudioDeviceInfo.TYPE_*} of an input that is no microphone: FM
     * tuner (16), TV tuner (17), telephony (18), remote submix (25), echo
     * reference (28). The other inputs carry a microphone or a line in.
     */
    static boolean isMicInput(int type) {
        switch (type) {
            case 16: case 17: case 18: case 25: case 28: return false;
            default: return true;
        }
    }

    /**
     * {@code MicrophoneInfo.LOCATION_*}: 1 the main body, 2 a movable part
     * of it (a slider, a flip), 3 a peripheral; null for 0 (unknown) and
     * anything else.
     */
    static String micLocation(int location) {
        switch (location) {
            case 1: return "mainbody";
            case 2: return "mainbody_movable";
            case 3: return "peripheral";
            default: return null;
        }
    }

    /**
     * The {@code MicrophoneInfo.LOCATION_*} value an input device implies
     * when Android gives no MicrophoneInfo (below API 28): the built-in
     * microphone (15) is on the main body, a wired, Bluetooth, USB or
     * hearing-aid input is a peripheral, anything else unknown (0).
     */
    static int deviceMicLocation(int type) {
        if (type == 15) return 1;
        switch (audioKind(type)) {
            case "wired": case "bluetooth": case "usb": case "hearing_aid": return 3;
            default: return 0;
        }
    }

    /**
     * {@code MicrophoneInfo.DIRECTIONALITY_*}: 1 omni, 2 bi-directional,
     * 3 cardioid, 4 hyper-cardioid, 5 super-cardioid; null for 0 (unknown)
     * and anything else.
     */
    static String micDirectionality(int directionality) {
        switch (directionality) {
            case 1: return "omni";
            case 2: return "bi_directional";
            case 3: return "cardioid";
            case 4: return "hyper_cardioid";
            case 5: return "super_cardioid";
            default: return null;
        }
    }

    /**
     * A level MicrophoneInfo reports (sensitivity, SPL) rounded to 0.1 dB;
     * null for its unknown value {@code -Float.MAX_VALUE} and for a value
     * that is not finite.
     */
    static Double micLevel(float value) {
        if (value <= -Float.MAX_VALUE || Float.isNaN(value) || Float.isInfinite(value)) return null;
        return Math.round(value * 10.0) / 10.0;
    }

    /**
     * A microphone's position in metres from the bottom-left-back corner
     * of the phone held in portrait; null for {@code POSITION_UNKNOWN}
     * (every axis at {@code -Float.MAX_VALUE}), when an axis is not finite
     * or unknown, and for (0, 0, 0), the corner itself, which a phone
     * reports when it fills no position.
     */
    static float[] micPosition(float x, float y, float z) {
        for (float v : new float[] {x, y, z}) {
            if (v <= -Float.MAX_VALUE || Float.isNaN(v) || Float.isInfinite(v)) return null;
        }
        if (x == 0 && y == 0 && z == 0) return null;
        return new float[] {x, y, z};
    }

    /**
     * A microphone's orientation, the direction it faces in the phone's
     * sensor axes (x to the right, y to the top, z out of the screen);
     * null for {@code ORIENTATION_UNKNOWN} (0, 0, 0) and when an axis is
     * not finite.
     */
    static float[] micOrientation(float x, float y, float z) {
        for (float v : new float[] {x, y, z}) {
            if (Float.isNaN(v) || Float.isInfinite(v)) return null;
        }
        if (x == 0 && y == 0 && z == 0) return null;
        return new float[] {x, y, z};
    }

    /** Within this distance of the bottom edge, in metres, a microphone is at the bottom. */
    static final float MIC_EDGE_M = 0.02f;
    /** Height between the lowest and highest microphones, in metres, from which their positions tell top from bottom. */
    static final float MIC_SPAN_M = 0.04f;
    /** Share of the orientation's length one axis needs to name a direction. */
    static final float MIC_AXIS_SHARE = 0.7f;

    /**
     * Where each microphone sits, as a key the page names in plain words:
     * peripheral, movable, bottom, top, front, back, side, body (the main
     * body, place unknown) or unknown. {@code locations} holds the
     * {@code LOCATION_*} values; {@code positions} and
     * {@code orientations} hold the readings of micPosition and
     * micOrientation, null when unknown. The arrays have the same length.
     *
     * A peripheral or a movable part names itself. Positions count only
     * when they differ, or when a single microphone of the body has one:
     * several microphones at one point is a filler, not a layout. Then a
     * position within MIC_EDGE_M of the bottom edge is the bottom and, when the
     * microphones of the body with a known position span at least
     * MIC_SPAN_M in height, the lowest quarter of that span is the bottom
     * and the highest quarter the top. The orientation comes next: an axis
     * with at least MIC_AXIS_SHARE of its length gives the bottom, the top,
     * the front (screen side), the back or a side. Last, a microphone of
     * the main body is « body », any other « unknown ».
     */
    static String[] micPlaces(int[] locations, float[][] positions, float[][] orientations) {
        int n = locations.length;
        float low = Float.MAX_VALUE;
        float high = -Float.MAX_VALUE;
        int known = 0;
        for (int i = 0; i < n; i++) {
            if (locations[i] == 2 || locations[i] == 3 || positions[i] == null) continue;
            low = Math.min(low, positions[i][1]);
            high = Math.max(high, positions[i][1]);
            known++;
        }
        float span = known >= 2 ? high - low : 0;
        boolean filler = known >= 2 && span == 0 && samePoint(locations, positions);
        String[] places = new String[n];
        for (int i = 0; i < n; i++) {
            places[i] = micPlace(locations[i], filler ? null : positions[i], orientations[i], low, high, span);
        }
        return places;
    }

    /** True when every microphone of the body with a known position has the same one. */
    private static boolean samePoint(int[] locations, float[][] positions) {
        float[] first = null;
        for (int i = 0; i < locations.length; i++) {
            if (locations[i] == 2 || locations[i] == 3 || positions[i] == null) continue;
            if (first == null) {
                first = positions[i];
            } else if (!Arrays.equals(first, positions[i])) {
                return false;
            }
        }
        return true;
    }

    private static String micPlace(int location, float[] position, float[] orientation,
                                   float low, float high, float span) {
        if (location == 3) return "peripheral";
        if (location == 2) return "movable";
        if (position != null) {
            float y = position[1];
            if (y >= 0 && y <= MIC_EDGE_M) return "bottom";
            if (span >= MIC_SPAN_M) {
                if (y <= low + span / 4) return "bottom";
                if (y >= high - span / 4) return "top";
            }
        }
        if (orientation != null) {
            float x = orientation[0];
            float y = orientation[1];
            float z = orientation[2];
            double share = MIC_AXIS_SHARE * Math.sqrt(x * x + y * y + z * z);
            if (Math.abs(y) >= share) return y < 0 ? "bottom" : "top";
            if (Math.abs(z) >= share) return z > 0 ? "front" : "back";
            if (Math.abs(x) >= share) return "side";
        }
        return location == 1 ? "body" : "unknown";
    }

    // ── Microphone level ─────────────────────────────────────────────────────

    /** Lowest level the meter reports, in dBFS: silence and digital zero read as this floor. */
    static final double DB_FLOOR = -90;

    /** Full scale of a 16-bit PCM sample. */
    private static final double FULL_SCALE = 32768.0;

    /**
     * An amplitude as a share of full scale (0 to 1) in dBFS, rounded to
     * 0.1 dB and held at DB_FLOOR or above; NaN and 0 read as the floor.
     */
    static double dbfs(double amplitude) {
        if (Double.isNaN(amplitude) || amplitude <= 0) return DB_FLOOR;
        double db = 20 * Math.log10(amplitude);
        return Math.max(DB_FLOOR, Math.round(db * 10.0) / 10.0);
    }

    /**
     * The RMS and peak levels, in dBFS, of the first {@code count} 16-bit
     * samples of {@code samples}: {@code {rms, peak}}. Both are DB_FLOOR
     * for no sample; a full-scale sample (-32768) peaks at 0 dB.
     */
    static double[] levels(short[] samples, int count) {
        int n = Math.min(count, samples.length);
        if (n <= 0) return new double[] {DB_FLOOR, DB_FLOOR};
        double sum = 0;
        int peak = 0;
        for (int i = 0; i < n; i++) {
            int s = samples[i];
            sum += (double) s * s;
            peak = Math.max(peak, Math.abs(s));
        }
        return new double[] {dbfs(Math.sqrt(sum / n) / FULL_SCALE), dbfs(peak / FULL_SCALE)};
    }

    // ── Buttons ──────────────────────────────────────────────────────────────

    /**
     * Button key → {@code KeyEvent.KEYCODE_*}, in the order the page lists
     * them: the keys Buttons asks Android about and the key test names.
     * Home and the recent apps are left out: Android keeps them and never
     * hands them to an app.
     */
    static final Object[][] BUTTON_KEYS = {
        {"volume_up", 24},
        {"volume_down", 25},
        {"volume_mute", 164},
        {"power", 26},
        {"camera", 27},
        {"focus", 80},
        {"headsethook", 79},
        {"media_play_pause", 85},
        {"media_next", 87},
        {"media_previous", 88},
        {"assist", 219},
        {"voice_assist", 231},
        {"menu", 82},
        {"search", 84},
        {"back", 4},
    };

    /** {@code KeyEvent.KEYCODE_BACK}: Capacitor's backButton event reports it, the key relay never does. */
    static final int KEYCODE_BACK = 4;

    /** {@code KeyEvent.KEYCODE_UNKNOWN}. */
    private static final int KEYCODE_UNKNOWN = 0;

    /** Longest key test: KeyTest ends it by itself after this delay. */
    static final long KEY_TEST_MAX_MS = 10 * 60_000;

    /** The key codes of {@link #BUTTON_KEYS}, in its order. */
    static int[] buttonKeyCodes() {
        int[] codes = new int[BUTTON_KEYS.length];
        for (int i = 0; i < codes.length; i++) codes[i] = (Integer) BUTTON_KEYS[i][1];
        return codes;
    }

    /** The button key of {@code keyCode}, or null for a key outside {@link #BUTTON_KEYS}. */
    static String buttonKey(int keyCode) {
        for (Object[] k : BUTTON_KEYS) {
            if ((Integer) k[1] == keyCode) return (String) k[0];
        }
        return null;
    }

    /** The button keys whose entry is true in {@code has}, read against {@link #BUTTON_KEYS}; empty for null. */
    static List<String> buttonKeys(boolean[] has) {
        List<String> out = new ArrayList<>();
        if (has == null) return out;
        for (int i = 0; i < BUTTON_KEYS.length && i < has.length; i++) {
            if (has[i]) out.add((String) BUTTON_KEYS[i][0]);
        }
        return out;
    }

    /**
     * Whether the key test relays a key: a button key, or any other key
     * that writes no character. Back never goes through, Capacitor's
     * backButton reports it; a printing key never does, so nothing typed
     * leaves the activity.
     */
    static boolean relayKey(int keyCode, boolean printing) {
        if (keyCode == KEYCODE_UNKNOWN || keyCode == KEYCODE_BACK) return false;
        return buttonKey(keyCode) != null || !printing;
    }

    /** {@code KeyEvent.ACTION_DOWN} (0) "down", ACTION_UP (1) "up"; null for ACTION_MULTIPLE and anything else. */
    static String keyAction(int action) {
        switch (action) {
            case 0: return "down";
            case 1: return "up";
            default: return null;
        }
    }

    /**
     * {@code InputDevice.SOURCE_*} → name, in output order. A source is a
     * class bit and a source bit together; a device has it when it carries
     * every bit of it, so a Bluetooth stylus also reads as a stylus.
     */
    private static final Object[][] INPUT_SOURCES = {
        {0x00000101, "keyboard"},
        {0x00000201, "dpad"},
        {0x00000401, "gamepad"},
        {0x00001002, "touchscreen"},
        {0x00002002, "mouse"},
        {0x00004002, "stylus"},
        {0x0000C002, "bluetooth_stylus"},
        {0x00010004, "trackball"},
        {0x00020004, "mouse_relative"},
        {0x00100008, "touchpad"},
        {0x00200000, "touch_navigation"},
        {0x00400000, "rotary_encoder"},
        {0x01000010, "joystick"},
        {0x02000001, "hdmi"},
        {0x04000000, "sensor"},
    };

    /** The names of the sources {@code sources} carries, in {@link #INPUT_SOURCES} order. */
    static List<String> inputSources(int sources) {
        List<String> out = new ArrayList<>();
        for (Object[] s : INPUT_SOURCES) {
            int bits = (Integer) s[0];
            if ((sources & bits) == bits) out.add((String) s[1]);
        }
        return out;
    }

    /** {@code InputDevice.KEYBOARD_TYPE_*}: 0 none, 1 keys without letters, 2 a full keyboard; null otherwise. */
    static String keyboardType(int type) {
        switch (type) {
            case 0: return "none";
            case 1: return "non_alphabetic";
            case 2: return "alphabetic";
            default: return null;
        }
    }

    // ── USB port ─────────────────────────────────────────────────────────────

    /**
     * {@code BatteryManager.BATTERY_STATUS_*}: 2 charging, 3 discharging,
     * 4 plugged but not charging, 5 full; 1 (unknown) and any other value
     * give {@code unknown}.
     */
    static String batteryStatus(int status) {
        switch (status) {
            case 2: return "charging";
            case 3: return "discharging";
            case 4: return "not_charging";
            case 5: return "full";
            default: return "unknown";
        }
    }

    /** Below this many units, a current read while charging or discharging is in mA, not µA. */
    static final int MILLIAMP_BOUND = 10_000;

    /**
     * {@code BATTERY_PROPERTY_CURRENT_NOW} or {@code CURRENT_AVERAGE} in
     * µA, or null for {@link Integer#MIN_VALUE}, the value of a phone that
     * does not measure it. Android documents µA, and some phones report
     * mA: when {@link #currentScaled} holds, the value is taken as mA and
     * multiplied by 1000. The sign is the maker's: Android documents
     * positive as entering the battery, and some phones report the
     * opposite.
     */
    static Integer currentUa(int raw, String status) {
        if (raw == Integer.MIN_VALUE) return null;
        return currentScaled(raw, status) ? raw * 1000 : raw;
    }

    /**
     * Whether {@link #currentUa} reads {@code raw} as mA: a measured,
     * non-zero value under {@link #MILLIAMP_BOUND} (10 mA in µA, too
     * little to charge a phone or to run one with its screen on) while
     * {@code status} is charging or discharging. Such a value is either mA
     * or a very small µA current; the value alone cannot tell which.
     */
    static boolean currentScaled(int raw, String status) {
        if (raw == Integer.MIN_VALUE || raw == 0) return false;
        boolean flowing = "charging".equals(status) || "discharging".equals(status);
        return flowing && Math.abs(raw) < MILLIAMP_BOUND;
    }

    /**
     * The USB functions the sticky {@code USB_STATE} broadcast may carry as
     * boolean extras, in the page's order; the bridge's USB_FUNCTIONS
     * follows it. ncm is a newer tethering, uvc the webcam mode, adb USB
     * debugging over the cable.
     */
    static final String[] USB_FUNCTIONS = {
        "mtp", "ptp", "rndis", "ncm", "midi", "accessory", "uvc", "audio_source", "adb",
    };

    /** The functions of {@link #USB_FUNCTIONS} that {@code on} says are set, in that order. */
    static List<String> usbFunctions(java.util.function.Predicate<String> on) {
        List<String> out = new ArrayList<>();
        for (String f : USB_FUNCTIONS) {
            if (on.test(f)) out.add(f);
        }
        return out;
    }

    /**
     * The data link {@code USB_STATE} describes: {@code configured} once
     * the computer has set the phone up, {@code connected} while a
     * computer is seen but not yet set up, {@code disconnected} otherwise.
     */
    static String usbLink(boolean connected, boolean configured) {
        if (connected && configured) return "configured";
        return connected ? "connected" : "disconnected";
    }

    /** USB class codes, from the USB-IF list, and their names; the bridge's USB_CLASSES follows it. */
    static final Object[][] USB_CLASSES = {
        {0x01, "audio"},
        {0x02, "communication"},
        {0x03, "hid"},
        {0x05, "physical"},
        {0x06, "image"},
        {0x07, "printer"},
        {0x08, "mass_storage"},
        {0x09, "hub"},
        {0x0A, "cdc_data"},
        {0x0B, "smart_card"},
        {0x0D, "content_security"},
        {0x0E, "video"},
        {0x0F, "healthcare"},
        {0x10, "audio_video"},
        {0xDC, "diagnostic"},
        {0xE0, "wireless"},
        {0xFE, "application"},
        {0xFF, "vendor"},
    };

    /** The name of a USB class code; {@code other} for a code the list lacks. */
    static String usbClass(int code) {
        for (Object[] c : USB_CLASSES) {
            if ((Integer) c[0] == code) return (String) c[1];
        }
        return "other";
    }

    /**
     * The classes of a USB device, each once: its own class, unless it is
     * 0 (each interface states its own) or 0xEF (miscellaneous, a device
     * built of several functions), then the class of each interface, in
     * the interfaces' order.
     */
    static List<String> usbClasses(int deviceClass, int[] interfaceClasses) {
        Set<String> out = new java.util.LinkedHashSet<>();
        if (deviceClass != 0 && deviceClass != 0xEF) out.add(usbClass(deviceClass));
        for (int c : interfaceClasses) out.add(usbClass(c));
        return new ArrayList<>(out);
    }

    /** A USB vendor or product id as four lower-case hex digits: 0x46D → {@code 046d}. */
    static String usbId(int id) {
        return String.format(java.util.Locale.ROOT, "%04x", id & 0xFFFF);
    }

    private static boolean contains(int[] values, int wanted) {
        for (int v : values) {
            if (v == wanted) return true;
        }
        return false;
    }
}
