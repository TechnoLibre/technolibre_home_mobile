package ca.erplibre.home;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Build;

import androidx.core.app.NotificationManagerCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;

/**
 * The phone's security settings, for Options › Sécurité.
 *
 * getDeviceCheck reads them once per call through
 * {@link DeviceSecurityReader}, without any permission; a reader that
 * throws rejects {@code read_failed}. Capacitor runs plugin methods off
 * the main thread, so the package list it walks never blocks the UI.
 *
 * getNetworkCheck reads the network the phone is on through
 * {@link NetworkSecurityReader}, without any permission either; it
 * rejects {@code read_failed} the same way.
 *
 * getAppCheck reads this app's own Android settings: {@code {sdk,
 * targetSdk, allowBackup}}, allowBackup being FLAG_ALLOW_BACKUP of its
 * ApplicationInfo, as the manifest set it.
 *
 * probeServer({url, timeoutMs?}) probes one Odoo server through
 * {@link ServerProbe}, each probe on a thread of its own, so a slow server
 * holds neither the other calls nor the probe of another server; each
 * probe ends within its budget ({@link ServerProbeMath#budgetMs}). It
 * resolves the probe's result and rejects with the code of
 * {@link ServerProbe.Failure}, or {@code probe_failed} for an error the
 * probe did not foresee.
 *
 * openSettings({screen, packageName?}) starts the settings screen of a
 * finding, from {@link SecurityMath#settingsActions}: the first action a
 * system app handles wins, started by that app's component so that no other
 * installed app declaring the same action opens instead (the AndroidManifest
 * queries make the handlers visible from Android 11 on), and the call
 * resolves once it is started, without
 * waiting for the user to come back. With a valid {@code packageName}, the
 * unknown sources screen and the app's settings page
 * ({@code app_details}) open on that app's page first; {@code app_details}
 * without a package opens this app's own page. It rejects
 * {@code bad_screen} for a screen it does not know and {@code no_settings}
 * when no action resolves, or when Android refuses each of them.
 *
 * startPhoneScan begins the scan of the phone's own TCP ports
 * ({@link PhoneScan}, kind {@code phone}) through {@link SecurityScans},
 * which runs one scan at a time, and resolves {@code {scan}}, its state,
 * at once; it rejects {@code busy} while another scan, or the SSH
 * discovery, holds {@link ScanLock}.
 *
 * getWifiTarget resolves what a local network scan would cover
 * ({@link WifiLink#target}, or {@link WifiLink#noWifi}).
 * startLanScan({mode, cidr, gateway, network}) begins a local network scan
 * ({@link LanScan}, kind {@code lan_risky} or {@code lan_all}) of the
 * network the user confirmed, as getWifiTarget named it; it rejects, in
 * this order, {@code bad_mode}, {@code no_wifi}, {@code subnet_too_large}
 * or {@code no_hosts}, {@code network_changed} when the Wi-Fi network now
 * is not that one ({@link ScanMath#sameTarget}: subnet, gateway and
 * Network handle), and {@code busy}.
 *
 * Both starts run the scan in {@link SecurityScanService}, a foreground
 * service, so that it goes on when the app leaves the screen; when Android
 * refuses to start it, the scan finishes {@code failed} /
 * {@code not_started} and the call rejects {@code not_started}. A build
 * without the service ({@code -PnoScanService}, BuildConfig.SCAN_SERVICE
 * false) runs the same work on a thread of its own, and interrupts it
 * when the app leaves the screen ({@code left_screen}) or when the page
 * calls leaveScan as it closes ({@code left_page}).
 * getScanCapabilities resolves {@code {scanService}}.
 *
 * getAllPackages resolves {@code {inBuild, option, visibility}}: whether
 * the build declares QUERY_ALL_PACKAGES (BuildConfig.QUERY_ALL_PACKAGES),
 * the option « See every installed app », and the mode of
 * {@link PackageVisibility}. setAllPackages({on}) stores the option and
 * resolves the same object; it rejects {@code bad_value} when {@code on}
 * is not a boolean.
 *
 * getAppAudit reads the installed apps and their powerful access through
 * {@link AppAuditReader}, on a thread of {@code probes}, as the package
 * list it walks takes a while; it rejects {@code read_failed} when the
 * reader throws.
 *
 * checkDeviceChanges compares the phone's security settings with the last
 * check through {@link DeviceWatch#check}, on a thread of {@code probes},
 * and resolves {@code {baseline, pending, dropped}}; it rejects
 * {@code read_failed}. ackDeviceChanges({ids, dropped}) removes from the
 * queue the changes the app wrote in its log; it rejects {@code bad_value}
 * for ids that are not strings or a negative count. setAlertTexts({
 * channelName, channelDescription, summary, titles}) stores the alerts'
 * texts in the app's language and names the alert channel with them; it
 * rejects {@code bad_value} when a text is missing. getAlertState resolves
 * {@code {notificationsEnabled, channelBlocked}}: whether the app's
 * notifications are on, and whether the user turned the alert channel off.
 * load() schedules {@link SecurityWatchJob}, the daily check.
 *
 * getHibp resolves {@code {inBuild, option}}: whether the build keeps the
 * leaked password check (BuildConfig.HIBP, false in a {@code -PnoHibp}
 * build) and the option that turns it off ({@link HibpMath#optionOn}).
 * setHibp({on}) stores the option and resolves the same object; it
 * rejects {@code bad_value} when {@code on} is not a boolean.
 * pwnedRange({prefix}) fetches the range of a SHA-1 prefix
 * ({@link HibpRanges#fetch}), on a thread of {@code probes}, and resolves
 * {@code {body}}. It refuses, in this order, {@code removed} (the build),
 * {@code option_off} (the option, enforced here whatever the page asks)
 * and {@code bad_prefix} (anything but five uppercase hexadecimal
 * characters), then rejects with the fetch's failure code. Neither the
 * prefix nor the body is logged.
 *
 * getScan({kind}) resolves {@code {scan, running}}: the last state of
 * that kind, read from its file when this process ran none (null when none
 * is known), and the kind of the scan running now (null when none); it
 * rejects {@code bad_kind}. cancelScan asks the running scan to stop and
 * resolves at once; the state turns {@code cancelled}, then gets its
 * {@code endedAt} once the probes have ended. Each state change reaches
 * the page as the event {@code scanProgress}, the progress at most four
 * times a second.
 */
