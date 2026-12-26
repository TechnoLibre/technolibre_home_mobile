package ca.erplibre.home.media;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.database.Cursor;
import android.net.Uri;
import android.provider.MediaStore;

import ca.erplibre.home.nfctransfer.ReceivedPlace;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.CancellationException;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Reads the rows of Android's media index for the « All phone media »
 * source: the audio collection when audio, then the video collection
 * when video, each of the external volumes, through the 5-argument
 * ContentResolver.query (the one taking query arguments is API 26).
 *
 * From Android 10 (sdk >= 29) a row's folder is read from RELATIVE_PATH
 * and VOLUME_NAME, which older versions lack; below, from DATA. Each row's
 * URI is its collection's content URI with the row's _ID appended, the
 * form a player and MediaMetadataRetriever open. DATE_MODIFIED (seconds)
 * is answered in ms. A provider that answers no cursor throws
 * IOException, so the caller keeps the index rather than reading an empty
 * phone; a refused permission throws SecurityException. The cancel flag
 * is read before each query and each row: once set, the read throws
 * CancellationException, so a large index does not hold the scans thread.
 *
 * The « Reçus » source reads the audio collection only, its rows under
 * the folder where the NFC transfer saves a song (ReceivedPlace): from
 * Android 10, RELATIVE_PATH equal to it and OWNER_PACKAGE_NAME this app's,
 * since any app may insert a row under that folder and a query with the
 * audio permission answers other apps' rows too; without the permission
 * the query answers the app's own rows alone. A song the app saved before
 * it was uninstalled has no owner any more and is not listed. Below
 * Android 10, DATA containing that folder: the index has no owner there,
 * and an app with the storage permission may put a file in that folder.
 */
final class MediaStoreQuery {

    /** MediaStore.MediaColumns.DURATION is API 29; both collections name the column « duration ». */
    private static final String DURATION = MediaStore.Audio.AudioColumns.DURATION;

    private MediaStoreQuery() {}

    /** The rows of the granted collections, audio first; their order is not the scan's. */
    static List<MediaStoreFolders.Row> rows(ContentResolver r, int sdk, boolean audio, boolean video,
                                            AtomicBoolean cancelled) throws IOException {
        List<MediaStoreFolders.Row> rows = new ArrayList<>();
        boolean scoped = sdk >= 29;
        if (audio) {
            read(r, MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, scoped,
                MediaStore.Audio.AudioColumns.ARTIST, MediaStore.Audio.AudioColumns.ALBUM, null, cancelled, rows);
        }
        if (video) {
            read(r, MediaStore.Video.Media.EXTERNAL_CONTENT_URI, scoped,
                MediaStore.Video.VideoColumns.ARTIST, MediaStore.Video.VideoColumns.ALBUM, null, cancelled, rows);
        }
        return rows;
    }

    /**
     * The rows of the audio collection under the received music folder that
     * ownPackage (this app) owns; their order is not the scan's.
     */
    static List<MediaStoreFolders.Row> receivedRows(ContentResolver r, int sdk, String ownPackage,
                                                    AtomicBoolean cancelled) throws IOException {
        List<MediaStoreFolders.Row> rows = new ArrayList<>();
        read(r, MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, sdk >= 29,
            MediaStore.Audio.AudioColumns.ARTIST, MediaStore.Audio.AudioColumns.ALBUM,
            receivedSelection(sdk, ownPackage), cancelled, rows);
        return rows;
    }

    /**
     * {selection, arguments...} of the received music folder: from sdk 29
     * RELATIVE_PATH equal to ReceivedPlace.RELATIVE_MUSIC and
     * OWNER_PACKAGE_NAME equal to ownPackage, else DATA LIKE
     * « %/Music/ERPLibre/Reçus/% », the folder at any storage root.
     */
    static String[] receivedSelection(int sdk, String ownPackage) {
        if (sdk >= 29) {
            return new String[] {
                MediaStore.MediaColumns.RELATIVE_PATH + " = ? AND " + MediaStore.MediaColumns.OWNER_PACKAGE_NAME
                    + " = ?",
                ReceivedPlace.RELATIVE_MUSIC, ownPackage};
        }
        return new String[] {MediaStore.MediaColumns.DATA + " LIKE ?", "%/" + ReceivedPlace.legacyDir("audio") + "/%"};
    }

    /** selection: {selection, arguments...}, or null for every row of the collection. */
    private static void read(ContentResolver r, Uri collection, boolean scoped, String artistColumn,
                             String albumColumn, String[] selection, AtomicBoolean cancelled,
                             List<MediaStoreFolders.Row> into)
            throws IOException {
        if (cancelled.get()) throw new CancellationException();
        String[] projection = scoped
            ? new String[] {
                MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME,
                MediaStore.MediaColumns.MIME_TYPE, MediaStore.MediaColumns.SIZE,
                MediaStore.MediaColumns.DATE_MODIFIED, DURATION, MediaStore.MediaColumns.TITLE,
                artistColumn, albumColumn,
                MediaStore.MediaColumns.RELATIVE_PATH, MediaStore.MediaColumns.VOLUME_NAME}
            : new String[] {
                MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME,
                MediaStore.MediaColumns.MIME_TYPE, MediaStore.MediaColumns.SIZE,
                MediaStore.MediaColumns.DATE_MODIFIED, DURATION, MediaStore.MediaColumns.TITLE,
                artistColumn, albumColumn,
                MediaStore.MediaColumns.DATA};
        String where = selection == null ? null : selection[0];
        String[] args = selection == null ? null : Arrays.copyOfRange(selection, 1, selection.length);
        try (Cursor c = r.query(collection, projection, where, args, null)) {
            if (c == null) throw new IOException("no cursor");
            while (c.moveToNext()) {
                if (cancelled.get()) throw new CancellationException();
                long id = c.getLong(0);
                Long seconds = longOrNull(c, 4);
                into.add(new MediaStoreFolders.Row(
                    id,
                    ContentUris.withAppendedId(collection, id).toString(),
                    c.getString(1),
                    c.getString(2),
                    longOrNull(c, 3),
                    seconds == null ? null : seconds * 1000L,
                    scoped ? c.getString(9) : null,
                    scoped ? c.getString(10) : null,
                    scoped ? null : c.getString(9),
                    longOrNull(c, 5),
                    c.getString(6),
                    c.getString(7),
                    c.getString(8)));
            }
        }
    }

    private static Long longOrNull(Cursor c, int column) {
        return c.isNull(column) ? null : c.getLong(column);
    }
}
