package ca.erplibre.home.spike;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

import androidx.core.app.NotificationCompat;

/**
 * Throwaway call spike: the foreground service of a call, type
 * phoneCall|microphone, started from the visible activity. It holds no
 * work of its own; it only keeps the process and the microphone in the
 * foreground while the WebView carries the call.
 */
public class SpikeForegroundService extends Service {

    private static final String CHANNEL = "spike_call";
    private static final int NOTIFICATION_ID = 7301;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(CHANNEL) == null) {
            nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Call spike",
                NotificationManager.IMPORTANCE_LOW));
        }
        Notification n = new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.sym_action_call)
            .setContentTitle("Call spike")
            .setContentText("Call in progress")
            .setOngoing(true)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .build();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL
                    | ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
            } else {
                startForeground(NOTIFICATION_ID, n);
            }
            Log.i(SpikeConnectionService.TAG, "[spike] {\"kind\":\"fgs_started\",\"t\":"
                + System.currentTimeMillis() + "}");
        } catch (RuntimeException e) {
            Log.w(SpikeConnectionService.TAG, "[spike] {\"kind\":\"fgs_refused\",\"error\":\""
                + e.getClass().getSimpleName() + "\",\"t\":" + System.currentTimeMillis() + "}");
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