@CapacitorPlugin(name = "SecurityPlugin")
public class SecurityPlugin extends Plugin {

    /** The probes' threads: one per running probe; an idle thread ends after a minute. */
    private final ExecutorService probes = Executors.newCachedThreadPool();

    @PluginMethod
    public void getDeviceCheck(PluginCall call) {
        JSObject ret;
        try {
            ret = DeviceSecurityReader.deviceCheck(getContext());
        } catch (RuntimeException e) {
            call.reject("device check unreadable: " + e.getMessage(), "read_failed");
            return;
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void getNetworkCheck(PluginCall call) {
        JSObject ret;
        try {
            ret = NetworkSecurityReader.networkCheck(getContext());
        } catch (RuntimeException e) {
            call.reject("network check unreadable: " + e.getMessage(), "read_failed");
            return;
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void getAppCheck(PluginCall call) {
        ApplicationInfo ai = getContext().getApplicationInfo();
        JSObject ret = new JSObject();
        ret.put("sdk", Build.VERSION.SDK_INT);
        ret.put("targetSdk", ai.targetSdkVersion);
        ret.put("allowBackup", (ai.flags & ApplicationInfo.FLAG_ALLOW_BACKUP) != 0);
        call.resolve(ret);
    }

    @PluginMethod
    public void probeServer(PluginCall call) {
        String url = call.getString("url");
        Integer timeoutMs = call.getInt("timeoutMs");
        try {
            probes.execute(() -> {
                try {
                    call.resolve(ServerProbe.probe(url, timeoutMs));
                } catch (ServerProbe.Failure e) {
                    call.reject(e.getMessage(), e.code);
                } catch (RuntimeException e) {
                    call.reject("probe failed: " + e.getMessage(), "probe_failed");
                }
            });
        } catch (RejectedExecutionException e) {
            call.reject("probe not started", "probe_failed");
        }
    }

    /** Forwards each scan state to the page as the event {@code scanProgress}. */
    private final SecurityScans.Listener scanListener = s -> notifyListeners("scanProgress", s);

    @Override
    public void load() {
        SecurityScans.init(getContext().getNoBackupFilesDir());
        SecurityScans.setListener(scanListener);
        SecurityWatchJob.schedule(getContext());
    }

    /**
     * Without the scan service, a scan runs only while the app is on
     * screen: leaving it interrupts the scan ({@code left_screen}), which
     * never reads as a finished one. With the service the scan goes on.
     */
    @Override
    protected void handleOnStop() {
        if (!BuildConfig.SCAN_SERVICE) SecurityScans.interrupt("left_screen");
        super.handleOnStop();
    }

    /**
     * A plugin destroyed with its bridge clears its own listener, never one
     * a newer bridge already set. The scan service keeps its scan running;
     * without the service the scan is interrupted, as when the app leaves
     * the screen.
     */
    @Override
    protected void handleOnDestroy() {
        probes.shutdownNow();
        SecurityScans.clearListener(scanListener);
        if (!BuildConfig.SCAN_SERVICE) SecurityScans.interrupt("left_screen");
        super.handleOnDestroy();
    }

    @PluginMethod
    public void startPhoneScan(PluginCall call) {
        if (!SecurityScans.begin("phone", ScanMath.LAST_PORT - ScanMath.FIRST_PORT + 1, null)) {
            call.reject("a scan is running", "busy");
            return;
        }
        launch(call, "phone");
    }

    @PluginMethod
    public void getWifiTarget(PluginCall call) {
        WifiLink link = WifiLink.read(getContext());
        call.resolve(link == null ? WifiLink.noWifi() : link.target());
    }

    @PluginMethod
    public void startLanScan(PluginCall call) {
        String kind = ScanMath.lanKind(call.getString("mode"));
        if (kind == null) {
            call.reject("unknown mode", "bad_mode");
            return;
        }
        WifiLink link = WifiLink.read(getContext());
        if (link == null) {
            call.reject("no Wi-Fi network", "no_wifi");
            return;
        }
        String refusal = ScanMath.refusal(link.prefix);
        if (refusal != null) {
            call.reject("subnet refused", refusal);
            return;
        }
        ScanMath.Target confirmed = new ScanMath.Target(call.getString("cidr"), call.getString("gateway"),
            call.getString("network"));
        if (!ScanMath.sameTarget(confirmed, link.scanTarget())) {
            call.reject("the Wi-Fi network is not the one confirmed", "network_changed");
            return;
        }
        long probes = (long) ScanMath.hosts(link.addressInt(), link.prefix).length * ScanMath.LAN_PORTS.length;
        if (!SecurityScans.begin(kind, probes, confirmed)) {
            call.reject("a scan is running", "busy");
            return;
        }
        launch(call, kind);
    }

    /**
     * Runs the scan of {@code kind} just begun: in the scan service, or on
     * a thread of its own in a build without it. When the service does not
     * start, the scan finishes {@code failed} / {@code not_started} and the
     * call rejects {@code not_started}; otherwise it resolves {@code {scan}}.
     */
    private void launch(PluginCall call, String kind) {
        Context ctx = getContext();
        if (BuildConfig.SCAN_SERVICE) {
            if (!SecurityScanService.start(ctx, kind)) {
                SecurityScans.finish("failed", "not_started", null);
                call.reject("scan service not started", "not_started");
                return;
            }
        } else {
            SecurityScans.runAsync(SecurityScanService.job(ctx, kind));
        }
        JSObject ret = new JSObject();
        DeviceStatsPlugin.putOrNull(ret, "scan", SecurityScans.state(kind));
        call.resolve(ret);
    }

    @PluginMethod
    public void getScanCapabilities(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("scanService", BuildConfig.SCAN_SERVICE);
        call.resolve(ret);
    }

    @PluginMethod
    public void getAllPackages(PluginCall call) {
        call.resolve(allPackages());
    }

    @PluginMethod
    public void setAllPackages(PluginCall call) {
        Object on = call.getData().opt("on");
        if (!(on instanceof Boolean)) {
            call.reject("on must be a boolean", "bad_value");
            return;
        }
        PackageVisibility.setOption(getContext(), (Boolean) on);
        call.resolve(allPackages());
    }

    @PluginMethod
    public void getAppAudit(PluginCall call) {
        Context ctx = getContext();
        try {
            probes.execute(() -> {
                try {
                    call.resolve(AppAuditReader.audit(ctx, System.currentTimeMillis()));
                } catch (RuntimeException e) {
                    call.reject("app audit unreadable: " + e.getMessage(), "read_failed");
                }
            });
        } catch (RejectedExecutionException e) {
            call.reject("app audit not started", "read_failed");
        }
    }

    @PluginMethod
    public void checkDeviceChanges(PluginCall call) {
        Context ctx = getContext();
        try {
            probes.execute(() -> {
                try {
                    call.resolve(DeviceWatch.check(ctx, System.currentTimeMillis()));
                } catch (RuntimeException e) {
                    call.reject("device changes unreadable: " + e.getClass().getSimpleName(), "read_failed");
                }
            });
        } catch (RejectedExecutionException e) {
            call.reject("device changes not read", "read_failed");
        }
    }

    @PluginMethod
    public void ackDeviceChanges(PluginCall call) {
        JSONObject data = call.getData();
        Object rawIds = data.opt("ids");
        Object rawDropped = data.opt("dropped");
        if (!(rawIds instanceof org.json.JSONArray) || !(rawDropped instanceof Number)
                || ((Number) rawDropped).intValue() < 0) {
            call.reject("ids must be strings and dropped a count", "bad_value");
            return;
        }
        org.json.JSONArray ids = (org.json.JSONArray) rawIds;
        Set<String> set = new HashSet<>();
        for (int i = 0; i < ids.length(); i++) {
            Object id = ids.opt(i);
            if (!(id instanceof String)) {
                call.reject("ids must be strings and dropped a count", "bad_value");
                return;
            }
            set.add((String) id);
        }
        DeviceWatch.ack(getContext(), set, ((Number) rawDropped).intValue());
        call.resolve();
    }

    @PluginMethod
    public void setAlertTexts(PluginCall call) {
        JSONObject data = call.getData();
        JSONObject titles = data.optJSONObject("titles");
        String channelName = data.optString("channelName", "");
        if (titles == null || channelName.isEmpty() || data.optString("summary", "").isEmpty()) {
            call.reject("alert texts missing", "bad_value");
            return;
        }
        try {
            JSONObject texts = new JSONObject();
            texts.put("channelName", channelName);
            texts.put("channelDescription", data.optString("channelDescription", ""));
            texts.put("summary", data.optString("summary", ""));
            JSONObject kept = new JSONObject();
            for (Iterator<String> it = titles.keys(); it.hasNext(); ) {
                String kind = it.next();
                Object title = titles.opt(kind);
                if (DeviceWatchMath.RISKY.contains(kind) && title instanceof String) kept.put(kind, title);
            }
            texts.put("titles", kept);
            SecurityAlerts.storeTexts(getContext(), texts);
        } catch (JSONException e) {
            call.reject("alert texts unreadable", "bad_value");
            return;
        }
        call.resolve();
    }

    @PluginMethod
    public void getAlertState(PluginCall call) {
        Context ctx = getContext();
        boolean blocked = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager m = ctx.getSystemService(NotificationManager.class);
            NotificationChannel channel = m == null ? null : m.getNotificationChannel(SecurityAlerts.CHANNEL_ID);
            blocked = channel != null && channel.getImportance() == NotificationManager.IMPORTANCE_NONE;
        }
        JSObject ret = new JSObject();
        ret.put("notificationsEnabled", NotificationManagerCompat.from(ctx).areNotificationsEnabled());
        ret.put("channelBlocked", blocked);
        call.resolve(ret);
    }

    @PluginMethod
    public void getHibp(PluginCall call) {
        call.resolve(hibp());
    }

    @PluginMethod
    public void setHibp(PluginCall call) {
        Object on = call.getData().opt("on");
        if (!(on instanceof Boolean)) {
            call.reject("on must be a boolean", "bad_value");
            return;
        }
        HibpMath.setOption(getContext(), (Boolean) on);
        call.resolve(hibp());
    }

    @PluginMethod
    public void pwnedRange(PluginCall call) {
        if (!BuildConfig.HIBP) {
            call.reject("leaked password check removed from this build", "removed");
            return;
        }
        if (!HibpMath.optionOn(getContext())) {
            call.reject("leaked password check turned off", "option_off");
            return;
        }
        String prefix = call.getString("prefix");
        if (!HibpMath.validPrefix(prefix)) {
            call.reject("prefix refused", "bad_prefix");
            return;
        }
        try {
            probes.execute(() -> {
                try {
                    JSObject ret = new JSObject();
                    ret.put("body", HibpRanges.fetch(prefix));
                    call.resolve(ret);
                } catch (HibpMath.Failure f) {
                    call.reject("range not read", f.code);
                } catch (RuntimeException e) {
                    call.reject("range not read", "failed");
                }
            });
        } catch (RejectedExecutionException e) {
            call.reject("range not read", "failed");
        }
    }

    /** {@code {inBuild, option}} of getHibp and setHibp. */
    private JSObject hibp() {
        JSObject ret = new JSObject();
        ret.put("inBuild", BuildConfig.HIBP);
        ret.put("option", HibpMath.optionOn(getContext()));
        return ret;
    }

    /** {@code {inBuild, option, visibility}} of getAllPackages and setAllPackages. */
    private JSObject allPackages() {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        ret.put("inBuild", BuildConfig.QUERY_ALL_PACKAGES);
        ret.put("option", PackageVisibility.optionOn(ctx));
        ret.put("visibility", PackageVisibility.mode(ctx));
        return ret;
    }

    @PluginMethod
    public void getScan(PluginCall call) {
        String kind = call.getString("kind");
        if (!SecurityScans.isKind(kind)) {
            call.reject("unknown scan kind: " + kind, "bad_kind");
            return;
        }
        JSObject ret = new JSObject();
        DeviceStatsPlugin.putOrNull(ret, "scan", SecurityScans.state(kind));
        DeviceStatsPlugin.putOrNull(ret, "running", SecurityScans.runningKind());
        call.resolve(ret);
    }

    @PluginMethod
    public void cancelScan(PluginCall call) {
        SecurityScans.cancel();
        call.resolve();
    }

    /**
     * The page that shows the running scan closes. Without the scan
     * service the scan lives only while that page is open, so it is
     * interrupted ({@code left_page}), never read as stopped by the user;
     * with the service it goes on and nothing changes.
     */
    @PluginMethod
    public void leaveScan(PluginCall call) {
        if (!BuildConfig.SCAN_SERVICE) SecurityScans.interrupt("left_page");
        call.resolve();
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        String screen = call.getString("screen");
        int sdk = Build.VERSION.SDK_INT;
        String[] actions = SecurityMath.settingsActions(screen, sdk);
        if (actions == null) {
            call.reject("unknown screen: " + screen, "bad_screen");
            return;
        }
        String pkg = call.getString("packageName");
        if (pkg == null && SecurityMath.SCREEN_APP_DETAILS.equals(screen)) pkg = getContext().getPackageName();
        if (SecurityMath.perAppScreen(screen, sdk) && SecurityMath.validPackage(pkg)
                && tryStart(new Intent(actions[0], Uri.parse("package:" + pkg)))) {
            call.resolve();
            return;
        }
        for (String action : actions) {
            if (tryStart(new Intent(action))) {
                call.resolve();
                return;
            }
        }
        call.reject("no_settings", "no_settings");
    }

    /**
     * Starts {@code intent} on its first system-app handler
     * ({@link SecurityMath#firstSystemHandler}), from the activity, or as a
     * new task without one; false when no system app handles it or Android
     * refuses it.
     */
    private boolean tryStart(Intent intent) {
        List<ResolveInfo> handlers;
        try {
            handlers = getContext().getPackageManager()
                .queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY);
        } catch (RuntimeException e) {
            return false;
        }
        int[] flags = new int[handlers.size()];
        for (int i = 0; i < flags.length; i++) {
            ActivityInfo info = handlers.get(i).activityInfo;
            flags[i] = info == null || info.applicationInfo == null ? 0 : info.applicationInfo.flags;
        }
        int pick = SecurityMath.firstSystemHandler(flags);
        if (pick < 0) return false;
        ActivityInfo target = handlers.get(pick).activityInfo;
        intent.setClassName(target.packageName, target.name);
        try {
            Activity activity = getActivity();
            if (activity != null) {
                activity.startActivity(intent);
            } else {
                getContext().startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            }
            return true;
        } catch (ActivityNotFoundException | SecurityException e) {
            return false;
        }
    }
}
