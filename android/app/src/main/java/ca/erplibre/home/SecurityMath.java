package ca.erplibre.home;

import android.app.AppOpsManager;
import android.app.admin.DevicePolicyManager;
import android.content.pm.ApplicationInfo;
import android.provider.Settings;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Predicate;
import java.util.regex.Pattern;

/**
 * Pure rules behind SecurityPlugin, run without Android: the names of the
 * storage encryption states, the root hints, and the settings screens each
 * finding opens. The Android names used here are compile-time constants,
 * inlined by javac, so the JVM tests never touch the platform.
 */
final class SecurityMath {

    private SecurityMath() {}

    /**
     * Where an su binary is looked for: the paths that root packages and
     * older root methods install it to. Finding one is a hint, not a
     * proof: a root that hides itself leaves none, and SELinux may hide a
     * file the app is not allowed to see.
     */
    static final String[] SU_PATHS = {
        "/system/bin/su",
        "/system/xbin/su",
        "/sbin/su",
        "/system/su",
        "/system/bin/.ext/su",
        "/system/bin/failsafe/su",
        "/system/sd/xbin/su",
        "/su/bin/su",
        "/data/local/su",
        "/data/local/bin/su",
        "/data/local/xbin/su",
    };

    /** Settings.Global key of wireless debugging, read on Android 11 and later; hidden from the SDK. */
    static final String ADB_WIFI_ENABLED = "adb_wifi_enabled";

    /** First wireless debugging API level: Android 11. */
    static final int WIRELESS_DEBUGGING_SDK = 30;

    /** First API level where « install unknown apps » is a right per app (Android 8). */
    static final int PER_APP_INSTALL_SDK = 26;

    /** First API level where package visibility hides apps not declared in {@code <queries>} (Android 11). */
    static final int PACKAGE_VISIBILITY_SDK = 30;

    /** AppOps name of « install unknown apps »; its OPSTR constant is not public. */
    static final String OP_REQUEST_INSTALL_PACKAGES = "android:request_install_packages";

    /** The system update screen; its constant is a system API, so it may resolve to nothing. */
    static final String ACTION_SYSTEM_UPDATE = "android.settings.SYSTEM_UPDATE_SETTINGS";

    /** The screens openSettings accepts. */
    static final String SCREEN_LOCK = "screen_lock";
    static final String SCREEN_SECURITY = "security";
    static final String SCREEN_DEVELOPER = "developer";
    static final String SCREEN_UNKNOWN_SOURCES = "unknown_sources";
    static final String SCREEN_SYSTEM_UPDATE = "system_update";

    private static final Pattern PACKAGE_NAME = Pattern.compile("^[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z0-9_]+)+$");

    /**
     * DevicePolicyManager.getStorageEncryptionStatus as a word: per_user
     * (file-based, the key tied to the user), active, default_key (active,
     * the key protected by no credential of the user), inactive,
     * activating, unsupported; null for a value Android does not document.
     */
    static String encryption(int status) {
        switch (status) {
            case DevicePolicyManager.ENCRYPTION_STATUS_ACTIVE_PER_USER: return "per_user";
            case DevicePolicyManager.ENCRYPTION_STATUS_ACTIVE: return "active";
            case DevicePolicyManager.ENCRYPTION_STATUS_ACTIVE_DEFAULT_KEY: return "default_key";
            case DevicePolicyManager.ENCRYPTION_STATUS_INACTIVE: return "inactive";
            case DevicePolicyManager.ENCRYPTION_STATUS_ACTIVATING: return "activating";
            case DevicePolicyManager.ENCRYPTION_STATUS_UNSUPPORTED: return "unsupported";
            default: return null;
        }
    }

    /** True when Build.TAGS, a comma-separated list, holds {@code test-keys}. */
    static boolean testKeys(String tags) {
        if (tags == null) return false;
        for (String tag : tags.split(",")) {
            if ("test-keys".equals(tag.trim())) return true;
        }
        return false;
    }

    /** The paths of {@link #SU_PATHS} that {@code exists} accepts, in that order. */
    static List<String> suFound(Predicate<String> exists) {
        List<String> found = new ArrayList<>();
        for (String path : SU_PATHS) {
            if (exists.test(path)) found.add(path);
        }
        return found;
    }

    /** True for the AppOps mode that lets an app install other apps: MODE_ALLOWED only. */
    static boolean installAllowed(int mode) {
        return mode == AppOpsManager.MODE_ALLOWED;
    }

    /** ApplicationInfo flags of an app installed with the system image, updated since or not. */
    static final int SYSTEM_APP_FLAGS = ApplicationInfo.FLAG_SYSTEM | ApplicationInfo.FLAG_UPDATED_SYSTEM_APP;

    /** True when {@code appFlags}, an ApplicationInfo.flags value, mark a system app. */
    static boolean isSystemApp(int appFlags) {
        return (appFlags & SYSTEM_APP_FLAGS) != 0;
    }

    /**
     * The index of the first handler whose app is a system app, given the
     * ApplicationInfo.flags of each handler in Android's order; -1 when none
     * is. Any installed app may declare the action of a settings screen, and
     * a non-public one (the system update screen, the user certificates list)
     * is declared by no platform guarantee at all: openSettings starts only
     * the handler this picks, by its component, so another app never opens in
     * place of the settings.
     */
    static int firstSystemHandler(int[] appFlags) {
        if (appFlags == null) return -1;
        for (int i = 0; i < appFlags.length; i++) {
            if (isSystemApp(appFlags[i])) return i;
        }
        return -1;
    }

    /** True for a package name of two segments at least, letters, digits and underscores only. */
    static boolean validPackage(String name) {
        return name != null && PACKAGE_NAME.matcher(name).matches();
    }

    /**
     * The intent actions that open {@code screen}, tried in this order until
     * one resolves: the precise screen first, then a broader one. The screen
     * lock goes to ACTION_SET_NEW_PASSWORD, which any app may start, then to
     * the security settings. Null for a screen this list does not know.
     */
    static String[] settingsActions(String screen, int sdk) {
        if (screen == null) return null;
        switch (screen) {
            case SCREEN_LOCK:
                return new String[] {DevicePolicyManager.ACTION_SET_NEW_PASSWORD,
                    Settings.ACTION_SECURITY_SETTINGS, Settings.ACTION_SETTINGS};
            case SCREEN_SECURITY:
                return new String[] {Settings.ACTION_SECURITY_SETTINGS, Settings.ACTION_SETTINGS};
            case SCREEN_DEVELOPER:
                return new String[] {Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS, Settings.ACTION_SETTINGS};
            case SCREEN_UNKNOWN_SOURCES:
                return sdk >= PER_APP_INSTALL_SDK
                    ? new String[] {Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Settings.ACTION_SECURITY_SETTINGS}
                    : new String[] {Settings.ACTION_SECURITY_SETTINGS, Settings.ACTION_SETTINGS};
            case SCREEN_SYSTEM_UPDATE:
                return new String[] {ACTION_SYSTEM_UPDATE, Settings.ACTION_DEVICE_INFO_SETTINGS,
                    Settings.ACTION_SETTINGS};
            default:
                return null;
        }
    }

    /**
     * True when {@code screen} can open on one app's own page: the unknown
     * sources screen from Android 8, with a {@code package:} URI.
     */
    static boolean perAppScreen(String screen, int sdk) {
        return SCREEN_UNKNOWN_SOURCES.equals(screen) && sdk >= PER_APP_INSTALL_SDK;
    }
}
