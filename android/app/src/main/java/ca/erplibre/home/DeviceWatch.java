package ca.erplibre.home;

import android.content.ContentResolver;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.security.KeyStore;
import java.security.cert.Certificate;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.List;
import java.util.Set;

/**
 * The phone changes between two checks: reads the security settings
 * ({@link #read}), compares them with the last check's snapshot through
 * {@link DeviceWatchMath}, queues the changes for the app's security log
 * and posts the risky ones as alerts ({@link SecurityAlerts}).
 *
 * <p>Runs from SecurityPlugin (app start and return) and from
 * {@link SecurityWatchJob} (once a day, app closed). Both hold the class
 * lock through {@link #check} and {@link #ack}, so a snapshot and its queue
 * are always read and written together. Everything lives in the
 * SharedPreferences {@code security_watch}: {@code snapshot} (JSON of the
 * last merged snapshot), {@code pending} (JSON of the changes the page
 * has not taken yet) and {@code dropped} (the changes the queue left out).
 * No setting is changed and no permission is asked.
 */
final class DeviceWatch {

    private DeviceWatch() {}

    static final String PREFS = "security_watch";
    static final String KEY_SNAPSHOT = "snapshot";
    static final String KEY_PENDING = "pending";
    static final String KEY_DROPPED = "dropped";

    static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /**
     * The phone's settings now, each field null when Android does not give
     * it: the debugging switches and the screen lock as the device check
     * reads them, the global unknown sources switch below Android 8 and the
     * apps allowed to install apps from Android 8 (with the
     * {@link PackageVisibility} mode they were seen at), the accessibility
     * services, notification listeners and device admins as the app audit
     * reads them, and the user certificates of AndroidCAStore.
     */
    static DeviceWatchMath.Snapshot read(Context ctx) {
        ContentResolver cr = ctx.getContentResolver();
        int sdk = Build.VERSION.SDK_INT;
        DeviceWatchMath.Snapshot s = new DeviceWatchMath.Snapshot();
        s.usbDebugging = DeviceSecurityReader.globalFlag(cr, Settings.Global.ADB_ENABLED);
        s.wirelessDebugging = sdk >= SecurityMath.WIRELESS_DEBUGGING_SDK
            ? DeviceSecurityReader.globalFlag(cr, SecurityMath.ADB_WIFI_ENABLED) : null;
        s.screenLock = DeviceSecurityReader.screenLock(ctx);
        if (sdk >= SecurityMath.PER_APP_INSTALL_SDK) {
            s.visibility = PackageVisibility.mode(ctx);
            s.installers = DeviceSecurityReader.installerPackages(ctx);
        } else {
            s.unknownSourcesGlobal = DeviceSecurityReader.globalUnknownSources(ctx);
        }
        s.accessibility = AppAuditReader.secureComponents(cr, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        s.notificationListeners = AppAuditReader.secureComponents(cr, AppAuditReader.ENABLED_NOTIFICATION_LISTENERS);
        s.deviceAdmins = AppAuditReader.deviceAdmins(ctx);
        readUserCas(s);
        return s;
    }

    /**
     * The count of the user certificates and their digest
     * ({@link DeviceWatchMath#caDigest} over the SHA-256 of each DER);
     * both stay null when the store is unreadable.
     */
    private static void readUserCas(DeviceWatchMath.Snapshot s) {
        try {
            KeyStore ks = KeyStore.getInstance("AndroidCAStore");
            ks.load(null);
            List<String> hexes = new ArrayList<>();
            Enumeration<String> aliases = ks.aliases();
            while (aliases.hasMoreElements()) {
                String alias = aliases.nextElement();
                if (!SecurityMath.userCa(alias)) continue;
                Certificate c = ks.getCertificate(alias);
                hexes.add(c == null ? "" : DeviceWatchMath.sha256Hex(c.getEncoded()));
            }
            s.userCaCount = hexes.size();
            s.userCaDigest = DeviceWatchMath.caDigest(hexes);
        } catch (Exception e) {
            s.userCaCount = null;
            s.userCaDigest = null;
        }
    }

    /**
     * Reads the settings, compares them with the stored snapshot, queues
     * the changes dated {@code now}, stores the merged snapshot and posts
     * the risky changes as alerts. Without a usable stored snapshot the
     * read is stored as the baseline and nothing changes.
     *
     * @return {@code {baseline, pending: [{id, at, kind, packageName, label,
     *     risky}], dropped}}: the whole queue, oldest first, each app named
     *     by its label when the gate shows it
     */
    static synchronized JSObject check(Context ctx, long now) {
        SharedPreferences prefs = prefs(ctx);
        DeviceWatchMath.Snapshot before = DeviceWatchMath.fromJson(prefs.getString(KEY_SNAPSHOT, null));
        DeviceWatchMath.Snapshot read = read(ctx);
        DeviceWatchMath.Snapshot merged = DeviceWatchMath.merge(before, read);
        List<DeviceWatchMath.Change> found = DeviceWatchMath.changes(before, merged, now);
        DeviceWatchMath.Pending queue = DeviceWatchMath.append(
            DeviceWatchMath.changesFromJson(prefs.getString(KEY_PENDING, null)),
            prefs.getInt(KEY_DROPPED, 0), found, DeviceWatchMath.PENDING_MAX);
        prefs.edit()
            .putString(KEY_SNAPSHOT, DeviceWatchMath.toJson(merged))
            .putString(KEY_PENDING, DeviceWatchMath.changesJson(queue.changes))
            .putInt(KEY_DROPPED, queue.dropped)
            .commit();

        List<DeviceWatchMath.Change> risky = new ArrayList<>();
        for (DeviceWatchMath.Change c : found) {
            if (c.risky) risky.add(c);
        }
        SecurityAlerts.post(ctx, risky);

        JSObject ret = new JSObject();
        ret.put("baseline", before == null);
        JSArray pending = new JSArray();
        for (DeviceWatchMath.Change c : queue.changes) {
            JSObject o = new JSObject();
            o.put("id", c.id);
            o.put("at", c.at);
            o.put("kind", c.kind);
            DeviceStatsPlugin.putOrNull(o, "packageName", c.packageName);
            DeviceStatsPlugin.putOrNull(o, "label", c.packageName == null ? null : label(ctx, c.packageName));
            o.put("risky", c.risky);
            pending.put(o);
        }
        ret.put("pending", pending);
        ret.put("dropped", queue.dropped);
        return ret;
    }

    /** The label the gate gives {@code pkg}; null when hidden, uninstalled or unreadable. */
    static String label(Context ctx, String pkg) {
        try {
            return PackageVisibility.label(ctx, pkg);
        } catch (RuntimeException e) {
            return null;
        }
    }

    /**
     * Removes from the queue the changes the page wrote in the log, and
     * {@code dropped} from the count of those it left out (never below 0).
     */
    static synchronized void ack(Context ctx, Set<String> ids, int dropped) {
        SharedPreferences prefs = prefs(ctx);
        List<DeviceWatchMath.Change> kept = new ArrayList<>();
        for (DeviceWatchMath.Change c : DeviceWatchMath.changesFromJson(prefs.getString(KEY_PENDING, null))) {
            if (!ids.contains(c.id)) kept.add(c);
        }
        prefs.edit()
            .putString(KEY_PENDING, DeviceWatchMath.changesJson(kept))
            .putInt(KEY_DROPPED, Math.max(0, prefs.getInt(KEY_DROPPED, 0) - dropped))
            .commit();
    }
}
