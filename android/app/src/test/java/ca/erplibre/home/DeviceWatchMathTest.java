package ca.erplibre.home;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/**
 * The pure diff of the phone's security settings between two checks:
 * a silent baseline, null reads that change nothing, installers compared
 * at the same visibility only, and the queue of changes kept for the page.
 */
public class DeviceWatchMathTest {

    private static DeviceWatchMath.Snapshot snap() {
        return new DeviceWatchMath.Snapshot();
    }

    /** A snapshot with every field read, nothing risky on. */
    private static DeviceWatchMath.Snapshot calm() {
        DeviceWatchMath.Snapshot s = snap();
        s.usbDebugging = false;
        s.wirelessDebugging = false;
        s.screenLock = true;
        s.unknownSourcesGlobal = false;
        s.visibility = "full";
        s.installers = new ArrayList<>();
        s.accessibility = new ArrayList<>();
        s.notificationListeners = new ArrayList<>();
        s.deviceAdmins = new ArrayList<>();
        s.userCaCount = 0;
        s.userCaDigest = DeviceWatchMath.caDigest(Collections.emptyList());
        return s;
    }

    private static String kinds(List<DeviceWatchMath.Change> changes) {
        StringBuilder sb = new StringBuilder();
        for (DeviceWatchMath.Change c : changes) {
            if (sb.length() > 0) sb.append(',');
            sb.append(c.kind);
            if (c.packageName != null) sb.append('=').append(c.packageName);
            sb.append(c.risky ? "!" : "");
        }
        return sb.toString();
    }

    @Test
    public void first_snapshot_is_a_baseline() {
        DeviceWatchMath.Snapshot s = calm();
        s.usbDebugging = true;
        s.accessibility = Collections.singletonList("com.example.reader");
        assertTrue(DeviceWatchMath.changes(null, s, 1).isEmpty());
    }

    @Test
    public void bad_or_older_snapshot_is_a_baseline() {
        assertNull(DeviceWatchMath.fromJson("{"));
        assertNull(DeviceWatchMath.fromJson(null));
        assertNull(DeviceWatchMath.fromJson("{\"version\":0,\"usbDebugging\":true}"));
        assertNull(DeviceWatchMath.fromJson("[]"));
        DeviceWatchMath.Snapshot back = DeviceWatchMath.fromJson(DeviceWatchMath.toJson(calm()));
        assertNotNull(back);
        assertTrue(DeviceWatchMath.changes(calm(), back, 1).isEmpty());
    }

    @Test
    public void json_keeps_every_field_and_the_unread_ones() {
        DeviceWatchMath.Snapshot s = calm();
        s.wirelessDebugging = null;
        s.accessibility = null;
        s.installers = Arrays.asList("com.example.store", "com.example.files");
        s.userCaCount = 2;
        s.userCaDigest = "ab12";
        DeviceWatchMath.Snapshot back = DeviceWatchMath.fromJson(DeviceWatchMath.toJson(s));
        assertNotNull(back);
        assertNull(back.wirelessDebugging);
        assertNull(back.accessibility);
        assertEquals(Arrays.asList("com.example.store", "com.example.files"), back.installers);
        assertEquals(Boolean.TRUE, back.screenLock);
        assertEquals(Integer.valueOf(2), back.userCaCount);
        assertEquals("ab12", back.userCaDigest);
        assertEquals("full", back.visibility);
    }

    @Test
    public void null_read_keeps_the_last_value() {
        DeviceWatchMath.Snapshot before = calm();
        DeviceWatchMath.Snapshot read = snap();
        read.screenLock = null;
        DeviceWatchMath.Snapshot merged = DeviceWatchMath.merge(before, read);
        assertEquals(Boolean.TRUE, merged.screenLock);
        assertEquals(Boolean.FALSE, merged.usbDebugging);
        assertEquals(Collections.emptyList(), merged.accessibility);
        assertTrue(DeviceWatchMath.changes(before, merged, 5).isEmpty());

        DeviceWatchMath.Snapshot off = snap();
        off.screenLock = false;
        List<DeviceWatchMath.Change> changes = DeviceWatchMath.changes(merged, DeviceWatchMath.merge(merged, off), 6);
        assertEquals("screen_lock_removed!", kinds(changes));
        assertSame(off, DeviceWatchMath.merge(null, off));
    }

