package ca.erplibre.home;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/** The pure rules of the app audit, run without Android. */
public class AppAuditMathTest {

    private static final long DAY = 24L * 60 * 60 * 1000;

    // AppOpsManager.MODE_ALLOWED, MODE_IGNORED and MODE_DEFAULT
    private static final int MODE_ALLOWED = 0;
    private static final int MODE_IGNORED = 1;
    private static final int MODE_DEFAULT = 3;

    // PackageInfo.REQUESTED_PERMISSION_GRANTED
    private static final int GRANTED = 2;

    @Test
    public void install_source_classes() {
        assertEquals("store", AppAuditMath.installSource(true, "com.android.vending", null, false));
        assertEquals("sideload",
            AppAuditMath.installSource(true, "com.google.android.packageinstaller", "org.example.files", false));
        assertEquals("sideload", AppAuditMath.installSource(true, "org.example.other", "org.example.files", false));
        assertEquals("store", AppAuditMath.installSource(true, "org.fdroid.fdroid", "org.fdroid.fdroid", false));
        assertEquals("system", AppAuditMath.installSource(true, null, null, true));
        assertEquals("unknown", AppAuditMath.installSource(true, null, null, false));
        assertEquals("unknown", AppAuditMath.installSource(true, "org.example.other", null, false));
    }

    @Test
    public void updated_system_app_stays_system_unless_a_store_updated_it() {
        // An update of a system app keeps the image's signer, whoever installed it
        assertEquals("system", AppAuditMath.installSource(true, "com.google.android.packageinstaller", null, true));
        assertEquals("system", AppAuditMath.installSource(true, "org.example.updater", "org.example.files", true));
        assertEquals("store", AppAuditMath.installSource(true, "com.android.vending", null, true));
    }

    @Test
    public void component_packages_from_the_setting() {
        assertEquals(Arrays.asList("a.b", "c.d"), AppAuditMath.componentPackages("a.b/.S:c.d/c.d.T:a.b/.U"));
        assertEquals(Collections.singletonList("a.b"), AppAuditMath.componentPackages("a.b"));
        assertEquals(Collections.emptyList(), AppAuditMath.componentPackages(null));
        assertEquals(Collections.emptyList(), AppAuditMath.componentPackages(""));
        assertEquals(Collections.emptyList(), AppAuditMath.componentPackages("::"));
    }

    @Test
    public void overlay_follows_the_mode_then_the_permission() {
        assertTrue(AppAuditMath.overlayAllowed(MODE_ALLOWED, false));
        assertTrue(AppAuditMath.overlayAllowed(MODE_DEFAULT, true));
        assertFalse(AppAuditMath.overlayAllowed(MODE_DEFAULT, false));
        assertFalse(AppAuditMath.overlayAllowed(MODE_IGNORED, true));
    }

    @Test
    public void dormant_after_90_days_counting_install() {
        long now = 100 * DAY;
        assertTrue(AppAuditMath.dormant(9 * DAY, 0, now));
        assertTrue(AppAuditMath.dormant(10 * DAY, 0, now));
        assertFalse(AppAuditMath.dormant(11 * DAY, 0, now));
        assertFalse(AppAuditMath.dormant(0, 50 * DAY, now));
    }

    @Test
    public void last_used_is_zero_without_an_entry() {
        assertEquals(0, AppAuditMath.lastUsed(new long[0]));
        assertEquals(0, AppAuditMath.lastUsed(null));
        // Buckets that start before the window count like the others
        assertEquals(5 * DAY, AppAuditMath.lastUsed(new long[] {5 * DAY, 2 * DAY}));
        assertEquals(95 * DAY, AppAuditMath.lastUsed(new long[] {95 * DAY, 80 * DAY}));
        // Never seen in the window, installed 100 days ago: dormant
        assertTrue(AppAuditMath.dormant(AppAuditMath.lastUsed(new long[0]), 0, 100 * DAY));
    }

    @Test
    public void hidden_source_never_fixes() {
        assertEquals("hidden", AppAuditMath.installSource(false, null, null, false));
        assertEquals("hidden", AppAuditMath.installSource(false, "com.google.android.packageinstaller", "x.y", false));
        assertNull(AppAuditMath.rule("hidden", Arrays.asList("accessibility", "overlay")));
    }

