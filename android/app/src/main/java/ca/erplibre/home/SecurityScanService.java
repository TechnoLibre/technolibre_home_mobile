package ca.erplibre.home;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

import androidx.core.app.NotificationCompat;

import com.getcapacitor.JSObject;

/**
 * The foreground service a security scan runs in, so that it goes on when
 * the app leaves the screen: a notification « Balayage en cours » with the
 * progress and « Arrêter », a partial wake lock that keeps the CPU awake,
 * and a Wi-Fi lock.
 *
 * <p>The Wi-Fi lock only acts while the app is in the foreground with the
 * screen on: WIFI_MODE_FULL_LOW_LATENCY (Android 10 and later) applies
 * only then, and WIFI_MODE_FULL_HIGH_PERF (below) does nothing from
 * Android 14. In the background, what keeps the result honest is the
 * foreground service, the partial wake lock, and the {@code interrupted}
 * status a local network scan takes when its Wi-Fi network is lost or its
 * subnet changes.
 *
 * <p>The plugin {@link SecurityScans#begin begins} a scan, then starts the
 * service with its kind; the service runs that begun scan's work
 * ({@link #job}) and nothing else. Every start returns START_NOT_STICKY:
 * a service the system killed is not restarted, and the scan's state file
 * reads {@code process_killed}. A start with a kind comes through
 * startForegroundService, so it puts the notice in the foreground first,
 * even when it then runs nothing: Android ends the app when such a service
 * stops before calling startForeground. A null Intent, or a kind with no
 * begun scan awaiting its work, runs nothing. When Android refuses the
 * foreground start, the scan finishes {@code failed} /
 * {@code not_started}.
 *
 * <p>The lock of a scan is released before the service hears that its
 * work ended, so a new scan may be begun and started while the previous
 * one still ends here: that start is kept ({@link #next}) and its work
 * runs as soon as the previous one ends. Once no work is left, the service
 * releases its locks, leaves the foreground and stops itself with the
 * last start id it received, so a start still on its way keeps it alive.
 *
 * <p>Type {@code specialUse}: no other foreground-service type covers a
 * scan the user starts on the phone or on its own Wi-Fi network.
 * {@code -PnoScanService} removes the service from the manifest; the
 * plugin then runs the same {@link #job} while the app is on screen.
 */
public class SecurityScanService extends Service {

    static final int NOTIF_ID = 9401;
    static final String CHANNEL_ID = "security_scan";
    static final String ACTION_STOP = "ca.erplibre.home.SECURITY_SCAN_STOP";
    static final String EXTRA_KIND = "kind";

    /**
     * How often the notification's progress is redrawn: once a second
     * follows a scan of minutes, and stays far below the rate at which
     * Android drops notification updates.
     */
    private static final long NOTICE_EVERY_MS = 1000;

    private final Handler main = new Handler(Looper.getMainLooper());
    private ForegroundNotice notice;
    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
    /** The kind of the scan this service runs; null when idle. */
    private String running;
    /** The kind of a scan whose start came while another ran; its work runs once that one ends. */
    private String next;
    /** The id of the last start received, which {@link #stopIdle} gives to stopSelf. */
    private int lastStartId;

    private final Runnable redraw = new Runnable() {
        @Override
        public void run() {
            String kind = running;
            if (kind == null) return;
            notice.update(notification(percent(SecurityScans.state(kind))));
            main.postDelayed(this, NOTICE_EVERY_MS);
        }
    };

    /**
     * Starts the service for the scan of {@code kind} just begun; false when
     * Android refuses the start or the service is not in this build.
     */
    static boolean start(Context ctx, String kind) {
        Intent i = new Intent(ctx, SecurityScanService.class).putExtra(EXTRA_KIND, kind);
        try {
            // A null component: the service is not declared in this build
            ComponentName started = Build.VERSION.SDK_INT >= 26 ? ctx.startForegroundService(i) : ctx.startService(i);
            return started != null;
        } catch (RuntimeException e) {
            // IllegalStateException or SecurityException: Android refused a foreground start
            return false;
        }
    }

