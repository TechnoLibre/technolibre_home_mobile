package ca.erplibre.home;

import android.app.AppOpsManager;
import android.content.pm.PackageInfo;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Pure rules of the app audit ({@link AppAuditReader}), run without
 * Android: the sensitive permissions and their groups, the install
 * sources, the disuse threshold and the one risk rule. The Android names
 * used here are compile-time constants, inlined by javac.
 */
final class AppAuditMath {

    private AppAuditMath() {}

    /** An app unused for this long while it keeps a sensitive permission is listed: 90 days. */
    static final long DORMANT_MS = 90L * 24 * 60 * 60 * 1000;

    /**
     * Each sensitive permission and the group it is shown under, in the
     * order the groups are listed: the runtime permissions that reach the
     * microphone, the camera, the location, the contacts, the SMS, the call
     * log, the phone, the body sensors, the files and the calendar.
     */
    static final Map<String, String> SENSITIVE;

    static {
        Map<String, String> m = new LinkedHashMap<>();
        m.put("android.permission.RECORD_AUDIO", "microphone");
        m.put("android.permission.CAMERA", "camera");
        m.put("android.permission.ACCESS_FINE_LOCATION", "location");
        m.put("android.permission.ACCESS_COARSE_LOCATION", "location");
        m.put("android.permission.ACCESS_BACKGROUND_LOCATION", "location");
        m.put("android.permission.READ_CONTACTS", "contacts");
        m.put("android.permission.WRITE_CONTACTS", "contacts");
        m.put("android.permission.READ_SMS", "sms");
        m.put("android.permission.SEND_SMS", "sms");
        m.put("android.permission.RECEIVE_SMS", "sms");
        m.put("android.permission.READ_CALL_LOG", "call_log");
        m.put("android.permission.WRITE_CALL_LOG", "call_log");
        m.put("android.permission.READ_PHONE_STATE", "phone");
        m.put("android.permission.CALL_PHONE", "phone");
        m.put("android.permission.BODY_SENSORS", "body");
        m.put("android.permission.ACTIVITY_RECOGNITION", "body");
        m.put("android.permission.READ_EXTERNAL_STORAGE", "storage");
        m.put("android.permission.READ_MEDIA_IMAGES", "storage");
        m.put("android.permission.READ_MEDIA_VIDEO", "storage");
        m.put("android.permission.READ_MEDIA_AUDIO", "storage");
        m.put("android.permission.MANAGE_EXTERNAL_STORAGE", "storage");
        m.put("android.permission.READ_CALENDAR", "calendar");
        m.put("android.permission.WRITE_CALENDAR", "calendar");
        SENSITIVE = Collections.unmodifiableMap(m);
    }

