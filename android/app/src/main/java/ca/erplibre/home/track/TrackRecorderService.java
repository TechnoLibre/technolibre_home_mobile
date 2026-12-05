package ca.erplibre.home.track;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.security.GeneralSecurityException;
import java.util.Locale;

import ca.erplibre.home.R;

/**
 * Foreground service (type location) that records a GPS track.
 *
 * <h3>State</h3>
 * The recording state lives in SharedPreferences {@value #PREFS}: {@code entryId},
 * {@code state} (idle, recording, paused), {@code seq} (last point number),
 * {@code segment}, {@code distanceM}, {@code startedAt}, and {@code pausedMs} /
 * {@code pausedAt}, which keep user pauses out of the elapsed time, and
 * {@code journalError} (see Points). The static
 * transitions ({@link #start}, {@link #pause}, {@link #resume}, {@link #stop})
 * change it synchronously, emit {@code stateChanged}, then start the service
 * with {@link #ACTION_SYNC}; the service aligns its location requests and
 * notification on the preferences. A status read right after a transition
 * therefore sees it, before the service has run. The notification's Stop
 * button sends {@link #ACTION_STOP}, which applies the transition in the
 * service itself.
 *
 * <h3>Restart</h3>
 * {@code START_STICKY}: after the system kills the process, a null intent
 * restarts the service, which resumes from the preferences. The point
 * counter restarts above both the stored {@code seq} and the highest
 * {@code seq} in the journal, so a counter write lost with the process never
 * reuses a number. {@link #running} tells the plugin whether a service
 * belongs to this process; a recording state without one is a recording
 * nobody continues, and the plugin ends it (see {@link #endIfOrphaned}).
 *
 * <h3>Points</h3>
 * GPS fixes at 1 s pass a {@link TrackFilter} (30 m accuracy, 5 m spacing).
 * A kept fix becomes {@code { seq, t, lat, lon, alt|null, acc, speed|null,
 * segment }}, is appended to the encrypted {@link TrackJournal}, then sent
 * to the listener. A point the journal refuses is still counted and sent,
 * marked {@code journaled: false}, so a visible app stores it; the
 * recording then carries {@code journalError} until its end, announced
 * once through {@code stateChanged} and shown by the notification, since
 * points recorded while nothing listens are lost. Distance adds up between
 * consecutive kept points of the same segment.
 */
public class TrackRecorderService extends Service implements LocationListener {

    private static final String TAG = "TrackRecorderService";

    public static final String ACTION_SYNC = "ca.erplibre.home.track.SYNC";
    public static final String ACTION_STOP = "ca.erplibre.home.track.STOP";

    public static final String STATE_IDLE = "idle";
    public static final String STATE_RECORDING = "recording";
    public static final String STATE_PAUSED = "paused";

    static final String PREFS = "erplibre_track";
    static final String K_ENTRY_ID = "entryId";
    static final String K_STATE = "state";
    static final String K_SEQ = "seq";
    static final String K_SEGMENT = "segment";
    static final String K_DISTANCE_M = "distanceM";
    static final String K_STARTED_AT = "startedAt";
    static final String K_PAUSED_MS = "pausedMs";
    static final String K_PAUSED_AT = "pausedAt";
    static final String K_JOURNAL_ERROR = "journalError";

    private static final String CHANNEL_ID = "erplibre_track";
    private static final int NOTIF_ID = 9201;
    private static final long GPS_INTERVAL_MS = 1_000L;
    private static final long NOTIFICATION_REFRESH_MS = 10_000L;
    private static final float MAX_ACCURACY_M = 30f;
    private static final float MIN_DISTANCE_M = 5f;

    /** Receives points and state changes; set by the plugin while it is loaded. */
    public interface Listener {
        /** {@code journaled} is false when the journal refused the point. */
        void onPoint(String entryId, JSONObject point, boolean journaled);

        void onStateChanged(String state, String entryId, boolean journalError);
    }

    static volatile Listener listener;
    /**
     * True from a start request until the service of this process ends with
     * the preferences idle.
     */
    static volatile boolean running = false;