    @Test
    public void unread_installers_keep_the_visibility_they_were_read_at() {
        DeviceWatchMath.Snapshot before = calm();
        before.installers = Collections.singletonList("com.example.store");
        DeviceWatchMath.Snapshot read = snap();
        read.visibility = "option_off";
        DeviceWatchMath.Snapshot merged = DeviceWatchMath.merge(before, read);
        assertEquals("full", merged.visibility);
        assertEquals(Collections.singletonList("com.example.store"), merged.installers);
    }

    @Test
    public void installers_compared_at_the_same_visibility_only() {
        DeviceWatchMath.Snapshot before = calm();
        before.installers = Collections.singletonList("com.example.a");
        DeviceWatchMath.Snapshot after = calm();
        after.visibility = "option_off";
        after.installers = Collections.emptyList();
        assertEquals("", kinds(DeviceWatchMath.changes(before, after, 2)));
        assertEquals("", kinds(DeviceWatchMath.changes(after, before, 2)));

        DeviceWatchMath.Snapshot both = calm();
        both.installers = Arrays.asList("com.example.b", "com.example.a");
        assertEquals("installer_added=com.example.b!", kinds(DeviceWatchMath.changes(before, both, 3)));
        assertEquals("installer_removed=com.example.b", kinds(DeviceWatchMath.changes(both, before, 4)));
    }

    @Test
    public void each_risky_kind_and_its_counterpart() {
        DeviceWatchMath.Snapshot off = calm();

        DeviceWatchMath.Snapshot usb = calm();
        usb.usbDebugging = true;
        assertEquals("usb_debugging_on!", kinds(DeviceWatchMath.changes(off, usb, 1)));
        assertEquals("usb_debugging_off", kinds(DeviceWatchMath.changes(usb, off, 1)));

        DeviceWatchMath.Snapshot wireless = calm();
        wireless.wirelessDebugging = true;
        assertEquals("wireless_debugging_on!", kinds(DeviceWatchMath.changes(off, wireless, 1)));
        assertEquals("wireless_debugging_off", kinds(DeviceWatchMath.changes(wireless, off, 1)));

        DeviceWatchMath.Snapshot unlocked = calm();
        unlocked.screenLock = false;
        assertEquals("screen_lock_removed!", kinds(DeviceWatchMath.changes(off, unlocked, 1)));
        assertEquals("screen_lock_set", kinds(DeviceWatchMath.changes(unlocked, off, 1)));

        DeviceWatchMath.Snapshot sources = calm();
        sources.unknownSourcesGlobal = true;
        assertEquals("unknown_sources_on!", kinds(DeviceWatchMath.changes(off, sources, 1)));
        assertEquals("unknown_sources_off", kinds(DeviceWatchMath.changes(sources, off, 1)));

        DeviceWatchMath.Snapshot a11y = calm();
        a11y.accessibility = Collections.singletonList("com.example.reader");
        assertEquals("accessibility_added=com.example.reader!", kinds(DeviceWatchMath.changes(off, a11y, 1)));
        assertEquals("accessibility_removed=com.example.reader", kinds(DeviceWatchMath.changes(a11y, off, 1)));

        DeviceWatchMath.Snapshot listener = calm();
        listener.notificationListeners = Collections.singletonList("com.example.watch");
        assertEquals("notification_listener_added=com.example.watch!",
            kinds(DeviceWatchMath.changes(off, listener, 1)));
        assertEquals("notification_listener_removed=com.example.watch",
            kinds(DeviceWatchMath.changes(listener, off, 1)));

        DeviceWatchMath.Snapshot admin = calm();
        admin.deviceAdmins = Collections.singletonList("com.example.mdm");
        assertEquals("device_admin_added=com.example.mdm!", kinds(DeviceWatchMath.changes(off, admin, 1)));
        assertEquals("device_admin_removed=com.example.mdm", kinds(DeviceWatchMath.changes(admin, off, 1)));
    }

    @Test
    public void several_changes_come_in_a_fixed_order_packages_ascending() {
        DeviceWatchMath.Snapshot before = calm();
        DeviceWatchMath.Snapshot after = calm();
        after.usbDebugging = true;
        after.screenLock = false;
        after.accessibility = Arrays.asList("com.example.zeta", "com.example.alpha");
        assertEquals("usb_debugging_on!,screen_lock_removed!,accessibility_added=com.example.alpha!,"
            + "accessibility_added=com.example.zeta!", kinds(DeviceWatchMath.changes(before, after, 9)));
    }

