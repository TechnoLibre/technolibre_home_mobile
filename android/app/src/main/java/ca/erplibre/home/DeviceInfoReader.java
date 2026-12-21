package ca.erplibre.home;

import android.app.ActivityManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ConfigurationInfo;
import android.content.pm.FeatureInfo;
import android.content.pm.PackageManager;
import android.hardware.display.DisplayManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.DisplayMetrics;
import android.view.Display;
import android.view.DisplayCutout;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.io.BufferedReader;
import java.io.FileInputStream;
import java.io.FileReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Static readers behind HardwarePlugin's device sheet: the display, the
 * battery as a part, the chip, the memory and the boot properties. Each
 * read needs no permission and runs on the plugin's call thread, never
 * the main one.
 *
 * As in HardwareReader, every class or method newer than minSdk (24) is
 * used here behind a {@code Build.VERSION.SDK_INT} check, never in a
 * member signature of the plugin. Pure conversions live in HardwareMath.
 *
 * Two reads go through hidden platform classes by reflection, each under
 * {@code catch (Throwable)} so that a missing or blocked member gives null
 * and never stops the read: {@code com.android.internal.os.PowerProfile}
 * for the design capacity, and {@code android.os.SystemProperties.get}
 * for the {@link HardwareMath#BOOT_PROPS} whitelist, key by key. When the
 * latter fails, one {@code /system/bin/getprop} process gives the dump,
 * filtered line by line against the whitelist and never logged, and is
 * killed after {@link #GETPROP_TIMEOUT_MS}.
 */
final class DeviceInfoReader {

    /** {@code PackageManager.FEATURE_VULKAN_HARDWARE_VERSION}. */
    private static final String VULKAN_FEATURE = "android.hardware.vulkan.version";

    /** Longest wait for the getprop fallback before its process is destroyed. */
    static final long GETPROP_TIMEOUT_MS = 2_000;

    /** Largest part of {@code /proc/cpuinfo} read: one block per core is far below it. */
    private static final int CPUINFO_MAX_BYTES = 64 * 1024;

    /** {@code ro.*} values already read: Android sets them once at boot. Guarded by the class lock. */
    private static final Map<String, String> RO_CACHE = new HashMap<>();
    /** {@code SystemProperties.get(String)}, resolved once; null when unusable. Guarded by the class lock. */
    private static Method propGet;
    private static boolean propGetResolved;

    private DeviceInfoReader() {}

    // ── Display ──────────────────────────────────────────────────────────────

    /**
     * The default display, or null when the system gives none. Sizes are
     * portrait (smaller side first): {@code widthPx}/{@code heightPx} from
     * the real metrics, which follow {@code wm size} and a folding screen's
     * partition, and {@code nativeWidthPx}/{@code nativeHeightPx} from the
     * current mode, which do not. {@code xdpi}/{@code ydpi} are the panel's
     * and do not follow {@code wm size} either, so the diagonal divides the
     * mode's size by them, and the real metrics only when no mode is given.
     * {@code getRealMetrics} is deprecated from API 31 and still works; its
     * replacement needs a visual context.
     */
    @SuppressWarnings("deprecation")
    static JSObject display(Context ctx) {
        DisplayManager dm = (DisplayManager) ctx.getSystemService(Context.DISPLAY_SERVICE);
        Display d = dm == null ? null : dm.getDisplay(Display.DEFAULT_DISPLAY);
        if (d == null) return null;
        DisplayMetrics m = new DisplayMetrics();
        d.getRealMetrics(m);
        JSObject ret = new JSObject();
        ret.put("widthPx", Math.min(m.widthPixels, m.heightPixels));
        ret.put("heightPx", Math.max(m.widthPixels, m.heightPixels));
        Display.Mode mode = d.getMode();
        Integer nativeW = null;
        Integer nativeH = null;
        if (mode != null && mode.getPhysicalWidth() > 0 && mode.getPhysicalHeight() > 0) {
            nativeW = Math.min(mode.getPhysicalWidth(), mode.getPhysicalHeight());
            nativeH = Math.max(mode.getPhysicalWidth(), mode.getPhysicalHeight());
        }
        DeviceStatsPlugin.putOrNull(ret, "nativeWidthPx", nativeW);
        DeviceStatsPlugin.putOrNull(ret, "nativeHeightPx", nativeH);
        ret.put("densityDpi", m.densityDpi);
        ret.put("density", round(m.density, 100));
        ret.put("xdpi", round(m.xdpi, 10));
        ret.put("ydpi", round(m.ydpi, 10));
        // The mode's size, laid out like the real metrics: xdpi is the current x axis.
        boolean landscape = m.widthPixels > m.heightPixels;
        int diagW = nativeW == null ? m.widthPixels : landscape ? nativeH : nativeW;
        int diagH = nativeH == null ? m.heightPixels : landscape ? nativeW : nativeH;
        DeviceStatsPlugin.putOrNull(ret, "diagonalIn", HardwareMath.diagonalInches(diagW, diagH, m.xdpi, m.ydpi));
        ret.put("refreshRateHz", round(d.getRefreshRate(), 10));

        Display.Mode[] modes = d.getSupportedModes();
        float[] rates = new float[modes == null ? 0 : modes.length];
        for (int i = 0; i < rates.length; i++) rates[i] = modes[i].getRefreshRate();
        JSArray rateList = new JSArray();
        for (int r : HardwareMath.refreshRates(rates)) rateList.put(r);
        ret.put("refreshRatesHz", rateList);

        JSArray hdr = new JSArray();
        for (String name : HardwareMath.hdrTypes(hdrTypes(d, mode))) hdr.put(name);
        ret.put("hdrTypes", hdr);

        DeviceStatsPlugin.putOrNull(ret, "wideColorGamut",
            Build.VERSION.SDK_INT >= 26 ? Boolean.valueOf(d.isWideColorGamut()) : null);
        DeviceStatsPlugin.putOrNull(ret, "cutout", Build.VERSION.SDK_INT >= 29 ? cutout(d) : null);
        // RoundedCorner.POSITION_TOP_LEFT
        DeviceStatsPlugin.putOrNull(ret, "roundedCorners",
            Build.VERSION.SDK_INT >= 31 ? Boolean.valueOf(d.getRoundedCorner(0) != null) : null);
        ret.put("naturalOrientation",
            HardwareMath.naturalOrientation(d.getRotation(), m.widthPixels, m.heightPixels));
        PackageManager pm = ctx.getPackageManager();
        ret.put("multitouch", HardwareMath.multitouch(
            pm.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN_MULTITOUCH_JAZZHAND),
            pm.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN_MULTITOUCH_DISTINCT),
            pm.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN_MULTITOUCH),
            pm.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN)));
        return ret;
    }

    /**
     * HDR types of the display: the current mode's on API 34+, the
     * display's capabilities before (deprecated from 34 for the former).
     */
    @SuppressWarnings("deprecation")
    private static int[] hdrTypes(Display d, Display.Mode mode) {
        if (Build.VERSION.SDK_INT >= 34 && mode != null) return mode.getSupportedHdrTypes();
        Display.HdrCapabilities caps = d.getHdrCapabilities();
        return caps == null ? null : caps.getSupportedHdrTypes();
    }

    /** {@code {sides}} of the cutout, an empty list without one (API 29+). */
    private static JSObject cutout(Display d) {
        DisplayCutout c = d.getCutout();
        JSArray sides = new JSArray();
        if (c != null) {
            for (String side : HardwareMath.cutoutSides(
                    !c.getBoundingRectTop().isEmpty(), !c.getBoundingRectBottom().isEmpty(),
                    !c.getBoundingRectLeft().isEmpty(), !c.getBoundingRectRight().isEmpty())) {
                sides.put(side);
            }
        }
        JSObject ret = new JSObject();
        ret.put("sides", sides);
        return ret;
    }

    // ── Battery as a part ────────────────────────────────────────────────────

    /**
     * The facts that judge the battery itself, from the sticky
     * {@code ACTION_BATTERY_CHANGED}, the BatteryManager properties and the
     * power profile. Every field is null when its source is missing; the
     * cycle count needs API 34, which {@code cycleCountReadable} says, and
     * {@code estimateMinLevelPct} is the charge level the estimate starts at.
     */
    static JSObject batteryHardware(Context ctx) {
        Intent b = ctx.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        BatteryManager bm = (BatteryManager) ctx.getSystemService(Context.BATTERY_SERVICE);
        JSObject ret = new JSObject();
        String technology = null;
        Boolean present = null;
        String health = null;
        Integer level = null;
        Integer cycles = null;
        if (b != null) {
            technology = HardwareMath.knownOrNull(b.getStringExtra(BatteryManager.EXTRA_TECHNOLOGY));
            present = b.hasExtra(BatteryManager.EXTRA_PRESENT)
                ? Boolean.valueOf(b.getBooleanExtra(BatteryManager.EXTRA_PRESENT, false)) : null;
            health = b.hasExtra(BatteryManager.EXTRA_HEALTH)
                ? DeviceSensorsMath.healthLabel(b.getIntExtra(BatteryManager.EXTRA_HEALTH, -1)) : null;
            level = DeviceSensorsMath.batteryPercent(
                b.getIntExtra(BatteryManager.EXTRA_LEVEL, -1),
                b.getIntExtra(BatteryManager.EXTRA_SCALE, -1));
            if (Build.VERSION.SDK_INT >= 34) {
                cycles = HardwareMath.cycleCount(b.getIntExtra(BatteryManager.EXTRA_CYCLE_COUNT, -1));
            }
        }
        Integer charge = bm == null ? null
            : HardwareMath.chargeCounterUah(bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CHARGE_COUNTER));
        Double profile = powerProfileCapacity(ctx);
        Integer design = HardwareMath.designCapacityMah(profile);
        Integer estimated = HardwareMath.estimatedFullMah(charge, level);

        DeviceStatsPlugin.putOrNull(ret, "technology", technology);
        DeviceStatsPlugin.putOrNull(ret, "present", present);
        DeviceStatsPlugin.putOrNull(ret, "health", health);
        DeviceStatsPlugin.putOrNull(ret, "levelPct", level);
        DeviceStatsPlugin.putOrNull(ret, "chargeCounterUah", charge);
        DeviceStatsPlugin.putOrNull(ret, "cycleCount", cycles);
        ret.put("cycleCountReadable", Build.VERSION.SDK_INT >= 34);
        DeviceStatsPlugin.putOrNull(ret, "designCapacityMah", design);
        ret.put("designCapacitySource", HardwareMath.designCapacitySource(profile));
        DeviceStatsPlugin.putOrNull(ret, "estimatedFullMah", estimated);
        DeviceStatsPlugin.putOrNull(ret, "estimatedHealthPct",
            HardwareMath.estimatedHealthPct(estimated, design));
        ret.put("estimateMinLevelPct", HardwareMath.ESTIMATE_MIN_LEVEL_PCT);
        return ret;
    }

    /**
     * {@code PowerProfile(Context).getBatteryCapacity()} by reflection: the
     * manufacturer's power_profile.xml value, 0 when it has none. A hidden
     * API outside the SDK, which a later Android may block: any failure
     * gives null.
     */
    private static Double powerProfileCapacity(Context ctx) {
        try {
            Class<?> c = Class.forName("com.android.internal.os.PowerProfile");
            Object profile = c.getConstructor(Context.class).newInstance(ctx);
            Object mah = c.getMethod("getBatteryCapacity").invoke(profile);
            return mah instanceof Number ? ((Number) mah).doubleValue() : null;
        } catch (Throwable t) {
            return null;
        }
    }

    // ── Chip ─────────────────────────────────────────────────────────────────

    /**
     * The chip and its cores: the {@code Build} identity (the {@code device}
     * code name feeds the guides' links), the SoC names of API 31+, the
     * {@code Hardware} line and the core parts of {@code /proc/cpuinfo},
     * {@code ro.board.platform}, the frequencies of each possible core
     * (null when its cpufreq files are unreadable), GLES, Vulkan and the
     * kernel version alone (not {@code /proc/version}, which names the
     * build user and host).
     */
    static JSObject chip(Context ctx) {
        JSObject ret = new JSObject();
        String socManufacturer = null;
        String socModel = null;
        if (Build.VERSION.SDK_INT >= 31) {
            socManufacturer = HardwareMath.knownOrNull(Build.SOC_MANUFACTURER);
            socModel = HardwareMath.knownOrNull(Build.SOC_MODEL);
        }
        DeviceStatsPlugin.putOrNull(ret, "socManufacturer", socManufacturer);
        DeviceStatsPlugin.putOrNull(ret, "socModel", socModel);
        HardwareMath.Cpuinfo cpuinfo = HardwareMath.parseCpuinfo(readText("/proc/cpuinfo"));
        DeviceStatsPlugin.putOrNull(ret, "cpuinfoHardware", cpuinfo.hardware);
        DeviceStatsPlugin.putOrNull(ret, "boardPlatform", roProp("ro.board.platform"));
        DeviceStatsPlugin.putOrNull(ret, "hardware", HardwareMath.knownOrNull(Build.HARDWARE));
        DeviceStatsPlugin.putOrNull(ret, "board", HardwareMath.knownOrNull(Build.BOARD));
        DeviceStatsPlugin.putOrNull(ret, "device", HardwareMath.knownOrNull(Build.DEVICE));
        DeviceStatsPlugin.putOrNull(ret, "product", HardwareMath.knownOrNull(Build.PRODUCT));
        DeviceStatsPlugin.putOrNull(ret, "model", HardwareMath.knownOrNull(Build.MODEL));
        DeviceStatsPlugin.putOrNull(ret, "manufacturer", HardwareMath.knownOrNull(Build.MANUFACTURER));
        DeviceStatsPlugin.putOrNull(ret, "brand", HardwareMath.knownOrNull(Build.BRAND));
        DeviceStatsPlugin.putOrNull(ret, "bootloader", HardwareMath.knownOrNull(Build.BOOTLOADER));
        JSArray abis = new JSArray();
        for (String abi : Build.SUPPORTED_ABIS) abis.put(abi);
        ret.put("abis", abis);

        List<HardwareMath.Core> cores = cores(cpuinfo);
        JSArray coreList = new JSArray();
        for (HardwareMath.Core c : cores) {
            JSObject o = new JSObject();
            o.put("id", c.id);
            DeviceStatsPlugin.putOrNull(o, "minKhz", c.minKhz);
            DeviceStatsPlugin.putOrNull(o, "maxKhz", c.maxKhz);
            DeviceStatsPlugin.putOrNull(o, "name", c.name);
            coreList.put(o);
        }
        ret.put("cores", coreList);
        JSArray clusters = new JSArray();
        for (HardwareMath.Cluster g : HardwareMath.coreClusters(cores)) {
            JSObject o = new JSObject();
            o.put("count", g.count);
            DeviceStatsPlugin.putOrNull(o, "maxKhz", g.maxKhz);
            DeviceStatsPlugin.putOrNull(o, "name", g.name);
            clusters.put(o);
        }
        ret.put("clusters", clusters);

        DeviceStatsPlugin.putOrNull(ret, "glEs", glEs(ctx));
        DeviceStatsPlugin.putOrNull(ret, "vulkan", vulkan(ctx.getPackageManager()));
        DeviceStatsPlugin.putOrNull(ret, "kernel", HardwareMath.knownOrNull(System.getProperty("os.version")));
        DeviceStatsPlugin.putOrNull(ret, "securityPatch", HardwareMath.knownOrNull(Build.VERSION.SECURITY_PATCH));
        DeviceStatsPlugin.putOrNull(ret, "release", HardwareMath.knownOrNull(Build.VERSION.RELEASE));
        ret.put("sdk", Build.VERSION.SDK_INT);
        return ret;
    }

    /**
     * One entry per possible core ({@code /sys/devices/system/cpu/possible},
     * else {@code availableProcessors}), with its cpufreq limits and the
     * name of its {@code /proc/cpuinfo} part.
     */
    private static List<HardwareMath.Core> cores(HardwareMath.Cpuinfo cpuinfo) {
        List<Integer> ids = HardwareMath.parseCpuList(readLine("/sys/devices/system/cpu/possible"));
        if (ids.isEmpty()) {
            int n = Math.min(Runtime.getRuntime().availableProcessors(), HardwareMath.CPU_INDEX_MAX + 1);
            for (int i = 0; i < n; i++) ids.add(i);
        }
        List<HardwareMath.Core> cores = new ArrayList<>();
        for (int id : ids) {
            String base = "/sys/devices/system/cpu/cpu" + id + "/cpufreq/";
            Integer[] part = cpuinfo.parts.get(id);
            cores.add(new HardwareMath.Core(id,
                HardwareMath.khz(readLine(base + "cpuinfo_min_freq")),
                HardwareMath.khz(readLine(base + "cpuinfo_max_freq")),
                part == null ? null : HardwareMath.corePart(part[0], part[1])));
        }
        return cores;
    }

    private static String glEs(Context ctx) {
        ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
        ConfigurationInfo info = am == null ? null : am.getDeviceConfigurationInfo();
        return info == null ? null : HardwareMath.knownOrNull(info.getGlEsVersion());
    }

    /** The Vulkan version of the hardware feature, null without one. */
    private static String vulkan(PackageManager pm) {
        FeatureInfo[] features = pm.getSystemAvailableFeatures();
        if (features == null) return null;
        for (FeatureInfo f : features) {
            if (VULKAN_FEATURE.equals(f.name)) return HardwareMath.vulkanVersion(f.version);
        }
        return null;
    }

    // ── Memory ───────────────────────────────────────────────────────────────

    /**
     * {@code ActivityManager.MemoryInfo} and the app's memory classes, or
     * null without an ActivityManager. {@code installedBytes} is the
     * advertised size (API 34+) or, before, {@link HardwareMath#installedRamEstimate}
     * of the total; {@code installedSource} says which. Android gives no
     * memory type: no field carries one.
     */
    static JSObject memory(Context ctx) {
        ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
        if (am == null) return null;
        ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
        am.getMemoryInfo(mi);
        Long advertised = null;
        if (Build.VERSION.SDK_INT >= 34 && mi.advertisedMem > 0) advertised = mi.advertisedMem;
        Long installed = advertised != null ? advertised : HardwareMath.installedRamEstimate(mi.totalMem);
        String source = advertised != null ? "advertised" : installed != null ? "estimate" : null;
        JSObject ret = new JSObject();
        ret.put("totalBytes", mi.totalMem);
        ret.put("availBytes", mi.availMem);
        ret.put("thresholdBytes", mi.threshold);
        ret.put("lowMemory", mi.lowMemory);
        DeviceStatsPlugin.putOrNull(ret, "advertisedBytes", advertised);
        DeviceStatsPlugin.putOrNull(ret, "installedBytes", installed);
        DeviceStatsPlugin.putOrNull(ret, "installedSource", source);
        ret.put("lowRamDevice", am.isLowRamDevice());
        ret.put("memoryClassMb", am.getMemoryClass());
        ret.put("largeMemoryClassMb", am.getLargeMemoryClass());
        return ret;
    }

    // ── Boot state ───────────────────────────────────────────────────────────

    /**
     * {@code {props, source, developerOptions}}: each key of
     * {@link HardwareMath#BOOT_PROPS} with its value, null when empty (the
     * property is absent or the app cannot read it); {@code source} the
     * way they were read ("reflection", "getprop" or "none"); whether the
     * developer options are on, null when unreadable.
     */
    static JSObject bootState(Context ctx) {
        Props props = bootProps();
        JSObject values = new JSObject();
        for (String key : HardwareMath.BOOT_PROPS) {
            DeviceStatsPlugin.putOrNull(values, key, props.values.get(key));
        }
        JSObject ret = new JSObject();
        ret.put("props", values);
        ret.put("source", props.source);
        Boolean developer;
        try {
            developer = Settings.Global.getInt(ctx.getContentResolver(),
                Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 0) != 0;
        } catch (RuntimeException e) {
            developer = null;
        }
        DeviceStatsPlugin.putOrNull(ret, "developerOptions", developer);
        return ret;
    }

    /** The whitelisted properties and how they were read. */
    static final class Props {
        final Map<String, String> values;
        final String source;

        Props(Map<String, String> values, String source) {
            this.values = values;
            this.source = source;
        }
    }

    /**
     * Reads {@link HardwareMath#BOOT_PROPS}: a {@code ro.*} one is kept for
     * the process once reflection read it or the getprop dump held it, the
     * others are read at each call (the OEM unlock switch changes while the
     * app runs). Reflection first, key by key; the first failure turns it
     * off for the process and the getprop dump takes over, so each call
     * then runs getprop once, bounded by {@link #GETPROP_TIMEOUT_MS}.
     */
    static synchronized Props bootProps() {
        Method get = propGet();
        if (get != null) {
            Map<String, String> out = new LinkedHashMap<>();
            boolean ok = true;
            for (String key : HardwareMath.BOOT_PROPS) {
                if (RO_CACHE.containsKey(key)) {
                    out.put(key, RO_CACHE.get(key));
                    continue;
                }
                try {
                    String v = HardwareMath.propValue((String) get.invoke(null, key));
                    out.put(key, v);
                    if (HardwareMath.cacheable(key)) RO_CACHE.put(key, v);
                } catch (Throwable t) {
                    ok = false;
                    break;
                }
            }
            if (ok) return new Props(out, "reflection");
            propGet = null;
        }
        Map<String, String> dump = getpropDump();
        Map<String, String> out = new LinkedHashMap<>();
        for (String key : HardwareMath.BOOT_PROPS) {
            String v = RO_CACHE.containsKey(key) ? RO_CACHE.get(key)
                : dump == null ? null : HardwareMath.propValue(dump.get(key));
            out.put(key, v);
            // A dump cut by the timeout lacks keys: only a value it held is kept.
            if (v != null && HardwareMath.cacheable(key)) RO_CACHE.put(key, v);
        }
        return new Props(out, dump == null ? "none" : "getprop");
    }

    /**
     * One {@code ro.*} property of {@link HardwareMath#BOOT_PROPS}: the
     * kept value when there is one, without running getprop again, else
     * through {@link #bootProps()}.
     */
    static synchronized String roProp(String key) {
        if (RO_CACHE.containsKey(key)) return RO_CACHE.get(key);
        return bootProps().values.get(key);
    }

    /** {@code SystemProperties.get(String)}, looked up once; null when the class or method is missing. */
    private static Method propGet() {
        if (!propGetResolved) {
            propGetResolved = true;
            try {
                propGet = Class.forName("android.os.SystemProperties").getMethod("get", String.class);
            } catch (Throwable t) {
                propGet = null;
            }
        }
        return propGet;
    }

    /**
     * Runs {@code /system/bin/getprop} once and keeps only the whitelisted
     * lines, parsed as they arrive: the rest of the dump is never stored
     * nor logged. {@code Process.waitFor(long, TimeUnit)} is API 26, so a
     * main-looper Handler destroys the process after
     * {@link #GETPROP_TIMEOUT_MS}, which ends the read with what arrived.
     * Null when the process cannot start.
     */
    private static Map<String, String> getpropDump() {
        Process process;
        try {
            process = new ProcessBuilder("/system/bin/getprop").redirectErrorStream(true).start();
        } catch (Throwable t) {
            return null;
        }
        Handler handler = new Handler(Looper.getMainLooper());
        Runnable kill = process::destroy;
        handler.postDelayed(kill, GETPROP_TIMEOUT_MS);
        Map<String, String> out = new HashMap<>();
        try (BufferedReader br = new BufferedReader(
                new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = br.readLine()) != null) {
                String[] entry = HardwareMath.getpropEntry(line);
                if (entry != null) out.put(entry[0], entry[1]);
            }
            process.waitFor();
        } catch (IOException e) {
            // A destroyed process closes its output: keep what was read.
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } finally {
            handler.removeCallbacks(kill);
            process.destroy();
        }
        return out;
    }

    // ── Files ────────────────────────────────────────────────────────────────

    private static double round(double v, int scale) {
        return Math.round(v * scale) / (double) scale;
    }

    /** First line of a file; null when absent or unreadable (SELinux denies most of /sys). */
    private static String readLine(String path) {
        try (BufferedReader br = new BufferedReader(new FileReader(path))) {
            return br.readLine();
        } catch (Exception e) {
            return null;
        }
    }

    /** A text file up to {@link #CPUINFO_MAX_BYTES}; null when unreadable. */
    private static String readText(String path) {
        try (InputStream in = new FileInputStream(path)) {
            byte[] buf = new byte[CPUINFO_MAX_BYTES];
            int total = 0;
            int n;
            while (total < buf.length && (n = in.read(buf, total, buf.length - total)) > 0) total += n;
            return new String(buf, 0, total, StandardCharsets.UTF_8);
        } catch (Exception e) {
            return null;
        }
    }
}
