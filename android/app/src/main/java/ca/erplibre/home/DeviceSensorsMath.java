package ca.erplibre.home;

/**
 * Pure conversions behind DeviceStatsPlugin's measures: battery extras,
 * Wi-Fi RSSI and frequency, telephony network types, GPU counters read
 * from /sys, sensor units, and the pacing of live sensor events.
 *
 * No android.* class is touched: the Android constants these methods
 * decode are written as their numeric values, which the platform never
 * changes once published, so plain JUnit runs them.
 */
final class DeviceSensorsMath {

    /** Highest rate of {@code sensor} events per sensor. */
    static final double MAX_SENSOR_HZ = 5.0;

    /** RSSI at and below which Wi-Fi shows level 0, at and above which level 4. */
    private static final int WIFI_MIN_RSSI = -100;
    private static final int WIFI_MAX_RSSI = -55;
    private static final int WIFI_LEVELS = 5;

    private DeviceSensorsMath() {}

    // ── Battery ──────────────────────────────────────────────────────────────

    /**
     * Charge level in percent, from {@code EXTRA_LEVEL} over
     * {@code EXTRA_SCALE}, clamped to 0..100; null when either extra is
     * missing (negative level, non-positive scale).
     */
    static Integer batteryPercent(int level, int scale) {
        if (level < 0 || scale <= 0) return null;
        long pct = Math.round(level * 100.0 / scale);
        return (int) Math.max(0, Math.min(100, pct));
    }

    /** {@code BATTERY_STATUS_CHARGING} (2) or {@code BATTERY_STATUS_FULL} (5). */
    static boolean isCharging(int status) {
        return status == 2 || status == 5;
    }

    /** {@code EXTRA_PLUGGED}: 0 none, 1 AC, 2 USB, 4 wireless, 8 dock. */
    static String pluggedLabel(int plugged) {
        switch (plugged) {
            case 0: return "none";
            case 1: return "ac";
            case 2: return "usb";
            case 4: return "wireless";
            case 8: return "dock";
            default: return "unknown";
        }
    }

    /** {@code BATTERY_HEALTH_*} (1..7); any other value is {@code unknown}. */
    static String healthLabel(int health) {
        switch (health) {
            case 2: return "good";
            case 3: return "overheat";
            case 4: return "dead";
            case 5: return "over_voltage";
            case 6: return "failure";
            case 7: return "cold";
            default: return "unknown";
        }
    }

    /**
     * {@code EXTRA_TEMPERATURE} is in tenths of a degree Celsius; the
     * caller passes {@link Integer#MIN_VALUE} when the extra is absent,
     * which gives null.
     */
    static Double celsiusFromTenths(int tenths) {
        if (tenths == Integer.MIN_VALUE) return null;
        return tenths / 10.0;
    }

    /**
     * {@code EXTRA_VOLTAGE} in millivolts. Some devices report whole volts,
     * so a value under 100 is taken as volts; null when not positive.
     */
    static Integer millivolts(int raw) {
        if (raw <= 0) return null;
        return raw < 100 ? raw * 1000 : raw;
    }

    /** {@code PowerManager.THERMAL_STATUS_*} (0..6); null outside that range. */
    static String thermalLabel(int status) {
        switch (status) {
            case 0: return "none";
            case 1: return "light";
            case 2: return "moderate";
            case 3: return "severe";
            case 4: return "critical";
            case 5: return "emergency";
            case 6: return "shutdown";
            default: return null;
        }
    }

    // ── Wi-Fi ────────────────────────────────────────────────────────────────

    /**
     * Signal level 0..4 from an RSSI in dBm, linear between -100 and -55
     * dBm as the platform's former {@code WifiManager.calculateSignalLevel}.
     */
    static int wifiSignalLevel(int rssiDbm) {
        if (rssiDbm <= WIFI_MIN_RSSI) return 0;
        if (rssiDbm >= WIFI_MAX_RSSI) return WIFI_LEVELS - 1;
        float span = WIFI_MAX_RSSI - WIFI_MIN_RSSI;
        return (int) ((rssiDbm - WIFI_MIN_RSSI) * (WIFI_LEVELS - 1) / span);
    }

    /** Band of a Wi-Fi channel frequency in MHz; null for an unknown frequency. */
    static String wifiBand(int freqMhz) {
        if (freqMhz >= 2400 && freqMhz <= 2500) return "2.4 GHz";
        if (freqMhz >= 4900 && freqMhz < 5925) return "5 GHz";
        if (freqMhz >= 5925 && freqMhz <= 7125) return "6 GHz";
        if (freqMhz >= 57000 && freqMhz <= 71000) return "60 GHz";
        return null;
    }

    /**
     * Network name from {@code WifiInfo.getSSID()}: a UTF-8 name comes
     * quoted, a raw one as hex without quotes. The redacted placeholder
     * {@code <unknown ssid>}, given without location access, and an empty
     * name are null.
     */
    static String cleanSsid(String raw) {
        if (raw == null) return null;
        String s = raw;
        if (s.length() >= 2 && s.startsWith("\"") && s.endsWith("\"")) {
            s = s.substring(1, s.length() - 1);
        }
        if (s.isEmpty() || "<unknown ssid>".equals(s)) return null;
        return s;
    }

