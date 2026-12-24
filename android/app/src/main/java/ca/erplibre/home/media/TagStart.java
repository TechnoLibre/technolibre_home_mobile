package ca.erplibre.home.media;

import androidx.media3.common.Player;

import java.util.List;

/**
 * Where an album tag starts, so that a tag never starts before its own
 * track and a second touch never starts over. Only Media3 constants, no
 * Android type.
 *
 * sameQueue: the queued album is the tag's and goes on as it is (no seek)
 * when it holds files, has not ended, is played the tag's way (the album
 * from a track, or one song alone), and, for one song alone, holds exactly
 * the tag's file, or, for the album from a track, is at that track or
 * after it in NaturalOrder.compareFiles. So a tag for a later track moves
 * the queued album forward instead of resuming before it. One song alone
 * is matched by its file only: a null file never matches, since the queued
 * song may be another one of the album, so the service names the album's
 * first file before asking (MediaPlaybackService.firstFile).
 *
 * continueStart: the album from file (null for its first file) given
 * saved, where the album resumes: the live place of the queue when it is
 * the queued album, else its saved position. saved null or a tombstone
 * starts at file; file null resumes saved; saved at file or after it
 * resumes saved; else the album starts at file. A saved file gone from
 * the folder is not known here: the service passes file as the queue's
 * fallback (PlayRequest.fallbackFile), so the album still starts at it.
 *
 * singleStart: one song alone resumes the position of the last session
 * only when that session was the same song of the same album played alone;
 * else, a null file included, it starts at 0.
 */
final class TagStart {

    /** The file to start at (null for the album's first) and the position in it. */
    static final class Start {
        final String file;
        final long positionMs;

        Start(String file, long positionMs) {
            this.file = file;
            this.positionMs = Math.max(0L, positionMs);
        }
    }

    private TagStart() {}

    /**
     * Whether the queued album (queuedAlbumId, queuedSingle, its files in
     * queue order, currentFile and the player's state) is already what the
     * tag (albumId, single, file) asks for.
     */
    static boolean sameQueue(String queuedAlbumId, boolean queuedSingle, List<String> queuedFiles,
                             String currentFile, int state, String albumId, boolean single, String file) {
        if (queuedAlbumId == null || !queuedAlbumId.equals(albumId)) return false;
        if (queuedFiles == null || queuedFiles.isEmpty() || state == Player.STATE_ENDED) return false;
        if (queuedSingle != single) return false;
        if (single) return file != null && queuedFiles.size() == 1 && file.equals(queuedFiles.get(0));
        if (file == null) return true;
        return currentFile != null && NaturalOrder.compareFiles(currentFile, file) >= 0;
    }

    /** The start of the album from file (nullable) when it resumes at saved (nullable, a tombstone included). */
    static Start continueStart(String file, ResumeStore.Saved saved) {
        if (saved == null || saved.fileName == null) return new Start(file, 0L);
        if (file == null || NaturalOrder.compareFiles(saved.fileName, file) >= 0) {
            return new Start(saved.fileName, saved.positionMs);
        }
        return new Start(file, 0L);
    }

    /** The position file of albumId starts at when played alone, given the last session (nullable). */
    static long singleStart(String albumId, String file, LastSession last) {
        if (last == null || !last.single || file == null) return 0L;
        if (!last.album.albumId.equals(albumId) || !file.equals(last.fileName)) return 0L;
        return last.positionMs;
    }
}
