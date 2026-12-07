package ca.erplibre.home;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.util.Log;

/**
 * The foreground notification of one service, on that service's own
 * channel and under its own id: the SMS gateway and the chat realtime
 * service each hold one, independently of the other.
 *
 * start() makes the service a foreground service (type specialUse from
 * Android 14), or re-draws the notification when it already is one;
 * update() re-draws it only while it is held, so a late update after
 * stop() does not bring it back; stop() removes it.
 *
 * Android 12 and later may refuse startForeground to an app in the
 * background (ForegroundServiceStartNotAllowedException, an
 * IllegalStateException): start() then returns false, nothing is held, and
 * the caller is expected to stop. Only the exception class is logged.
 *
 * Channels are created when missing and renamed when their name differs,
 * never deleted: Android keeps the importance and every setting the user
 * changed on an existing channel, and a channel the app deleted earlier is
 * restored by creating it again under the same id.
 *
 * Methods are synchronized on the instance and safe from any thread.
 */
public final class ForegroundNotice {

    private static final String TAG = "ForegroundNotice";

    /** A notification channel as created: its id, its name, its description (null for none) and its importance. */
    public static final class Channel {
        public final String id;
        public final String name;
        public final String description;
        public final int importance;

        public Channel(String id, String name, String description, int importance) {
            this.id = id;
            this.name = name;
            this.description = description;
            this.importance = importance;
        }
    }

    /** The channels Android holds, by id: the name of one (null when there is none), and its creation. */
    interface Channels {
        String nameOf(String id);

        void create(Channel c);
    }

    /**
     * Creates spec when no channel holds its id, or creates it again when
     * the name differs (Android then renames it and keeps its importance and
     * the user's settings). Nothing else is touched: no channel is deleted.
     * Returns whether create was called.
     */
    static boolean ensure(Channels channels, Channel spec) {
        String current = channels.nameOf(spec.id);
        if (current != null && current.equals(spec.name)) return false;
        channels.create(spec);
        return true;
    }

    /**
     * Runs start; when it throws an IllegalStateException (a foreground start
     * Android refuses), runs fallback if any and returns the exception's
     * class name. Null when start went through. Other exceptions propagate.
     */
    static String tryForeground(Runnable start, Runnable fallback) {
        try {
            start.run();
            return null;
        } catch (IllegalStateException e) {
            if (fallback != null) fallback.run();
            return e.getClass().getSimpleName();
        }
    }

    /** Creates or renames channel on Android 8 and later; a notification service that cannot be reached is logged only. */
    public static void ensureChannel(Context c, final Channel channel) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        final NotificationManager m = c.getSystemService(NotificationManager.class);
        if (m == null) return;
        try {
            ensure(new Channels() {
                @Override
                public String nameOf(String id) {
                    NotificationChannel ch = m.getNotificationChannel(id);
                    return ch == null ? null : String.valueOf(ch.getName());
                }

                @Override
                public void create(Channel spec) {
                    NotificationChannel ch = new NotificationChannel(spec.id, spec.name, spec.importance);
                    if (spec.description != null) ch.setDescription(spec.description);
                    ch.setShowBadge(false);
                    m.createNotificationChannel(ch);
                }
            }, channel);
        } catch (RuntimeException e) {
            // the notification service can be unreachable while the system restarts it; retried next start
            Log.w(TAG, "channel not ready: " + e.getClass().getSimpleName());
        }
    }

    private final Service service;
    private final int id;
    private boolean held;

    public ForegroundNotice(Service service, int id) {
        this.service = service;
        this.id = id;
    }

    /**
     * Ensures channel, then puts n in the foreground under this notice's id,
     * or re-draws it when already held. False when Android refuses the
     * foreground start: nothing is held then.
     */
    public synchronized boolean start(Channel channel, final Notification n) {
        ensureChannel(service, channel);
        if (held) {
            post(n);
            return true;
        }
        String refusal = tryForeground(() -> startForeground(n), null);
        if (refusal != null) {
            Log.w(TAG, "foreground refused: " + refusal);
            return false;
        }
        held = true;
        return true;
    }

    /** Re-draws n while the notice is held; does nothing before start() or after stop(). */
    public synchronized void update(Notification n) {
        if (held) post(n);
    }

    /** Leaves the foreground and removes the notification; does nothing when not held. */
    public synchronized void stop() {
        if (!held) return;
        held = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            service.stopForeground(Service.STOP_FOREGROUND_REMOVE);
        } else {
            service.stopForeground(true);
        }
    }

    private void startForeground(Notification n) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            service.startForeground(id, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        } else {
            service.startForeground(id, n);
        }
    }

    private void post(Notification n) {
        NotificationManager m = service.getSystemService(NotificationManager.class);
        if (m != null) m.notify(id, n);
    }
}
