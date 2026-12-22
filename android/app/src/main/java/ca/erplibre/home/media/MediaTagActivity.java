package ca.erplibre.home.media;

import android.app.Activity;
import android.content.ComponentName;
import android.media.AudioManager;
import android.nfc.NdefMessage;
import android.nfc.NdefRecord;
import android.nfc.NfcAdapter;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.WindowManager;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.OptIn;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionCommand;
import androidx.media3.session.SessionResult;
import androidx.media3.session.SessionToken;

import ca.erplibre.home.nfc.NfcLaunchGuard;
import ca.erplibre.home.nfc.NfcPlugin;

import com.google.common.util.concurrent.FutureCallback;
import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;

import org.json.JSONObject;

/**
 * Runs the action of a media tag touched while the app is closed or in the
 * background, and finishes: Android dispatches an NDEF message whose first
 * record is of the external type MediaTag.TYPE here, and the app's main
 * screen, its unlock and its web layer are never started.
 *
 * Trust: nothing of the intent is read but a media tag that passed
 * NfcLaunchGuard (a fresh intent carrying a Tag, not replayed from Recents
 * nor already handled), and of it only the first record, through
 * MediaTag.ofRecord. A record of another type finishes without a word; an
 * unreadable media record says tag_unreadable. The activity is exported:
 * an intent that passes the guard with a forged Tag parcel can do no more
 * than a real tag, that is play an album of the library or step the music
 * volume. The player opens only the files its own guard accepts.
 *
 * Route (TagRoute): volume down and up step the music stream here, its
 * panel shown, without the player; next and previous with no player
 * running say tag_nothing; play/pause and an album bind a MediaController
 * and send PlayerCommands.TAG with the tag's text.
 *
 * Visible and translucent: Android 12 and later let an app start a
 * foreground service only while it has a visible activity (or shortly
 * after). Media3 makes that start on the main looper turns after playback
 * begins, so after a success the activity stays AFTER_RESULT_MS more. Its
 * task is its own (empty taskAffinity), so the app's task is not brought
 * forward, and it is left out of Recents and of history.
 *
 * Touches: the window is FLAG_NOT_TOUCHABLE and of alpha 0. Android 12 and
 * later block a touch that passes through a non-touchable window of
 * another uid unless that window is fully transparent, so the screen
 * behind (the launcher, another app) stays usable during the wait. The
 * alpha changes nothing to the activity being resumed, which is what the
 * foreground-start rule reads.
 *
 * Lock screen: most phones read NFC tags only on an unlocked screen, so
 * « app closed » means « phone unlocked » there. Where the phone reads them
 * locked, the activity shows over the keyguard (setShowWhenLocked from API
 * 27, FLAG_SHOW_WHEN_LOCKED below) so it stays visible for the foreground
 * start; it never turns the screen on nor dismisses the keyguard, and the
 * phone stays locked.
 *
 * Timing: TIMEOUT_MS from onCreate bounds the connection and the album's
 * load. Past it, a TAG already sent is superseded by TAG_CANCEL, so a slow
 * load that completes later plays nothing, and tag_failed is said; a
 * connection that completes after it sends nothing. One outcome per
 * activity (done). A failure says its TagNotice at once and finishes;
 * superseded says nothing. An activity finished early (it is noHistory,
 * so leaving it finishes it) releases its controller and says nothing
 * more; a TAG already sent goes on.
 *
 * Notices: a notification on the player's channel (PlayerNotice.tagFailed)
 * that opens the app; nothing_playing, and any notice while the app may
 * not post notifications, is a message (Toast) on the application
 * context instead, so it outlives the activity.
 *
 * An activity rebuilt from saved state marks its intent handled and
 * finishes: the tag was already run.
 */
@OptIn(markerClass = UnstableApi.class)
public class MediaTagActivity extends Activity {

    /** Longest wait, from onCreate, for the connection and the player's answer. */
    static final long TIMEOUT_MS = 8_000;
    /** How long the activity stays visible after a success, for the player's foreground start. */
    static final long AFTER_RESULT_MS = 1_500;

    private static final String TAG = "MediaTagActivity";

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable timeout = this::timedOut;

