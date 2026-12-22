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
 * unknown sources screen opens on that app's page first. It rejects
 * {@code bad_screen} for a screen it does not know and {@code no_settings}
 * when no action resolves, or when Android refuses each of them.
 *
 * startPhoneScan begins the scan of the phone's own TCP ports
 * ({@link PhoneScan}, kind {@code phone}) through {@link SecurityScans},
 * which runs one scan at a time, and resolves {@code {scan}}, its state,
 * at once; it rejects {@code busy} while another scan, or the SSH
 * discovery, holds {@link ScanLock}. getScan({kind}) resolves {@code {scan,
 * running}}: the last state of that kind (null when none ran in this
 * process) and the kind of the scan running now (null when none); it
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
        SecurityScans.setListener(scanListener);
    }

    /**
     * A plugin destroyed with its bridge clears its own listener, never one
     * a newer bridge already set, and stops the running scan.
     */
    @Override
    protected void handleOnDestroy() {
        probes.shutdownNow();
        SecurityScans.clearListener(scanListener);
        SecurityScans.cancel();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void startPhoneScan(PluginCall call) {
        if (!SecurityScans.begin("phone", ScanMath.LAST_PORT - ScanMath.FIRST_PORT + 1, null)) {
            call.reject("a scan is running", "busy");
            return;
        }
        Context ctx = getContext();
        SecurityScans.runAsync(run -> new PhoneScan(WifiLink.read(ctx), ctx).run(run));
        JSObject ret = new JSObject();
        DeviceStatsPlugin.putOrNull(ret, "scan", SecurityScans.state("phone"));
        call.resolve(ret);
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
