package ca.erplibre.home.media;

import android.app.PendingIntent;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;

import androidx.annotation.NonNull;
import androidx.annotation.OptIn;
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
import com.google.common.util.concurrent.SettableFuture;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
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
 * own uid is also offered PLAY_ALBUM. onCustomCommand checks each command
 * against PlayerCommands.allowed again, whatever was offered.
 *
 * No controller sets the queue: COMMAND_SET_MEDIA_ITEM and
 * COMMAND_CHANGE_MEDIA_ITEMS are withheld from every one, and
 * onAddMediaItems / onSetMediaItems refuse with uri_not_allowed whatever
 * arrives, so a URI the library's guard has not accepted is never opened
 * under the app's identity. Only PLAY_ALBUM builds a queue, through
 * AlbumLoader.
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
 * running() is true from onCreate to onDestroy; any thread may read it.
 */
@OptIn(markerClass = UnstableApi.class)
public class MediaPlaybackService extends MediaSessionService {

    private static volatile boolean running;

    private final ExecutorService loads = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());

    private PlayerPrefs.Backing prefs;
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

    /** Whether the service is created and not yet destroyed. */
    static boolean running() {
        return running;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        prefs = PlayerPrefs.of(this);
        strings = PlayerStrings.read(prefs);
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
        running = true;
    }

    @Override
    public MediaSession onGetSession(@NonNull MediaSession.ControllerInfo controllerInfo) {
        return session;
    }

    @Override
    public void onDestroy() {
        running = false;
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
     * plays it on the main looper. Called on the main looper.
     */
    private ListenableFuture<SessionResult> playAlbum(PlayRequest request) {
        SettableFuture<SessionResult> result = SettableFuture.create();
        int mine = ++generation;
        try {
            loads.execute(() -> {
                List<AlbumQueue.Item> items;
                try {
                    items = AlbumLoader.load(this, request.album);
                } catch (Exception e) {
                    result.set(failure(SessionError.ERROR_IO, PlayerCommands.codeOf(e)));
                    return;
                }
                if (items.isEmpty()) {
                    result.set(failure(SessionError.ERROR_IO, "empty"));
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
     * Replaces the queue with items, from the requested file and position,
     * with artwork (nullable) on each, and plays. Main looper.
     */
    private void queue(PlayRequest request, List<AlbumQueue.Item> items, Uri artwork) {
        AlbumRef album = request.album;
        List<MediaItem> media = new ArrayList<>(items.size());
        for (AlbumQueue.Item item : items) {
            String[] tag = request.tags.get(item.fileName);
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
        AlbumQueue.Start start = AlbumQueue.startOf(items, request.startFile, request.positionMs);
        appExtras = json(album.toJson());
        sendExtrasToApp(appExtras);
        failuresInARow = 0;
        player.setMediaItems(media, start.index, start.positionMs);
        player.prepare();
        player.play();
    }

    private final class Callback implements MediaSession.Callback {

        @Override
        public MediaSession.ConnectionResult onConnect(@NonNull MediaSession session,
                                                       @NonNull MediaSession.ControllerInfo controller) {
            if (!controller.isTrusted()) return MediaSession.ConnectionResult.reject();
            boolean ownApp = controller.getUid() == Process.myUid();
            SessionCommands.Builder commands = MediaSession.ConnectionResult.DEFAULT_SESSION_COMMANDS.buildUpon()
                .add(new SessionCommand(PlayerCommands.STOP, Bundle.EMPTY));
            if (ownApp) commands.add(new SessionCommand(PlayerCommands.PLAY_ALBUM, Bundle.EMPTY));
            MediaSession.ConnectionResult.AcceptedResultBuilder accepted =
                new MediaSession.ConnectionResult.AcceptedResultBuilder(session)
                    .setAvailableSessionCommands(commands.build())
                    .setAvailablePlayerCommands(MediaSession.ConnectionResult.DEFAULT_PLAYER_COMMANDS.buildUpon()
                        .removeAll(Player.COMMAND_SET_MEDIA_ITEM, Player.COMMAND_CHANGE_MEDIA_ITEMS)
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
            if (PlayerCommands.STOP.equals(action)) {
                generation++;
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
                PlayerStrings.write(prefs, request.strings);
                strings = PlayerStrings.read(prefs);
                session.setMediaButtonPreferences(ImmutableList.of(stopButton()));
                return playAlbum(request);
            }
            return Futures.immediateFuture(new SessionResult(SessionError.ERROR_NOT_SUPPORTED));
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

    /** A pause the person asks for, from any controller, supersedes an album still loading. */
    private final class Gestures implements Player.Listener {

        @Override
        public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
            if (!playWhenReady && reason == Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST) generation++;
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
            if (action != SkipPolicy.Action.SKIP) player.stop();
            sendToApp(skipped, json(event));
            if (action == SkipPolicy.Action.SKIP) {
                player.seekToNextMediaItem();
                player.prepare();
                player.play();
            }
        }
    }
}
