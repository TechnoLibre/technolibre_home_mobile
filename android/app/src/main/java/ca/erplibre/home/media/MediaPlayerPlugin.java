package ca.erplibre.home.media;

import android.content.ComponentName;
import android.content.Context;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;

import androidx.annotation.NonNull;
import androidx.annotation.OptIn;
import androidx.core.content.ContextCompat;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionCommand;
import androidx.media3.session.SessionError;
import androidx.media3.session.SessionResult;
import androidx.media3.session.SessionToken;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import com.google.common.util.concurrent.FutureCallback;
import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;

import com.getcapacitor.JSArray;

import ca.erplibre.home.PipAspect;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;

/**
 * The app's side of MediaPlaybackService: a Media3 MediaController bound
 * to the service, which this plugin drives for the WebView.
 *
 * Binding: the service is bound for a command (connect() on the first
 * one), or at load() and handleOnResume() when it already runs and no
 * controller exists, as when a headset's Play started it while the WebView
 * stayed alive. Binding a running service starts nothing; state() with no
 * running service and no controller answers inactive without binding.
 *
 * Threading: the controller is built for the main looper and every call
 * on it runs there (onMain). onMain never waits: it runs its task once the
 * connection's future completes, and rejects unavailable after
 * CONNECT_TIMEOUT_MS without one; a connection still pending then is
 * dropped, so the next command connects again. A disconnection (the
 * service destroyed) releases the controller and sends state {active:
 * false}; the next command or resume connects again.
 *
 * playAlbum sends the call's data as one JSON string in the PLAY_ALBUM
 * custom command and rejects with the code the service answers
 * (invalid_arguments, not_found, denied, uri_not_allowed, empty, failed,
 * superseded). stop sends STOP. resumeLast sends RESUME_LAST and rejects
 * no_session at once when the prefs hold no last session; forgetRoot and
 * dismiss send FORGET_ROOT and DISMISS when a service runs or a controller
 * exists, else write the player's prefs directly (ResumeStore). positions
 * and lastSession read those prefs and never bind the service. The other
 * player commands go to the
 * controller as they are; seekTo, setShuffle and setRepeat reject
 * invalid_arguments for a missing or bad value. volume and adjustVolume
 * read and step Android's music stream, with its volume panel shown, and
 * need no service. tagAction runs a media tag's action as a tag touched
 * with the app closed does: its volume steps the stream without the
 * service, its other actions go to the service's TAG. mirrorLibrary
 * writes the library's roots and albums (LibraryMirror) and the player's
 * texts on a background executor, for the media tags read with the app
 * closed, and binds nothing. tagLock and setTagLock read and write the
 * mode of those tags on a locked phone (TagLock) in the player's prefs,
 * and bind nothing.
 *
 * Video: setVideoMode places the current video in a VideoOverlay above
 * the WebView, made with the connected controller at the first mode that
 * shows something; "inline" converts the page's box from CSS px to host
 * pixels (OverlayRect). With no service and no controller there is no
 * video: the mode hides the overlay and binds nothing. The overlay goes
 * with the controller on a disconnection, and with the plugin; the
 * activity's stop, start and resume reach it (onHostStop, onHostStart,
 * onHostResume).
 *
 * Picture-in-picture: after each state event and each mode change,
 * updatePip gives the activity PiP params (PipControl, API 31+) whose
 * auto-enter is on exactly while a video plays in a mode other than
 * none; on API 26 to 30, MainActivity's onUserLeaveHint calls
 * onUserLeaveHint here, which enters PiP in that same case. MainActivity
 * hands each PiP change to onPipModeChanged, for the overlay.
 *
 * Events: state, the PlayerState of the controller after each change of
 * the player or of the session extras (the album); trackSkipped, the
 * service's TRACK_SKIPPED {fileName, code}; positionSaved, its
 * POSITION_SAVED {albumId, rootId, fileName, positionMs, updatedAt};
 * videoMode {mode, by}, a mode the overlay entered by itself (by tap,
 * close or exit_full).
 */
@OptIn(markerClass = UnstableApi.class)
@CapacitorPlugin(name = "MediaPlayer")
public class MediaPlayerPlugin extends Plugin {

