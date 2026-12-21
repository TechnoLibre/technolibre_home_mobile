package ca.erplibre.home;

import android.Manifest;
import android.app.ActivityManager;
import android.app.AppOpsManager;
import android.app.usage.NetworkStats;
import android.app.usage.NetworkStatsManager;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Rect;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.os.Debug;
import android.os.Process;
import android.os.RemoteException;
import android.system.Os;
import android.system.OsConstants;
import android.telephony.TelephonyManager;
import android.util.Base64;
import android.webkit.WebView;
import android.webkit.WebViewRenderProcess;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.FileReader;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Reads the app rankings and the own-process detail of DeviceStatsPlugin.
 * Not a Plugin: Capacitor never walks its member signatures, so classes
 * above minSdk (WebViewRenderProcess, API 29) may appear here as locals,
 * each behind a {@code Build.VERSION.SDK_INT} check.
 *
 * <p>The rankings need usage access (PACKAGE_USAGE_STATS, granted by the
 * user in the system setting). Without it NetworkStatsManager answers the
 * app's own UID only and UsageStatsManager no event, which would read as a
 * valid ranking: the plugin calls {@link #hasUsageAccess()} before any
 * query.
 *
 * <p>Labels and icons of other apps are visible only for packages the
 * manifest's {@code <queries>} lets the app see (launcher apps); any other
 * package reads with a null label and icon.
 *
 * <p>Since Android 7 getRunningAppProcesses lists the caller's processes
 * only, so {@link #ownProcesses()} covers the app's UID and nothing else.
 * Since Android 10 ActivityManager.getProcessMemoryInfo is rate-limited for
 * regular apps: a call faster than the limit returns the previous sample,
 * so a Refresh or a period change would show a frozen PSS. The app's own
 * process is therefore measured with Debug.getMemoryInfo, which is not
 * limited; getProcessMemoryInfo serves only the other processes of the UID.
 *
 * <p>Every nullable field goes through {@link DeviceStatsPlugin#putOrNull},
 * so it reaches JS as null rather than as a missing key.
 */
final class AppUsageReader {

    /** Side of the PNG icons, in pixels. */
    static final int ICON_PX = 72;

    /**
     * ConnectivityManager.TYPE_MOBILE / TYPE_WIFI: deprecated as network
     * types, still the values NetworkStatsManager.querySummary takes.
     */
    private static final int TYPE_MOBILE = 0;
    private static final int TYPE_WIFI = 1;

    private final Context ctx;

    AppUsageReader(Context ctx) {
        this.ctx = ctx;
    }

    // ── Usage access ─────────────────────────────────────────────────────────

    /**
     * True when the user granted usage access in the system setting. The
     * app op answers MODE_DEFAULT when the setting was never touched; the
     * permission check decides then.
     */
    @SuppressWarnings("deprecation")
    boolean hasUsageAccess() {
        AppOpsManager ops = (AppOpsManager) ctx.getSystemService(Context.APP_OPS_SERVICE);
        if (ops == null) return false;
        int mode;
        if (Build.VERSION.SDK_INT >= 29) {
            mode = ops.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(), ctx.getPackageName());
        } else {
            mode = ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(), ctx.getPackageName());
        }
        if (mode == AppOpsManager.MODE_ALLOWED) return true;
        if (mode == AppOpsManager.MODE_DEFAULT) {
            return ctx.checkCallingOrSelfPermission(Manifest.permission.PACKAGE_USAGE_STATS)
                == PackageManager.PERMISSION_GRANTED;
        }
        return false;
    }

    // ── Network ranking ──────────────────────────────────────────────────────

    /**
     * {@code {mobile, apps}} over {@code [start, end]}: {@code mobile} is
     * the mode the mobile bytes were read with ({@link UsageRankMath#mobileQuery}),
     * {@code "needs_permission"} also when the subscriber id is refused.
     * Each app: {@code uid}, {@code kind}, {@code packageName}, {@code label},
     * {@code icon}, {@code wifiBytes}, {@code mobileBytes} (null when the
     * mobile bytes were not read). A UID has one bucket per state, tag and
     * roaming value: every bucket is summed.
     *
     * @throws SecurityException without usage access
     * @throws RemoteException   when the system service fails
     */
    @SuppressWarnings({"deprecation", "MissingPermission", "HardwareIds"})
    JSObject topNetwork(long start, long end, int limit, String mobileMode) throws RemoteException {
        NetworkStatsManager nsm =
            (NetworkStatsManager) ctx.getSystemService(Context.NETWORK_STATS_SERVICE);
        Map<Integer, Long> wifi = new HashMap<>();
        Map<Integer, Long> mobile = new HashMap<>();
        String mode = mobileMode;
        if (nsm != null) {
            sumBuckets(nsm, TYPE_WIFI, null, start, end, wifi);
            if (!"needs_permission".equals(mode)) {
                String subscriber = null;
                if ("subscriber".equals(mode)) {
                    TelephonyManager tm =
                        (TelephonyManager) ctx.getSystemService(Context.TELEPHONY_SERVICE);
                    try {
                        subscriber = tm == null ? null : tm.getSubscriberId();
                    } catch (SecurityException e) {
                        mode = "needs_permission";
                    }
                }
                if (!"needs_permission".equals(mode)) {
                    sumBuckets(nsm, TYPE_MOBILE, subscriber, start, end, mobile);
                }
            }
        }
        boolean mobileRead = !"needs_permission".equals(mode);

        JSArray apps = new JSArray();
        for (UsageRankMath.NetRow row : UsageRankMath.rankNetwork(wifi, mobile, limit)) {
            JSObject app = new JSObject();
            app.put("uid", row.uid);
            app.put("kind", UsageRankMath.uidKind(row.uid));
            String pkg = packageOf(row.uid);
            DeviceStatsPlugin.putOrNull(app, "packageName", pkg);
            appInfo(app, pkg);
            app.put("wifiBytes", row.wifiBytes);
            DeviceStatsPlugin.putOrNull(app, "mobileBytes", mobileRead ? (Object) row.mobileBytes : null);
            apps.put(app);
        }
        JSObject ret = new JSObject();
        ret.put("mobile", mode);
        ret.put("apps", apps);
        return ret;
    }

    /** Adds every bucket of one summary query to {@code into}; the result is always closed. */
    private static void sumBuckets(NetworkStatsManager nsm, int type, String subscriber,
                                   long start, long end, Map<Integer, Long> into)
            throws RemoteException {
        NetworkStats stats = nsm.querySummary(type, subscriber, start, end);
        if (stats == null) return;
        try {
            NetworkStats.Bucket bucket = new NetworkStats.Bucket();
            while (stats.hasNextBucket()) {
                stats.getNextBucket(bucket);
                UsageRankMath.addBytes(into, bucket.getUid(), bucket.getRxBytes(), bucket.getTxBytes());
            }
        } finally {
            stats.close();
        }
    }

    /** First package of the UID this app can see, or null (system UID, hidden or removed). */
    private String packageOf(int uid) {
        if (uid < 0) return null;
        PackageManager pm = ctx.getPackageManager();
        String[] pkgs = pm.getPackagesForUid(uid);
        if (pkgs == null) return null;
        for (String pkg : pkgs) {
            try {
                pm.getApplicationInfo(pkg, 0);
                return pkg;
            } catch (PackageManager.NameNotFoundException ignored) {
                // Not visible to this app: try the next package of the UID.
            }
        }
        return null;
    }

    // ── Screen-time ranking ──────────────────────────────────────────────────

    /**
     * Foreground time per package over {@code [start, end]}, descending:
     * each {@code {packageName, label, icon, foregroundMs}}. Events are read
     * from {@link UsageRankMath#USAGE_LOOKBACK_MS} before the window, so a
     * session opened before it and still open, which has no event inside
     * the window, is seen through its RESUMED; foregroundMs clips every
     * session to the window.
     */
    JSArray topScreenTime(long start, long end, int limit) {
        UsageStatsManager usm =
            (UsageStatsManager) ctx.getSystemService(Context.USAGE_STATS_SERVICE);
        List<UsageRankMath.UsageEventRow> rows = new ArrayList<>();
        UsageEvents events = usm == null ? null
            : usm.queryEvents(start - UsageRankMath.USAGE_LOOKBACK_MS, end);
        if (events != null) {
            UsageEvents.Event e = new UsageEvents.Event();
            while (events.hasNextEvent()) {
                events.getNextEvent(e);
                int type = e.getEventType();
                if (!UsageRankMath.isUsageEvent(type)) continue;
                rows.add(new UsageRankMath.UsageEventRow(
                    e.getPackageName(), e.getClassName(), e.getTimeStamp(), type));
            }
        }
        Map<String, Long> foreground = UsageRankMath.foregroundMs(rows, start, end);
        JSArray apps = new JSArray();
        for (Map.Entry<String, Long> r : UsageRankMath.rankByValue(foreground, limit)) {
            JSObject app = new JSObject();
            app.put("packageName", r.getKey());
            appInfo(app, r.getKey());
            app.put("foregroundMs", (long) r.getValue());
            apps.put(app);
        }
        return apps;
    }

    // ── Own processes ────────────────────────────────────────────────────────

    /**
     * The app's own processes: {@code pid}, {@code name}, {@code self} (the
     * calling process), {@code pssKb}, {@code cpuMs}, {@code cpuPctSinceStart}
     * (average over all cores since the process started) and {@code threads},
     * each figure null when unreadable. When the system lists none, the
     * calling process alone.
     */
    JSArray ownProcesses() {
        int myUid = Process.myUid();
        int myPid = Process.myPid();
        ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
        Map<Integer, String> procs = new LinkedHashMap<>();
        List<ActivityManager.RunningAppProcessInfo> running =
            am == null ? null : am.getRunningAppProcesses();
        if (running != null) {
            for (ActivityManager.RunningAppProcessInfo info : running) {
                if (info.uid == myUid) procs.put(info.pid, info.processName);
            }
        }
        if (procs.isEmpty()) procs.put(myPid, ctx.getApplicationInfo().processName);

        Map<Integer, Integer> pss = new HashMap<>();
        Debug.MemoryInfo self = new Debug.MemoryInfo();
        Debug.getMemoryInfo(self);
        pss.put(myPid, self.getTotalPss());
        List<Integer> others = new ArrayList<>();
        for (Integer pid : procs.keySet()) {
            if (pid != myPid) others.add(pid);
        }
        if (am != null && !others.isEmpty()) {
            int[] pids = new int[others.size()];
            for (int i = 0; i < pids.length; i++) pids[i] = others.get(i);
            Debug.MemoryInfo[] infos = am.getProcessMemoryInfo(pids);
            for (int i = 0; infos != null && i < infos.length && i < pids.length; i++) {
                if (infos[i] != null) pss.put(pids[i], infos[i].getTotalPss());
            }
        }

        long clkTck = Os.sysconf(OsConstants._SC_CLK_TCK);
        int cores = Runtime.getRuntime().availableProcessors();
        Double uptimeSec = UsageRankMath.parseUptimeSec(firstLine("/proc/uptime"));

        JSArray out = new JSArray();
        for (Map.Entry<Integer, String> p : procs.entrySet()) {
            int pid = p.getKey();
            UsageRankMath.ProcStat stat =
                UsageRankMath.parseProcStat(firstLine("/proc/" + pid + "/stat"));
            Integer kb = pss.get(pid);
            JSObject o = new JSObject();
            o.put("pid", pid);
            DeviceStatsPlugin.putOrNull(o, "name", p.getValue());
            o.put("self", pid == myPid);
            DeviceStatsPlugin.putOrNull(o, "pssKb", kb != null && kb > 0 ? kb : null);
            DeviceStatsPlugin.putOrNull(o, "cpuMs", stat != null && clkTck > 0
                ? (Object) UsageRankMath.ticksToMs(stat.cpuTicks, clkTck) : null);
            DeviceStatsPlugin.putOrNull(o, "cpuPctSinceStart", stat != null && uptimeSec != null
                ? UsageRankMath.cpuPctSinceStart(stat.cpuTicks, stat.startTicks, uptimeSec, clkTck, cores)
                : null);
            DeviceStatsPlugin.putOrNull(o, "threads", stat != null ? (Object) stat.threads : null);
            out.put(o);
        }
        return out;
    }

    /**
     * Where the WebView renders: {@code "separate"} when it has its own
     * renderer process, {@code "in_app"} when it renders inside the app's
     * process, {@code "unknown"} for a null WebView or below Android 10
     * (API 29), where the renderer is not exposed. Main thread only.
     */
    static String rendererOf(WebView webView) {
        if (webView == null || Build.VERSION.SDK_INT < 29) return "unknown";
        WebViewRenderProcess renderer = webView.getWebViewRenderProcess();
        return renderer != null ? "separate" : "in_app";
    }

    // ── Labels and icons ─────────────────────────────────────────────────────

    /** Writes {@code label} and {@code icon} of {@code pkg}, both null when it is null or not visible. */
    private void appInfo(JSObject into, String pkg) {
        String label = null;
        String icon = null;
        if (pkg != null) {
            PackageManager pm = ctx.getPackageManager();
            try {
                ApplicationInfo ai = pm.getApplicationInfo(pkg, 0);
                CharSequence l = pm.getApplicationLabel(ai);
                label = l == null ? null : l.toString();
                icon = iconDataUrl(pm.getApplicationIcon(ai), ICON_PX);
            } catch (PackageManager.NameNotFoundException ignored) {
                // Hidden or removed package: label and icon stay null.
            }
        }
        DeviceStatsPlugin.putOrNull(into, "label", label);
        DeviceStatsPlugin.putOrNull(into, "icon", icon);
    }

    /**
     * Draws any Drawable, adaptive icons included, on a {@code px}×{@code px}
     * ARGB bitmap and returns it as a {@code data:image/png;base64,} URL;
     * null on any failure. The drawable's bounds are restored afterwards.
     */
    static String iconDataUrl(Drawable d, int px) {
        if (d == null || px <= 0) return null;
        try {
            Bitmap bmp = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(bmp);
            Rect old = d.copyBounds();
            d.setBounds(0, 0, px, px);
            d.draw(canvas);
            d.setBounds(old);
            ByteArrayOutputStream png = new ByteArrayOutputStream();
            boolean ok = bmp.compress(Bitmap.CompressFormat.PNG, 100, png);
            bmp.recycle();
            if (!ok) return null;
            return "data:image/png;base64," + Base64.encodeToString(png.toByteArray(), Base64.NO_WRAP);
        } catch (Exception | OutOfMemoryError e) {
            return null;
        }
    }

    /** First line of a file; null when absent or unreadable. */
    private static String firstLine(String path) {
        try (BufferedReader br = new BufferedReader(new FileReader(path))) {
            return br.readLine();
        } catch (Exception e) {
            return null;
        }
    }
}
