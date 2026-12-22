package ca.erplibre.home;

import android.Manifest;
import android.app.AppOpsManager;
import android.app.admin.DevicePolicyManager;
import android.app.usage.UsageStats;
import android.app.usage.UsageStatsManager;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.pm.ServiceInfo;
import android.net.VpnService;
import android.provider.Settings;
import android.provider.Telephony;
import android.telecom.TelecomManager;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Reads the installed apps and their powerful access for
 * SecurityPlugin.getAppAudit, without asking any permission and without
 * changing any setting.
 *
 * <p>{@link #audit} returns {@code {visibility, usageAccess, usageRead,
 * unreadAccesses, apps}}. {@code visibility} is the mode of
 * {@link PackageVisibility}, through which every package is listed and
 * looked up. Each app is {@code {packageName, label, system, source,
 * installer, initiator, accesses, sensitive, lastUsedMs, firstInstallMs}}:
 *
 * <ul>
 * <li>{@code accesses}, among {@code accessibility} (Settings.Secure
 * ENABLED_ACCESSIBILITY_SERVICES), {@code notifications} (Settings.Secure
 * {@code enabled_notification_listeners}), {@code device_admin}
 * (DevicePolicyManager.getActiveAdmins), {@code overlay} (AppOps
 * SYSTEM_ALERT_WINDOW, for the apps that request it), {@code default_sms},
 * {@code default_dialer} and {@code vpn} (a service for
 * android.net.VpnService guarded by BIND_VPN_SERVICE). A list Android
 * refuses to give is named in {@code unreadAccesses}, so that an empty
 * section never reads as nothing found;</li>
 * <li>{@code sensitive}, the groups of the granted sensitive permissions
 * ({@link AppAuditMath#sensitiveGroups});</li>
 * <li>{@code source}, from {@link AppAuditMath#installSource};</li>
 * <li>{@code lastUsedMs}, {@link AppAuditMath#lastUsed} over the app's
 * entries of queryUsageStats(INTERVAL_BEST) for the last
 * {@link AppAuditMath#DORMANT_MS}, 0 for an app without an entry. It is
 * null for every app without usage access, and when the query gives no
 * entry at all ({@code usageRead} false): usage is then unreadable, not
 * « every app unused ».</li>
 * </ul>
 *
 * <p>{@code apps} holds every app the gate shows, but the app itself and
 * the system apps that {@link AppAuditMath#keepSystemApp} leaves out. A
 * package named
 * by an access list but hidden by the gate keeps its name, with a null
 * label, {@code source "hidden"}, no sensitive group, null times and its
 * overlay unread.
 */
final class AppAuditReader {

    private AppAuditReader() {}

    /** Settings.Secure key of the notification listeners; hidden from the SDK, readable by apps. */
    static final String ENABLED_NOTIFICATION_LISTENERS = "enabled_notification_listeners";

    static JSObject audit(Context ctx, long nowMs) {
        String self = ctx.getPackageName();
        List<String> unread = new ArrayList<>();
        Map<String, List<String>> accesses = readAccesses(ctx, unread);

        boolean usageAccess = new AppUsageReader(ctx).hasUsageAccess();
        Map<String, List<Long>> usage = usageAccess ? usage(ctx, nowMs) : null;
        boolean usageRead = usage != null && !usage.isEmpty();

        AppOpsManager ops = (AppOpsManager) ctx.getSystemService(Context.APP_OPS_SERVICE);
        JSArray apps = new JSArray();
        Set<String> seen = new HashSet<>();
        for (PackageInfo info : PackageVisibility.installed(ctx, PackageManager.GET_PERMISSIONS)) {
            String pkg = info.packageName;
            ApplicationInfo ai = info.applicationInfo;
            if (pkg == null || ai == null) continue;
            seen.add(pkg);
            if (pkg.equals(self)) continue;
            boolean system = SecurityMath.isSystemApp(ai.flags);
            List<String> held = new ArrayList<>(accesses.getOrDefault(pkg, Collections.emptyList()));
            if (overlay(ops, info, ai.uid)) held.add("overlay");
            List<String> sensitive = AppAuditMath.sensitiveGroups(info.requestedPermissions,
                info.requestedPermissionsFlags);
            if (system && !AppAuditMath.keepSystemApp(held, sensitive)) continue;
            String[] src = PackageVisibility.installSource(ctx, pkg);
            String installer = src == null ? null : src[0];
            String initiator = src == null ? null : src[1];
            JSObject app = new JSObject();
            app.put("packageName", pkg);
            DeviceStatsPlugin.putOrNull(app, "label", PackageVisibility.label(ctx, pkg));
            app.put("system", system);
            app.put("source", AppAuditMath.installSource(true, installer, initiator, system));
            DeviceStatsPlugin.putOrNull(app, "installer", installer);
            DeviceStatsPlugin.putOrNull(app, "initiator", initiator);
            app.put("accesses", array(held));
            app.put("sensitive", array(sensitive));
            DeviceStatsPlugin.putOrNull(app, "lastUsedMs", usageRead ? AppAuditMath.lastUsed(times(usage.get(pkg))) : null);
            app.put("firstInstallMs", info.firstInstallTime);
            apps.put(app);
        }
        for (Map.Entry<String, List<String>> e : accesses.entrySet()) {
            String pkg = e.getKey();
            // A package the gate shows but did not list is not installed: a stale entry of a setting
            if (seen.contains(pkg) || pkg.equals(self) || PackageVisibility.visible(ctx, pkg)) continue;
            apps.put(hidden(pkg, e.getValue()));
        }

        JSObject ret = new JSObject();
        ret.put("visibility", PackageVisibility.mode(ctx));
        ret.put("usageAccess", usageAccess);
        ret.put("usageRead", usageRead);
        ret.put("unreadAccesses", array(unread));
        ret.put("apps", apps);
        return ret;
    }

    /**
     * The accesses each package holds, but overlay, which is read per app:
     * package → accesses, in the order they are read. A list Android
     * refuses adds its access to {@code unread}.
     */
    private static Map<String, List<String>> readAccesses(Context ctx, List<String> unread) {
        Map<String, List<String>> out = new LinkedHashMap<>();
        ContentResolver cr = ctx.getContentResolver();
        addAll(out, secureComponents(cr, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES), "accessibility", unread);
        addAll(out, secureComponents(cr, ENABLED_NOTIFICATION_LISTENERS), "notifications", unread);
        addAll(out, deviceAdmins(ctx), "device_admin", unread);
        addAll(out, one(defaultSms(ctx)), "default_sms", null);
        addAll(out, one(defaultDialer(ctx)), "default_dialer", null);
        addAll(out, vpnPackages(ctx), "vpn", unread);
        return out;
    }

    /** Adds {@code access} to each of {@code pkgs}; a null list is unread and named in {@code unread}. */
    private static void addAll(Map<String, List<String>> out, List<String> pkgs, String access, List<String> unread) {
        if (pkgs == null) {
            if (unread != null) unread.add(access);
            return;
        }
        for (String pkg : pkgs) {
            List<String> held = out.get(pkg);
            if (held == null) {
                held = new ArrayList<>();
                out.put(pkg, held);
            }
            if (!held.contains(access)) held.add(access);
        }
    }

    /** The packages of a Settings.Secure list of components; null when Android refuses the read. */
    private static List<String> secureComponents(ContentResolver cr, String key) {
        try {
            return AppAuditMath.componentPackages(Settings.Secure.getString(cr, key));
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** The packages of the active device admins; null when unreadable. */
    private static List<String> deviceAdmins(Context ctx) {
        try {
            DevicePolicyManager dpm = (DevicePolicyManager) ctx.getSystemService(Context.DEVICE_POLICY_SERVICE);
            if (dpm == null) return null;
            List<ComponentName> admins = dpm.getActiveAdmins();
            List<String> out = new ArrayList<>();
            if (admins == null) return out;
            for (ComponentName c : admins) {
                if (c != null && !out.contains(c.getPackageName())) out.add(c.getPackageName());
            }
            return out;
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** The default SMS app; null when none or unreadable. */
    private static String defaultSms(Context ctx) {
        try {
            return Telephony.Sms.getDefaultSmsPackage(ctx);
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** The default dialer; null when none or unreadable. */
    private static String defaultDialer(Context ctx) {
        try {
            TelecomManager tm = (TelecomManager) ctx.getSystemService(Context.TELECOM_SERVICE);
            return tm == null ? null : tm.getDefaultDialerPackage();
        } catch (RuntimeException e) {
            return null;
        }
    }

    /**
     * The packages the gate shows that have a VPN service: a service for
     * android.net.VpnService that only the system may bind
     * (BIND_VPN_SERVICE). Null when unreadable.
     */
    @SuppressWarnings("QueryPermissionsNeeded")
    private static List<String> vpnPackages(Context ctx) {
        try {
            List<ResolveInfo> services = ctx.getPackageManager()
                .queryIntentServices(new Intent(VpnService.SERVICE_INTERFACE), 0);
            List<String> out = new ArrayList<>();
            for (ResolveInfo r : services) {
                ServiceInfo s = r.serviceInfo;
                if (s == null || !Manifest.permission.BIND_VPN_SERVICE.equals(s.permission)) continue;
                if (PackageVisibility.visible(ctx, s.packageName) && !out.contains(s.packageName)) {
                    out.add(s.packageName);
                }
            }
            return out;
        } catch (RuntimeException e) {
            return null;
        }
    }

    /**
     * True when the app requests SYSTEM_ALERT_WINDOW and may draw over the
     * other apps ({@link AppAuditMath#overlayAllowed}); false when AppOps
     * is unavailable.
     */
    private static boolean overlay(AppOpsManager ops, PackageInfo info, int uid) {
        if (ops == null || info.requestedPermissions == null) return false;
        boolean granted = false;
        boolean requested = false;
        for (int i = 0; i < info.requestedPermissions.length; i++) {
            if (!Manifest.permission.SYSTEM_ALERT_WINDOW.equals(info.requestedPermissions[i])) continue;
            requested = true;
            int[] flags = info.requestedPermissionsFlags;
            granted = flags != null && i < flags.length
                && (flags[i] & PackageInfo.REQUESTED_PERMISSION_GRANTED) != 0;
        }
        if (!requested) return false;
        try {
            int mode = ops.checkOpNoThrow(AppOpsManager.OPSTR_SYSTEM_ALERT_WINDOW, uid, info.packageName);
            return AppAuditMath.overlayAllowed(mode, granted);
        } catch (RuntimeException e) {
            return false;
        }
    }

    /**
     * The {@code lastTimeUsed} of each usage entry of the window, per
     * package; empty when the query gives none, null when it throws.
     */
    private static Map<String, List<Long>> usage(Context ctx, long nowMs) {
        try {
            UsageStatsManager usm = (UsageStatsManager) ctx.getSystemService(Context.USAGE_STATS_SERVICE);
            if (usm == null) return null;
            List<UsageStats> stats = usm.queryUsageStats(UsageStatsManager.INTERVAL_BEST,
                nowMs - AppAuditMath.DORMANT_MS, nowMs);
            Map<String, List<Long>> out = new HashMap<>();
            if (stats == null) return out;
            for (UsageStats s : stats) {
                String pkg = s.getPackageName();
                if (pkg == null) continue;
                List<Long> times = out.get(pkg);
                if (times == null) {
                    times = new ArrayList<>();
                    out.put(pkg, times);
                }
                times.add(s.getLastTimeUsed());
            }
            return out;
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** An app named by an access list but hidden by the gate: its name and accesses, nothing else read. */
    private static JSObject hidden(String pkg, List<String> held) {
        JSObject app = new JSObject();
        app.put("packageName", pkg);
        app.put("label", org.json.JSONObject.NULL);
        app.put("system", false);
        app.put("source", AppAuditMath.installSource(false, null, null, false));
        app.put("installer", org.json.JSONObject.NULL);
        app.put("initiator", org.json.JSONObject.NULL);
        app.put("accesses", array(held));
        app.put("sensitive", new JSArray());
        app.put("lastUsedMs", org.json.JSONObject.NULL);
        app.put("firstInstallMs", org.json.JSONObject.NULL);
        return app;
    }

    private static List<String> one(String pkg) {
        return pkg == null ? Collections.emptyList() : Collections.singletonList(pkg);
    }

    private static long[] times(List<Long> list) {
        if (list == null) return new long[0];
        long[] out = new long[list.size()];
        for (int i = 0; i < out.length; i++) out[i] = list.get(i);
        return out;
    }

    private static JSArray array(List<String> list) {
        JSArray out = new JSArray();
        for (String s : list) out.put(s);
        return out;
    }
}
