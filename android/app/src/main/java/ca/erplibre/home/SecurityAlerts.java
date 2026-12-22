package ca.erplibre.home;

import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import androidx.core.app.NotificationCompat;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import ca.erplibre.home.chatpush.ChatPushOpen;

/**
 * The « Alertes de sécurité » notifications: one per risky phone change
 * ({@link DeviceWatch}), grouped under a summary, on the channel
 * {@link #CHANNEL_ID}, which the user can turn off in Android's settings.
 *
 * <p>The texts come from the app in its language ({@link #storeTexts},
 * kept in the SharedPreferences {@code security_watch} under
 * {@code texts}); without them, from strings.xml. A tap opens the
 * security log through {@link ChatPushOpen}: an alert on its own change,
 * the summary on the log. Alert ids cycle through {@link #ALERT_SLOTS}
 * ids from {@link #ALERT_ID_BASE}, the counter kept under
 * {@code alert_seq}, so a new alert replaces the oldest one past 64. The
 * scan service keeps its own id (9401). Nothing is posted while the app's
 * notifications are off; a failure to post is logged by its class only.
 */
final class SecurityAlerts {

    private SecurityAlerts() {}

    private static final String TAG = "SecurityAlerts";

    static final String CHANNEL_ID = "security_alerts";
    static final String GROUP = "ca.erplibre.home.SECURITY_ALERTS";
    static final int SUMMARY_ID = 9410;
    static final int ALERT_ID_BASE = 9411;
    static final int ALERT_SLOTS = 64;

    static final String KEY_TEXTS = "texts";
    static final String KEY_SEQ = "alert_seq";

    /** The strings.xml text of each risky kind, the fallback of {@link #title}. */
    private static final Map<String, Integer> FALLBACKS = new HashMap<>();

    static {
        FALLBACKS.put("usb_debugging_on", R.string.security_alert_usb_debugging_on);
        FALLBACKS.put("wireless_debugging_on", R.string.security_alert_wireless_debugging_on);
        FALLBACKS.put("screen_lock_removed", R.string.security_alert_screen_lock_removed);
        FALLBACKS.put("unknown_sources_on", R.string.security_alert_unknown_sources_on);
        FALLBACKS.put("installer_added", R.string.security_alert_installer_added);
        FALLBACKS.put("accessibility_added", R.string.security_alert_accessibility_added);
        FALLBACKS.put("notification_listener_added", R.string.security_alert_notification_listener_added);
        FALLBACKS.put("device_admin_added", R.string.security_alert_device_admin_added);
        FALLBACKS.put("user_ca_added", R.string.security_alert_user_ca_added);
        FALLBACKS.put("user_ca_changed", R.string.security_alert_user_ca_changed);
    }

    /** The notification id of the {@code seq}-th alert: ALERT_ID_BASE + seq modulo ALERT_SLOTS. */
    static int alertId(int seq) {
        return ALERT_ID_BASE + Math.floorMod(seq, ALERT_SLOTS);
    }

    /**
     * The title of the alert of {@code kind}: {@code texts.titles[kind]},
     * else {@code fallback}, else the kind itself, with {@code {app}}
     * replaced by {@code app} (« ? » when null).
     */
    static String title(JSONObject texts, String kind, String app, String fallback) {
        String text = null;
        JSONObject titles = texts == null ? null : texts.optJSONObject("titles");
        if (titles != null) text = titles.optString(kind, "");
        if (text == null || text.isEmpty()) text = fallback;
        if (text == null || text.isEmpty()) text = kind;
        return text.replace("{app}", app == null ? "?" : app);
    }

    /** The texts the app stored; null when none or unparsable. */
    static JSONObject texts(Context c) {
        String raw = DeviceWatch.prefs(c).getString(KEY_TEXTS, null);
        if (raw == null) return null;
        try {
            return new JSONObject(raw);
        } catch (JSONException e) {
            return null;
        }
    }

    /** Stores the texts of the app's language, then creates or renames the channel with them. */
    static void storeTexts(Context c, JSONObject texts) {
        DeviceWatch.prefs(c).edit().putString(KEY_TEXTS, texts.toString()).apply();
        ensureChannel(c, texts);
    }

    private static String text(JSONObject texts, String key, String fallback) {
        String v = texts == null ? "" : texts.optString(key, "");
        return v.isEmpty() ? fallback : v;
    }

    private static void ensureChannel(Context c, JSONObject texts) {
        ForegroundNotice.ensureChannel(c, new ForegroundNotice.Channel(CHANNEL_ID,
            text(texts, "channelName", c.getString(R.string.security_alerts_channel_name)),
            text(texts, "channelDescription", null),
            NotificationManager.IMPORTANCE_DEFAULT));
    }

    /**
     * Posts one notification per change of {@code risky}, then the
     * group's summary; does nothing for an empty list or while the app's
     * notifications are off.
     */
    static void post(Context c, List<DeviceWatchMath.Change> risky) {
        if (risky.isEmpty()) return;
        try {
            NotificationManager manager = c.getSystemService(NotificationManager.class);
            if (manager == null || !manager.areNotificationsEnabled()) return;
            JSONObject texts = texts(c);
            ensureChannel(c, texts);
            String summary = text(texts, "summary", c.getString(R.string.security_alerts_summary));
            SharedPreferences prefs = DeviceWatch.prefs(c);
            int seq = prefs.getInt(KEY_SEQ, 0);
            for (DeviceWatchMath.Change change : risky) {
                Integer res = FALLBACKS.get(change.kind);
                String app = change.packageName == null ? null : labelOrName(c, change.packageName);
                String title = title(texts, change.kind, app, res == null ? null : c.getString(res));
                manager.notify(alertId(seq++), new NotificationCompat.Builder(c, CHANNEL_ID)
                    .setSmallIcon(android.R.drawable.stat_sys_warning)
                    .setContentTitle(title)
                    .setContentText(summary)
                    .setGroup(GROUP)
                    .setAutoCancel(true)
                    .setContentIntent(ChatPushOpen.securityLog(c, change.id))
                    .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                    .build());
            }
            prefs.edit().putInt(KEY_SEQ, Math.floorMod(seq, ALERT_SLOTS)).apply();
            manager.notify(SUMMARY_ID, new NotificationCompat.Builder(c, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.stat_sys_warning)
                .setContentTitle(summary)
                .setGroup(GROUP)
                .setGroupSummary(true)
                .setAutoCancel(true)
                .setContentIntent(ChatPushOpen.securityLog(c, null))
                .build());
        } catch (RuntimeException e) {
            // SecurityException without POST_NOTIFICATIONS, or a notification service restarting
            Log.w(TAG, "alert not posted: " + e.getClass().getSimpleName());
        }
    }

    private static String labelOrName(Context c, String pkg) {
        String label = DeviceWatch.label(c, pkg);
        return label != null ? label : pkg;
    }
}