    private static TrackJournal journal;

    private final TrackFilter filter = new TrackFilter(MAX_ACCURACY_M, MIN_DISTANCE_M);
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable refresher = new Runnable() {
        @Override
        public void run() {
            refreshNotification();
            handler.postDelayed(this, NOTIFICATION_REFRESH_MS);
        }
    };
    private LocationManager locationManager;
    private boolean listening = false;
    private boolean foreground = false;
    /** Entry and segment the in-memory filter and distance reference belong to. */
    private String syncedEntryId = null;
    private int syncedSegment = -1;
    private boolean hasLastPoint = false;
    private double lastLat;
    private double lastLon;

    // ------------------------------------------------------------------
    // Transitions, callable from any thread
    // ------------------------------------------------------------------

    /**
     * The shared journal under {@code filesDir/tracks}, its data key in
     * {@code filesDir/track_journal.key}, opened on first use; a failed
     * opening is tried again at the next call.
     */
    public static synchronized TrackJournal journal(Context context) throws GeneralSecurityException {
        if (journal == null) {
            File filesDir = context.getApplicationContext().getFilesDir();
            journal = new TrackJournal(
                    new File(filesDir, "tracks"),
                    KeystoreJournalCipher.open(new File(filesDir, "track_journal.key")));
        }
        return journal;
    }

    static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /**
     * Starts recording {@code entryId}. Returns null, or the error code
     * {@code already_recording} when a recording is not idle.
     */
    public static String start(Context context, String entryId) {
        synchronized (TrackRecorderService.class) {
            SharedPreferences prefs = prefs(context);
            if (!STATE_IDLE.equals(prefs.getString(K_STATE, STATE_IDLE))) {
                return "already_recording";
            }
            prefs.edit()
                    .putString(K_ENTRY_ID, entryId)
                    .putString(K_STATE, STATE_RECORDING)
                    .putLong(K_SEQ, 0L)
                    .putInt(K_SEGMENT, 0)
                    .putFloat(K_DISTANCE_M, 0f)
                    .putLong(K_STARTED_AT, System.currentTimeMillis())
                    .putLong(K_PAUSED_MS, 0L)
                    .putLong(K_PAUSED_AT, 0L)
                    .putBoolean(K_JOURNAL_ERROR, false)
                    .commit();
            running = true;
        }
        emitState(STATE_RECORDING, entryId, false);
        sync(context, true);
        return null;
    }

    /** Recording → paused; anything else is left as is. */
    public static void pause(Context context) {
        String entryId;
        boolean journalError;
        synchronized (TrackRecorderService.class) {
            SharedPreferences prefs = prefs(context);
            if (!STATE_RECORDING.equals(prefs.getString(K_STATE, STATE_IDLE))) {
                return;
            }
            entryId = prefs.getString(K_ENTRY_ID, null);
            journalError = prefs.getBoolean(K_JOURNAL_ERROR, false);
            prefs.edit()
                    .putString(K_STATE, STATE_PAUSED)
                    .putLong(K_PAUSED_AT, System.currentTimeMillis())
                    .commit();
        }
        emitState(STATE_PAUSED, entryId, journalError);
        sync(context, false);
    }

    /** Paused → recording in a new segment; anything else is left as is. */
    public static void resume(Context context) {
        String entryId;
        boolean journalError;
        synchronized (TrackRecorderService.class) {
            SharedPreferences prefs = prefs(context);
            if (!STATE_PAUSED.equals(prefs.getString(K_STATE, STATE_IDLE))) {
                return;
            }
            entryId = prefs.getString(K_ENTRY_ID, null);
            journalError = prefs.getBoolean(K_JOURNAL_ERROR, false);
            long now = System.currentTimeMillis();
            long pausedMs = prefs.getLong(K_PAUSED_MS, 0L)
                    + Math.max(0L, now - prefs.getLong(K_PAUSED_AT, now));
            prefs.edit()
                    .putString(K_STATE, STATE_RECORDING)
                    .putInt(K_SEGMENT, prefs.getInt(K_SEGMENT, 0) + 1)
                    .putLong(K_PAUSED_MS, pausedMs)
                    .putLong(K_PAUSED_AT, 0L)
                    .commit();
            running = true;
        }
        emitState(STATE_RECORDING, entryId, journalError);
        sync(context, true);
    }