    @Test
    public void user_cas_by_count_and_digest() {
        DeviceWatchMath.Snapshot one = calm();
        one.userCaCount = 1;
        one.userCaDigest = "d1";
        DeviceWatchMath.Snapshot two = calm();
        two.userCaCount = 2;
        two.userCaDigest = "d2";
        DeviceWatchMath.Snapshot twoOther = calm();
        twoOther.userCaCount = 2;
        twoOther.userCaDigest = "d3";
        assertEquals("user_ca_added!", kinds(DeviceWatchMath.changes(one, two, 1)));
        assertEquals("user_ca_changed!", kinds(DeviceWatchMath.changes(two, twoOther, 1)));
        assertEquals("user_ca_removed", kinds(DeviceWatchMath.changes(two, one, 1)));
        assertEquals("", kinds(DeviceWatchMath.changes(two, two, 1)));
    }

    @Test
    public void ca_digest_ignores_the_order_of_the_certificates() {
        String ab = DeviceWatchMath.caDigest(Arrays.asList("aa", "bb"));
        assertEquals(ab, DeviceWatchMath.caDigest(Arrays.asList("bb", "aa")));
        assertFalse(ab.equals(DeviceWatchMath.caDigest(Arrays.asList("aa", "cc"))));
        assertTrue(ab.matches("[0-9a-f]{64}"));
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            DeviceWatchMath.sha256Hex("abc".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
    }

    private static List<DeviceWatchMath.Change> changesAt(int from, int count) {
        List<DeviceWatchMath.Change> out = new ArrayList<>();
        for (int i = from; i < from + count; i++) {
            out.add(new DeviceWatchMath.Change(i, "usb_debugging_on", null, true));
        }
        return out;
    }

    @Test
    public void pending_keeps_the_newest_and_counts_the_rest() {
        DeviceWatchMath.Pending p = DeviceWatchMath.append(changesAt(0, 99), 0, changesAt(99, 3), 100);
        assertEquals(100, p.changes.size());
        assertEquals(2, p.dropped);
        assertEquals(2L, p.changes.get(0).at);
        assertEquals(101L, p.changes.get(99).at);

        DeviceWatchMath.Pending more = DeviceWatchMath.append(p.changes, p.dropped, changesAt(200, 1), 100);
        assertEquals(3, more.dropped);
        assertEquals(100, DeviceWatchMath.PENDING_MAX);
    }

    @Test
    public void pending_survives_json_and_bad_json_reads_empty() {
        List<DeviceWatchMath.Change> list = new ArrayList<>();
        list.add(new DeviceWatchMath.Change(7, "accessibility_added", "com.example.reader", true));
        list.add(new DeviceWatchMath.Change(8, "usb_debugging_off", null, false));
        List<DeviceWatchMath.Change> back = DeviceWatchMath.changesFromJson(DeviceWatchMath.changesJson(list));
        assertEquals(2, back.size());
        assertEquals("7:accessibility_added:com.example.reader", back.get(0).id);
        assertEquals("com.example.reader", back.get(0).packageName);
        assertTrue(back.get(0).risky);
        assertNull(back.get(1).packageName);
        assertFalse(back.get(1).risky);
        assertTrue(DeviceWatchMath.changesFromJson("{").isEmpty());
        assertTrue(DeviceWatchMath.changesFromJson(null).isEmpty());
    }

    @Test
    public void change_id_names_time_kind_and_package() {
        assertEquals("1700000000000:installer_added:com.example.store",
            new DeviceWatchMath.Change(1700000000000L, "installer_added", "com.example.store", true).id);
        assertEquals("5:usb_debugging_on:", new DeviceWatchMath.Change(5, "usb_debugging_on", null, true).id);
    }

    @Test
    public void the_risky_kinds_are_the_ten_alerted() {
        assertEquals(new java.util.HashSet<>(Arrays.asList("usb_debugging_on", "wireless_debugging_on",
            "screen_lock_removed", "unknown_sources_on", "installer_added", "accessibility_added",
            "notification_listener_added", "device_admin_added", "user_ca_added", "user_ca_changed")),
            DeviceWatchMath.RISKY);
    }
}
