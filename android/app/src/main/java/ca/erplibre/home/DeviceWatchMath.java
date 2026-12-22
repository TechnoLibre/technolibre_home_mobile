package ca.erplibre.home;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;

/**
 * Pure rules of the phone changes between two checks ({@link DeviceWatch}),
 * run without Android: a {@link Snapshot} of the security settings, the
 * changes from one snapshot to the next, the queue of changes the page has
 * not taken yet, and their JSON.
 *
 * <p>A snapshot holds no identifying data: booleans, the package names of
 * the apps with a powerful access, the number of user certificates and a
 * digest of them. A null field is one the read could not get; a missing,
 * unparsable or older-version snapshot reads as null, and a null
 * {@code before} yields no change at all, so the first check is a silent
 * baseline.
 */
final class DeviceWatchMath {

    private DeviceWatchMath() {}

    /** The version a stored snapshot must carry; any other is read as none. */
    static final int VERSION = 1;

    /** The most changes the queue keeps; the oldest beyond it are counted in {@code dropped}. */
    static final int PENDING_MAX = 100;

    /** The changes that raise an alert and are logged « À corriger »; their counterparts are logged info. */
    static final Set<String> RISKY = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
        "usb_debugging_on", "wireless_debugging_on", "screen_lock_removed", "unknown_sources_on",
        "installer_added", "accessibility_added", "notification_listener_added", "device_admin_added",
        "user_ca_added", "user_ca_changed")));

    /**
     * The security settings at one check. {@code unknownSourcesGlobal} is
     * the global switch below Android 8; {@code installers} the apps
     * allowed to install apps from Android 8, as far as {@code visibility}
     * (a {@link PackageVisibility} mode) lets them be seen. A null list is
     * an unread one.
     */
    static final class Snapshot {
        Boolean usbDebugging;
        Boolean wirelessDebugging;
        Boolean screenLock;
        Boolean unknownSourcesGlobal;
        String visibility;
        List<String> installers;
        List<String> accessibility;
        List<String> notificationListeners;
        List<String> deviceAdmins;
        Integer userCaCount;
        String userCaDigest;
    }

    /** One change, found at {@code at} (epoch ms); {@code packageName} is null for a change of the phone itself. */
    static final class Change {
        final String id;
        final long at;
        final String kind;
        final String packageName;
        final boolean risky;

        Change(long at, String kind, String packageName, boolean risky) {
            this.at = at;
            this.kind = kind;
            this.packageName = packageName;
            this.risky = risky;
            this.id = at + ":" + kind + ":" + (packageName == null ? "" : packageName);
        }
    }

    /** The queue after {@link #append}: the changes kept, oldest first, and how many were dropped in all. */
    static final class Pending {
        final List<Change> changes;
        final int dropped;

        Pending(List<Change> changes, int dropped) {
            this.changes = changes;
            this.dropped = dropped;
        }
    }

    /**
     * {@code read} where each null field takes {@code before}'s value, so an
     * unreadable field never reads as a change. The installers and the
     * visibility they were read at go together: an unread list keeps both
     * of {@code before}. A null {@code before} gives {@code read} itself.
     */
    static Snapshot merge(Snapshot before, Snapshot read) {
        if (before == null) return read;
        Snapshot s = new Snapshot();
        s.usbDebugging = or(read.usbDebugging, before.usbDebugging);
        s.wirelessDebugging = or(read.wirelessDebugging, before.wirelessDebugging);
        s.screenLock = or(read.screenLock, before.screenLock);
        s.unknownSourcesGlobal = or(read.unknownSourcesGlobal, before.unknownSourcesGlobal);
        if (read.installers != null) {
            s.installers = read.installers;
            s.visibility = read.visibility;
        } else {
            s.installers = before.installers;
            s.visibility = before.visibility;
        }
        s.accessibility = or(read.accessibility, before.accessibility);
        s.notificationListeners = or(read.notificationListeners, before.notificationListeners);
        s.deviceAdmins = or(read.deviceAdmins, before.deviceAdmins);
        if (read.userCaCount != null) {
            s.userCaCount = read.userCaCount;
            s.userCaDigest = read.userCaDigest;
        } else {
            s.userCaCount = before.userCaCount;
            s.userCaDigest = before.userCaDigest;
        }
        return s;
    }

    private static <T> T or(T value, T fallback) {
        return value != null ? value : fallback;
    }

    /**
     * The changes from {@code before} to {@code after}, all dated
     * {@code at}, in a fixed order: the switches (USB debugging, wireless
     * debugging, screen lock, global unknown sources), then the app lists
     * (installers, accessibility, notification listeners, device admins),
     * packages ascending within each, then the user certificates. A field
     * null on either side changes nothing; the installers are compared only
     * when both were read at the same visibility. Empty when {@code before}
     * is null.
     */
    static List<Change> changes(Snapshot before, Snapshot after, long at) {
        List<Change> out = new ArrayList<>();
        if (before == null || after == null) return out;
        flag(out, before.usbDebugging, after.usbDebugging, at, "usb_debugging_on", "usb_debugging_off");
        flag(out, before.wirelessDebugging, after.wirelessDebugging, at,
            "wireless_debugging_on", "wireless_debugging_off");
        flag(out, before.screenLock, after.screenLock, at, "screen_lock_set", "screen_lock_removed");
        flag(out, before.unknownSourcesGlobal, after.unknownSourcesGlobal, at,
            "unknown_sources_on", "unknown_sources_off");
        if (before.visibility != null && before.visibility.equals(after.visibility)) {
            list(out, before.installers, after.installers, at, "installer_added", "installer_removed");
        }
        list(out, before.accessibility, after.accessibility, at, "accessibility_added", "accessibility_removed");
        list(out, before.notificationListeners, after.notificationListeners, at,
            "notification_listener_added", "notification_listener_removed");
        list(out, before.deviceAdmins, after.deviceAdmins, at, "device_admin_added", "device_admin_removed");
        if (before.userCaCount != null && after.userCaCount != null) {
            int b = before.userCaCount;
            int a = after.userCaCount;
            if (a > b) {
                out.add(change(at, "user_ca_added", null));
            } else if (a < b) {
                out.add(change(at, "user_ca_removed", null));
            } else if (before.userCaDigest != null && after.userCaDigest != null
                    && !before.userCaDigest.equals(after.userCaDigest)) {
                out.add(change(at, "user_ca_changed", null));
            }
        }
        return out;
    }

    private static Change change(long at, String kind, String pkg) {
        return new Change(at, kind, pkg, RISKY.contains(kind));
    }

    /** {@code whenTrue} when the switch turns on, {@code whenFalse} when it turns off. */
    private static void flag(List<Change> out, Boolean before, Boolean after, long at, String whenTrue, String whenFalse) {
        if (before == null || after == null || before.equals(after)) return;
        out.add(change(at, after ? whenTrue : whenFalse, null));
    }

    /** One {@code added} per package only in {@code after}, then one {@code removed} per package only in {@code before}. */
    private static void list(List<Change> out, List<String> before, List<String> after, long at,
                             String added, String removed) {
        if (before == null || after == null) return;
        Set<String> b = new TreeSet<>(before);
        Set<String> a = new TreeSet<>(after);
        for (String pkg : a) {
            if (!b.contains(pkg)) out.add(change(at, added, pkg));
        }
        for (String pkg : b) {
            if (!a.contains(pkg)) out.add(change(at, removed, pkg));
        }
    }

    /**
     * {@code add} after {@code pending}, keeping the newest {@code max}; the
     * changes left out are added to {@code dropped}.
     */
    static Pending append(List<Change> pending, int dropped, List<Change> add, int max) {
        List<Change> all = new ArrayList<>(pending);
        all.addAll(add);
        int over = Math.max(0, all.size() - max);
        return new Pending(new ArrayList<>(all.subList(over, all.size())), dropped + over);
    }

    /** The SHA-256 of {@code data}, lowercase hex. */
    static String sha256Hex(byte[] data) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-256").digest(data);
            StringBuilder sb = new StringBuilder(d.length * 2);
            for (byte x : d) sb.append(Character.forDigit((x >> 4) & 0xf, 16)).append(Character.forDigit(x & 0xf, 16));
            return sb.toString();
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /**
     * The digest of the user certificates: the SHA-256 hex of their own
     * SHA-256 hex, sorted and joined by newlines, so the order Android
     * lists them in does not count.
     */
    static String caDigest(List<String> certHexes) {
        List<String> sorted = new ArrayList<>(certHexes);
        Collections.sort(sorted);
        return sha256Hex(String.join("\n", sorted).getBytes(StandardCharsets.UTF_8));
    }

    // ── JSON ──────────────────────────────────────────────────────────────────

    static String toJson(Snapshot s) {
        try {
            JSONObject o = new JSONObject();
            o.put("version", VERSION);
            o.put("usbDebugging", nullable(s.usbDebugging));
            o.put("wirelessDebugging", nullable(s.wirelessDebugging));
            o.put("screenLock", nullable(s.screenLock));
            o.put("unknownSourcesGlobal", nullable(s.unknownSourcesGlobal));
            o.put("visibility", nullable(s.visibility));
            o.put("installers", array(s.installers));
            o.put("accessibility", array(s.accessibility));
            o.put("notificationListeners", array(s.notificationListeners));
            o.put("deviceAdmins", array(s.deviceAdmins));
            o.put("userCaCount", nullable(s.userCaCount));
            o.put("userCaDigest", nullable(s.userCaDigest));
            return o.toString();
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    /** The snapshot {@code json} holds; null for null, unparsable JSON or another version. */
    static Snapshot fromJson(String json) {
        if (json == null) return null;
        try {
            JSONObject o = new JSONObject(json);
            if (o.optInt("version", -1) != VERSION) return null;
            Snapshot s = new Snapshot();
            s.usbDebugging = bool(o, "usbDebugging");
            s.wirelessDebugging = bool(o, "wirelessDebugging");
            s.screenLock = bool(o, "screenLock");
            s.unknownSourcesGlobal = bool(o, "unknownSourcesGlobal");
            s.visibility = string(o, "visibility");
            s.installers = strings(o, "installers");
            s.accessibility = strings(o, "accessibility");
            s.notificationListeners = strings(o, "notificationListeners");
            s.deviceAdmins = strings(o, "deviceAdmins");
            s.userCaCount = o.isNull("userCaCount") ? null : o.getInt("userCaCount");
            s.userCaDigest = string(o, "userCaDigest");
            return s;
        } catch (JSONException e) {
            return null;
        }
    }

    static String changesJson(List<Change> changes) {
        try {
            JSONArray a = new JSONArray();
            for (Change c : changes) {
                JSONObject o = new JSONObject();
                o.put("at", c.at);
                o.put("kind", c.kind);
                o.put("packageName", nullable(c.packageName));
                o.put("risky", c.risky);
                a.put(o);
            }
            return a.toString();
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    /** The changes {@code json} holds; empty for null or unparsable JSON, an unreadable item skipped. */
    static List<Change> changesFromJson(String json) {
        List<Change> out = new ArrayList<>();
        if (json == null) return out;
        try {
            JSONArray a = new JSONArray(json);
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.optJSONObject(i);
                if (o == null || !o.has("at") || string(o, "kind") == null) continue;
                out.add(new Change(o.getLong("at"), o.getString("kind"), string(o, "packageName"),
                    o.optBoolean("risky", false)));
            }
        } catch (JSONException e) {
            return new ArrayList<>();
        }
        return out;
    }

    private static Object nullable(Object v) {
        return v == null ? JSONObject.NULL : v;
    }

    private static Object array(List<String> list) {
        if (list == null) return JSONObject.NULL;
        JSONArray a = new JSONArray();
        for (String s : list) a.put(s);
        return a;
    }

    private static Boolean bool(JSONObject o, String key) throws JSONException {
        return o.isNull(key) ? null : o.getBoolean(key);
    }

    private static String string(JSONObject o, String key) {
        return o.isNull(key) ? null : o.optString(key, null);
    }

    private static List<String> strings(JSONObject o, String key) throws JSONException {
        if (o.isNull(key)) return null;
        JSONArray a = o.getJSONArray(key);
        List<String> out = new ArrayList<>(a.length());
        for (int i = 0; i < a.length(); i++) out.add(a.getString(i));
        return out;
    }
}