    @Test
    public void system_app_kept_with_a_sensitive_permission_or_a_powerful_access() {
        List<String> none = Collections.emptyList();
        assertFalse(AppAuditMath.keepSystemApp(Arrays.asList("default_sms", "default_dialer"), none));
        assertTrue(AppAuditMath.keepSystemApp(Collections.singletonList("accessibility"), none));
        assertTrue(AppAuditMath.keepSystemApp(Arrays.asList("default_sms", "vpn"), none));
        assertTrue(AppAuditMath.keepSystemApp(none, Collections.singletonList("camera")));
        assertTrue(AppAuditMath.keepSystemApp(Collections.singletonList("default_sms"), Collections.singletonList("sms")));
        assertFalse(AppAuditMath.keepSystemApp(none, none));
    }

    @Test
    public void rule_needs_an_untrusted_source_and_a_powerful_access() {
        assertEquals("sideload_powerful", AppAuditMath.rule("sideload", Collections.singletonList("accessibility")));
        assertEquals("sideload_powerful", AppAuditMath.rule("unknown", Collections.singletonList("overlay")));
        assertEquals("sideload_powerful", AppAuditMath.rule("sideload", Arrays.asList("vpn", "notifications")));
        assertEquals("sideload_powerful", AppAuditMath.rule("unknown", Collections.singletonList("device_admin")));
        assertNull(AppAuditMath.rule("store", Collections.singletonList("accessibility")));
        assertNull(AppAuditMath.rule("system", Collections.singletonList("accessibility")));
        assertNull(AppAuditMath.rule("sideload", Collections.singletonList("vpn")));
        assertNull(AppAuditMath.rule("sideload", Collections.emptyList()));
    }

    @Test
    public void sensitive_groups_of_the_granted_permissions_in_catalogue_order() {
        String[] perms = {
            "android.permission.CAMERA", "android.permission.RECORD_AUDIO", "android.permission.INTERNET",
            "android.permission.ACCESS_FINE_LOCATION", "android.permission.ACCESS_COARSE_LOCATION",
            "android.permission.READ_SMS",
        };
        int[] flags = {GRANTED, GRANTED | 1, GRANTED, GRANTED, GRANTED, 1};
        assertEquals(Arrays.asList("microphone", "camera", "location"), AppAuditMath.sensitiveGroups(perms, flags));
        assertEquals(Collections.emptyList(), AppAuditMath.sensitiveGroups(null, null));
        assertEquals(Collections.emptyList(), AppAuditMath.sensitiveGroups(perms, null));
        // Flags shorter than the permissions: the permissions without a flag are not granted
        assertEquals(Collections.singletonList("camera"), AppAuditMath.sensitiveGroups(perms, new int[] {GRANTED}));
    }

    @Test
    public void sensitive_catalogue() {
        assertEquals("microphone", AppAuditMath.SENSITIVE.get("android.permission.RECORD_AUDIO"));
        assertEquals("location", AppAuditMath.SENSITIVE.get("android.permission.ACCESS_BACKGROUND_LOCATION"));
        assertEquals("storage", AppAuditMath.SENSITIVE.get("android.permission.MANAGE_EXTERNAL_STORAGE"));
        assertEquals("body", AppAuditMath.SENSITIVE.get("android.permission.ACTIVITY_RECOGNITION"));
        assertEquals("call_log", AppAuditMath.SENSITIVE.get("android.permission.WRITE_CALL_LOG"));
        assertEquals("calendar", AppAuditMath.SENSITIVE.get("android.permission.READ_CALENDAR"));
        assertEquals(23, AppAuditMath.SENSITIVE.size());
        assertNull(AppAuditMath.SENSITIVE.get("android.permission.INTERNET"));
        assertTrue(AppAuditMath.KNOWN_STORES.contains("dev.imranr.obtainium"));
        assertEquals(8, AppAuditMath.KNOWN_STORES.size());
    }

    @Test
    public void dormant_threshold_is_90_days() {
        assertEquals(7_776_000_000L, AppAuditMath.DORMANT_MS);
    }
}
