package ca.erplibre.home.media;

import android.annotation.SuppressLint;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;

import androidx.annotation.NonNull;
import androidx.annotation.OptIn;
import androidx.annotation.RequiresApi;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.session.CommandButton;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;
import androidx.media3.session.SessionCommand;
import androidx.media3.session.SessionCommands;
import androidx.media3.session.SessionError;
import androidx.media3.session.SessionResult;

import ca.erplibre.home.ForegroundNotice;

import com.google.common.collect.ImmutableList;
import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;
import com.google.common.util.concurrent.MoreExecutors;
import com.google.common.util.concurrent.SettableFuture;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileNotFoundException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;

/**
 * The media library's player: an ExoPlayer in a Media3 session, run as a
 * foreground service of type mediaPlayback that Media3 starts and stops
 * itself, with its media notification and lock-screen controls.
 *
 * The player takes audio focus (it pauses for a call or another app's
 * sound and resumes after a transient loss) and pauses on « headphones
 * unplugged »; a partial wake lock keeps it playing screen off.
 *
 * Connections: a controller Media3 does not trust is rejected. Every
 * trusted one is offered STOP beside the default commands, so the
 * notification and the lock screen can always stop the sound; the app's
 * own uid is also offered PLAY_ALBUM, RESUME_LAST, FORGET_ROOT, DISMISS,
 * TAG and TAG_CANCEL. onCustomCommand checks each command against
 * PlayerCommands.allowed again, whatever was offered.
 *
 * No controller sets the queue: COMMAND_SET_MEDIA_ITEM and
 * COMMAND_CHANGE_MEDIA_ITEMS are withheld from every one, and
 * onAddMediaItems / onSetMediaItems refuse with uri_not_allowed whatever
 * arrives, so a URI the library's guard has not accepted is never opened
 * under the app's identity. Only PLAY_ALBUM builds a queue, through
 * AlbumLoader, from a request or from the last session. The video stays
 * the app's: COMMAND_SET_VIDEO_SURFACE and
 * COMMAND_SET_TRACK_SELECTION_PARAMETERS are offered to the app's own uid
 * only, so another app's controller can neither take the frames on a
 * surface of its own nor turn on a video track the app disabled.
 *
 * PLAY_ALBUM parses a PlayRequest (bad → ERROR_BAD_VALUE with
 * invalid_arguments), keeps its texts, lists the album and finds its cover
 * on the loads thread (AlbumLoader: the library's URI guard, then the
 * provider), and on the main looper queues it from the requested file and
 * position and plays. A failure answers ERROR_IO with its code, an album
 * without files empty. A Stop, a pause the person asks for or a later
 * PLAY_ALBUM that comes while an album loads makes that album superseded:
 * it answers ERROR_IO with superseded and queues nothing, so a sound the
 * person stopped does not start once its files are listed.
 * The request's texts rename the Stop button at once and the channel at
 * the service's next start.
 * The album rides as JSON in the session extras of the app's controllers
 * only (isAppController): Media3's own notification controller shares the
 * app's uid, and Media3 copies its extras into the platform session, which
 * SystemUI and notification listeners read. The media items carry titles
 * and file names the system shows.
 *
 * A file that fails to play is skipped after SkipPolicy and told to the
 * app (TRACK_SKIPPED): the next one plays, the album ends at its last
 * file, and an album whose files all fail stops. Events that name files
 * go to the app's own controllers only, never broadcast.
 *
 * Resume: where the current album resumes (ResumePolicy) is saved in the
 * player's prefs (ResumeStore) with the last session, on a pause, a change
 * of file, every SAVE_EVERY_MS while playing, Stop, DISMISS, a new album
 * and onDestroy, and each save is sent to the app (POSITION_SAVED). An
 * album played to its end, or ended by its unreadable last file, leaves a
 * tombstone and a last session at its first file. A song played alone (a
 * request's single, the queue being that one file) writes no album
 * position and no tombstone: each save writes only the last session, at
 * that file and its position (0 once it ended), marked single, so « Lire »
 * on the album's page still resumes where the album was. RESUME_LAST
 * queues the last session like PLAY_ALBUM, with its shuffle and repeat,
 * and a single one as that one file again;
 * onPlaybackResumption, which Media3 calls for a headset's Play or
 * Android's media card when nothing is queued, rebuilds it through the
 * same AlbumLoader, so a stored queue passes the library's guard again.
 * A resume that fails is said by PlayerNotice.resumeFailed; when a media
 * button started the service as a foreground service, the service shows
 * that notice in the foreground, leaves the foreground and stops, since
 * Android ends a service so started that never reaches the foreground.
 * FORGET_ROOT stops the album of a removed root and forgets its positions;
 * DISMISS stops and clears the queue and forgets the last session. Both
 * supersede an album still loading. A foreground start Android refuses
 * while the service runs is said by PlayerNotice.resumeFailed.
 *
 * TAG runs a media tag's action from its text (tag): play/pause, next and
 * previous act on the queue; play/pause with nothing queued resumes the
 * last session through resumeLast, as RESUME_LAST does, so its files pass
 * AlbumLoader's guard again. An album tag (tagAlbum) finds its album in
 * the library's mirror (LibraryMirror, TagAlbumResolver) on the loads
 * thread and plays it through playAlbum, whose queue saves the album it
 * replaces first; TagStart picks where it starts, and the queued album
 * the tag already names goes on as it is. TAG_CANCEL supersedes the TAG
 * whose answer is pending (tagPending), so a tag its sender gave up on
 * never starts later; it never pauses or stops what plays.
 *
 * Calls: Media3's audio focus pauses for a call that takes the focus. A
 * call that takes none (a WebRTC call in the WebView) shows only in the
 * audio mode, read every CallPause.POLL_MS while the player plays or
 * CallPause watches, and at once on API 31+ when the mode changes
 * (ModeChanges): CallPause pauses the player when such a call starts and
 * resumes it when the call ends, unless a command of the person came
 * between (onCustomCommand, a play or pause asked through any controller,
 * a seek or a change of file). That command stands for the rest of the
 * call: a play during the call keeps playing, a pause stays paused. A
 * pause Media3 makes for « headphones unplugged » or a permanent loss of
 * the audio focus also drops the resume (CallPause.cancelResume), so the
 * end of the call never plays on the loudspeaker or over another app.
 *
 * running() is true from onCreate to onDestroy; any thread may read it.
 */
