package ca.erplibre.home;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Build;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.List;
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
 * ({@code app_details}) open on that app's page first. It rejects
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