    // ── Cellular ─────────────────────────────────────────────────────────────

    /** Display names of {@code TelephonyManager.NETWORK_TYPE_*}, indexed by value. */
    private static final String[] CELL_NAMES = {
        null, "GPRS", "EDGE", "UMTS", "CDMA", "EVDO 0", "EVDO A", "1xRTT",
        "HSDPA", "HSUPA", "HSPA", "iDEN", "EVDO B", "LTE", "eHRPD", "HSPA+",
        "GSM", "TD-SCDMA", "IWLAN", "LTE-CA", "NR",
    };

    /** Generation of each {@code NETWORK_TYPE_*}; IWLAN (calls over Wi-Fi) has none. */
    private static final String[] CELL_GENERATIONS = {
        null, "2G", "2G", "3G", "2G", "3G", "3G", "2G",
        "3G", "3G", "3G", "2G", "3G", "4G", "3G", "3G",
        "2G", "3G", null, "4G", "5G",
    };

    /** Name of a {@code NETWORK_TYPE_*}; null for unknown (0) or an unlisted value. */
    static String cellTypeName(int networkType) {
        if (networkType < 0 || networkType >= CELL_NAMES.length) return null;
        return CELL_NAMES[networkType];
    }

    /** "2G" to "5G" for a {@code NETWORK_TYPE_*}; null when none applies. */
    static String cellGeneration(int networkType) {
        if (networkType < 0 || networkType >= CELL_GENERATIONS.length) return null;
        return CELL_GENERATIONS[networkType];
    }

    // ── GPU ──────────────────────────────────────────────────────────────────

    /**
     * GPU load in percent, rounded to 0.1, from the content of a /sys
     * file: either one number, with or without a trailing {@code %}
     * ({@code gpu_busy_percentage}, {@code gpu_busy}), or a pair of busy
     * and total counters ({@code gpubusy}), where a zero total reads as
     * idle. Clamped to 0..100; null for anything else.
     */
    static Double gpuBusyPercent(String content) {
        if (content == null) return null;
        String s = content.replace("%", " ").trim();
        if (s.isEmpty()) return null;
        String[] parts = s.split("\\s+");
        double pct;
        try {
            if (parts.length == 1) {
                pct = Double.parseDouble(parts[0]);
            } else if (parts.length == 2) {
                double busy = Double.parseDouble(parts[0]);
                double total = Double.parseDouble(parts[1]);
                if (busy < 0 || total < 0) return null;
                pct = total == 0 ? 0 : busy / total * 100.0;
            } else {
                return null;
            }
        } catch (NumberFormatException e) {
            return null;
        }
        if (Double.isNaN(pct) || pct < 0) return null;
        return Math.round(Math.min(pct, 100.0) * 10.0) / 10.0;
    }

    // ── Sensors ──────────────────────────────────────────────────────────────

    /**
     * Unit of the values of a {@code Sensor.TYPE_*}; empty for a unitless
     * one (rotation vectors, counters, detectors) or an unlisted type.
     */
    static String sensorUnit(int type) {
        switch (type) {
            case 1:   // ACCELEROMETER
            case 9:   // GRAVITY
            case 10:  // LINEAR_ACCELERATION
            case 35:  // ACCELEROMETER_UNCALIBRATED
                return "m/s²";
            case 2:   // MAGNETIC_FIELD
            case 14:  // MAGNETIC_FIELD_UNCALIBRATED
                return "µT";
            case 3:   // ORIENTATION
            case 36:  // HINGE_ANGLE
                return "°";
            case 4:   // GYROSCOPE
            case 16:  // GYROSCOPE_UNCALIBRATED
                return "rad/s";
            case 5:   // LIGHT
                return "lx";
            case 6:   // PRESSURE
                return "hPa";
            case 7:   // TEMPERATURE
            case 13:  // AMBIENT_TEMPERATURE
                return "°C";
            case 8:   // PROXIMITY
                return "cm";
            case 12:  // RELATIVE_HUMIDITY
                return "%";
            case 21:  // HEART_RATE
                return "bpm";
            default:
                return "";
        }
    }

    /**
     * Minimum time between two events of one sensor for a requested rate:
     * the rate is capped at {@link #MAX_SENSOR_HZ}, and a missing or
     * non-positive one means that cap.
     */
    static long sensorIntervalMs(double maxHz) {
        double hz = Double.isNaN(maxHz) || maxHz <= 0 ? MAX_SENSOR_HZ : Math.min(maxHz, MAX_SENSOR_HZ);
        return Math.round(1000.0 / hz);
    }

    /** Whether an event may go out at {@code nowMs}; a negative {@code lastMs} means none went out yet. */
    static boolean due(long lastMs, long nowMs, long intervalMs) {
        return lastMs < 0 || nowMs - lastMs >= intervalMs;
    }
}
