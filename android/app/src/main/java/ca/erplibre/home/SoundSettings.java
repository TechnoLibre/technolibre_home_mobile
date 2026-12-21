package ca.erplibre.home;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.util.function.BooleanSupplier;
import java.util.function.IntSupplier;

/**
 * The sound settings behind HardwarePlugin's Son et micros section: read,
 * the writes of a stream volume, the ringer mode and the microphone mute,
 * and the watch that reports their changes.
 *
 * read gives, for each stream of {@link HardwareMath#soundStreams}, its
 * volume index, its bounds (the lower one from API 28, below which it is
 * null) and whether it is muted; then the ringer mode, the Do Not Disturb
 * interruption filter, whether the app holds the Do Not Disturb access,
 * the microphone mute and whether the phone has a fixed volume. A value
 * Android does not give, or a call that throws, is null; nothing throws
 * out of it, and it returns null only without an AudioManager.
 *
 * The writes return an error code instead of throwing: {@code dnd_denied}
 * when the change would toggle Do Not Disturb and the app lacks that
 * access (Android throws SecurityException then), {@code not_applied}
 * when a volume or the microphone mute reads back unchanged,
 * {@code write_failed} for any other refusal. The microphone mute is the
 * phone's own, calls included, and needs MODIFY_AUDIO_SETTINGS, a normal
 * permission. Every
 * API outside the SDK_INT checks is at most API 23, below minSdk.
 */
final class SoundSettings {

    /** Delay that gathers a burst of changes (a slider drag, a volume key held) into one event. */
    static final long SETTLE_MS = 100;

    /** Broadcast of each stream volume change; not in the public SDK, sent by every release since API 14. */
    static final String VOLUME_CHANGED = "android.media.VOLUME_CHANGED_ACTION";
    /** Broadcast of a stream's mute change; not in the public SDK. */
    static final String STREAM_MUTE_CHANGED = "android.media.STREAM_MUTE_CHANGED_ACTION";
    /** {@code AudioManager.ACTION_MICROPHONE_MUTE_CHANGED}, sent from API 28. */
    static final String MIC_MUTE_CHANGED = "android.media.action.MICROPHONE_MUTE_CHANGED";

    private SoundSettings() {}