    /** Longest wait for the controller's connection before a command rejects unavailable. */
    static final long CONNECT_TIMEOUT_MS = 5_000;

    private static final String UNAVAILABLE = "unavailable";
    private static final String INVALID = "invalid_arguments";

    private final Handler handler = new Handler(Looper.getMainLooper());

    /** Writes the library's mirror off the main looper, one at a time and in the order sent. */
    private final ExecutorService mirrors = Executors.newSingleThreadExecutor();

    /** The connection under way or made; null when none. Main looper only. */
    private ListenableFuture<MediaController> controllerFuture;
    /** The controller of controllerFuture once connected; null before and after. Main looper only. */
    private MediaController connected;
    /** Set by handleOnDestroy; no connection is made after it. Main looper only. */
    private boolean destroyed;
    /** The video above the WebView, made for the connected controller; null before and after. Main looper only. */
    private VideoOverlay overlay;
    /** The PiP params last given to the activity, "wants:aspect"; null before the first. Main looper only. */
    private String pipParams;

    /** A command for a connected controller; runs on the main looper and settles its call itself. */
    private interface ControllerTask {
        void run(MediaController controller);
    }

    @Override
    public void load() {
        if (MediaPlaybackService.running()) handler.post(this::joinRunning);
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (overlay != null) overlay.onHostResume();
        if (MediaPlaybackService.running()) {
            handler.post(() -> {
                if (!destroyed && controllerFuture == null && MediaPlaybackService.running()) connect();
            });
        }
    }

    /** Outside picture-in-picture, a stopped activity leaves the sound alone. */
    @Override
    protected void handleOnStop() {
        super.handleOnStop();
        if (overlay != null) overlay.onHostStop(getActivity().isInPictureInPictureMode());
    }

    @Override
    protected void handleOnStart() {
        super.handleOnStart();
        if (overlay != null) overlay.onHostStart();
    }

    @Override
    protected void handleOnDestroy() {
        destroyed = true;
        mirrors.shutdown();
        releaseOverlay();
        ListenableFuture<MediaController> future = controllerFuture;
        connected = null;
        controllerFuture = null;
        if (future != null) MediaController.releaseFuture(future);
        super.handleOnDestroy();
    }

    /** Takes the video overlay out of the window, if there is one. Main looper. */
    private void releaseOverlay() {
        if (overlay == null) return;
        overlay.release();
        overlay = null;
    }

    /** A mode the overlay entered by itself, sent to the page. Main looper. */
    private void overlayChanged(String mode, String by) {
        updatePip();
        notifyListeners("videoMode", new JSObject().put("mode", mode).put("by", by));
    }

    /**
     * Whether leaving the app now should keep the video in
     * picture-in-picture: the connected controller plays a video item
     * that the overlay shows. Main looper.
     */
    private boolean wantsPip() {
        MediaController c = connected;
        if (c == null || overlay == null) return false;
        boolean video = MediaKinds.VIDEO.equals(PlayerModes.kindOf(c.getMediaMetadata().mediaType));
        return PipControl.wants(video, c.isPlaying(), overlay.mode());
    }

    /** Gives the activity the PiP params of now when they changed (PipControl.update, API 31+). Main looper. */
    private void updatePip() {
        boolean wants = wantsPip();
        PipAspect aspect = overlay == null ? PipAspect.of(null, null) : overlay.aspect();
        String params = wants + ":" + aspect;
        if (params.equals(pipParams)) return;
        pipParams = params;
        PipControl.update(getActivity(), wants, aspect);
    }