    /** The player's mirrored texts; read once a media record is found. */
    private PlayerStrings strings;
    /** The album name the tag carries, for {name}; null for a control tag. */
    private String name;
    /** The connection to the player; null before connect. */
    private ListenableFuture<MediaController> future;
    /** The connected controller; null before the connection. */
    private MediaController controller;
    /** True once TAG is sent. */
    private boolean sent;
    /** True once the outcome is decided, or the activity destroyed: nothing more is sent or said. */
    private boolean done;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE);
        WindowManager.LayoutParams lp = getWindow().getAttributes();
        lp.alpha = 0f;
        getWindow().setAttributes(lp);
        showOverLockScreen();
        if (savedInstanceState != null) {
            NfcPlugin.markLaunchHandled(getIntent());
            finish();
            return;
        }
        if (!NfcAdapter.ACTION_NDEF_DISCOVERED.equals(getIntent().getAction())) {
            finish();
            return;
        }
        NdefMessage message = NfcLaunchGuard.take(new MediaTagIntent(getIntent()));
        NdefRecord record = MediaTagIntent.firstRecord(message);
        if (record == null) {
            finish();
            return;
        }
        strings = PlayerStrings.read(PlayerPrefs.of(this));
        MediaTag tag;
        try {
            tag = MediaTag.ofRecord(record.getTnf(), record.getType(), record.getPayload());
        } catch (IllegalArgumentException e) {
            if ("not_media".equals(e.getMessage())) finish();
            else fail(TagNotice.of("invalid_arguments"));
            return;
        }
        name = tag.name;
        switch (TagRoute.of(tag.action, MediaPlaybackService.running())) {
            case UP:
                stepVolume("up");
                finish();
                return;
            case DOWN:
                stepVolume("down");
                finish();
                return;
            case NOTHING:
                fail(TagNotice.of("nothing_playing"));
                return;
            case SESSION:
            default:
                handler.postDelayed(timeout, TIMEOUT_MS);
                connect(tag.encode());
        }
    }

    @Override
    protected void onDestroy() {
        done = true;
        handler.removeCallbacksAndMessages(null);
        controller = null;
        if (future != null) MediaController.releaseFuture(future);
        future = null;
        super.onDestroy();
    }

    /** Shows the activity over the keyguard, without turning the screen on or unlocking. */
    @SuppressWarnings("deprecation")
    private void showOverLockScreen() {
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
        }
    }

    /** One step of the music stream in direction ("up" or "down"), Android's volume panel shown. */
    private void stepVolume(String direction) {
        AudioManager audio = (AudioManager) getSystemService(AUDIO_SERVICE);
        if (audio == null) return;
        try {
            audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, VolumeStep.adjustOf(direction),
                AudioManager.FLAG_SHOW_UI);
        } catch (SecurityException e) {
            // Do Not Disturb refuses the change: the volume stays where it is.
            Log.w(TAG, "volume: " + e);
        }
    }

    /** Binds the player's session; once connected, sends TAG with text. Main looper. */
    private void connect(String text) {
        SessionToken token = new SessionToken(this, new ComponentName(this, MediaPlaybackService.class));
        future = new MediaController.Builder(this, token)
            .setApplicationLooper(getMainLooper())
            .buildAsync();
        Futures.addCallback(future, new FutureCallback<MediaController>() {
            @Override
            public void onSuccess(MediaController c) {
                connected(c, text);
            }

            @Override
            public void onFailure(@NonNull Throwable t) {
                fail(TagNotice.FAILED);
            }
        }, ContextCompat.getMainExecutor(this));
    }

    /**
     * Sends TAG with the tag's text, {"text": …} under KEY_JSON, unless the
     * outcome is already decided (a timeout): the controller then goes with
     * onDestroy's release. Main looper.
     */
    private void connected(MediaController c, String text) {
        if (done) {
            return;
        }
        controller = c;
        Bundle args = new Bundle();
        args.putString(PlayerCommands.KEY_JSON, "{\"text\":" + JSONObject.quote(text) + "}");
        sent = true;
        Futures.addCallback(c.sendCustomCommand(new SessionCommand(PlayerCommands.TAG, Bundle.EMPTY), args),
            new FutureCallback<SessionResult>() {
                @Override
                public void onSuccess(SessionResult r) {
                    answered(r);
                }

                @Override
                public void onFailure(@NonNull Throwable t) {
                    fail(TagNotice.FAILED);
                }
            }, ContextCompat.getMainExecutor(this));
    }

    /**
     * The player's answer to TAG: a success finishes after AFTER_RESULT_MS,
     * so the player's foreground start happens while the activity is
     * visible; a failure says the notice of its code. Main looper.
     */
    private void answered(SessionResult r) {
        if (done) return;
        if (r.resultCode == SessionResult.RESULT_SUCCESS) {
            done = true;
            handler.removeCallbacks(timeout);
            handler.postDelayed(this::finish, AFTER_RESULT_MS);
            return;
        }
        fail(TagNotice.of(r.extras.getString(PlayerCommands.KEY_CODE)));
    }

    /**
     * TIMEOUT_MS passed without an answer: a TAG already sent is
     * superseded, so its album never starts later, then tag_failed. Main
     * looper.
     */
    private void timedOut() {
        if (done) return;
        MediaController c = controller;
        if (sent && c != null && c.isConnected()) {
            c.sendCustomCommand(new SessionCommand(PlayerCommands.TAG_CANCEL, Bundle.EMPTY), Bundle.EMPTY);
        }
        fail(TagNotice.FAILED);
    }

    /** Decides the outcome: says n (nothing when null) and finishes, once. Main looper. */
    private void fail(TagNotice.Notice n) {
        if (done) return;
        done = true;
        handler.removeCallbacks(timeout);
        if (n != null) say(n);
        finish();
    }

    /**
     * Says n with the tag's album name: a notification that opens the app,
     * or a message when n is one or the app may not post notifications.
     */
    private void say(TagNotice.Notice n) {
        String text = TagNotice.text(strings, n.key, name);
        boolean enabled = NotificationManagerCompat.from(this).areNotificationsEnabled();
        if (TagNotice.asToast(n, enabled)) {
            Toast.makeText(getApplicationContext(), text, n.toast ? Toast.LENGTH_SHORT : Toast.LENGTH_LONG).show();
        } else {
            PlayerNotice.tagFailed(getApplicationContext(), strings, text);
        }
    }
}