    private static AudioManager audio(Context ctx) {
        return (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
    }

    private static NotificationManager notifications(Context ctx) {
        return (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
    }

    /** The settings as the bridge's SoundSettings; null without an AudioManager. */
    static JSObject read(Context ctx) {
        AudioManager am = audio(ctx);
        if (am == null) return null;
        JSArray streams = new JSArray();
        for (int stream : HardwareMath.soundStreams(Build.VERSION.SDK_INT)) {
            JSObject s = new JSObject();
            s.put("key", HardwareMath.streamKey(stream));
            DeviceStatsPlugin.putOrNull(s, "volume", HardwareMath.volumeIndex(safeInt(() -> am.getStreamVolume(stream))));
            DeviceStatsPlugin.putOrNull(s, "min", HardwareMath.volumeIndex(minVolume(am, stream)));
            DeviceStatsPlugin.putOrNull(s, "max", HardwareMath.volumeIndex(safeInt(() -> am.getStreamMaxVolume(stream))));
            DeviceStatsPlugin.putOrNull(s, "muted", safeBool(() -> am.isStreamMute(stream)));
            streams.put(s);
        }
        JSObject ret = new JSObject();
        ret.put("streams", streams);
        Integer ringer = safeInt(am::getRingerMode);
        DeviceStatsPlugin.putOrNull(ret, "ringerMode", ringer == null ? null : HardwareMath.ringerMode(ringer));
        NotificationManager nm = notifications(ctx);
        Integer filter = nm == null ? null : safeInt(nm::getCurrentInterruptionFilter);
        DeviceStatsPlugin.putOrNull(ret, "interruptionFilter", filter == null ? null : HardwareMath.interruptionFilter(filter));
        DeviceStatsPlugin.putOrNull(ret, "dndAccess", nm == null ? null : safeBool(nm::isNotificationPolicyAccessGranted));
        DeviceStatsPlugin.putOrNull(ret, "micMuted", safeBool(am::isMicrophoneMute));
        DeviceStatsPlugin.putOrNull(ret, "volumeFixed", safeBool(am::isVolumeFixed));
        return ret;
    }

    /** The lowest index of a stream, API 28 and later; null below. */
    private static Integer minVolume(AudioManager am, int stream) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return null;
        return safeInt(() -> am.getStreamMinVolume(stream));
    }

    private static Integer safeInt(IntSupplier read) {
        try {
            return read.getAsInt();
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static Boolean safeBool(BooleanSupplier read) {
        try {
            return read.getAsBoolean();
        } catch (RuntimeException e) {
            return null;
        }
    }

    /**
     * Sets {@code stream} to {@code raw} clamped to its bounds, with no
     * flag (no system volume panel, no sound), then reads it back. Returns
     * null once written, {@code not_applied} when Android dropped the write
     * without an error ({@link HardwareMath#volumeApplied}),
     * {@code missing_value} when raw is not a number, the error codes of
     * the class otherwise.
     */
    static String setVolume(Context ctx, int stream, Object raw) {
        AudioManager am = audio(ctx);
        if (am == null) return "write_failed";
        Integer lowest = minVolume(am, stream);
        Integer highest = safeInt(() -> am.getStreamMaxVolume(stream));
        if (highest == null) return "write_failed";
        Integer value = HardwareMath.clampVolume(raw, lowest == null ? 0 : lowest, highest);
        if (value == null) return "missing_value";
        Integer before = safeInt(() -> am.getStreamVolume(stream));
        try {
            am.setStreamVolume(stream, value, 0);
        } catch (SecurityException e) {
            return "dnd_denied";
        } catch (RuntimeException e) {
            return "write_failed";
        }
        // AudioService updates the index before returning: an unchanged one was dropped
        Integer after = safeInt(() -> am.getStreamVolume(stream));
        return HardwareMath.volumeApplied(before, after, value) ? null : "not_applied";
    }

    /** Sets the ringer mode ({@code RINGER_MODE_*}); null once written, else an error code of the class. */
    static String setRingerMode(Context ctx, int mode) {
        AudioManager am = audio(ctx);
        if (am == null) return "write_failed";
        try {
            am.setRingerMode(mode);
            return null;
        } catch (SecurityException e) {
            return "dnd_denied";
        } catch (RuntimeException e) {
            return "write_failed";
        }
    }

    /**
     * Mutes or unmutes the phone's microphone, then reads it back:
     * {@code not_applied} when Android kept the other state.
     */
    static String setMicMute(Context ctx, boolean mute) {
        AudioManager am = audio(ctx);
        if (am == null) return "write_failed";
        try {
            am.setMicrophoneMute(mute);
            return am.isMicrophoneMute() == mute ? null : "not_applied";
        } catch (RuntimeException e) {
            return "write_failed";
        }
    }

    /**
     * Follows the sound settings while started: one receiver of the volume,
     * stream mute, ringer mode, interruption filter, Do Not Disturb access
     * and (API 28+) microphone mute broadcasts. The listener runs
     * {@link #SETTLE_MS} after the last broadcast of a burst. start and
     * stop run on the handler's thread, as does the receiver, so the
     * fields need no lock.
     */
    static final class Watch {
        private final Context ctx;
        private final Handler handler;
        private final Runnable settle;
        private BroadcastReceiver receiver;

        Watch(Context ctx, Handler handler, Runnable listener) {
            this.ctx = ctx.getApplicationContext();
            this.handler = handler;
            this.settle = listener;
        }

        /** Registers the receiver; nothing when already started. */
        void start() {
            if (receiver != null) return;
            IntentFilter f = new IntentFilter();
            f.addAction(VOLUME_CHANGED);
            f.addAction(STREAM_MUTE_CHANGED);
            f.addAction(AudioManager.RINGER_MODE_CHANGED_ACTION);
            f.addAction(NotificationManager.ACTION_INTERRUPTION_FILTER_CHANGED);
            f.addAction(NotificationManager.ACTION_NOTIFICATION_POLICY_ACCESS_GRANTED_CHANGED);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) f.addAction(MIC_MUTE_CHANGED);
            receiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    changed();
                }
            };
            // The system sends every one of these broadcasts, which a receiver not exported still gets
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                ctx.registerReceiver(receiver, f, null, handler, Context.RECEIVER_NOT_EXPORTED);
            } else {
                ctx.registerReceiver(receiver, f, null, handler);
            }
        }

        /** Unregisters the receiver and drops a pending event; nothing when stopped. */
        void stop() {
            if (receiver == null) return;
            try {
                ctx.unregisterReceiver(receiver);
            } catch (IllegalArgumentException ignored) {
                // already unregistered by the system
            }
            receiver = null;
            handler.removeCallbacks(settle);
        }

        private void changed() {
            if (receiver == null) return;
            handler.removeCallbacks(settle);
            handler.postDelayed(settle, SETTLE_MS);
        }
    }
}
