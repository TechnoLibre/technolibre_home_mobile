package ca.erplibre.home;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.InstallSourceInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Build;
import android.os.SystemClock;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * The one gate through which the app's readers see other installed
 * packages. The manifest declares QUERY_ALL_PACKAGES, which a
 * {@code -PnoQueryAllPackages} build removes (BuildConfig.QUERY_ALL_PACKAGES
 * false), and the option « See every installed app » (SharedPreferences
 * {@link #PREFS}, key {@link #KEY_ALL}, on by default) stops its use.
 *
 * <p>{@link #mode} is {@link SecurityMath#visibility}: {@code full} when the
 * build keeps the permission, the option is on and Android shows every
 * package (below Android 11, or the permission granted); otherwise
 * {@code partial}, {@code option_off} or {@code removed}, and the gate then
 * shows the launcher apps (the manifest's {@code <queries>}) and the app
 * itself, nothing else, even when Android would show more, as it does
 * below Android 11.
 *
 * <p>{@link #installed} is the only caller of getInstalledPackages in the
 * app. Every per-package lookup answers null for a package the gate hides,
 * as for one that is not installed, so that a reader cannot reach a hidden
 * package by its name.
 */
final class PackageVisibility {

    private PackageVisibility() {}

    static final String PREFS = "package_visibility";
    static final String KEY_ALL = "all_packages";

    private static final String QUERY_ALL_PACKAGES = "android.permission.QUERY_ALL_PACKAGES";

    /**
     * How long the launcher package list is reused: a reader looks up a few
     * dozen packages in a row, and each list is one call to the package
     * manager. An app installed within this delay may read as hidden once.
     */
    private static final long LAUNCHERS_TTL_MS = 5_000;

    private static Set<String> launchers;
    private static long launchersAt;

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** « See every installed app »; true until the user turns it off. */
    static boolean optionOn(Context ctx) {
        return prefs(ctx).getBoolean(KEY_ALL, true);
    }

    static void setOption(Context ctx, boolean on) {
        prefs(ctx).edit().putBoolean(KEY_ALL, on).apply();
    }

    /** {@code full}, {@code partial}, {@code option_off} or {@code removed}: {@link SecurityMath#visibility}. */
    static String mode(Context ctx) {
        boolean granted = ctx.getPackageManager().checkPermission(QUERY_ALL_PACKAGES, ctx.getPackageName())
            == PackageManager.PERMISSION_GRANTED;
        return SecurityMath.visibility(Build.VERSION.SDK_INT, BuildConfig.QUERY_ALL_PACKAGES, granted,
            optionOn(ctx));
    }

    /**
     * The installed packages the gate shows, read with {@code flags}: every
     * one in mode {@code full}, else the launcher apps and the app itself.
     */
    @SuppressWarnings("QueryPermissionsNeeded")
    static List<PackageInfo> installed(Context ctx, int flags) {
        List<PackageInfo> all = ctx.getPackageManager().getInstalledPackages(flags);
        if (SecurityMath.VIS_FULL.equals(mode(ctx))) return all;
        Set<String> shown = limitedSet(ctx);
        List<PackageInfo> kept = new ArrayList<>();
        for (PackageInfo info : all) {
            if (shown.contains(info.packageName)) kept.add(info);
        }
        return kept;
    }

    /** True when the gate shows {@code pkg}; it may still be absent from the phone. */
    static boolean visible(Context ctx, String pkg) {
        if (pkg == null) return false;
        if (SecurityMath.VIS_FULL.equals(mode(ctx))) return true;
        return limitedSet(ctx).contains(pkg);
    }

    /** PackageInfo of {@code pkg}; null when hidden by the gate or not installed. */
    static PackageInfo info(Context ctx, String pkg, int flags) {
        if (!visible(ctx, pkg)) return null;
        try {
            return ctx.getPackageManager().getPackageInfo(pkg, flags);
        } catch (PackageManager.NameNotFoundException e) {
            return null;
        }
    }

    /** ApplicationInfo of {@code pkg}; null when hidden by the gate or not installed. */
    static ApplicationInfo app(Context ctx, String pkg) {
        if (!visible(ctx, pkg)) return null;
        try {
            return ctx.getPackageManager().getApplicationInfo(pkg, 0);
        } catch (PackageManager.NameNotFoundException e) {
            return null;
        }
    }

    /** The label Android shows for {@code pkg}; null when hidden, not installed or unnamed. */
    static String label(Context ctx, String pkg) {
        ApplicationInfo ai = app(ctx, pkg);
        if (ai == null) return null;
        CharSequence l = ctx.getPackageManager().getApplicationLabel(ai);
        return l == null ? null : l.toString();
    }

    /**
     * {@code {installing, initiating}} of {@code pkg}: the package that
     * installed it and the one that asked for the install, from
     * getInstallSourceInfo on Android 11 and later; below, the installer
     * alone, the initiating one being unknown. Either may be null. Null as a
     * whole when the package is hidden by the gate or not installed.
     */
    @SuppressWarnings("deprecation")
    static String[] installSource(Context ctx, String pkg) {
        if (!visible(ctx, pkg)) return null;
        PackageManager pm = ctx.getPackageManager();
        try {
            if (Build.VERSION.SDK_INT >= 30) {
                InstallSourceInfo src = pm.getInstallSourceInfo(pkg);
                return new String[] {src.getInstallingPackageName(), src.getInitiatingPackageName()};
            }
            return new String[] {pm.getInstallerPackageName(pkg), null};
        } catch (PackageManager.NameNotFoundException | IllegalArgumentException e) {
            return null;
        }
    }

    /** The packages of {@code uid} the gate shows and the phone has, in Android's order; empty when none. */
    static List<String> packagesForUid(Context ctx, int uid) {
        String[] pkgs = ctx.getPackageManager().getPackagesForUid(uid);
        if (pkgs == null) return Collections.emptyList();
        List<String> out = new ArrayList<>();
        for (String pkg : pkgs) {
            if (app(ctx, pkg) != null) out.add(pkg);
        }
        return out;
    }

    /** The launcher apps and the app itself: what the gate shows outside mode {@code full}. */
    private static Set<String> limitedSet(Context ctx) {
        Set<String> shown = new HashSet<>(launcherPackages(ctx));
        shown.add(ctx.getPackageName());
        return shown;
    }

    /** The packages that have a launcher activity, reused for {@link #LAUNCHERS_TTL_MS}. */
    @SuppressWarnings("QueryPermissionsNeeded")
    private static synchronized Set<String> launcherPackages(Context ctx) {
        long now = SystemClock.elapsedRealtime();
        if (launchers != null && now - launchersAt < LAUNCHERS_TTL_MS) return launchers;
        Set<String> found = new HashSet<>();
        Intent main = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        for (ResolveInfo r : ctx.getPackageManager().queryIntentActivities(main, 0)) {
            ActivityInfo a = r.activityInfo;
            if (a != null && a.packageName != null) found.add(a.packageName);
        }
        launchers = Collections.unmodifiableSet(found);
        launchersAt = now;
        return launchers;
    }
}
