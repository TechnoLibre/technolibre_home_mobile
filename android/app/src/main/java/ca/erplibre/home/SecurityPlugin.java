package ca.erplibre.home;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ActivityInfo;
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
 */
@CapacitorPlugin(name = "SecurityPlugin")
public class SecurityPlugin extends Plugin {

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