    /**
     * The work of a scan of {@code kind}: the phone's ports, or the local
     * network in mode risky or all. A local network work reads the Wi-Fi
     * network afresh and ends {@code interrupted} / {@code network_changed}
     * before any probe when it is gone or is no longer the network the
     * user confirmed (the target given to begin, compared by
     * {@link ScanMath#sameTarget}). While it runs, a callback on that
     * network interrupts it the same way when the network is lost or its
     * subnet or gateway changes; the callback is removed
     * before the work returns. A phone scan registers none: a Wi-Fi change
     * only makes its Wi-Fi part unknown ({@code wifiLost}).
     */
    static SecurityScans.ThrowingWork job(Context ctx, String kind) {
        final Context app = ctx.getApplicationContext();
        if ("phone".equals(kind)) return run -> new PhoneScan(WifiLink.read(app), app).run(run);
        final String mode = "lan_all".equals(kind) ? "all" : "risky";
        return run -> {
            ScanMath.Target confirmed = SecurityScans.target(kind);
            WifiLink link = WifiLink.read(app);
            if (link == null || !ScanMath.sameTarget(confirmed, link.scanTarget())) {
                SecurityScans.interrupt("network_changed");
                return null;
            }
            ConnectivityManager cm = (ConnectivityManager) app.getSystemService(Context.CONNECTIVITY_SERVICE);
            ConnectivityManager.NetworkCallback watch = watch(link);
            boolean watching = false;
            try {
                cm.registerNetworkCallback(
                    new NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build(), watch);
                watching = true;
            } catch (RuntimeException e) {
                // Without the callback the scan still binds to its network: a lost network fails its binds
            }
            try {
                return new LanScan(link, mode, app).run(run);
            } finally {
                if (watching) {
                    try {
                        cm.unregisterNetworkCallback(watch);
                    } catch (RuntimeException e) {
                        // Already removed along with the network: nothing more to release
                    }
                }
            }
        };
    }

    /** Interrupts the scan when {@code link}'s network is lost or its subnet or gateway changes. */
    private static ConnectivityManager.NetworkCallback watch(WifiLink link) {
        final ScanMath.Target scanned = link.scanTarget();
        return new ConnectivityManager.NetworkCallback() {
            @Override
            public void onLost(Network network) {
                if (network.equals(link.network)) SecurityScans.interrupt("network_changed");
            }

            @Override
            public void onLinkPropertiesChanged(Network network, LinkProperties lp) {
                if (network.equals(link.network) && !ScanMath.sameTarget(scanned,
                        new ScanMath.Target(WifiLink.cidrOf(lp), WifiLink.gatewayOf(lp), scanned.network))) {
                    SecurityScans.interrupt("network_changed");
                }
            }
        };
    }

    @Override
    public void onCreate() {
        super.onCreate();
        SecurityScans.init(getNoBackupFilesDir());
        notice = new ForegroundNotice(this, NOTIF_ID);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        lastStartId = startId;
        if (intent == null) {
            if (running == null) stopIdle();
            return START_NOT_STICKY;
        }
        if (ACTION_STOP.equals(intent.getAction())) {
            SecurityScans.cancel();
            if (running == null) stopIdle();
            return START_NOT_STICKY;
        }
        String kind = intent.getStringExtra(EXTRA_KIND);
        // Foreground first, whatever follows (class javadoc); a notice already held is only redrawn
        boolean foreground = notice.start(channel(), notification(running == null ? 0 : percent(SecurityScans.state(running))));
        if (running != null) {
            // A scan begun once the previous one released the lock: ended() runs it
            if (SecurityScans.awaitingWork(kind)) next = kind;
            return START_NOT_STICKY;
        }
        if (!foreground) {
            if (SecurityScans.awaitingWork(kind)) SecurityScans.finish("failed", "not_started", null);
            stopIdle();
            return START_NOT_STICKY;
        }
        if (!SecurityScans.awaitingWork(kind) || !take(kind)) stopIdle();
        return START_NOT_STICKY;
    }

