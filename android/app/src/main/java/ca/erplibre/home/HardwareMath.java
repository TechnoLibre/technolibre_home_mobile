package ca.erplibre.home;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Pure conversions behind HardwarePlugin: camera characteristics, torch
 * strength, vibration bounds and waveforms, audio device kinds, vendor
 * sensors, the features probed for presence, and the owner set of a
 * watch.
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

    private static boolean contains(int[] values, int wanted) {
        for (int v : values) {
            if (v == wanted) return true;
        }
        return false;
    }
}
