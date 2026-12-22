package ca.erplibre.home;

import android.Manifest;
import android.app.AppOpsManager;
import android.app.KeyguardManager;
import android.app.admin.DevicePolicyManager;
import android.content.ContentResolver;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

/**
 * Reads the phone's security settings for SecurityPlugin.getDeviceCheck,
 * once per call and without any permission. Each field is null when
 * Android does not give it; nothing here changes a setting.
 *
 * {@code {sdk, release, securityPatch, screenLock, encryption,
 * developerOptions, usbDebugging, wirelessDebugging, unknownSources,
 * root}}: the screen lock is KeyguardManager.isDeviceSecure (PIN, pattern
 * or password, not swipe); the encryption a word of
 * {@link SecurityMath#encryption}; wireless debugging is read from
 * Android 11 only, null below. unknownSources is
 * {@code {scope, allowed, apps, complete, visibility, readable}}: below
 * Android 8 the global « Unknown sources » switch ({@code scope "global"},
 * {@code allowed}); from Android 8 the apps that request
 * REQUEST_INSTALL_PACKAGES and whose AppOps mode allows it
 * ({@code scope "per_app"}, {@code apps} of {@code {packageName, label}}).
 * The apps come from {@link PackageVisibility}: {@code visibility} is its
 * mode, and {@code complete} is true when that mode is {@code full}, the
 * list then covering every installed app. {@code readable} is false when
 * the read threw. root is {@code {suPaths, testKeys}}, two hints, never a
 * proof.
 */
final class DeviceSecurityReader {

    private DeviceSecurityReader() {}

    static JSObject deviceCheck(Context ctx) {
        ContentResolver cr = ctx.getContentResolver();
        JSObject ret = new JSObject();
        ret.put("sdk", Build.VERSION.SDK_INT);
        ret.put("release", Build.VERSION.RELEASE);
        String patch = Build.VERSION.SECURITY_PATCH;
        DeviceStatsPlugin.putOrNull(ret, "securityPatch", patch == null || patch.isEmpty() ? null : patch);
        DeviceStatsPlugin.putOrNull(ret, "screenLock", screenLock(ctx));
        DeviceStatsPlugin.putOrNull(ret, "encryption", encryption(ctx));
        DeviceStatsPlugin.putOrNull(ret, "developerOptions",
            globalFlag(cr, Settings.Global.DEVELOPMENT_SETTINGS_ENABLED));
        DeviceStatsPlugin.putOrNull(ret, "usbDebugging", globalFlag(cr, Settings.Global.ADB_ENABLED));
        DeviceStatsPlugin.putOrNull(ret, "wirelessDebugging",
            Build.VERSION.SDK_INT >= SecurityMath.WIRELESS_DEBUGGING_SDK
                ? globalFlag(cr, SecurityMath.ADB_WIFI_ENABLED) : null);
        ret.put("unknownSources", unknownSources(ctx));
        ret.put("root", root());
        return ret;
    }

    /** KeyguardManager.isDeviceSecure: a PIN, pattern or password; null when unreadable. */
    static Boolean screenLock(Context ctx) {
        try {
            KeyguardManager km = (KeyguardManager) ctx.getSystemService(Context.KEYGUARD_SERVICE);
            return km == null ? null : km.isDeviceSecure();
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static String encryption(Context ctx) {
        try {
            DevicePolicyManager dpm = (DevicePolicyManager) ctx.getSystemService(Context.DEVICE_POLICY_SERVICE);
            return dpm == null ? null : SecurityMath.encryption(dpm.getStorageEncryptionStatus());
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** A Settings.Global switch, 0 when unset; null when the read throws. */
    static Boolean globalFlag(ContentResolver cr, String key) {
        try {
            return Settings.Global.getInt(cr, key, 0) != 0;
        } catch (RuntimeException e) {
            return null;
        }
    }

    /**
     * The global « Unknown sources » switch of Android 7 and below
     * (Settings.Secure INSTALL_NON_MARKET_APPS); null when the read throws.
     */
    @SuppressWarnings("deprecation")
    static Boolean globalUnknownSources(Context ctx) {
        try {
            return Settings.Secure.getInt(ctx.getContentResolver(), Settings.Secure.INSTALL_NON_MARKET_APPS, 0) != 0;
        } catch (RuntimeException e) {
            return null;
        }
    }

    /**
     * From Android 8, the packages {@link PackageVisibility} shows that
     * request REQUEST_INSTALL_PACKAGES and whose AppOps mode allows it, in
     * the order they are listed; null when AppOps is unavailable or the
     * read throws.
     */
    static List<String> installerPackages(Context ctx) {
        try {
            AppOpsManager ops = (AppOpsManager) ctx.getSystemService(Context.APP_OPS_SERVICE);
            if (ops == null) return null;
            List<String> out = new ArrayList<>();
            for (PackageInfo info : PackageVisibility.installed(ctx, PackageManager.GET_PERMISSIONS)) {
                if (!requests(info, Manifest.permission.REQUEST_INSTALL_PACKAGES)) continue;
                ApplicationInfo ai = info.applicationInfo;
                if (ai == null) continue;
                int mode = ops.checkOpNoThrow(SecurityMath.OP_REQUEST_INSTALL_PACKAGES, ai.uid, info.packageName);
                if (SecurityMath.installAllowed(mode)) out.add(info.packageName);
            }
            return out;
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static JSObject unknownSources(Context ctx) {
        JSObject ret = new JSObject();
        JSArray apps = new JSArray();
        int sdk = Build.VERSION.SDK_INT;
        boolean perApp = sdk >= SecurityMath.PER_APP_INSTALL_SDK;
        ret.put("scope", perApp ? "per_app" : "global");
        ret.put("apps", apps);
        if (!perApp) {
            Boolean allowed = globalUnknownSources(ctx);
            DeviceStatsPlugin.putOrNull(ret, "allowed", allowed);
            ret.put("complete", true);
            ret.put("visibility", SecurityMath.VIS_FULL);
            ret.put("readable", allowed != null);
            return ret;
        }
        ret.put("allowed", org.json.JSONObject.NULL);
        String visibility = PackageVisibility.mode(ctx);
        ret.put("visibility", visibility);
        ret.put("complete", SecurityMath.VIS_FULL.equals(visibility));
        List<String> installers = installerPackages(ctx);
        if (installers == null) {
            ret.put("readable", false);
            return ret;
        }
        for (String pkg : installers) {
            JSObject app = new JSObject();
            app.put("packageName", pkg);
            DeviceStatsPlugin.putOrNull(app, "label", PackageVisibility.label(ctx, pkg));
            apps.put(app);
        }
        ret.put("readable", true);
        return ret;
    }

    private static boolean requests(PackageInfo info, String permission) {
        if (info.requestedPermissions == null) return false;
        for (String p : info.requestedPermissions) {
            if (permission.equals(p)) return true;
        }
        return false;
    }

    private static JSObject root() {
        JSObject ret = new JSObject();
        JSArray paths = new JSArray();
        for (String path : SecurityMath.suFound(p -> {
            try {
                return new File(p).exists();
            } catch (SecurityException e) {
                return false;
            }
        })) {
            paths.put(path);
        }
        ret.put("suPaths", paths);
        ret.put("testKeys", SecurityMath.testKeys(Build.TAGS));
        return ret;
    }
}
