package ca.erplibre.home.call;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import androidx.core.content.ContextCompat;

/**
 * The platform half of a CallSpeakerGuard's host: AudioManager's
 * speakerphone flag, the speakerphone broadcast (API 29+), the main
 * looper and the log (tag {@link CallPlugin#TAG}). The connection half
 * (isLive, telecomRoute, restoreRoute, anyCallLive) is the subclass's.
 */
abstract class CallSpeakerHost implements CallSpeakerGuard.Host {

    private final Context context;
    private final AudioManager audio;
    private final Handler main = new Handler(Looper.getMainLooper());
    private BroadcastReceiver receiver;

    CallSpeakerHost(Context context) {
        this.context = context.getApplicationContext();
        this.audio = this.context.getSystemService(AudioManager.class);
    }

    @Override
    @SuppressWarnings("deprecation")
    public boolean speakerphoneOn() {
        return audio != null && audio.isSpeakerphoneOn();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void setSpeakerphoneOn(boolean on) {
        if (audio != null) audio.setSpeakerphoneOn(on);
    }

    @Override
    public synchronized void listen(Runnable onSpeakerphoneChanged) {
        if (receiver != null || Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return;
        receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent intent) {
                onSpeakerphoneChanged.run();
            }
        };
        ContextCompat.registerReceiver(context, receiver,
            new IntentFilter(AudioManager.ACTION_SPEAKERPHONE_STATE_CHANGED), ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    @Override
    public synchronized void unlisten() {
        if (receiver == null) return;
        try {
            context.unregisterReceiver(receiver);
        } catch (IllegalArgumentException ignored) {
            // Already unregistered.
        }
        receiver = null;
    }

    @Override
    public Object post(Runnable r, long delayMs) {
        main.postDelayed(r, delayMs);
        return r;
    }

    @Override
    public void cancel(Object token) {
        if (token instanceof Runnable) main.removeCallbacks((Runnable) token);
    }

    @Override
    public long now() {
        return System.currentTimeMillis();
    }

    @Override
    public void log(String line) {
        Log.i(CallPlugin.TAG, line);
    }
}