    /**
     * Called by MainActivity's onUserLeaveHint (Home or another app): on
     * API 26 to 30, enters picture-in-picture while a video plays and
     * shows; from API 31 Android enters it from the params of updatePip.
     * Main looper.
     */
    public void onUserLeaveHint() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S || !wantsPip()) return;
        PipControl.enter(getActivity(), overlay.aspect());
    }

    /** Called by MainActivity at each picture-in-picture entry (active) and exit. Main looper. */
    public void onPipModeChanged(boolean active) {
        if (overlay != null) overlay.onPip(active);
    }

    /** Connects to the service already running when no controller exists. Main looper. */
    private void joinRunning() {
        if (!destroyed && controllerFuture == null && MediaPlaybackService.running()) connect();
    }

    /**
     * Starts the connection to the service, which binds it (and creates it
     * when it does not run). Once connected, the controller's changes are
     * sent as state events, the first one at once. Main looper.
     */
    private void connect() {
        Context context = getContext();
        SessionToken token = new SessionToken(context, new ComponentName(context, MediaPlaybackService.class));
        ListenableFuture<MediaController> future = new MediaController.Builder(context, token)
            .setApplicationLooper(Looper.getMainLooper())
            .setListener(new ControllerEvents())
            .buildAsync();
        controllerFuture = future;
        Futures.addCallback(future, new FutureCallback<MediaController>() {
            @Override
            public void onSuccess(MediaController controller) {
                if (future != controllerFuture) return;
                connected = controller;
                controller.addListener(new Player.Listener() {
                    @Override
                    public void onEvents(@NonNull Player player, @NonNull Player.Events events) {
                        if (controller != connected) return;
                        updatePip();
                        notifyListeners("state", stateOf(controller));
                    }
                });
                notifyListeners("state", stateOf(controller));
            }

            @Override
            public void onFailure(@NonNull Throwable t) {
                if (future == controllerFuture) controllerFuture = null;
            }
        }, ContextCompat.getMainExecutor(context));
    }

    /**
     * Runs task on the main looper with the connected controller,
     * connecting first when needed. Rejects unavailable when the
     * connection fails or has not completed within CONNECT_TIMEOUT_MS; a
     * task that throws IllegalArgumentException rejects invalid_arguments,
     * any other failure failed. Each call is settled once.
     */
    private void onMain(PluginCall call, ControllerTask task) {
        handler.post(() -> {
            if (destroyed) {
                call.reject(UNAVAILABLE, UNAVAILABLE);
                return;
            }
            if (controllerFuture == null) connect();
            ListenableFuture<MediaController> future = controllerFuture;
            boolean[] settled = { false };
            Runnable timeout = () -> {
                if (settled[0]) return;
                settled[0] = true;
                if (future == controllerFuture && !future.isDone()) {
                    controllerFuture = null;
                    MediaController.releaseFuture(future);
                }
                call.reject(UNAVAILABLE, UNAVAILABLE);
            };
            handler.postDelayed(timeout, CONNECT_TIMEOUT_MS);
            Futures.addCallback(future, new FutureCallback<MediaController>() {
                @Override
                public void onSuccess(MediaController controller) {
                    if (settled[0]) return;
                    settled[0] = true;
                    handler.removeCallbacks(timeout);
                    if (controller != connected || !controller.isConnected()) {
                        call.reject(UNAVAILABLE, UNAVAILABLE);
                        return;
                    }
                    try {
                        task.run(controller);
                    } catch (IllegalArgumentException e) {
                        call.reject(INVALID, INVALID);
                    } catch (RuntimeException e) {
                        call.reject("MediaPlayer: " + e.getMessage(), "failed", e);
                    }
                }

                @Override
                public void onFailure(@NonNull Throwable t) {
                    if (settled[0]) return;
                    settled[0] = true;
                    handler.removeCallbacks(timeout);
                    call.reject(UNAVAILABLE, UNAVAILABLE);
                }
            }, ContextCompat.getMainExecutor(getContext()));
        });
    }

    /** Resolves call once the session answers result: success resolves, a failure rejects its KEY_CODE. */
    private void settle(PluginCall call, ListenableFuture<SessionResult> result) {
        settle(call, result, null);
    }

    /** As settle(call, result), success resolving ok when it is not null. */
    private void settle(PluginCall call, ListenableFuture<SessionResult> result, JSObject ok) {
        Futures.addCallback(result, new FutureCallback<SessionResult>() {
            @Override
            public void onSuccess(SessionResult r) {
                if (r.resultCode == SessionResult.RESULT_SUCCESS) {
                    if (ok == null) call.resolve();
                    else call.resolve(ok);
                    return;
                }
                String code = r.extras.getString(PlayerCommands.KEY_CODE);
                if (code == null || code.isEmpty()) code = "failed";
                call.reject(code, code);
            }

            @Override
            public void onFailure(@NonNull Throwable t) {
                call.reject("failed", "failed");
            }
        }, ContextCompat.getMainExecutor(getContext()));
    }

    @PluginMethod
    public void state(PluginCall call) {
        handler.post(() -> {
            if (controllerFuture == null && !MediaPlaybackService.running()) {
                call.resolve(inactive());
                return;
            }
            onMain(call, controller -> call.resolve(stateOf(controller)));
        });
    }

    @PluginMethod
    public void playAlbum(PluginCall call) {
        String json = call.getData().toString();
        onMain(call, controller -> {
            Bundle args = new Bundle();
            args.putString(PlayerCommands.KEY_JSON, json);
            settle(call, controller.sendCustomCommand(
                new SessionCommand(PlayerCommands.PLAY_ALBUM, Bundle.EMPTY), args));
        });
    }

    @PluginMethod
    public void play(PluginCall call) {
        onMain(call, controller -> {
            controller.play();
            call.resolve();
        });
    }

    @PluginMethod
    public void pause(PluginCall call) {
        onMain(call, controller -> {
            controller.pause();
            call.resolve();
        });
    }

    @PluginMethod
    public void next(PluginCall call) {
        onMain(call, controller -> {
            controller.seekToNext();
            call.resolve();
        });
    }

    @PluginMethod
    public void previous(PluginCall call) {
        onMain(call, controller -> {
            controller.seekToPrevious();
            call.resolve();
        });
    }

    @PluginMethod
    public void seekTo(PluginCall call) {
        double position = call.getData().optDouble("positionMs", Double.NaN);
        if (Double.isNaN(position) || Double.isInfinite(position) || position < 0) {
            call.reject(INVALID, INVALID);
            return;
        }
        long positionMs = Math.round(position);
        onMain(call, controller -> {
            controller.seekTo(positionMs);
            call.resolve();
        });
    }

    @PluginMethod
    public void setShuffle(PluginCall call) {
        Boolean on = call.getBoolean("on");
        if (on == null) {
            call.reject(INVALID, INVALID);
            return;
        }
        onMain(call, controller -> {
            controller.setShuffleModeEnabled(on);
            call.resolve();
        });
    }

    @PluginMethod
    public void setRepeat(PluginCall call) {
        int mode;
        try {
            mode = PlayerModes.repeatOf(call.getString("mode"));
        } catch (IllegalArgumentException e) {
            call.reject(INVALID, INVALID);
            return;
        }
        onMain(call, controller -> {
            controller.setRepeatMode(mode);
            call.resolve();
        });
    }

    /** Stops the player through the service's STOP; with no service and no controller there is nothing to stop. */
    @PluginMethod
    public void stop(PluginCall call) {
        handler.post(() -> {
            if (controllerFuture == null && !MediaPlaybackService.running()) {
                call.resolve();
                return;
            }
            onMain(call, controller -> settle(call, controller.sendCustomCommand(
                new SessionCommand(PlayerCommands.STOP, Bundle.EMPTY), Bundle.EMPTY)));
        });
    }

    /** The positions the service saved, by album id, read from its prefs. */
    @PluginMethod
    public void positions(PluginCall call) {
        JSArray positions = new JSArray();
        for (ResumeStore.Saved saved : new ResumeStore(PlayerPrefs.of(getContext())).positions()) {
            positions.put(saved.toJson());
        }
        call.resolve(new JSObject().put("positions", positions));
    }

    /** The last session kept in the service's prefs, single when it is one song alone, or null; starts nothing. */
    @PluginMethod
    public void lastSession(PluginCall call) {
        LastSession last = new ResumeStore(PlayerPrefs.of(getContext())).last();
        if (last == null) {
            call.resolve(new JSObject().put("session", JSONObject.NULL));
            return;
        }
        call.resolve(new JSObject().put("session", new JSObject()
            .put("album", last.album.toJson())
            .put("fileName", last.fileName)
            .put("positionMs", last.positionMs)
            .put("shuffle", last.shuffle)
            .put("repeat", last.repeat)
            .put("single", last.single)
            .put("title", last.title())));
    }

    /** Resumes the last session through RESUME_LAST; no_session without one, before any binding. */
    @PluginMethod
    public void resumeLast(PluginCall call) {
        if (new ResumeStore(PlayerPrefs.of(getContext())).last() == null) {
            call.reject("no_session", "no_session");
            return;
        }
        String json = call.getData().toString();
        onMain(call, controller -> {
            Bundle args = new Bundle();
            args.putString(PlayerCommands.KEY_JSON, json);
            settle(call, controller.sendCustomCommand(
                new SessionCommand(PlayerCommands.RESUME_LAST, Bundle.EMPTY), args));
        });
    }

    /**
     * Forgets a removed root: FORGET_ROOT when the service runs or a
     * controller exists (its album stops), else its positions and last
     * session go from the prefs directly.
     */
    @PluginMethod
    public void forgetRoot(PluginCall call) {
        String rootId = call.getString("rootId");
        if (rootId == null || rootId.isEmpty()) {
            call.reject(INVALID, INVALID);
            return;
        }
        String json = call.getData().toString();
        handler.post(() -> {
            if (controllerFuture == null && !MediaPlaybackService.running()) {
                new ResumeStore(PlayerPrefs.of(getContext())).forgetRoot(rootId);
                call.resolve();
                return;
            }
            onMain(call, controller -> {
                Bundle args = new Bundle();
                args.putString(PlayerCommands.KEY_JSON, json);
                settle(call, controller.sendCustomCommand(
                    new SessionCommand(PlayerCommands.FORGET_ROOT, Bundle.EMPTY), args));
            });
        });
    }

    /**
     * Puts the last queue away: DISMISS when the service runs or a
     * controller exists, else the last session goes from the prefs.
     */
    @PluginMethod
    public void dismiss(PluginCall call) {
        handler.post(() -> {
            if (controllerFuture == null && !MediaPlaybackService.running()) {
                new ResumeStore(PlayerPrefs.of(getContext())).clearLast();
                call.resolve();
                return;
            }
            onMain(call, controller -> settle(call, controller.sendCustomCommand(
                new SessionCommand(PlayerCommands.DISMISS, Bundle.EMPTY), Bundle.EMPTY)));
        });
    }

    /**
     * Copies the library for the media tags read with the app closed:
     * roots [{id, kind, uri, name}] and albums [{id, rootId, relPath,
     * name}] into LibraryMirror, the texts of strings into PlayerStrings.
     * Writes on the mirrors executor, one write after the other, and
     * resolves once both are stored; never binds the service. Rejects
     * invalid_arguments for a missing array or more than
     * LibraryMirror.MAX_ALBUMS albums, failed once the plugin is destroyed.
     */
    @PluginMethod
    public void mirrorLibrary(PluginCall call) {
        JSArray roots = call.getArray("roots");
        JSArray albums = call.getArray("albums");
        JSObject strings = call.getObject("strings");
        if (roots == null || albums == null || albums.length() > LibraryMirror.MAX_ALBUMS) {
            call.reject(INVALID, INVALID);
            return;
        }
        Context context = getContext().getApplicationContext();
        try {
            mirrors.execute(() -> {
                try {
                    LibraryMirror.of(context).write(roots, albums, System.currentTimeMillis());
                    PlayerStrings.write(PlayerPrefs.of(context), PlayRequest.strings(strings));
                } catch (IllegalArgumentException e) {
                    call.reject(INVALID, INVALID);
                    return;
                }
                call.resolve();
            });
        } catch (RejectedExecutionException e) {
            call.reject("failed", "failed");
        }
    }

    /**
     * The mode of a media tag touched on a locked phone, {mode: "play" |
     * "unlock"}, "play" when none was stored; reads the player's prefs and
     * binds nothing.
     */
    @PluginMethod
    public void tagLock(PluginCall call) {
        call.resolve(new JSObject().put("mode", TagLock.read(PlayerPrefs.of(getContext()))));
    }

    /**
     * Stores the mode of a media tag touched on a locked phone, read by
     * MediaTagActivity with the app closed. Rejects invalid_arguments,
     * writing nothing, for a mode other than "play" or "unlock"; binds
     * nothing.
     */
    @PluginMethod
    public void setTagLock(PluginCall call) {
        String mode = call.getString("mode");
        if (!TagLock.isMode(mode)) {
            call.reject(INVALID, INVALID);
            return;
        }
        TagLock.write(PlayerPrefs.of(getContext()), mode);
        call.resolve();
    }

    /**
     * Places the video: mode none, inline (with rect {x, y, width,
     * height}, CSS px from the WebView's corner), full or floating.
     * Rejects invalid_arguments for another mode, or inline without a
     * rect of four finite numbers, its size positive. Binds nothing when
     * no service runs and no controller exists.
     */
    @PluginMethod
    public void setVideoMode(PluginCall call) {
        String mode = call.getString("mode");
        double[] css = cssRect(call.getObject("rect"));
        if (!VideoOverlay.isMode(mode) || (VideoOverlay.INLINE.equals(mode) && css == null)) {
            call.reject(INVALID, INVALID);
            return;
        }
        handler.post(() -> {
            if (overlay == null && VideoOverlay.NONE.equals(mode)) {
                call.resolve();
                return;
            }
            if (controllerFuture == null && !MediaPlaybackService.running()) {
                if (overlay != null) overlay.apply(VideoOverlay.NONE, null);
                updatePip();
                call.resolve();
                return;
            }
            onMain(call, controller -> {
                View webView = getBridge().getWebView();
                PlayerStrings strings = PlayerStrings.read(PlayerPrefs.of(getContext()));
                if (overlay == null) {
                    overlay = new VideoOverlay(getActivity(), webView, controller, strings, this::overlayChanged);
                } else {
                    overlay.setStrings(strings);
                }
                int[] rectPx = null;
                if (VideoOverlay.INLINE.equals(mode)) {
                    int[] webAt = new int[2];
                    webView.getLocationInWindow(webAt);
                    int[] hostAt = new int[2];
                    overlay.host().getLocationInWindow(hostAt);
                    // A host not over the WebView yet is placed there at its next layout.
                    int[] offset = overlay.overWebView() ? OverlayRect.offset(webAt, hostAt) : new int[] {0, 0};
                    rectPx = OverlayRect.toPixels(css[0], css[1], css[2], css[3],
                        getContext().getResources().getDisplayMetrics().density, offset[0], offset[1]);
                }
                overlay.apply(mode, rectPx);
                updatePip();
                call.resolve();
            });
        });
    }

    /** {x, y, width, height} of a rect object of four finite numbers with a positive size; null otherwise. */
    private static double[] cssRect(JSObject rect) {
        if (rect == null) return null;
        double[] out = new double[4];
        String[] keys = {"x", "y", "width", "height"};
        for (int i = 0; i < keys.length; i++) {
            double v = rect.optDouble(keys[i], Double.NaN);
            if (Double.isNaN(v) || Double.isInfinite(v)) return null;
            out[i] = v;
        }
        return out[2] > 0 && out[3] > 0 ? out : null;
    }

    @PluginMethod
    public void volume(PluginCall call) {
        AudioManager audio = audio();
        if (audio == null) {
            call.reject(UNAVAILABLE, UNAVAILABLE);
            return;
        }
        call.resolve(level(audio));
    }

    @PluginMethod
    public void adjustVolume(PluginCall call) {
        stepVolume(call, call.getString("direction"), null);
    }

    /**
     * Steps the music stream once in direction ("up" or "down"), Android's
     * volume panel shown, and resolves call with the new {level, max},
     * plus done when it is not null. Rejects invalid_arguments for another
     * direction, unavailable without an AudioManager, denied when Android
     * refuses the change. Needs no service.
     */
    private void stepVolume(PluginCall call, String direction, String done) {
        int step;
        try {
            step = VolumeStep.adjustOf(direction);
        } catch (IllegalArgumentException e) {
            call.reject(INVALID, INVALID);
            return;
        }
        AudioManager audio = audio();
        if (audio == null) {
            call.reject(UNAVAILABLE, UNAVAILABLE);
            return;
        }
        try {
            audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, step, AudioManager.FLAG_SHOW_UI);
        } catch (SecurityException e) {
            call.reject("denied", "denied");
            return;
        }
        JSObject out = level(audio);
        if (done != null) out.put("done", done);
        call.resolve(out);
    }

    /**
     * Runs the action of the media tag text, as a tag touched with the app
     * closed does (TagRoute): volume down or up steps the music stream and
     * resolves {done: "volume", level, max} without the service; next and
     * previous with no service running reject nothing_playing; the other
     * actions go to the service's TAG with the text as it is, which parses
     * it again, and resolve {done: "session"} or reject the service's
     * code (nothing_playing, or a resumed queue's not_found, denied,
     * uri_not_allowed, empty, superseded, failed). A text MediaTag
     * refuses rejects invalid_arguments before any binding.
     */
    @PluginMethod
    public void tagAction(PluginCall call) {
        String text = call.getString("text");
        MediaTag tag;
        try {
            tag = MediaTag.parse(text);
        } catch (IllegalArgumentException e) {
            call.reject(INVALID, INVALID);
            return;
        }
        switch (TagRoute.of(tag.action, MediaPlaybackService.running())) {
            case UP:
                stepVolume(call, "up", "volume");
                return;
            case DOWN:
                stepVolume(call, "down", "volume");
                return;
            case NOTHING:
                call.reject("nothing_playing", "nothing_playing");
                return;
            case SESSION:
            default:
                String json = new JSObject().put("text", text).toString();
                onMain(call, controller -> {
                    Bundle args = new Bundle();
                    args.putString(PlayerCommands.KEY_JSON, json);
                    settle(call, controller.sendCustomCommand(
                        new SessionCommand(PlayerCommands.TAG, Bundle.EMPTY), args),
                        new JSObject().put("done", "session"));
                });
        }
    }

    private AudioManager audio() {
        return (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
    }

    /** {level, max} of the music stream. */
    private static JSObject level(AudioManager audio) {
        return new JSObject()
            .put("level", audio.getStreamVolume(AudioManager.STREAM_MUSIC))
            .put("max", audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
    }

    /** The PlayerState of no service: inactive, nothing queued. */
    private static JSObject inactive() {
        return new JSObject()
            .put("active", false)
            .put("playing", false)
            .put("buffering", false)
            .put("album", JSONObject.NULL)
            .put("index", 0)
            .put("count", 0)
            .put("item", JSONObject.NULL)
            .put("positionMs", 0L)
            .put("at", System.currentTimeMillis())
            .put("shuffle", false)
            .put("repeat", PlayerModes.repeatName(Player.REPEAT_MODE_OFF));
    }

    /** The PlayerState the controller reads now, at = the time of the reading. Main looper. */
    private static JSObject stateOf(MediaController c) {
        int playbackState = c.getPlaybackState();
        return new JSObject()
            .put("active", PlayerModes.isActive(c.getMediaItemCount(), playbackState))
            .put("playing", c.isPlaying())
            .put("buffering", playbackState == Player.STATE_BUFFERING)
            .put("album", albumOf(c.getSessionExtras()))
            .put("index", c.getCurrentMediaItemIndex())
            .put("count", c.getMediaItemCount())
            .put("item", itemOf(c))
            .put("positionMs", Math.max(0L, c.getCurrentPosition()))
            .put("at", System.currentTimeMillis())
            .put("shuffle", c.getShuffleModeEnabled())
            .put("repeat", PlayerModes.repeatName(c.getRepeatMode()));
    }

    /** The album the service put in the session extras, JSONObject.NULL when there is none or it does not parse. */
    private static Object albumOf(Bundle extras) {
        String json = extras == null ? null : extras.getString(PlayerCommands.KEY_JSON);
        if (json == null) return JSONObject.NULL;
        try {
            return AlbumRef.parse(new JSONObject(json)).toJson();
        } catch (JSONException | IllegalArgumentException e) {
            return JSONObject.NULL;
        }
    }

    /**
     * The current item: its file name (the media id), its title (tag,
     * else file name without extension), artist, kind and duration (null
     * while unknown); JSONObject.NULL when nothing is queued.
     */
    private static Object itemOf(MediaController c) {
        MediaItem item = c.getCurrentMediaItem();
        if (item == null) return JSONObject.NULL;
        MediaMetadata m = c.getMediaMetadata();
        long duration = c.getDuration();
        return new JSObject()
            .put("fileName", item.mediaId)
            .put("title", AlbumQueue.title(m.title, m.displayTitle).toString())
            .put("artist", m.artist == null ? JSONObject.NULL : m.artist.toString())
            .put("kind", PlayerModes.kindOf(m.mediaType))
            .put("durationMs", duration == C.TIME_UNSET ? JSONObject.NULL : (Object) duration);
    }

    /** {fileName, code} of a TRACK_SKIPPED payload; fileName null, code failed for one that does not parse. */
    private static JSObject skippedOf(String json) {
        String fileName = null;
        String code = null;
        if (json != null) {
            try {
                JSONObject o = new JSONObject(json);
                fileName = AlbumRef.string(o, "fileName");
                code = AlbumRef.string(o, "code");
            } catch (JSONException e) {
                fileName = null;
            }
        }
        return new JSObject()
            .put("fileName", fileName == null ? JSONObject.NULL : fileName)
            .put("code", code == null || code.isEmpty() ? "failed" : code);
    }

    /** A POSITION_SAVED payload as the event sends it; null when it does not parse or lacks its ids. */
    private static JSObject savedOf(String json) {
        if (json == null) return null;
        try {
            JSONObject o = new JSONObject(json);
            String albumId = AlbumRef.string(o, "albumId");
            String rootId = AlbumRef.string(o, "rootId");
            String updatedAt = AlbumRef.string(o, "updatedAt");
            if (albumId == null || rootId == null || updatedAt == null) return null;
            String fileName = AlbumRef.string(o, "fileName");
            return new JSObject()
                .put("albumId", albumId)
                .put("rootId", rootId)
                .put("fileName", fileName == null ? JSONObject.NULL : fileName)
                .put("positionMs", Math.max(0L, o.optLong("positionMs", 0L)))
                .put("updatedAt", updatedAt);
        } catch (JSONException e) {
            return null;
        }
    }

    /** What the session sends the controller: disconnection, the album's extras, skipped files, saved positions. Main looper. */
    private final class ControllerEvents implements MediaController.Listener {

        @Override
        public void onDisconnected(@NonNull MediaController controller) {
            if (controller != connected) return;
            ListenableFuture<MediaController> future = controllerFuture;
            connected = null;
            controllerFuture = null;
            releaseOverlay();
            updatePip();
            if (future != null) MediaController.releaseFuture(future);
            notifyListeners("state", inactive());
        }

        @Override
        public void onExtrasChanged(@NonNull MediaController controller, @NonNull Bundle extras) {
            if (controller == connected) notifyListeners("state", stateOf(controller));
        }

        @NonNull
        @Override
        public ListenableFuture<SessionResult> onCustomCommand(@NonNull MediaController controller,
                                                               @NonNull SessionCommand command,
                                                               @NonNull Bundle args) {
            if (PlayerCommands.TRACK_SKIPPED.equals(command.customAction)) {
                notifyListeners("trackSkipped", skippedOf(args.getString(PlayerCommands.KEY_JSON)));
                return Futures.immediateFuture(new SessionResult(SessionResult.RESULT_SUCCESS));
            }
            if (PlayerCommands.POSITION_SAVED.equals(command.customAction)) {
                JSObject saved = savedOf(args.getString(PlayerCommands.KEY_JSON));
                if (saved != null) notifyListeners("positionSaved", saved);
                return Futures.immediateFuture(new SessionResult(SessionResult.RESULT_SUCCESS));
            }
            return Futures.immediateFuture(new SessionResult(SessionError.ERROR_NOT_SUPPORTED));
        }
    }
}