    /**
     * Runs the work of the begun scan of {@code kind} under the notice
     * already in the foreground, with the locks held; false when no scan
     * awaits that work any more.
     */
    private boolean take(String kind) {
        running = kind;
        holdLocks();
        try {
            SecurityScans.runAsync(job(this, kind), () -> main.post(this::ended));
        } catch (IllegalStateException e) {
            // No scan awaits its work any more: nothing to run
            running = null;
            releaseLocks();
            return false;
        }
        main.removeCallbacks(redraw);
        main.postDelayed(redraw, NOTICE_EVERY_MS);
        return true;
    }

    /**
     * Runs on the main thread once a scan is finished: releases the locks,
     * then runs the scan whose start came meanwhile, else leaves the
     * foreground and stops the service.
     */
    private void ended() {
        running = null;
        main.removeCallbacks(redraw);
        releaseLocks();
        String kind = next;
        next = null;
        if (kind != null && SecurityScans.awaitingWork(kind)) {
            notice.update(notification(0));
            if (take(kind)) return;
        }
        stopIdle();
    }

    /** Leaves the foreground and stops the service, unless a start newer than the last one received is on its way. */
    private void stopIdle() {
        notice.stop();
        stopSelf(lastStartId);
    }

    @Override
    public void onDestroy() {
        // A scan whose start came while another ran gets no work: it finishes rather than hold the lock
        if (next != null && SecurityScans.awaitingWork(next)) SecurityScans.finish("failed", "not_started", null);
        // Stopped while a scan runs (only the system does so): the scan stops, its state says cancelled
        if (running != null) SecurityScans.cancel();
        running = null;
        next = null;
        main.removeCallbacks(redraw);
        releaseLocks();
        notice.stop();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    /** The partial wake lock and the Wi-Fi lock, held until the scan ends. */
    @SuppressWarnings({"deprecation", "WakelockTimeout"})
    private void holdLocks() {
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "erplibre:securityscan");
                wakeLock.setReferenceCounted(false);
                // No timeout: a scan of every port may last hours, and ended() releases it
                wakeLock.acquire();
            }
        } catch (RuntimeException e) {
            wakeLock = null;
        }
        try {
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                int mode = Build.VERSION.SDK_INT >= 29
                    ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                    : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
                wifiLock = wm.createWifiLock(mode, "erplibre:securityscan");
                wifiLock.setReferenceCounted(false);
                wifiLock.acquire();
            }
        } catch (RuntimeException e) {
            wifiLock = null;
        }
    }

    private void releaseLocks() {
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        wakeLock = null;
        if (wifiLock != null && wifiLock.isHeld()) wifiLock.release();
        wifiLock = null;
    }

    private ForegroundNotice.Channel channel() {
        return new ForegroundNotice.Channel(CHANNEL_ID, getString(R.string.security_scan_channel_name), null,
            NotificationManager.IMPORTANCE_LOW);
    }

    /** The progress of the current phase of a state, in whole percent; 0 without one. */
    private static int percent(JSObject state) {
        if (state == null) return 0;
        long total = state.optLong("total", 0);
        return total > 0 ? (int) Math.min(100, state.optLong("done", 0) * 100 / total) : 0;
    }

    /** « Balayage en cours », the progress, « Arrêter »; a touch opens the app where it was. */
    private Notification notification(int percent) {
        Intent stop = new Intent(this, SecurityScanService.class).setAction(ACTION_STOP);
        PendingIntent stopPending = PendingIntent.getService(
            this, 1, stop, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Intent open = new Intent(this, MainActivity.class)
            .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(
            this, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(getString(R.string.security_scan_running))
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setProgress(100, percent, false)
            .setOngoing(true)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(tap)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, getString(R.string.security_scan_stop), stopPending)
            .build();
    }
}
