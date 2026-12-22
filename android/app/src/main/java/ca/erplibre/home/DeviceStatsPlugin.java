package ca.erplibre.home;

import android.Manifest;
import android.app.Activity;
import android.app.ActivityManager;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.location.GnssStatus;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.TrafficStats;
import android.net.Uri;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import android.nfc.NfcAdapter;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.StatFs;
import android.os.SystemClock;
import android.provider.Settings;
import android.telephony.CellSignalStrength;
import android.telephony.SignalStrength;
import android.telephony.TelephonyManager;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.FileReader;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Reads live device resource statistics:
 *   - RAM  : total / used / available (bytes)  via ActivityManager.MemoryInfo
 *   - CPU  : usage percentage via /proc/stat delta (fallback: /proc/loadavg)
 *   - Net  : download / upload speed (bytes/sec) via TrafficStats delta
 *
 * Call getStats() repeatedly; the first CPU call returns 0% (no prior snapshot).
 *
 * Snapshots of the rest of the device, each read when called: getBattery,
 * getNetworks (Wi-Fi, cellular, Bluetooth, NFC), getStorage, getGpu and
 * listSensors. Hardware the device lacks reads as absent or null, a
 * measure behind a permission not granted as null with a
 * {@code ...NeedsPermission} flag; no method requests a permission. The
 * page asks for BLUETOOTH_CONNECT and READ_PHONE_STATE through Capacitor's
 * requestPermissions with the {@link #BLUETOOTH} and {@link #PHONE} aliases.
 *
 * Live readings: startSensors emits {@code sensor} events, at most
 * {@link DeviceSensorsMath#MAX_SENSOR_HZ} per sensor, and startGnss emits
 * {@code gnss} satellite counts; neither is retained, so a listener added
 * later waits for the next reading. Both stop while the activity is paused
 * and resume with it if still started; a start that lands while paused
 * registers only at the resume. Their stop and the plugin's destruction
 * stop them for good.
 *
 * App rankings, read through {@link AppUsageReader}: getTopNetwork (bytes
 * per UID over Wi-Fi and mobile data) and getTopScreenTime (foreground time
 * per package) over a period of {@code "1h"}, {@code "24h"} or {@code "7d"}.
 * Both need usage access, which the user grants in the system setting that
 * openUsageAccessSettings opens; getUsageAccess reports it. Access is
 * checked before any query, since without it the system answers the app's
 * own UID only and no usage event, which would read as a valid ranking.
 * Rejection codes: {@code bad_period} for another period,
 * {@code no_usage_access} without access, {@code read_failed} when the
 * system service fails, {@code no_settings} when no settings screen opens.
 * Each ranking carries {@code visibility}, the mode of
 * {@link PackageVisibility}: outside {@code full} the apps it hides read
 * unnamed. getOwnProcesses lists the app's own processes only: since Android 7 the
 * memory and CPU of other apps' processes are not readable.
 */
@CapacitorPlugin(
    name = "DeviceStatsPlugin",
    permissions = {
        @Permission(alias = DeviceStatsPlugin.BLUETOOTH, strings = { Manifest.permission.BLUETOOTH_CONNECT }),
        @Permission(alias = DeviceStatsPlugin.PHONE, strings = { Manifest.permission.READ_PHONE_STATE }),
    }
)
public class DeviceStatsPlugin extends Plugin {

    /** Permission alias of BLUETOOTH_CONNECT (Android 12+), for checkPermissions and requestPermissions. */
    static final String BLUETOOTH = "bluetooth";

    /** Permission alias of READ_PHONE_STATE, which the cellular network type needs. */
    static final String PHONE = "phone";

    // ── CPU delta state ───────────────────────────────────────────────────────
    // static: survives plugin re-instantiation across component lifecycle

    private static long lastCpuTotal = 0;
    private static long lastCpuIdle  = 0;

    // ── Network delta state ───────────────────────────────────────────────────

    private long lastRxBytes = -1;
    private long lastTxBytes = -1;
    private long lastNetTs   = 0;

    // ── GPU state ─────────────────────────────────────────────────────────────
    // static: a /sys file readable once stays so for the process, and one
    // that never was is not tried again (no read, no log at each refresh)

    /** GPU load files, by preference: Adreno percentage, Adreno counters, generic. */
    private static final String[] GPU_BUSY_PATHS = {
        "/sys/class/kgsl/kgsl-3d0/gpu_busy_percentage",
        "/sys/class/kgsl/kgsl-3d0/gpubusy",
        "/sys/kernel/gpu/gpu_busy",
    };
    private static volatile String gpuPath = null;
    private static volatile boolean gpuUnreadable = false;

    // ── Live sensors and GNSS ─────────────────────────────────────────────────
    // Plugin methods run on the plugin thread and the lifecycle hooks on the
    // main thread: the started and paused flags change only under the lock
    // on this plugin.

    /** Minimum time between two {@code gnss} events. */
    static final long GNSS_EMIT_INTERVAL_MS = 500;
    /** Interval GPS fixes are requested at: the engine reports satellites only while it runs. */
    private static final long GNSS_FIX_INTERVAL_MS = 1000;

    private boolean sensorsStarted;
    private boolean gnssStarted;
    private boolean paused;
    /** Sensor types registered while started, as accepted by startSensors. */
    private int[] sensorTypes = new int[0];
    private volatile long sensorIntervalMs = DeviceSensorsMath.sensorIntervalMs(DeviceSensorsMath.MAX_SENSOR_HZ);
    /** Sensor type → elapsedRealtime of its last event; guarded by itself. */
    private final Map<Integer, Long> lastSensorEmit = new HashMap<>();
    private long lastGnssEmitMs = -1;

    private final SensorEventListener sensorListener = new SensorEventListener() {
        @Override
        public void onSensorChanged(SensorEvent event) {
            onSensor(event);
        }

        @Override
        public void onAccuracyChanged(Sensor sensor, int accuracy) {}
    };

    private final GnssStatus.Callback gnssCallback = new GnssStatus.Callback() {
        @Override
        public void onSatelliteStatusChanged(GnssStatus status) {
            onGnssStatus(status);
        }
    };

    /** Keeps the GPS engine running while startGnss is active; the fixes themselves are unused. */
    private final LocationListener gpsListener = new LocationListener() {
        @Override
        public void onLocationChanged(Location location) {}

        @Override
        public void onStatusChanged(String provider, int status, Bundle extras) {}

        @Override
        public void onProviderEnabled(String provider) {}

        @Override
        public void onProviderDisabled(String provider) {}
    };

    // ── Bluetooth profile proxies ─────────────────────────────────────────────
    // getProfileProxy answers asynchronously: the first getNetworks asks for
    // the proxies and counts what is connected so far, later calls count
    // through them. Guarded by btProxies; closed when the plugin goes away.

    /** {@code BluetoothProfile.HEADSET}, {@code A2DP}, {@code HEARING_AID} (API 29). */
    private static final int[] BT_PROFILES = {1, 2, 21};
    private final Map<Integer, BluetoothProfile> btProxies = new HashMap<>();
    private boolean btProxiesRequested;

    private final BluetoothProfile.ServiceListener btProxyListener =
        new BluetoothProfile.ServiceListener() {
            @Override
            public void onServiceConnected(int profile, BluetoothProfile proxy) {
                synchronized (btProxies) {
                    btProxies.put(profile, proxy);
                }
            }

            @Override
            public void onServiceDisconnected(int profile) {
                synchronized (btProxies) {
                    btProxies.remove(profile);
                }
            }
        };

    // ─────────────────────────────────────────────────────────────────────────

    /**
     * Returns a snapshot of device resource usage.
     *
     * Resolved object shape:
     *   ramTotal         long    — total physical RAM in bytes
     *   ramUsed          long    — used RAM in bytes
     *   ramAvail         long    — available RAM in bytes
     *   ramPct           double  — used% (0-100)
     *   cpuPct           double  — CPU busy% (0-100), 0 on first call
     *   netRxBytesPerSec long    — download speed bytes/sec
     *   netTxBytesPerSec long    — upload speed bytes/sec
     */
    @PluginMethod
    public void getStats(PluginCall call) {

        // ── RAM ───────────────────────────────────────────────────────────────
        ActivityManager am = (ActivityManager)
            getContext().getSystemService(Context.ACTIVITY_SERVICE);
        ActivityManager.MemoryInfo mem = new ActivityManager.MemoryInfo();
        am.getMemoryInfo(mem);

        long ramTotal = mem.totalMem;
        long ramAvail = mem.availMem;
        long ramUsed  = ramTotal - ramAvail;
        double ramPct = ramTotal > 0 ? (double) ramUsed / ramTotal * 100.0 : 0;

        // ── CPU ───────────────────────────────────────────────────────────────
        double cpuPct = readCpuPercent();

        // ── Network ───────────────────────────────────────────────────────────
        long rxBytes = TrafficStats.getTotalRxBytes();
        long txBytes = TrafficStats.getTotalTxBytes();
        long now     = System.currentTimeMillis();
        long rxPerSec = 0;
        long txPerSec = 0;

        if (lastRxBytes >= 0 && rxBytes >= 0 && txBytes >= 0) {
            long elapsed = now - lastNetTs;
            if (elapsed > 0) {
                rxPerSec = (rxBytes - lastRxBytes) * 1000L / elapsed;
                txPerSec = (txBytes - lastTxBytes) * 1000L / elapsed;
                if (rxPerSec < 0) rxPerSec = 0;
                if (txPerSec < 0) txPerSec = 0;
            }
        }
        lastRxBytes = rxBytes;
        lastTxBytes = txBytes;
        lastNetTs   = now;

        // ── Result ────────────────────────────────────────────────────────────
        JSObject result = new JSObject();
        result.put("ramTotal",           ramTotal);
        result.put("ramUsed",            ramUsed);
        result.put("ramAvail",           ramAvail);
        result.put("ramPct",             Math.round(ramPct  * 10.0) / 10.0);
        result.put("cpuPct",             Math.round(cpuPct  * 10.0) / 10.0);
        result.put("netRxBytesPerSec",   rxPerSec);
        result.put("netTxBytesPerSec",   txPerSec);
        call.resolve(result);
    }

    // ── Battery ───────────────────────────────────────────────────────────────

    /**
     * Battery snapshot from the sticky {@code ACTION_BATTERY_CHANGED}:
     *   levelPct      int|null    — charge 0-100
     *   charging      boolean     — charging or full on power
     *   plugged       string      — none, ac, usb, wireless, dock, unknown
     *   temperatureC  double|null
     *   voltageMv     int|null
     *   health        string      — good, overheat, dead, over_voltage, failure, cold, unknown
     *   thermal       string|null — PowerManager thermal status (API 29+), null below
     */
    @PluginMethod
    public void getBattery(PluginCall call) {
        Intent battery = getContext().registerReceiver(
            null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        JSObject ret = new JSObject();
        if (battery == null) {
            putOrNull(ret, "levelPct", null);
            ret.put("charging", false);
            ret.put("plugged", "unknown");
            putOrNull(ret, "temperatureC", null);
            putOrNull(ret, "voltageMv", null);
            ret.put("health", "unknown");
        } else {
            putOrNull(ret, "levelPct", DeviceSensorsMath.batteryPercent(
                battery.getIntExtra(BatteryManager.EXTRA_LEVEL, -1),
                battery.getIntExtra(BatteryManager.EXTRA_SCALE, -1)));
            ret.put("charging", DeviceSensorsMath.isCharging(
                battery.getIntExtra(BatteryManager.EXTRA_STATUS, -1)));
            ret.put("plugged", DeviceSensorsMath.pluggedLabel(
                battery.getIntExtra(BatteryManager.EXTRA_PLUGGED, -1)));
            putOrNull(ret, "temperatureC", DeviceSensorsMath.celsiusFromTenths(
                battery.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, Integer.MIN_VALUE)));
            putOrNull(ret, "voltageMv", DeviceSensorsMath.millivolts(
                battery.getIntExtra(BatteryManager.EXTRA_VOLTAGE, 0)));
            ret.put("health", DeviceSensorsMath.healthLabel(
                battery.getIntExtra(BatteryManager.EXTRA_HEALTH, -1)));
        }
        String thermal = null;
        if (Build.VERSION.SDK_INT >= 29) {
            PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            if (pm != null) thermal = DeviceSensorsMath.thermalLabel(pm.getCurrentThermalStatus());
        }
        putOrNull(ret, "thermal", thermal);
        call.resolve(ret);
    }

    // ── Networks ──────────────────────────────────────────────────────────────

    /**
     * Radio snapshot: {@code wifi}, {@code cellular}, {@code bluetooth} and
     * {@code nfc} objects, each with {@code present} false when the device
     * lacks the hardware. A field that needs a permission not granted is
     * null and its {@code ...NeedsPermission} flag is true: the Wi-Fi name
     * needs location (fine from API 29), the cellular network type
     * READ_PHONE_STATE, the Bluetooth connected count BLUETOOTH_CONNECT
     * from API 31. Cellular signal is read from API 28, its dBm from API 29.
     */
    @PluginMethod
    public void getNetworks(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("wifi", wifiInfo());
        ret.put("cellular", cellularInfo());
        ret.put("bluetooth", bluetoothInfo());
        ret.put("nfc", nfcInfo());
        call.resolve(ret);
    }

    @SuppressWarnings({"deprecation", "MissingPermission"})
    private JSObject wifiInfo() {
        JSObject w = new JSObject();
        Context ctx = getContext();
        WifiManager wm = (WifiManager) ctx.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        boolean present = wm != null
            && ctx.getPackageManager().hasSystemFeature(PackageManager.FEATURE_WIFI);
        boolean enabled = false;
        boolean connected = false;
        Integer rssi = null;
        Integer level = null;
        Integer linkSpeed = null;
        Integer frequency = null;
        String ssid = null;
        boolean ssidNeedsPermission = false;
        if (present) {
            try {
                enabled = wm.isWifiEnabled();
                connected = enabled && wifiConnected();
                WifiInfo info = connected ? wm.getConnectionInfo() : null;
                if (info != null) {
                    if (info.getRssi() > -127) {
                        rssi = info.getRssi();
                        level = DeviceSensorsMath.wifiSignalLevel(rssi);
                    }
                    if (info.getLinkSpeed() > 0) linkSpeed = info.getLinkSpeed();
                    if (info.getFrequency() > 0) frequency = info.getFrequency();
                    if (wifiNameAllowed()) {
                        ssid = DeviceSensorsMath.cleanSsid(info.getSSID());
                    } else {
                        ssidNeedsPermission = true;
                    }
                }
            } catch (SecurityException e) {
                // ACCESS_WIFI_STATE is an install-time permission: absent only from a broken manifest
            }
        }
        w.put("present", present);
        w.put("enabled", enabled);
        w.put("connected", connected);
        putOrNull(w, "rssiDbm", rssi);
        putOrNull(w, "level", level);
        putOrNull(w, "linkSpeedMbps", linkSpeed);
        putOrNull(w, "frequencyMhz", frequency);
        putOrNull(w, "band", frequency == null ? null : DeviceSensorsMath.wifiBand(frequency));
        putOrNull(w, "ssid", ssid);
        w.put("ssidNeedsPermission", ssidNeedsPermission);
        return w;
    }

    /** Whether a network with the Wi-Fi transport is up, from ConnectivityManager. */
    @SuppressWarnings("deprecation")
    private boolean wifiConnected() {
        ConnectivityManager cm =
            (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) return false;
        for (Network n : cm.getAllNetworks()) {
            NetworkCapabilities caps = cm.getNetworkCapabilities(n);
            if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) return true;
        }
        return false;
    }

    /** WifiInfo.getSSID needs fine location from API 29, fine or coarse below. */
    private boolean wifiNameAllowed() {
        if (granted(Manifest.permission.ACCESS_FINE_LOCATION)) return true;
        return Build.VERSION.SDK_INT < 29 && granted(Manifest.permission.ACCESS_COARSE_LOCATION);
    }

    @SuppressWarnings("MissingPermission")
    private JSObject cellularInfo() {
        JSObject c = new JSObject();
        Context ctx = getContext();
        TelephonyManager tm = (TelephonyManager) ctx.getSystemService(Context.TELEPHONY_SERVICE);
        boolean present = tm != null
            && ctx.getPackageManager().hasSystemFeature(PackageManager.FEATURE_TELEPHONY);
        boolean simReady = false;
        String typeName = null;
        String generation = null;
        boolean typeNeedsPermission = false;
        Integer level = null;
        Integer dbm = null;
        if (present) {
            simReady = tm.getSimState() == TelephonyManager.SIM_STATE_READY;
            if (granted(Manifest.permission.READ_PHONE_STATE)) {
                try {
                    int type = tm.getDataNetworkType();
                    typeName = DeviceSensorsMath.cellTypeName(type);
                    generation = DeviceSensorsMath.cellGeneration(type);
                } catch (SecurityException e) {
                    typeNeedsPermission = true;
                }
            } else {
                typeNeedsPermission = true;
            }
            if (Build.VERSION.SDK_INT >= 28) {
                SignalStrength strength = tm.getSignalStrength();
                if (strength != null) {
                    level = strength.getLevel();
                    if (Build.VERSION.SDK_INT >= 29) dbm = firstDbm(strength);
                }
            }
        }
        c.put("present", present);
        c.put("simReady", simReady);
        putOrNull(c, "typeName", typeName);
        putOrNull(c, "generation", generation);
        c.put("typeNeedsPermission", typeNeedsPermission);
        putOrNull(c, "level", level);
        putOrNull(c, "dbm", dbm);
        return c;
    }

    /** dBm of the first cell that reports one (API 29+); null when none does. */
    private static Integer firstDbm(SignalStrength strength) {
        if (Build.VERSION.SDK_INT < 29) return null;
        for (CellSignalStrength cell : strength.getCellSignalStrengths()) {
            int d = cell.getDbm();
            // CellInfo.UNAVAILABLE is Integer.MAX_VALUE
            if (d != Integer.MAX_VALUE && d < 0) return d;
        }
        return null;
    }

    @SuppressWarnings("MissingPermission")
    private JSObject bluetoothInfo() {
        JSObject b = new JSObject();
        Context ctx = getContext();
        BluetoothManager bm = (BluetoothManager) ctx.getSystemService(Context.BLUETOOTH_SERVICE);
        BluetoothAdapter adapter = bm == null ? null : bm.getAdapter();
        boolean present = adapter != null;
        boolean permitted = Build.VERSION.SDK_INT < 31
            || granted(Manifest.permission.BLUETOOTH_CONNECT);
        boolean enabled = false;
        Integer connected = null;
        if (present) {
            try {
                enabled = adapter.isEnabled();
                if (enabled && permitted) connected = bluetoothConnectedCount(bm, adapter);
            } catch (SecurityException e) {
                permitted = false;
            }
        }
        b.put("present", present);
        b.put("enabled", enabled);
        putOrNull(b, "connectedCount", connected);
        b.put("needsPermission", present && !permitted);
        return b;
    }

    /**
     * Distinct devices connected over GATT or through a headset, audio or
     * hearing-aid profile proxy; asks for the proxies on the first call.
     */
    @SuppressWarnings("MissingPermission")
    private int bluetoothConnectedCount(BluetoothManager bm, BluetoothAdapter adapter) {
        Set<String> addresses = new HashSet<>();
        for (BluetoothDevice d : bm.getConnectedDevices(BluetoothProfile.GATT)) {
            addresses.add(d.getAddress());
        }
        synchronized (btProxies) {
            if (!btProxiesRequested) {
                btProxiesRequested = true;
                for (int profile : BT_PROFILES) {
                    if (profile == 21 && Build.VERSION.SDK_INT < 29) continue;
                    adapter.getProfileProxy(getContext(), btProxyListener, profile);
                }
            }
            for (BluetoothProfile proxy : btProxies.values()) {
                for (BluetoothDevice d : proxy.getConnectedDevices()) addresses.add(d.getAddress());
            }
        }
        return addresses.size();
    }

    private JSObject nfcInfo() {
        JSObject n = new JSObject();
        NfcAdapter adapter = NfcAdapter.getDefaultAdapter(getContext());
        n.put("present", adapter != null);
        n.put("enabled", adapter != null && adapter.isEnabled());
        return n;
    }

    // ── Storage and GPU ───────────────────────────────────────────────────────

    /** Internal storage (the data partition): {@code freeBytes}, {@code totalBytes}. */
    @PluginMethod
    public void getStorage(PluginCall call) {
        StatFs fs = new StatFs(Environment.getDataDirectory().getPath());
        JSObject ret = new JSObject();
        ret.put("freeBytes", fs.getAvailableBytes());
        ret.put("totalBytes", fs.getTotalBytes());
        call.resolve(ret);
    }

    /** {@code busyPct}: GPU load 0-100, null when no GPU load file is readable. */
    @PluginMethod
    public void getGpu(PluginCall call) {
        JSObject ret = new JSObject();
        putOrNull(ret, "busyPct", readGpuBusy());
        call.resolve(ret);
    }

    /**
     * Reads the GPU load from the first readable file of
     * {@link #GPU_BUSY_PATHS}, remembered for later calls. When none ever
     * was, the device is marked unreadable and no file is opened again;
     * a remembered file that fails once gives null for that call only.
     */
    private Double readGpuBusy() {
        if (gpuUnreadable) return null;
        String known = gpuPath;
        if (known != null) return DeviceSensorsMath.gpuBusyPercent(readFileQuietly(known));
        for (String path : GPU_BUSY_PATHS) {
            Double pct = DeviceSensorsMath.gpuBusyPercent(readFileQuietly(path));
            if (pct != null) {
                gpuPath = path;
                return pct;
            }
        }
        gpuUnreadable = true;
        return null;
    }

    /** First line of a file; null when it is absent or unreadable (SELinux denies most of /sys). */
    private static String readFileQuietly(String path) {
        try (BufferedReader br = new BufferedReader(new FileReader(path))) {
            return br.readLine();
        } catch (Exception e) {
            return null;
        }
    }

    // ── Sensors ───────────────────────────────────────────────────────────────

    /**
     * {@code sensors}: one entry per sensor type the device has, its
     * default sensor (or the first listed when it has no default):
     * {@code type}, {@code typeName} (the platform's string type),
     * {@code name}, {@code vendor}, {@code unit}.
     */
    @PluginMethod
    public void listSensors(PluginCall call) {
        SensorManager sm = sensorManager();
        JSArray sensors = new JSArray();
        Map<Integer, Sensor> byType = new HashMap<>();
        List<Integer> order = new ArrayList<>();
        if (sm != null) {
            for (Sensor s : sm.getSensorList(Sensor.TYPE_ALL)) {
                int type = s.getType();
                if (byType.containsKey(type)) continue;
                Sensor preferred = sm.getDefaultSensor(type);
                byType.put(type, preferred != null ? preferred : s);
                order.add(type);
            }
        }
        for (int type : order) {
            Sensor s = byType.get(type);
            JSObject o = new JSObject();
            o.put("type", type);
            o.put("typeName", s.getStringType());
            o.put("name", s.getName());
            o.put("vendor", s.getVendor());
            o.put("unit", DeviceSensorsMath.sensorUnit(type));
            sensors.put(o);
        }
        JSObject ret = new JSObject();
        ret.put("sensors", sensors);
        call.resolve(ret);
    }

    /**
     * Starts {@code sensor} events {@code {type, values, accuracy}} for the
     * default sensor of each of {@code types}, replacing the previous set,
     * at most {@code maxHz} (capped at 5, the cap when absent) per sensor.
     * Resolves {@code types}, those the device has as continuous sensors;
     * one-shot sensors (significant motion) are left out. Rejects
     * {@code missing_types} without a {@code types} array.
     */
    @PluginMethod
    public void startSensors(PluginCall call) {
        JSONArray requested = call.getData().optJSONArray("types");
        if (requested == null) {
            call.reject("missing_types", "missing_types");
            return;
        }
        Object hz = call.getData().opt("maxHz");
        double maxHz = hz instanceof Number ? ((Number) hz).doubleValue() : Double.NaN;
        SensorManager sm = sensorManager();
        List<Integer> accepted = new ArrayList<>();
        for (int i = 0; i < requested.length(); i++) {
            int type = requested.optInt(i, Integer.MIN_VALUE);
            if (type == Integer.MIN_VALUE || accepted.contains(type)) continue;
            Sensor s = sm == null ? null : sm.getDefaultSensor(type);
            if (s != null && s.getReportingMode() != Sensor.REPORTING_MODE_ONE_SHOT) accepted.add(type);
        }
        int[] types = new int[accepted.size()];
        JSArray resolved = new JSArray();
        for (int i = 0; i < types.length; i++) {
            types[i] = accepted.get(i);
            resolved.put(types[i]);
        }
        synchronized (this) {
            sensorsStarted = true;
            sensorTypes = types;
            sensorIntervalMs = DeviceSensorsMath.sensorIntervalMs(maxHz);
            unregisterSensors();
            if (!paused) registerSensors();
        }
        JSObject ret = new JSObject();
        ret.put("types", resolved);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopSensors(PluginCall call) {
        synchronized (this) {
            sensorsStarted = false;
            sensorTypes = new int[0];
            unregisterSensors();
        }
        call.resolve();
    }

    // ── GNSS ──────────────────────────────────────────────────────────────────

    /**
     * Starts {@code gnss} events {@code {seen, used}}: satellites the
     * receiver tracks and those used in the fix, at most every
     * {@link #GNSS_EMIT_INTERVAL_MS}. GPS fixes are requested meanwhile,
     * since the receiver reports satellites only while it runs. Rejects
     * {@code no_location_permission} without fine location, {@code no_gnss}
     * without a GPS provider, {@code location_disabled} when the provider
     * is off. Resolves at once when already started.
     */
    @PluginMethod
    public void startGnss(PluginCall call) {
        if (!granted(Manifest.permission.ACCESS_FINE_LOCATION)) {
            call.reject("no_location_permission", "no_location_permission");
            return;
        }
        LocationManager lm = locationManager();
        if (lm == null || !lm.getAllProviders().contains(LocationManager.GPS_PROVIDER)) {
            call.reject("no_gnss", "no_gnss");
            return;
        }
        if (!lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
            call.reject("location_disabled", "location_disabled");
            return;
        }
        boolean ok = true;
        synchronized (this) {
            if (!gnssStarted) {
                gnssStarted = true;
                if (!paused) ok = registerGnss();
                if (!ok) gnssStarted = false;
            }
        }
        if (ok) {
            call.resolve();
        } else {
            call.reject("no_location_permission", "no_location_permission");
        }
    }

    @PluginMethod
    public void stopGnss(PluginCall call) {
        synchronized (this) {
            gnssStarted = false;
            unregisterGnss();
        }
        call.resolve();
    }

    // ── App rankings and own processes ───────────────────────────────────────

    /** {@code granted}: whether usage access is granted to the app. */
    @PluginMethod
    public void getUsageAccess(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", new AppUsageReader(getContext()).hasUsageAccess());
        call.resolve(ret);
    }

    /**
     * Opens the usage access setting, on the app's own page where the
     * system has one ({@code package:} data), otherwise on the list of
     * apps. Resolves once a screen opened; rejects {@code no_settings} when
     * neither intent resolves.
     */
    @PluginMethod
    public void openUsageAccessSettings(PluginCall call) {
        Intent own = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS,
            Uri.parse("package:" + getContext().getPackageName()));
        try {
            startSettings(own);
            call.resolve();
            return;
        } catch (ActivityNotFoundException e) {
            // No page per app on this system: open the list instead.
        }
        try {
            startSettings(new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS));
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("no_settings", "no_settings");
        }
    }

    /** Starts a settings screen from the activity, or as a new task without one. */
    private void startSettings(Intent intent) {
        Activity activity = getActivity();
        if (activity != null) {
            activity.startActivity(intent);
        } else {
            getContext().startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        }
    }

    /**
     * Apps ranked by network bytes over {@code period} ({@code "1h"},
     * {@code "24h"} or {@code "7d"}), at most {@code limit} (default 20,
     * clamped 1..50): {@code {period, sinceMs, untilMs, mobile, apps,
     * visibility}}, as
     * documented on {@link AppUsageReader#topNetwork}. Below Android 10 the
     * mobile bytes need READ_PHONE_STATE; without it {@code mobile} is
     * {@code "needs_permission"} and each {@code mobileBytes} null.
     */
    @PluginMethod
    public void getTopNetwork(PluginCall call) {
        String period = call.getString("period");
        long periodMs = UsageRankMath.periodMs(period);
        if (periodMs < 0) {
            call.reject("bad_period", "bad_period");
            return;
        }
        AppUsageReader usage = new AppUsageReader(getContext());
        if (!usage.hasUsageAccess()) {
            call.reject("no_usage_access", "no_usage_access");
            return;
        }
        long until = System.currentTimeMillis();
        long since = until - periodMs;
        try {
            JSObject ret = usage.topNetwork(since, until,
                UsageRankMath.clampLimit(call.getData().opt("limit")),
                UsageRankMath.mobileQuery(Build.VERSION.SDK_INT,
                    granted(Manifest.permission.READ_PHONE_STATE)));
            ret.put("period", period);
            ret.put("sinceMs", since);
            ret.put("untilMs", until);
            ret.put("visibility", PackageVisibility.mode(getContext()));
            call.resolve(ret);
        } catch (SecurityException e) {
            call.reject("no_usage_access", "no_usage_access");
        } catch (Exception e) {
            call.reject("read_failed", "read_failed");
        }
    }

    /**
     * Apps ranked by foreground time over {@code period}, with the guards,
     * limit and rejection codes of getTopNetwork:
     * {@code {period, sinceMs, untilMs, apps, visibility}}, as documented on
     * {@link AppUsageReader#topScreenTime}.
     */
    @PluginMethod
    public void getTopScreenTime(PluginCall call) {
        String period = call.getString("period");
        long periodMs = UsageRankMath.periodMs(period);
        if (periodMs < 0) {
            call.reject("bad_period", "bad_period");
            return;
        }
        AppUsageReader usage = new AppUsageReader(getContext());
        if (!usage.hasUsageAccess()) {
            call.reject("no_usage_access", "no_usage_access");
            return;
        }
        long until = System.currentTimeMillis();
        long since = until - periodMs;
        try {
            JSArray apps = usage.topScreenTime(since, until,
                UsageRankMath.clampLimit(call.getData().opt("limit")));
            JSObject ret = new JSObject();
            ret.put("period", period);
            ret.put("sinceMs", since);
            ret.put("untilMs", until);
            ret.put("apps", apps);
            ret.put("visibility", PackageVisibility.mode(getContext()));
            call.resolve(ret);
        } catch (SecurityException e) {
            call.reject("no_usage_access", "no_usage_access");
        } catch (Exception e) {
            call.reject("read_failed", "read_failed");
        }
    }

    /**
     * The app's own processes: {@code {cores, renderer, processes}}, as
     * documented on {@link AppUsageReader#ownProcesses} and
     * {@link AppUsageReader#rendererOf}. From Android 10 the renderer is
     * read on the main thread, where the WebView lives, and the call
     * resolves from there; below it is {@code "unknown"} at once. Rejects
     * {@code read_failed} when the processes cannot be listed.
     */
    @PluginMethod
    public void getOwnProcesses(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            ret.put("cores", Runtime.getRuntime().availableProcessors());
            ret.put("processes", new AppUsageReader(getContext()).ownProcesses());
        } catch (Exception e) {
            call.reject("read_failed", "read_failed");
            return;
        }
        if (Build.VERSION.SDK_INT >= 29) {
            getBridge().executeOnMainThread(() -> {
                String renderer;
                try {
                    renderer = AppUsageReader.rendererOf(getBridge().getWebView());
                } catch (RuntimeException e) {
                    renderer = "unknown";
                }
                ret.put("renderer", renderer);
                call.resolve(ret);
            });
        } else {
            ret.put("renderer", "unknown");
            call.resolve(ret);
        }
    }

    // ── Lifecycle ─────────────────────────────────────────────────────────────

    @Override
    protected void handleOnPause() {
        synchronized (this) {
            paused = true;
            unregisterSensors();
            unregisterGnss();
        }
        super.handleOnPause();
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        synchronized (this) {
            paused = false;
            if (sensorsStarted) registerSensors();
            if (gnssStarted) registerGnss();
        }
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (this) {
            sensorsStarted = false;
            gnssStarted = false;
            paused = true;
            unregisterSensors();
            unregisterGnss();
        }
        closeBluetoothProxies();
        super.handleOnDestroy();
    }

    // ── Registration (called under the lock on this plugin) ──────────────────

    /** Registers the default sensor of each of sensorTypes; the pacing restarts. */
    private void registerSensors() {
        SensorManager sm = sensorManager();
        if (sm == null) return;
        synchronized (lastSensorEmit) {
            lastSensorEmit.clear();
        }
        int periodUs = (int) Math.min(Integer.MAX_VALUE, sensorIntervalMs * 1000L);
        for (int type : sensorTypes) {
            Sensor s = sm.getDefaultSensor(type);
            if (s != null) sm.registerListener(sensorListener, s, periodUs);
        }
    }

    private void unregisterSensors() {
        SensorManager sm = sensorManager();
        if (sm != null) sm.unregisterListener(sensorListener);
    }

    /**
     * Registers the satellite callback and the GPS updates that keep the
     * receiver running, both delivered on the main looper. False when
     * location access was withdrawn meanwhile.
     */
    @SuppressWarnings({"deprecation", "MissingPermission"})
    private boolean registerGnss() {
        LocationManager lm = locationManager();
        if (lm == null) return false;
        lastGnssEmitMs = -1;
        try {
            lm.registerGnssStatusCallback(gnssCallback, new Handler(Looper.getMainLooper()));
            lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, GNSS_FIX_INTERVAL_MS, 0f,
                gpsListener, Looper.getMainLooper());
            return true;
        } catch (SecurityException | IllegalArgumentException e) {
            unregisterGnss();
            return false;
        }
    }

    private void unregisterGnss() {
        LocationManager lm = locationManager();
        if (lm == null) return;
        lm.unregisterGnssStatusCallback(gnssCallback);
        lm.removeUpdates(gpsListener);
    }

    private void closeBluetoothProxies() {
        BluetoothManager bm =
            (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
        BluetoothAdapter adapter = bm == null ? null : bm.getAdapter();
        synchronized (btProxies) {
            if (adapter != null) {
                for (Map.Entry<Integer, BluetoothProfile> e : btProxies.entrySet()) {
                    adapter.closeProfileProxy(e.getKey(), e.getValue());
                }
            }
            btProxies.clear();
            btProxiesRequested = false;
        }
    }

    // ── Events ────────────────────────────────────────────────────────────────

    /**
     * Turns a reading into a {@code sensor} event, unless one of the same
     * type went out less than sensorIntervalMs ago. A non-finite value
     * (some sensors report NaN) becomes null, which JSON can carry.
     */
    private void onSensor(SensorEvent event) {
        int type = event.sensor.getType();
        long now = SystemClock.elapsedRealtime();
        synchronized (lastSensorEmit) {
            Long last = lastSensorEmit.get(type);
            if (!DeviceSensorsMath.due(last == null ? -1 : last, now, sensorIntervalMs)) return;
            lastSensorEmit.put(type, now);
        }
        JSArray values = new JSArray();
        for (float v : event.values) {
            if (Float.isNaN(v) || Float.isInfinite(v)) {
                values.put(JSONObject.NULL);
            } else {
                try {
                    values.put((double) v);
                } catch (JSONException e) {
                    values.put(JSONObject.NULL);
                }
            }
        }
        JSObject data = new JSObject();
        data.put("type", type);
        data.put("values", values);
        data.put("accuracy", event.accuracy);
        notifyListeners("sensor", data);
    }

    /** Counts tracked and used satellites into a {@code gnss} event, paced as documented on startGnss. */
    private void onGnssStatus(GnssStatus status) {
        long now = SystemClock.elapsedRealtime();
        if (!DeviceSensorsMath.due(lastGnssEmitMs, now, GNSS_EMIT_INTERVAL_MS)) return;
        lastGnssEmitMs = now;
        int seen = status.getSatelliteCount();
        int used = 0;
        for (int i = 0; i < seen; i++) {
            if (status.usedInFix(i)) used++;
        }
        JSObject data = new JSObject();
        data.put("seen", seen);
        data.put("used", used);
        notifyListeners("gnss", data);
    }

    // ── Small helpers ─────────────────────────────────────────────────────────

    private boolean granted(String permission) {
        return getContext().checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    private SensorManager sensorManager() {
        return (SensorManager) getContext().getSystemService(Context.SENSOR_SERVICE);
    }

    private LocationManager locationManager() {
        return (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
    }

    /** JSObject.put drops a key given null; JSONObject.NULL keeps it as JSON null. */
    static void putOrNull(JSObject o, String key, Object value) {
        o.put(key, value == null ? JSONObject.NULL : value);
    }

    // ── CPU helpers ───────────────────────────────────────────────────────────

    /**
     * Read /proc/stat and compute CPU% as the delta between two successive calls.
     *
     * On Android 12+ /proc/stat may be SELinux-restricted; falls back to
     * readCpuFallback() which tries CPU-frequency scaling first, then
     * /proc/loadavg.
     *
     * The first call always uses the fallback so that the UI shows a
     * meaningful value immediately instead of the usual 0 % baseline.
     */
    private double readCpuPercent() {
        try (BufferedReader br = new BufferedReader(new FileReader("/proc/stat"))) {
            String line = br.readLine();
            if (line == null || !line.startsWith("cpu ")) return readCpuFallback();

            // "cpu  user nice system idle iowait irq softirq steal guest guest_nice"
            String[] p = line.trim().split("\\s+");
            long user   = Long.parseLong(p[1]);
            long nice   = Long.parseLong(p[2]);
            long system = Long.parseLong(p[3]);
            long idle   = Long.parseLong(p[4]);
            long iowait = p.length > 5 ? Long.parseLong(p[5]) : 0;
            long irq    = p.length > 6 ? Long.parseLong(p[6]) : 0;
            long sirq   = p.length > 7 ? Long.parseLong(p[7]) : 0;
            long steal  = p.length > 8 ? Long.parseLong(p[8]) : 0;

            long total  = user + nice + system + idle + iowait + irq + sirq + steal;
            long idleT  = idle + iowait;

            if (lastCpuTotal == 0) {
                // First call — store baseline, use fallback for immediate display
                lastCpuTotal = total;
                lastCpuIdle  = idleT;
                return readCpuFallback();
            }

            long dTotal = total - lastCpuTotal;
            long dIdle  = idleT  - lastCpuIdle;
            lastCpuTotal = total;
            lastCpuIdle  = idleT;
            if (dTotal <= 0) return readCpuFallback();
            return (double)(dTotal - dIdle) / dTotal * 100.0;

        } catch (Exception e) {
            return readCpuFallback();
        }
    }

    /**
     * Fallback CPU estimate for Android 12+ where /proc/stat is restricted.
     *
     * Strategy:
     *  1. Average CPU-frequency ratio across all cores from sysfs — responsive
     *     to load because governors (schedutil, interactive) scale frequency
     *     proportionally to CPU demand.
     *  2. /proc/loadavg ÷ cpu-count — always readable, 1-min EMA approximation.
     *  3. 0 if both sources are unavailable.
     */
    private double readCpuFallback() {
        // ── 1. CPU frequency scaling ─────────────────────────────────────────
        int cores = Runtime.getRuntime().availableProcessors();
        double freqRatioSum = 0;
        int freqCount = 0;
        for (int i = 0; i < cores; i++) {
            try {
                String base = "/sys/devices/system/cpu/cpu" + i + "/cpufreq/";
                long cur = readLongFromFile(base + "scaling_cur_freq");
                long max = readLongFromFile(base + "cpuinfo_max_freq");
                if (max > 0 && cur >= 0) {
                    freqRatioSum += (double) cur / max;
                    freqCount++;
                }
            } catch (Exception ignored) { }
        }
        if (freqCount > 0) {
            return freqRatioSum / freqCount * 100.0;
        }

        // ── 2. /proc/loadavg ─────────────────────────────────────────────────
        try (BufferedReader br = new BufferedReader(new FileReader("/proc/loadavg"))) {
            String line = br.readLine();
            if (line != null) {
                double load1 = Double.parseDouble(line.split("\\s+")[0]);
                return Math.min(load1 / cores * 100.0, 100.0);
            }
        } catch (Exception ignored) { }

        return 0;
    }

    private long readLongFromFile(String path) throws Exception {
        try (BufferedReader br = new BufferedReader(new FileReader(path))) {
            return Long.parseLong(br.readLine().trim());
        }
    }
}