    /** Any state → idle. The journal stays until the app acknowledges it. */
    public static void stop(Context context) {
        String entryId = finish(context);
        if (entryId != null && running) {
            sync(context, false);
        }
    }

    /**
     * Ends a recording whose service is not running in this process: after
     * the process died and the service was not restarted, nothing records
     * any more, and the app closes the entry at its last point.
     */
    public static void endIfOrphaned(Context context) {
        if (!running) {
            finish(context);
        }
    }

    /** Sets the state to idle; returns the entry that was recording, or null. */
    private static String finish(Context context) {
        String entryId;
        synchronized (TrackRecorderService.class) {
            SharedPreferences prefs = prefs(context);
            if (STATE_IDLE.equals(prefs.getString(K_STATE, STATE_IDLE))) {
                return null;
            }
            entryId = prefs.getString(K_ENTRY_ID, null);
            prefs.edit()
                    .putString(K_STATE, STATE_IDLE)
                    .remove(K_ENTRY_ID)
                    .commit();
        }
        emitState(STATE_IDLE, entryId, false);
        return entryId;
    }

    private static void emitState(String state, String entryId, boolean journalError) {
        Listener l = listener;
        if (l != null) {
            l.onStateChanged(state, entryId, journalError);
        }
    }

    /**
     * Has the service align with the preferences. {@code foregroundStart}
     * goes through startForegroundService, which a service that is not
     * running yet needs to be allowed to record.
     */
    private static void sync(Context context, boolean foregroundStart) {
        Intent intent = new Intent(context, TrackRecorderService.class).setAction(ACTION_SYNC);
        if (foregroundStart && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.startForegroundService(intent);
        } else {
            context.startService(intent);
        }
    }

    // ------------------------------------------------------------------
    // Service
    // ------------------------------------------------------------------