@OptIn(markerClass = UnstableApi.class)
public class MediaPlaybackService extends MediaSessionService {

    private static volatile boolean running;

    private final ExecutorService loads = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());

    private PlayerPrefs.Backing prefs;
    private ResumeStore store;
    private PlayerStrings strings;
    private ExoPlayer player;
    private MediaSession session;
    /** The current album's extras, sent to the app's controllers; empty before the first album. */
    private Bundle appExtras = new Bundle();
    /** Failures since the player was last ready. */
    private int failuresInARow;
    /**
     * Number of the latest PLAY_ALBUM, bumped also by a Stop or a pause
     * the person asks for; a load whose number is no longer current queues
     * nothing. Main looper only.
     */
    private int generation;
    private boolean destroyed;
    /** The queued album and the tags its request sent; null and empty when nothing is queued. Main looper. */
    private AlbumRef album;
    private Map<String, String[]> tags = Collections.emptyMap();
    /** Whether the queued album is one song played alone (its queue that one file). Main looper. */
    private boolean single;
    /**
     * The generation a TAG whose answer is pending last took (its own,
     * then playAlbum's or resumeLast's), 0 when none is pending:
     * TAG_CANCEL supersedes the load only while it is still the current
     * generation. Main looper.
     */
    private int tagPending;
    /**
     * Set when the album ended at its unreadable last file, cleared when
     * the player plays again or another album is queued: a save then
     * keeps the tombstone. Main looper.
     */
    private boolean finished;
    /**
     * Set when a media button starts the service as a foreground service
     * while it is not in the foreground: Android then requires the
     * foreground within seconds, which only a queue that plays gives.
     * Cleared once the player plays or a failed resume settles it. Main
     * looper.
     */
    private boolean owesForeground;
    private final CallPause callPause = new CallPause();
    private AudioManager audio;
    /** The audio mode listener on API 31+, null below. */
    private ModeChanges modeChanges;
    /**
     * Set while modeWatch pauses or resumes the player itself: Media3
     * reports that change as a request of the person, which it is not.
     * Main looper.
     */
    private boolean pausingForCall;
    /** Saves the position, then again every SAVE_EVERY_MS while the player plays. */
    private final Runnable saver = new Runnable() {
        @Override
        public void run() {
            if (destroyed) return;
            savePosition();
            if (player.isPlaying()) main.postDelayed(this, ResumePolicy.SAVE_EVERY_MS);
        }
    };

    /**
     * Reads the audio mode and pauses or resumes the player as CallPause
     * says, then again every POLL_MS while the player plays or CallPause
     * watches.
     */
    private final Runnable modeWatch = new Runnable() {
        @Override
        public void run() {
            if (destroyed) return;
            CallPause.Action action = callPause.onMode(audio.getMode(), player.isPlaying());
            if (action == CallPause.Action.PAUSE || (action == CallPause.Action.RESUME
                && player.getMediaItemCount() > 0)) {
                pausingForCall = true;
                try {
                    if (action == CallPause.Action.PAUSE) player.pause();
                    else player.play();
                } finally {
                    pausingForCall = false;
                }
            }
            main.removeCallbacks(this);
            if (player.isPlaying() || callPause.watching()) main.postDelayed(this, CallPause.POLL_MS);
        }
    };

    /** Whether the service is created and not yet destroyed. */
    static boolean running() {
        return running;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        prefs = PlayerPrefs.of(this);
        store = new ResumeStore(prefs);
        strings = PlayerStrings.read(prefs);
        audio = (AudioManager) getSystemService(AUDIO_SERVICE);
        if (Build.VERSION.SDK_INT >= 31) {
            modeChanges = new ModeChanges(audio, ContextCompat.getMainExecutor(this), this::watchMode);
        }
        ForegroundNotice.ensureChannel(this, PlayerNotice.channel(strings.get("channel")));
        player = new ExoPlayer.Builder(this)
            .setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA)
                .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                .build(), /* handleAudioFocus= */ true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_LOCAL)
            .build();
        MediaSession.Builder builder = new MediaSession.Builder(this, player)
            .setCallback(new Callback())
            .setMediaButtonPreferences(ImmutableList.of(stopButton()));
        PendingIntent activity = sessionActivity();
        if (activity != null) builder.setSessionActivity(activity);
        session = builder.build();
        setMediaNotificationProvider(new PlayerNotice.Provider(this));
        setShowNotificationForIdlePlayer(SHOW_NOTIFICATION_FOR_IDLE_PLAYER_NEVER);
        player.addListener(new Errors());
        player.addListener(new Gestures());
        player.addListener(new Positions());
        player.addListener(new Calls());
        setListener(new MediaSessionService.Listener() {
            @RequiresApi(31)
            @Override
            public void onForegroundServiceStartNotAllowedException() {
                PlayerNotice.resumeFailed(MediaPlaybackService.this, strings);
            }
        });
        running = true;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && Intent.ACTION_MEDIA_BUTTON.equals(intent.getAction()) && !isPlaybackOngoing()) {
            owesForeground = true;
        }
        return super.onStartCommand(intent, flags, startId);
    }

    @Override
    public MediaSession onGetSession(@NonNull MediaSession.ControllerInfo controllerInfo) {
        return session;
    }

    @Override
    public void onDestroy() {
        running = false;
        savePosition();
        main.removeCallbacks(saver);
        main.removeCallbacks(modeWatch);
        if (Build.VERSION.SDK_INT >= 31 && modeChanges != null) modeChanges.stop();
        clearListener();
        destroyed = true;
        session.release();
        player.release();
        loads.shutdownNow();
        super.onDestroy();
    }

    /** « Stop » in the notification's overflow, in the app's language. */
    private CommandButton stopButton() {
        return new CommandButton.Builder(CommandButton.ICON_STOP)
            .setDisplayName(strings.get("stop"))
            .setSessionCommand(new SessionCommand(PlayerCommands.STOP, Bundle.EMPTY))
            .setSlots(CommandButton.SLOT_OVERFLOW)
            .build();
    }

    /** Opens the app from the notification; null when the package has no launcher activity. */
    private PendingIntent sessionActivity() {
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (launch == null) return null;
        return PendingIntent.getActivity(this, PlayerNotice.ID, launch,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    /**
     * Whether controller is one of the app's own: its uid, and not Media3's
     * media notification controller, which runs in the app's process but
     * whose session extras Media3 copies into the platform session.
     */
    private static boolean isAppController(MediaSession session, MediaSession.ControllerInfo controller) {
        return controller.getUid() == Process.myUid() && !session.isMediaNotificationController(controller);
    }

    /** Sends command with args to each of the app's controllers (isAppController), and to no other. */
    private void sendToApp(SessionCommand command, Bundle args) {
        for (MediaSession.ControllerInfo controller : session.getConnectedControllers()) {
            if (isAppController(session, controller)) {
                session.sendCustomCommand(controller, command, args);
            }
        }
    }

    /** Sets extras as the session extras of each of the app's controllers (isAppController). */
    private void sendExtrasToApp(Bundle extras) {
        for (MediaSession.ControllerInfo controller : session.getConnectedControllers()) {
            if (isAppController(session, controller)) {
                session.setSessionExtras(controller, extras);
            }
        }
    }

    private static Bundle json(JSONObject o) {
        Bundle b = new Bundle();
        b.putString(PlayerCommands.KEY_JSON, o.toString());
        return b;
    }

    private static SessionResult failure(int error, String code) {
        Bundle extras = new Bundle();
        extras.putString(PlayerCommands.KEY_CODE, code);
        return new SessionResult(error, extras);
    }

    /**
     * Lists request's album and finds its cover on the loads thread, then,
     * unless a Stop, a pause or another album came meanwhile, queues and
     * plays it on the main looper, with the request's modes when it has
     * some. A single request keeps only its start file (AlbumQueue.only):
     * a file no longer in the album answers not_found. Called on the main
     * looper.
     */
    private ListenableFuture<SessionResult> playAlbum(PlayRequest request) {
        SettableFuture<SessionResult> result = SettableFuture.create();
        int mine = ++generation;
        try {
            loads.execute(() -> {
                List<AlbumQueue.Item> listed;
                try {
                    listed = AlbumLoader.load(this, request.album);
                } catch (Exception e) {
                    result.set(failure(SessionError.ERROR_IO, PlayerCommands.codeOf(e)));
                    return;
                }
                if (listed.isEmpty()) {
                    result.set(failure(SessionError.ERROR_IO, "empty"));
                    return;
                }
                List<AlbumQueue.Item> items = request.single ? AlbumQueue.only(listed, request.startFile) : listed;
                if (items.isEmpty()) {
                    result.set(failure(SessionError.ERROR_IO, "not_found"));
                    return;
                }
                Uri artwork = artworkOf(request.album);
                main.post(() -> {
                    if (destroyed) {
                        result.set(failure(SessionError.ERROR_IO, "failed"));
                        return;
                    }
                    if (mine != generation) {
                        result.set(failure(SessionError.ERROR_IO, "superseded"));
                        return;
                    }
                    try {
                        queue(request, items, artwork);
                    } catch (RuntimeException e) {
                        result.set(failure(SessionError.ERROR_IO, "failed"));
                        return;
                    }
                    result.set(new SessionResult(SessionResult.RESULT_SUCCESS));
                });
            });
        } catch (RejectedExecutionException e) {
            result.set(failure(SessionError.ERROR_IO, "failed"));
        }
        return result;
    }

    /**
     * The album's cover as a file Uri; null when the cover is absent or
     * shared storage is unavailable (getExternalFilesDir answers null).
     * Reads the disk: loads thread.
     */
    private Uri artworkOf(AlbumRef album) {
        File dir = getExternalFilesDir(null);
        if (dir == null) return null;
        File cover = new File(dir, MediaCovers.relativeFile(album.albumId));
        return cover.isFile() ? Uri.fromFile(cover) : null;
    }

    /**
     * Resumes the last session: its album from its file and position, with
     * its shuffle and repeat, a single one as that file alone. no_session
     * when there is none. Main looper.
     */
    private ListenableFuture<SessionResult> resumeLast() {
        LastSession last = store.last();
        if (last == null) return Futures.immediateFuture(failure(SessionError.ERROR_IO, "no_session"));
        return playAlbum(new PlayRequest(last.album, last.fileName, last.positionMs, last.tags,
            Collections.<String, String>emptyMap(), last.single, new PlayRequest.Modes(last.shuffle, last.repeat)));
    }

    /**
     * Runs the action of a media tag, its text parsed here again whoever
     * sent it, so the app and a tag touched with the app closed share one
     * reading. A text MediaTag refuses answers ERROR_BAD_VALUE with
     * invalid_arguments. Main looper.
     *
     * toggle: with files queued and the album not ended, a player that
     * plays or is about to (play when ready, buffering or ready) pauses;
     * otherwise an idle player is prepared first, then plays. An ended
     * album starts again at its first file. With nothing queued, the last
     * session resumes (resumeLast); without one, the answer is
     * nothing_playing.
     * next: the next file when there is one; at the last file nothing
     * changes and the answer is a success.
     * previous: Media3's seekToPrevious, the start of the current file
     * after its first seconds, else the previous file.
     * next and previous with nothing queued answer nothing_playing.
     * An album goes to tagAlbum. Volume down and up answer failed: TagRoute
     * sends them to the music stream directly and never here.
     * The answer of a resume or an album is pending (pendingTag) until it
     * completes, so TAG_CANCEL can supersede it.
     */
    private ListenableFuture<SessionResult> tag(String text) {
        MediaTag tag;
        try {
            tag = MediaTag.parse(text);
        } catch (IllegalArgumentException e) {
            return Futures.immediateFuture(failure(SessionError.ERROR_BAD_VALUE, "invalid_arguments"));
        }
        boolean queued = player.getMediaItemCount() > 0;
        SessionResult done = new SessionResult(SessionResult.RESULT_SUCCESS);
        SessionResult nothing = failure(SessionError.ERROR_IO, "nothing_playing");
        switch (tag.action) {
            case TOGGLE:
                if (!queued) {
                    ListenableFuture<SessionResult> resumed = resumeLast();
                    pendingTag(resumed);
                    return Futures.transform(resumed,
                        r -> "no_session".equals(r.extras.getString(PlayerCommands.KEY_CODE)) ? nothing : r,
                        MoreExecutors.directExecutor());
                }
                int state = player.getPlaybackState();
                if (state == Player.STATE_ENDED) {
                    player.seekTo(0, 0);
                    player.play();
                } else if (player.getPlayWhenReady() && state != Player.STATE_IDLE) {
                    player.pause();
                } else {
                    if (state == Player.STATE_IDLE) player.prepare();
                    player.play();
                }
                return Futures.immediateFuture(done);
            case NEXT:
                if (!queued) return Futures.immediateFuture(nothing);
                if (player.hasNextMediaItem()) player.seekToNextMediaItem();
                return Futures.immediateFuture(done);
            case PREVIOUS:
                if (!queued) return Futures.immediateFuture(nothing);
                player.seekToPrevious();
                return Futures.immediateFuture(done);
            case ALBUM:
                return tagAlbum(tag);
            default:
                return Futures.immediateFuture(failure(SessionError.ERROR_IO, "failed"));
        }
    }

    /**
     * Plays the album of an album tag. On the loads thread, the album is
     * found in the library's mirror (TagAlbumResolver: not_found,
     * ambiguous), and a song alone without a file is listed to name its
     * first file (firstFile), so its tag resumes like one that names it.
     * Then, on the main looper, unless something superseded it: the
     * queued album the tag already names (TagStart.sameQueue) goes on from
     * where it is; otherwise playAlbum queues it in order, once
     * (Modes.OFF), from TagStart's start, and its queue saves first where
     * the album it replaces resumes. The album from a track starts from
     * the live place of the queue when that album is the queued one and
     * plays on, else from its saved position, and from the tag's track
     * (fallbackFile) when that place's file is gone from the folder; a
     * song alone from its own last session. A queue ended by its
     * unreadable last file counts as ended. Main looper.
     */
    private ListenableFuture<SessionResult> tagAlbum(MediaTag tag) {
        SettableFuture<SessionResult> result = SettableFuture.create();
        int mine = ++generation;
        pendingTag(result);
        try {
            loads.execute(() -> {
                TagAlbumResolver.Result found;
                try {
                    LibraryMirror mirror = LibraryMirror.of(this);
                    found = TagAlbumResolver.resolve(tag, mirror.roots(), mirror.albums());
                } catch (RuntimeException e) {
                    found = TagAlbumResolver.Result.failed("failed");
                }
                TagAlbumResolver.Result resolved = found;
                TagTrack track = resolved.code == null && tag.single && tag.file == null
                    ? firstFile(resolved.album) : new TagTrack(tag.file, resolved.code);
                String file = track.file;
                String code = track.code;
                main.post(() -> {
                    if (destroyed) {
                        result.set(failure(SessionError.ERROR_IO, "failed"));
                        return;
                    }
                    if (code != null) {
                        result.set(failure(SessionError.ERROR_IO, code));
                        return;
                    }
                    if (mine != generation) {
                        result.set(failure(SessionError.ERROR_IO, "superseded"));
                        return;
                    }
                    AlbumRef ref = resolved.album;
                    MediaItem current = player.getCurrentMediaItem();
                    String currentFile = current == null ? null : current.mediaId;
                    int state = finished ? Player.STATE_ENDED : player.getPlaybackState();
                    if (TagStart.sameQueue(album == null ? null : album.albumId, single, queuedFiles(), currentFile,
                        state, ref.albumId, tag.single, file)) {
                        if (player.getPlaybackState() == Player.STATE_IDLE) player.prepare();
                        player.play();
                        result.set(new SessionResult(SessionResult.RESULT_SUCCESS));
                        return;
                    }
                    TagStart.Start start;
                    if (tag.single) {
                        start = new TagStart.Start(file, TagStart.singleStart(ref.albumId, file, store.last()));
                    } else {
                        boolean live = album != null && album.albumId.equals(ref.albumId) && !single
                            && state != Player.STATE_ENDED && currentFile != null;
                        ResumeStore.Saved saved = live
                            ? new ResumeStore.Saved(ref.albumId, ref.rootId, currentFile, player.getCurrentPosition(), "")
                            : store.position(ref.albumId);
                        start = TagStart.continueStart(file, saved);
                    }
                    ListenableFuture<SessionResult> played = playAlbum(new PlayRequest(ref, start.file,
                        start.positionMs, Collections.<String, String[]>emptyMap(),
                        Collections.<String, String>emptyMap(), tag.single, PlayRequest.Modes.OFF, file));
                    pendingTag(played);
                    result.setFuture(played);
                });
            });
        } catch (RejectedExecutionException e) {
            result.set(failure(SessionError.ERROR_IO, "failed"));
        }
        return result;
    }

    /** The file an album tag names (null for the album's first) or the code it fails with (null when none). */
    private static final class TagTrack {
        final String file;
        final String code;

        TagTrack(String file, String code) {
            this.file = file;
            this.code = code;
        }
    }

    /**
     * The first file of album, the one a song played alone without a file
     * queues (AlbumQueue.only), so the same song already queued or last
     * played alone is recognised; the code is PlayerCommands.codeOf's when
     * the album cannot be listed, empty when it holds no file. Reads the
     * folder: loads thread.
     */
    private TagTrack firstFile(AlbumRef album) {
        List<AlbumQueue.Item> listed;
        try {
            listed = AlbumLoader.load(this, album);
        } catch (Exception e) {
            return new TagTrack(null, PlayerCommands.codeOf(e));
        }
        List<AlbumQueue.Item> first = AlbumQueue.only(listed, null);
        if (first.isEmpty()) return new TagTrack(null, "empty");
        return new TagTrack(first.get(0).fileName, null);
    }

    /**
     * Marks answer, a TAG's, as pending under the current generation (the
     * one its load took), so TAG_CANCEL can supersede it, and clears the
     * mark on the main looper once it completes, unless a later tag took
     * it. An answer already complete marks nothing. Main looper.
     */
    private void pendingTag(ListenableFuture<SessionResult> answer) {
        if (answer.isDone()) return;
        int mark = generation;
        tagPending = generation;
        answer.addListener(() -> {
            if (tagPending == mark) tagPending = 0;
        }, main::post);
    }

    /** The file names of the queue, in queue order. Main looper. */
    private List<String> queuedFiles() {
        int count = player.getMediaItemCount();
        List<String> files = new ArrayList<>(count);
        for (int i = 0; i < count; i++) files.add(player.getMediaItemAt(i).mediaId);
        return files;
    }

    /** The media items of album's files, with tags (file name → {title, artist}) and artwork (nullable). */
    private static List<MediaItem> mediaItems(AlbumRef album, Map<String, String[]> tags,
                                              List<AlbumQueue.Item> items, Uri artwork) {
        List<MediaItem> media = new ArrayList<>(items.size());
        for (AlbumQueue.Item item : items) {
            String[] tag = tags.get(item.fileName);
            MediaMetadata metadata = new MediaMetadata.Builder()
                .setMediaType(PlayerModes.mediaTypeOf(item.kind))
                .setTitle(tag == null ? null : tag[0])
                .setDisplayTitle(AlbumQueue.stem(item.fileName))
                .setArtist(tag == null ? null : tag[1])
                .setAlbumTitle(album.albumName)
                .setArtworkUri(artwork)
                .setIsPlayable(true)
                .setIsBrowsable(false)
                .build();
            media.add(new MediaItem.Builder()
                .setMediaId(item.fileName)
                .setUri(Uri.parse(item.uri))
                .setMediaMetadata(metadata)
                .build());
        }
        return media;
    }

    /**
     * Makes album, with its tags, the queued album, played whole or as one
     * song alone (queuedSingle), and sends it to the app's controllers.
     * Main looper.
     */
    private void current(AlbumRef queued, Map<String, String[]> queuedTags, boolean queuedSingle) {
        album = queued;
        tags = queuedTags;
        single = queuedSingle;
        finished = false;
        failuresInARow = 0;
        appExtras = queued == null ? new Bundle() : json(queued.toJson());
        sendExtrasToApp(appExtras);
    }

    /**
     * Saves where the album it replaces resumes, then replaces the queue
     * with items, from the requested file and position, with artwork
     * (nullable) on each, and plays; the request's modes, when not null,
     * set the shuffle and repeat first. Main looper.
     */
    private void queue(PlayRequest request, List<AlbumQueue.Item> items, Uri artwork) {
        savePosition();
        List<MediaItem> media = mediaItems(request.album, request.tags, items, artwork);
        AlbumQueue.Start start = AlbumQueue.startOf(items, request.startFile, request.positionMs,
            request.fallbackFile);
        current(request.album, request.tags, request.single);
        if (request.modes != null) {
            player.setShuffleModeEnabled(request.modes.shuffle);
            player.setRepeatMode(PlayerModes.repeatOf(request.modes.repeat));
        }
        player.setMediaItems(media, start.index, start.positionMs);
        player.prepare();
        player.play();
    }

    /**
     * Saves where the queued album resumes and the last session, then
     * tells the app (POSITION_SAVED). An ended album, or one ended by its
     * unreadable last file, leaves its tombstone instead. A song played
     * alone saves only the last session, at its file and position (0 once
     * it ended), and tells nothing: the album's own resume stays as it was.
     * Nothing without an album and items. Main looper.
     */
    private void savePosition() {
        int count = player.getMediaItemCount();
        if (album == null || count == 0) return;
        long now = System.currentTimeMillis();
        ResumePolicy.Kept kept = finished || player.getPlaybackState() == Player.STATE_ENDED ? null
            : ResumePolicy.of(player.getCurrentMediaItemIndex(), player.getNextMediaItemIndex(),
                player.getCurrentPosition(), player.getDuration());
        if (single) {
            int index = kept == null ? 0 : kept.index;
            store.saveLast(lastAt(player.getMediaItemAt(index).mediaId, kept == null ? 0L : kept.positionMs));
            return;
        }
        if (kept == null) {
            ended(store.finish(album.albumId, album.rootId, now));
            return;
        }
        String file = player.getMediaItemAt(kept.index).mediaId;
        ResumeStore.Saved saved = store.savePosition(album.albumId, album.rootId, file, kept.positionMs, now);
        store.saveLast(lastAt(file, kept.positionMs));
        tellSaved(saved);
    }

    /** After a tombstone: the last session at the album's first file, and the app told. Main looper. */
    private void ended(ResumeStore.Saved tombstone) {
        store.saveLast(lastAt(player.getMediaItemAt(0).mediaId, 0L));
        tellSaved(tombstone);
    }

    /** The last session of the queued album at file and positionMs, with the player's modes, single or not. */
    private LastSession lastAt(String file, long positionMs) {
        return new LastSession(album, file, positionMs, player.getShuffleModeEnabled(),
            PlayerModes.repeatName(player.getRepeatMode()), tags, single);
    }

    private void tellSaved(ResumeStore.Saved saved) {
        sendToApp(new SessionCommand(PlayerCommands.POSITION_SAVED, Bundle.EMPTY), json(saved.toJson()));
    }

    /**
     * Settles a resume for playback that failed. When a media button
     * started the service as a foreground service and it is still not in
     * the foreground, the service shows the resume notice in the
     * foreground, leaves the foreground (keeping the notice when say,
     * removing it otherwise) and stops, as Android requires of such a
     * start; a refused foreground falls back to the notice alone. Else the
     * notice alone is posted when say. Main looper.
     */
    @SuppressLint("InlinedApi") // ServiceCompat ignores the type below API 29.
    private void resumeFailed(boolean say) {
        if (destroyed) return;
        boolean owed = owesForeground && !isPlaybackOngoing();
        owesForeground = false;
        if (!owed) {
            if (say) PlayerNotice.resumeFailed(this, strings);
            return;
        }
        try {
            ServiceCompat.startForeground(this, PlayerNotice.RESUME_FAILED_ID,
                PlayerNotice.resumeFailedNotice(this, strings), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            ServiceCompat.stopForeground(this,
                say ? ServiceCompat.STOP_FOREGROUND_DETACH : ServiceCompat.STOP_FOREGROUND_REMOVE);
        } catch (IllegalStateException e) {
            // Android 12 and later refuse the foreground to an app long in the background.
            if (say) PlayerNotice.resumeFailed(this, strings);
        } finally {
            stopSelf();
        }
    }

    /** Fails a resumption for playback on the main looper, then says it through resumeFailed. Any thread. */
    private void failResumption(SettableFuture<MediaSession.MediaItemsWithStartPosition> result, Throwable e) {
        main.post(() -> {
            result.setException(e);
            resumeFailed(true);
        });
    }

    /**
     * Forgets a removed root: its album stops and leaves the queue when it
     * is the queued one, then its positions and its last session go. An
     * album still loading is superseded. Main looper.
     */
    private SessionResult forgetRoot(String rootId) {
        generation++;
        if (album != null && album.rootId.equals(rootId)) {
            personActed();
            current(null, Collections.<String, String[]>emptyMap(), false);
            player.stop();
            player.clearMediaItems();
        }
        store.forgetRoot(rootId);
        return new SessionResult(SessionResult.RESULT_SUCCESS);
    }

    /**
     * Puts the queue away: saves where it resumes, stops, clears the
     * queue and forgets the last session; the positions stay. An album
     * still loading is superseded. Main looper.
     */
    private SessionResult dismiss() {
        generation++;
        savePosition();
        current(null, Collections.<String, String[]>emptyMap(), false);
        player.stop();
        player.clearMediaItems();
        store.clearLast();
        return new SessionResult(SessionResult.RESULT_SUCCESS);
    }

    /** Keeps the texts a command sent and renames the Stop button with them. */
    private void takeStrings(Map<String, String> sent) {
        PlayerStrings.write(prefs, sent);
        strings = PlayerStrings.read(prefs);
        session.setMediaButtonPreferences(ImmutableList.of(stopButton()));
    }

    /** Reads the audio mode on the next turn of the main looper, then as modeWatch goes on. */
    private void watchMode() {
        main.removeCallbacks(modeWatch);
        main.post(modeWatch);
    }

    /**
     * A command of the person: CallPause drops the resume after a call and,
     * during a call, keeps reading the mode until that call ends. Main looper.
     */
    private void personActed() {
        callPause.onCommand(audio.getMode());
        if (callPause.watching()) watchMode();
    }

    /** Whether commands, those of one controller interaction, hold a play, pause, stop, seek or change of file. */
    private static boolean isGesture(Player.Commands commands) {
        return commands.containsAny(Player.COMMAND_PLAY_PAUSE, Player.COMMAND_STOP,
            Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM, Player.COMMAND_SEEK_TO_DEFAULT_POSITION,
            Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM, Player.COMMAND_SEEK_TO_PREVIOUS,
            Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM, Player.COMMAND_SEEK_TO_NEXT,
            Player.COMMAND_SEEK_TO_MEDIA_ITEM, Player.COMMAND_SEEK_BACK, Player.COMMAND_SEEK_FORWARD);
    }

    /** The JSON object under KEY_JSON, an empty one when absent; null when it does not parse. */
    private static JSONObject argsOf(Bundle args) {
        String raw = args.getString(PlayerCommands.KEY_JSON);
        if (raw == null) return new JSONObject();
        try {
            return new JSONObject(raw);
        } catch (JSONException e) {
            return null;
        }
    }

    private final class Callback implements MediaSession.Callback {

        @Override
        public MediaSession.ConnectionResult onConnect(@NonNull MediaSession session,
                                                       @NonNull MediaSession.ControllerInfo controller) {
            if (!controller.isTrusted()) return MediaSession.ConnectionResult.reject();
            boolean ownApp = controller.getUid() == Process.myUid();
            SessionCommands.Builder commands = MediaSession.ConnectionResult.DEFAULT_SESSION_COMMANDS.buildUpon()
                .add(new SessionCommand(PlayerCommands.STOP, Bundle.EMPTY));
            if (ownApp) {
                commands.add(new SessionCommand(PlayerCommands.PLAY_ALBUM, Bundle.EMPTY))
                    .add(new SessionCommand(PlayerCommands.RESUME_LAST, Bundle.EMPTY))
                    .add(new SessionCommand(PlayerCommands.FORGET_ROOT, Bundle.EMPTY))
                    .add(new SessionCommand(PlayerCommands.DISMISS, Bundle.EMPTY))
                    .add(new SessionCommand(PlayerCommands.TAG, Bundle.EMPTY))
                    .add(new SessionCommand(PlayerCommands.TAG_CANCEL, Bundle.EMPTY));
            }
            MediaSession.ConnectionResult.AcceptedResultBuilder accepted =
                new MediaSession.ConnectionResult.AcceptedResultBuilder(session)
                    .setAvailableSessionCommands(commands.build())
                    .setAvailablePlayerCommands(MediaSession.ConnectionResult.DEFAULT_PLAYER_COMMANDS.buildUpon()
                        .removeAll(Player.COMMAND_SET_MEDIA_ITEM, Player.COMMAND_CHANGE_MEDIA_ITEMS)
                        .removeIf(Player.COMMAND_SET_VIDEO_SURFACE, !ownApp)
                        .removeIf(Player.COMMAND_SET_TRACK_SELECTION_PARAMETERS, !ownApp)
                        .build());
            if (isAppController(session, controller)) accepted.setSessionExtras(appExtras);
            return accepted.build();
        }

        @Override
        public ListenableFuture<SessionResult> onCustomCommand(@NonNull MediaSession session,
                                                               @NonNull MediaSession.ControllerInfo controller,
                                                               @NonNull SessionCommand command,
                                                               @NonNull Bundle args) {
            String action = command.customAction;
            boolean ownApp = controller.getUid() == Process.myUid();
            if (!PlayerCommands.allowed(action, ownApp, controller.isTrusted())) {
                return Futures.immediateFuture(new SessionResult(SessionError.ERROR_PERMISSION_DENIED));
            }
            // TAG_CANCEL is sent by a tag's screen that gave up waiting:
            // it only supersedes that tag's load, never what plays.
            if (PlayerCommands.TAG_CANCEL.equals(action)) {
                if (tagPending != 0 && tagPending == generation) ++generation;
                return Futures.immediateFuture(new SessionResult(SessionResult.RESULT_SUCCESS));
            }
            // FORGET_ROOT follows the removal of a folder: it cancels the
            // resume after a call only for the album it stops.
            if (!PlayerCommands.FORGET_ROOT.equals(action)) personActed();
            if (PlayerCommands.STOP.equals(action)) {
                generation++;
                savePosition();
                player.pause();
                player.stop();
                return Futures.immediateFuture(new SessionResult(SessionResult.RESULT_SUCCESS));
            }
            if (PlayerCommands.PLAY_ALBUM.equals(action)) {
                PlayRequest request;
                try {
                    request = PlayRequest.parse(args.getString(PlayerCommands.KEY_JSON));
                } catch (IllegalArgumentException e) {
                    return Futures.immediateFuture(failure(SessionError.ERROR_BAD_VALUE, "invalid_arguments"));
                }
                takeStrings(request.strings);
                return playAlbum(request);
            }
            JSONObject o = argsOf(args);
            if (o == null) return Futures.immediateFuture(failure(SessionError.ERROR_BAD_VALUE, "invalid_arguments"));
            if (PlayerCommands.RESUME_LAST.equals(action)) {
                takeStrings(PlayRequest.strings(o.optJSONObject("strings")));
                return resumeLast();
            }
            if (PlayerCommands.FORGET_ROOT.equals(action)) {
                String rootId = AlbumRef.string(o, "rootId");
                if (rootId == null || rootId.isEmpty()) {
                    return Futures.immediateFuture(failure(SessionError.ERROR_BAD_VALUE, "invalid_arguments"));
                }
                return Futures.immediateFuture(forgetRoot(rootId));
            }
            if (PlayerCommands.DISMISS.equals(action)) return Futures.immediateFuture(dismiss());
            if (PlayerCommands.TAG.equals(action)) return tag(AlbumRef.string(o, "text"));
            return Futures.immediateFuture(new SessionResult(SessionError.ERROR_NOT_SUPPORTED));
        }

        /**
         * Rebuilds the last session for a headset's Play or Android's media
         * card when nothing is queued: its album listed again by
         * AlbumLoader on the loads thread, through the library's guard,
         * then, on the main looper, its file and position, its shuffle and
         * repeat, a single one as that file alone. A failure (no last
         * session, an album that no longer lists or no longer holds the
         * single file, a later command that supersedes it) fails the future and
         * goes through resumeFailed, which says it, except for a missing
         * last session or a superseded resume, and puts a service a media
         * button started in the foreground before it stops.
         *
         * Media3 asks without playback (isForPlayback false) only of a
         * MediaLibraryService, for the card Android shows after a reboot;
         * this service is not one, so that call is refused and no card
         * follows a reboot. A resume from the card shown once playback
         * ends asks with playback, which this method serves.
         */
        @Override
        public ListenableFuture<MediaSession.MediaItemsWithStartPosition> onPlaybackResumption(
            @NonNull MediaSession session,
            @NonNull MediaSession.ControllerInfo controller,
            boolean isForPlayback) {
            if (!isForPlayback) return Futures.immediateFailedFuture(new UnsupportedOperationException());
            LastSession last = store.last();
            if (last == null) {
                main.post(() -> resumeFailed(false));
                return Futures.immediateFailedFuture(new UnsupportedOperationException());
            }
            SettableFuture<MediaSession.MediaItemsWithStartPosition> result = SettableFuture.create();
            int mine = ++generation;
            try {
                loads.execute(() -> {
                    List<AlbumQueue.Item> listed;
                    try {
                        listed = AlbumLoader.load(MediaPlaybackService.this, last.album);
                    } catch (Exception e) {
                        failResumption(result, e);
                        return;
                    }
                    List<AlbumQueue.Item> items = last.single ? AlbumQueue.only(listed, last.fileName) : listed;
                    if (items.isEmpty()) {
                        failResumption(result, new FileNotFoundException(last.album.relPath));
                        return;
                    }
                    Uri artwork = artworkOf(last.album);
                    main.post(() -> {
                        if (destroyed || mine != generation) {
                            result.setException(new IllegalStateException("superseded"));
                            resumeFailed(false);
                            return;
                        }
                        List<MediaItem> media = mediaItems(last.album, last.tags, items, artwork);
                        AlbumQueue.Start start = AlbumQueue.startOf(items, last.fileName, last.positionMs);
                        current(last.album, last.tags, last.single);
                        player.setShuffleModeEnabled(last.shuffle);
                        player.setRepeatMode(PlayerModes.repeatOf(last.repeat));
                        result.set(new MediaSession.MediaItemsWithStartPosition(media, start.index,
                            start.positionMs));
                    });
                });
            } catch (RejectedExecutionException e) {
                failResumption(result, e);
            }
            return result;
        }

        /** A play, pause, seek or change of file of any controller cancels the resume after a call. */
        @Override
        public void onPlayerInteractionFinished(@NonNull MediaSession session,
                                                @NonNull MediaSession.ControllerInfo controller,
                                                @NonNull Player.Commands playerCommands) {
            if (isGesture(playerCommands)) personActed();
        }

        /** Refuses every item a controller sends: the queue comes from PLAY_ALBUM alone. */
        @Override
        public ListenableFuture<List<MediaItem>> onAddMediaItems(@NonNull MediaSession session,
                                                                 @NonNull MediaSession.ControllerInfo controller,
                                                                 @NonNull List<MediaItem> mediaItems) {
            return Futures.immediateFailedFuture(new PlayerCommands.NotAllowed());
        }

        /** Refuses every queue a controller sends, whatever its start: the queue comes from PLAY_ALBUM alone. */
        @Override
        public ListenableFuture<MediaSession.MediaItemsWithStartPosition> onSetMediaItems(
            @NonNull MediaSession session,
            @NonNull MediaSession.ControllerInfo controller,
            @NonNull List<MediaItem> mediaItems,
            int startIndex,
            long startPositionMs) {
            return Futures.immediateFailedFuture(new PlayerCommands.NotAllowed());
        }
    }

    /**
     * A play or pause the person asks for, from any controller, cancels
     * the resume after a call; a pause also supersedes an album still
     * loading. The service's own pause and resume for a call count as
     * neither. Media3's pause for « headphones unplugged » or a permanent
     * loss of the audio focus cancels the resume after a call too: ExoPlayer
     * reports it even on a player the call already paused, since the
     * reason changes.
     */
    private final class Gestures implements Player.Listener {

        @Override
        public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
            if (!playWhenReady && (reason == Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY
                || reason == Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS)) {
                callPause.cancelResume();
                return;
            }
            if (reason != Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST || pausingForCall) return;
            personActed();
            if (!playWhenReady) generation++;
        }
    }

    /** Playing starts reading the audio mode at once, for a call already under way. */
    private final class Calls implements Player.Listener {

        @Override
        public void onIsPlayingChanged(boolean isPlaying) {
            if (!isPlaying) return;
            watchMode();
        }
    }

    /**
     * When the position is saved: a pause (the queue still there), a
     * change of file, the end of the album, and every SAVE_EVERY_MS while
     * playing. Playing again clears the end left by an unreadable last
     * file.
     */
    private final class Positions implements Player.Listener {

        @Override
        public void onIsPlayingChanged(boolean isPlaying) {
            main.removeCallbacks(saver);
            if (isPlaying) {
                finished = false;
                owesForeground = false;
                main.postDelayed(saver, ResumePolicy.SAVE_EVERY_MS);
            } else if (player.getMediaItemCount() > 0) {
                savePosition();
            }
        }

        @Override
        public void onMediaItemTransition(MediaItem mediaItem, int reason) {
            savePosition();
        }

        @Override
        public void onPlaybackStateChanged(int playbackState) {
            if (playbackState == Player.STATE_ENDED) savePosition();
        }
    }

    /** Skips what fails to play; the ready state clears the count of failures. */
    private final class Errors implements Player.Listener {

        @Override
        public void onPlaybackStateChanged(int playbackState) {
            if (playbackState == Player.STATE_READY) failuresInARow = 0;
        }

        @Override
        public void onPlayerError(@NonNull PlaybackException error) {
            failuresInARow++;
            MediaItem current = player.getCurrentMediaItem();
            String fileName = current == null ? null : current.mediaId;
            String code = PlayerCommands.codeOf(error.getCause());
            SkipPolicy.Action action = SkipPolicy.of(failuresInARow, player.getMediaItemCount(),
                player.hasNextMediaItem());
            SessionCommand skipped = new SessionCommand(PlayerCommands.TRACK_SKIPPED, Bundle.EMPTY);
            JSONObject event = new JSONObject();
            try {
                if (action == SkipPolicy.Action.GIVE_UP) {
                    event.put("fileName", JSONObject.NULL).put("code", "all_unreadable");
                } else {
                    event.put("fileName", fileName == null ? JSONObject.NULL : fileName).put("code", code);
                }
            } catch (JSONException e) {
                throw new IllegalStateException(e);
            }
            if (action == SkipPolicy.Action.END) finished = true;
            if (action != SkipPolicy.Action.SKIP) player.stop();
            sendToApp(skipped, json(event));
            if (action == SkipPolicy.Action.END && album != null && !single) {
                ended(store.finish(album.albumId, album.rootId, System.currentTimeMillis()));
            }
            if (action == SkipPolicy.Action.SKIP) {
                player.seekToNextMediaItem();
                player.prepare();
                player.play();
            }
        }
    }
}