    /** The stores whose installs read as {@code store}: Google Play, F-Droid, Aurora, Amazon, Samsung, Huawei, Obtainium. */
    static final Set<String> KNOWN_STORES = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
        "com.android.vending", "org.fdroid.fdroid", "org.fdroid.basic", "com.aurora.store",
        "com.amazon.venezia", "com.sec.android.app.samsungapps", "com.huawei.appmarket",
        "dev.imranr.obtainium")));

    /** The system package installers: an app they installed came from an APK file, not a store. */
    static final Set<String> PACKAGE_INSTALLERS = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
        "com.google.android.packageinstaller", "com.android.packageinstaller")));

    /** The accesses that, held by an app from outside a store, make it to fix. */
    private static final Set<String> POWERFUL = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
        "accessibility", "notifications", "device_admin", "overlay")));

    /** The accesses every phone gives to one system app at least, which alone do not list it. */
    private static final Set<String> ROLES = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
        "default_sms", "default_dialer")));

    /** The risk rule {@link #rule} gives. */
    static final String RULE_SIDELOAD_POWERFUL = "sideload_powerful";

    /**
     * Where an app comes from: {@code hidden} when the visibility gate hides
     * it, its source then being unread rather than unknown; {@code store}
     * when a known store installed it; {@code system} for a system app that
     * no store updated (an update of a system app keeps the signer of the
     * system image, whoever installed it); {@code sideload} when a package
     * installer installed it, or another app asked for the install; else
     * {@code unknown}.
     */
    static String installSource(boolean visible, String installing, String initiating, boolean system) {
        if (!visible) return "hidden";
        if (installing != null && KNOWN_STORES.contains(installing)) return "store";
        if (system) return "system";
        if (installing != null && PACKAGE_INSTALLERS.contains(installing)) return "sideload";
        if (initiating != null && !KNOWN_STORES.contains(initiating)) return "sideload";
        return "unknown";
    }

    /**
     * The last use of a package over the window, given the
     * {@code lastTimeUsed} of each of its usage entries: their max, or 0
     * when there is none, an app absent from the window being unused in it
     * (its disuse then counts from its install). An entry whose bucket
     * starts before the window counts like the others.
     */
    static long lastUsed(long[] lastTimeUsed) {
        long max = 0;
        if (lastTimeUsed == null) return max;
        for (long t : lastTimeUsed) max = Math.max(max, t);
        return max;
    }

    /**
     * True when a system app is listed: it holds a granted sensitive
     * permission, or an access other than default SMS or dialer.
     */
    static boolean keepSystemApp(List<String> accesses, List<String> sensitive) {
        if (sensitive != null && !sensitive.isEmpty()) return true;
        if (accesses == null) return false;
        for (String a : accesses) {
            if (!ROLES.contains(a)) return true;
        }
        return false;
    }

    /**
     * The packages of a Settings.Secure list of components, such as
     * {@code a.b/.S:c.d/c.d.T}: the part before each {@code /}, once each,
     * in order; empty for null or an empty list.
     */
    static List<String> componentPackages(String setting) {
        if (setting == null || setting.isEmpty()) return Collections.emptyList();
        Set<String> out = new LinkedHashSet<>();
        for (String part : setting.split(":")) {
            int slash = part.indexOf('/');
            String pkg = (slash < 0 ? part : part.substring(0, slash)).trim();
            if (!pkg.isEmpty()) out.add(pkg);
        }
        return new ArrayList<>(out);
    }

    /**
     * True when an app may draw over the others: its AppOps mode allows it,
     * or is MODE_DEFAULT and the permission is granted (the reading of
     * Settings.canDrawOverlays).
     */
    static boolean overlayAllowed(int mode, boolean permissionGranted) {
        return mode == AppOpsManager.MODE_ALLOWED || (mode == AppOpsManager.MODE_DEFAULT && permissionGranted);
    }

    /** True when the app went unused {@link #DORMANT_MS} or longer, counting from its install at most. */
    static boolean dormant(long lastUsedMs, long firstInstallMs, long nowMs) {
        return nowMs - Math.max(lastUsedMs, firstInstallMs) >= DORMANT_MS;
    }

    /**
     * The risk rule an app meets: {@link #RULE_SIDELOAD_POWERFUL} when it
     * comes from outside a store ({@code sideload} or {@code unknown}) and
     * holds accessibility, notification access, device admin or overlay;
     * null otherwise, so a {@code hidden} source never meets it.
     */
    static String rule(String source, List<String> accesses) {
        if (!"sideload".equals(source) && !"unknown".equals(source)) return null;
        if (accesses == null) return null;
        for (String a : accesses) {
            if (POWERFUL.contains(a)) return RULE_SIDELOAD_POWERFUL;
        }
        return null;
    }

    /**
     * The groups of the granted sensitive permissions, given
     * PackageInfo.requestedPermissions and requestedPermissionsFlags: once
     * each, in the order of {@link #SENSITIVE}. A permission without its
     * flag counts as not granted.
     */
    static List<String> sensitiveGroups(String[] permissions, int[] flags) {
        Set<String> granted = new HashSet<>();
        if (permissions != null && flags != null) {
            for (int i = 0; i < permissions.length && i < flags.length; i++) {
                String group = SENSITIVE.get(permissions[i]);
                if (group != null && (flags[i] & PackageInfo.REQUESTED_PERMISSION_GRANTED) != 0) granted.add(group);
            }
        }
        List<String> out = new ArrayList<>();
        for (String group : SENSITIVE.values()) {
            if (granted.contains(group) && !out.contains(group)) out.add(group);
        }
        return out;
    }
}