    @Override
    public void onCreate() {
        super.onCreate();
        locationManager = getSystemService(LocationManager.class);
        createNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            finish(this);
        }
        SharedPreferences prefs = prefs(this);
        String state;
        String entryId;
        int segment;
        synchronized (TrackRecorderService.class) {
            state = prefs.getString(K_STATE, STATE_IDLE);
            entryId = prefs.getString(K_ENTRY_ID, null);
            segment = prefs.getInt(K_SEGMENT, 0);
        }
        boolean idle = STATE_IDLE.equals(state) || entryId == null;
        boolean inForeground = mustEnterForeground(intent != null, idle) && enterForeground();
        if (idle) {
            shutDown(startId);
            return START_NOT_STICKY;
        }
        running = true;
        if (!inForeground) {
            // Without the foreground state the system stops location access
            // soon after; the recording ends at its last journaled point.
            finish(this);
            shutDown(startId);
            return START_NOT_STICKY;
        }
        if (!entryId.equals(syncedEntryId)) {
            syncedEntryId = entryId;
            syncedSegment = -1;
            raiseSeqAboveJournal(entryId);
        }
        if (segment != syncedSegment) {
            syncedSegment = segment;
            filter.reset();
            hasLastPoint = false;
        }
        if (STATE_RECORDING.equals(state)) {
            startListening();
        } else {
            stopListening();
        }
        handler.removeCallbacks(refresher);
        refresher.run();
        return START_STICKY;
    }

    /**
     * Whether a start command enters the foreground before anything else.
     * Every intent may come from startForegroundService, which obliges the
     * service to call startForeground before it stops, even when the
     * preferences are already idle (a stop that follows a start before the
     * service runs); the system ends an app that breaks this from API 28.
     * A null intent is a sticky restart, which carries no such obligation and
     * enters the foreground only to go on recording.
     */
    static boolean mustEnterForeground(boolean hasIntent, boolean idle) {
        return hasIntent || !idle;
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(refresher);
        stopListening();
        synchronized (TrackRecorderService.class) {
            // A recording state here means a start committed after this
            // service's last command, whose service instance comes next: the
            // flag stays set so the plugin does not end it as an orphan.
            if (STATE_IDLE.equals(prefs(this).getString(K_STATE, STATE_IDLE))) {
                running = false;
            }
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    /**
     * Stops the service unless a start newer than {@code startId} is pending:
     * stopSelfResult ignores a stale id, so a start requested meanwhile keeps
     * this instance, and its own command enters the foreground again. The
     * synced entry is forgotten, so that command recounts the seq from the
     * journal even for the same entry id.
     */
    private void shutDown(int startId) {
        handler.removeCallbacks(refresher);
        stopListening();
        syncedEntryId = null;
        syncedSegment = -1;
        hasLastPoint = false;
        if (stopSelfResult(startId) && foreground) {
            stopForeground(STOP_FOREGROUND_REMOVE);
            foreground = false;
        }
    }

    /** The next seq is above both the stored counter and the journal's last point. */
    private void raiseSeqAboveJournal(String entryId) {
        long journalMax = 0L;
        try {
            journalMax = journal(this).lastSeq(entryId);
        } catch (Exception e) {
            Log.w(TAG, "journal unreadable at restart: " + e.getClass().getSimpleName());
        }
        synchronized (TrackRecorderService.class) {
            SharedPreferences prefs = prefs(this);
            if (journalMax > prefs.getLong(K_SEQ, 0L)) {
                prefs.edit().putLong(K_SEQ, journalMax).commit();
            }
        }
    }

    // ------------------------------------------------------------------
    // Location
    // ------------------------------------------------------------------

    private void startListening() {
        if (listening || locationManager == null) {
            return;
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION)
                != PackageManager.PERMISSION_GRANTED) {
            Log.w(TAG, "fine location not granted, no fixes");
            return;
        }
        try {
            locationManager.requestLocationUpdates(
                    LocationManager.GPS_PROVIDER, GPS_INTERVAL_MS, 0f, this, Looper.getMainLooper());
            listening = true;
        } catch (SecurityException | IllegalArgumentException e) {
            Log.w(TAG, "location updates refused: " + e.getMessage());
        }
    }

    private void stopListening() {
        if (listening && locationManager != null) {
            locationManager.removeUpdates(this);
        }
        listening = false;
    }

    @Override
    public void onLocationChanged(Location location) {
        float accuracy = location.hasAccuracy() ? location.getAccuracy() : Float.MAX_VALUE;
        if (!filter.accept(location.getLatitude(), location.getLongitude(), accuracy)) {
            return;
        }
        String entryId;
        JSONObject point;
        boolean journaled = true;
        boolean firstJournalError = false;
        synchronized (TrackRecorderService.class) {
            SharedPreferences prefs = prefs(this);
            if (!STATE_RECORDING.equals(prefs.getString(K_STATE, STATE_IDLE))) {
                return;
            }
            entryId = prefs.getString(K_ENTRY_ID, null);
            if (entryId == null) {
                return;
            }
            long seq = prefs.getLong(K_SEQ, 0L) + 1;
            int segment = prefs.getInt(K_SEGMENT, 0);
            float distanceM = prefs.getFloat(K_DISTANCE_M, 0f);
            if (hasLastPoint && segment == syncedSegment) {
                distanceM += (float) TrackFilter.distanceM(
                        lastLat, lastLon, location.getLatitude(), location.getLongitude());
            }
            try {
                point = new JSONObject();
                point.put("seq", seq);
                point.put("t", location.getTime());
                point.put("lat", location.getLatitude());
                point.put("lon", location.getLongitude());
                point.put("alt", location.hasAltitude() ? location.getAltitude() : JSONObject.NULL);
                point.put("acc", (double) accuracy);
                point.put("speed", location.hasSpeed() ? (double) location.getSpeed() : JSONObject.NULL);
                point.put("segment", segment);
            } catch (JSONException e) {
                Log.e(TAG, "point not built: " + e.getMessage());
                return;
            }
            try {
                journal(this).append(entryId, point);
            } catch (Exception e) {
                Log.e(TAG, "point not journaled: " + e.getClass().getSimpleName());
                journaled = false;
                firstJournalError = !prefs.getBoolean(K_JOURNAL_ERROR, false);
            }
            SharedPreferences.Editor edit = prefs.edit()
                    .putLong(K_SEQ, seq)
                    .putFloat(K_DISTANCE_M, distanceM);
            if (!journaled) {
                edit.putBoolean(K_JOURNAL_ERROR, true);
            }
            edit.apply();
            hasLastPoint = true;
            syncedSegment = segment;
            lastLat = location.getLatitude();
            lastLon = location.getLongitude();
        }
        if (firstJournalError) {
            emitState(STATE_RECORDING, entryId, true);
            refreshNotification();
        }
        Listener l = listener;
        if (l != null) {
            l.onPoint(entryId, point, journaled);
        }
    }

    @Override
    public void onStatusChanged(String provider, int status, Bundle extras) {
        // Required before API 29; provider status is not used.
    }

    @Override
    public void onProviderEnabled(String provider) {}

    @Override
    public void onProviderDisabled(String provider) {}

    // ------------------------------------------------------------------
    // Notification
    // ------------------------------------------------------------------

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null || manager.getNotificationChannel(CHANNEL_ID) != null) {
            return;
        }
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, getString(R.string.track_channel_name), NotificationManager.IMPORTANCE_LOW);
        channel.setShowBadge(false);
        manager.createNotificationChannel(channel);
    }

    /** False when the system refuses the foreground state (e.g. location not allowed). */
    private boolean enterForeground() {
        try {
            Notification notification = buildNotification();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIF_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            } else {
                startForeground(NOTIF_ID, notification);
            }
            foreground = true;
            return true;
        } catch (RuntimeException e) {
            Log.e(TAG, "foreground refused: " + e.getMessage());
            return false;
        }
    }

    /** "<km, 2 decimals> km · <h:mm:ss>", elapsed time without user pauses. */
    static String notificationText(double distanceM, long elapsedMs) {
        long s = Math.max(0L, elapsedMs / 1000L);
        return String.format(Locale.ROOT, "%.2f km · %d:%02d:%02d",
                distanceM / 1000.0, s / 3600, (s / 60) % 60, s % 60);
    }

    /** Title of the notification: a journal error outranks the state. */
    static int notificationTitle(boolean paused, boolean journalError) {
        if (journalError) {
            return R.string.track_journal_error;
        }
        return paused ? R.string.track_paused : R.string.track_recording;
    }

    private Notification buildNotification() {
        SharedPreferences prefs = prefs(this);
        boolean paused = STATE_PAUSED.equals(prefs.getString(K_STATE, STATE_IDLE));
        boolean journalError = prefs.getBoolean(K_JOURNAL_ERROR, false);
        long now = System.currentTimeMillis();
        long end = paused ? prefs.getLong(K_PAUSED_AT, now) : now;
        long elapsedMs = end - prefs.getLong(K_STARTED_AT, now) - prefs.getLong(K_PAUSED_MS, 0L);

        Intent stopIntent = new Intent(this, TrackRecorderService.class).setAction(ACTION_STOP);
        PendingIntent stopPending = PendingIntent.getService(
                this, 1, stopIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle(getString(notificationTitle(paused, journalError)))
                .setContentText(notificationText(prefs.getFloat(K_DISTANCE_M, 0f), elapsedMs))
                .setSmallIcon(android.R.drawable.ic_menu_mylocation)
                .setOngoing(true)
                .setSilent(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .addAction(android.R.drawable.ic_menu_close_clear_cancel,
                        getString(R.string.track_stop), stopPending)
                .build();
    }

    private void refreshNotification() {
        if (!foreground) {
            return;
        }
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null) {
            manager.notify(NOTIF_ID, buildNotification());
        }
    }
}
