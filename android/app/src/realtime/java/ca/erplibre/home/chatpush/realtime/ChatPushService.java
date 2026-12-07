package ca.erplibre.home.chatpush.realtime;

import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;
import ca.erplibre.home.ForegroundNotice;
import ca.erplibre.home.chatpush.ChatPushRuntime;
import ca.erplibre.home.chatpush.PolicyReread;
import ca.erplibre.home.chatpush.RealtimeNotice;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;

/**
 * The permanent service of chat push levels 1 and 2: it keeps the process
 * in the foreground so the ntfy streams stay open with the app closed,
 * behind its own notification on its own channel (RealtimeNotice), whose
 * text says the listening state. The SMS gateway holds a notification of
 * its own; neither touches the other's.
 *
 * Type specialUse, not dataSync: Android 15 caps dataSync at six hours per
 * twenty-four, and the connection must stay open.
 *
 * Each start puts the notification up first, before the runtime is built, so the
 * foreground deadline is met; a start Android refuses (app in the
 * background) stops the service without a sticky restart, and health then
 * reports it dead; so does a runtime that cannot be built, rather than a
 * crash that START_STICKY would repeat. The level is re-read at each start, when wifi comes or
 * goes (level 2 listens in realtime on wifi or plugged in only), when the
 * phone is plugged or unplugged, when battery saver turns on or off, and on
 * a battery change that moves the level, its mode or its climb reason
 * (automatic climbing, BatteryClimber); a returning network only reopens
 * the waiting streams. A level that no longer wants the service stops it, by
 * stopSelfResult on the start id current when the re-read was asked
 * (PolicyReread): Android refuses that id once a newer start has arrived,
 * so a start delivered while a re-read blocks is never lost.
 *
 * No wakelock is held while waiting: the device sleeps between messages,
 * and a permanent wakelock is what vendor app killers act on. The engine
 * takes a short one around each streamed message (ChatPushRuntime). This
 * class is in its own source set, left out by -PnoChatRealtime; the rest
 * of the app reaches it by class name only.
 */
public class ChatPushService extends Service {

    private static final String TAG = "ChatPushService";

    private ChatPushRuntime runtime;
    private ExecutorService worker;
    private ConnectivityManager.NetworkCallback networkCallback;
    private BroadcastReceiver powerReceiver;
    private boolean started;
    private final PolicyReread reread = new PolicyReread();
    /** Whether the default network was wifi or ethernet at the last callback; null before the first. */
    private Boolean onWifi;
    private ForegroundNotice notice;
    /** The text drawn last, so an unchanged state does not re-post; guarded by notice. */
    private String drawnLine;

    @Override
    public void onCreate() {
        super.onCreate();
        worker = Executors.newSingleThreadExecutor();
        notice = new ForegroundNotice(this, RealtimeNotice.ID);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        reread.started(startId);
        // the first start shows the title alone: the runtime is built after the deadline is met
        String line = runtime == null ? "" : runtime.permanentLine();
        boolean held;
        synchronized (notice) {
            held = notice.start(RealtimeNotice.channel(this), RealtimeNotice.build(this, line));
            drawnLine = line;
        }
        if (!held) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (runtime == null) {
            try {
                runtime = ChatPushRuntime.get(this);
            } catch (RuntimeException e) {
                // the class only: a message may carry a URL
                Log.w(TAG, "runtime not built: " + e.getClass().getSimpleName());
                stopSelf();
                return START_NOT_STICKY;
            }
            show(runtime.permanentLine());
        }
        if (!started) {
            started = true;
            runtime.serviceStarted(this::show);
            registerNetworkCallback();
            registerPowerReceiver();
        }
        reapply();
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        if (networkCallback != null) {
            try {
                ConnectivityManager cm = getSystemService(ConnectivityManager.class);
                if (cm != null) cm.unregisterNetworkCallback(networkCallback);
            } catch (IllegalArgumentException ignored) {
                // already unregistered
            }
            networkCallback = null;
        }
        if (powerReceiver != null) {
            try {
                unregisterReceiver(powerReceiver);
            } catch (IllegalArgumentException ignored) {
                // already unregistered
            }
            powerReceiver = null;
        }
        if (started) runtime.serviceStopped();
        notice.stop();
        worker.shutdownNow();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    /** Re-draws the notification with line when it differs from the one shown; nothing once stopped. */
    private void show(String line) {
        String l = line == null ? "" : line;
        synchronized (notice) {
            if (l.equals(drawnLine)) return;
            drawnLine = l;
            notice.update(RealtimeNotice.build(this, l));
        }
    }

    /**
     * Applies the level on the worker (leaving realtime polls, on the
     * network) and stops when it is not wanted, with the start id current at
     * this call: a start delivered while the re-read blocks keeps the service.
     */
    private void reapply() {
        submit(reread.reread(runtime::applyRealtime, this::stopSelfResult));
    }

    private void submit(Runnable r) {
        try {
            worker.execute(() -> {
                try {
                    r.run();
                } catch (RuntimeException e) {
                    // the class only: a message may carry a URL
                    Log.w(TAG, "policy not applied: " + e.getClass().getSimpleName());
                }
            });
        } catch (RejectedExecutionException e) {
            // the service is being destroyed
        }
    }

    private void registerNetworkCallback() {
        ConnectivityManager cm = getSystemService(ConnectivityManager.class);
        if (cm == null) return;
        networkCallback = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(Network network) {
                submit(runtime::onNetworkAvailable);
            }

            /**
             * Called on every network change and for signal changes too: only
             * a wifi change re-reads the level. The first call records the
             * state onStartCommand already applied.
             */
            @Override
            public void onCapabilitiesChanged(Network network, NetworkCapabilities caps) {
                boolean wifi = caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                        || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET);
                Boolean was = onWifi;
                onWifi = wifi;
                if (was != null && was != wifi) reapply();
            }
        };
        try {
            cm.registerDefaultNetworkCallback(networkCallback);
        } catch (RuntimeException e) {
            Log.w(TAG, "network callback unavailable: " + e.getClass().getSimpleName());
            networkCallback = null;
        }
    }

    /**
     * ACTION_BATTERY_CHANGED arrives at every percent and at registration
     * (it is sticky): it re-reads the level only when ChatPushRuntime.levelChanged
     * says the level, mode or climb reason moved, checked on the worker
     * after any re-read already queued. The other actions always re-read.
     */
    private void registerPowerReceiver() {
        powerReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (Intent.ACTION_BATTERY_CHANGED.equals(intent.getAction())) {
                    submit(() -> {
                        if (runtime.levelChanged()) reapply();
                    });
                } else {
                    reapply();
                }
            }
        };
        IntentFilter filter = new IntentFilter();
        filter.addAction(Intent.ACTION_POWER_CONNECTED);
        filter.addAction(Intent.ACTION_POWER_DISCONNECTED);
        filter.addAction(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED);
        filter.addAction(Intent.ACTION_BATTERY_CHANGED);
        // system broadcasts reach a receiver that is not exported
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(powerReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(powerReceiver, filter);
        }
    }
}
