package ca.erplibre.home.media;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.UriPermission;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.media.ExifInterface;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.SystemClock;
import android.provider.DocumentsContract;

import androidx.activity.result.ActivityResult;

import ca.erplibre.home.notefile.NoteFilePaths;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

/**
 * The folder roots of the media library: trees chosen in Android's folder
 * picker and kept by a persistable grant.
 *
 * pickRoot() opens ACTION_OPEN_DOCUMENT_TREE with TreeGrant.ASK, local
 * roots only (EXTRA_LOCAL_ONLY: the phone's storage, an SD card, USB
 * storage). The answer's read and write modes are taken persistably; a
 * provider that refuses write keeps a read-only root (writable: false),
 * and one that refuses read rejects not_persisted. It resolves {root:
 * {uri, name, writable}}, uri exactly as Uri.toString() gave it to
 * takePersistableUriPermission, or {root: null} when the picker is closed.
 * The folder's display name is read on a thread of its own; a failure
 * after the grant gives it back, so JavaScript never receives a URI it
 * does not keep. releaseRoot({uri}) gives both modes back; a grant not
 * held is no error.
 *
 * scan({scanId, source: "saf", uri}) walks the tree once (TreeWalk over
 * DocumentsChildren) on the scans thread and resolves {folders, skipped}:
 * the folders holding media, each with its files and cover image. One scan
 * runs at a time, a second rejects busy; cancelScan({scanId}) makes the
 * running one reject cancelled before its next folder. The root's own
 * failure rejects denied (grant withdrawn), gone (tree moved or deleted,
 * volume unplugged), or failed, also when the root is lost during the
 * walk (TreeWalk lists it again after a subfolder failed). Event
 * scanProgress {scanId, folders, files}, at most every
 * PROGRESS_EVERY_MS.
 *
 * Every URI these methods open passes MediaUris first, against the
 * persisted tree grants held at the call: a document of a held tree, the
 * tree itself for a scan. Any other URI is refused with uri_not_allowed,
 * so a page script cannot have the plugin read a file the person never
 * granted, such as one of the app's own files.
 *
 * readTags({uris}) reads duration, title, artist and album of each URI
 * with MediaMetadataRetriever, in order, one answer per URI; an unreadable
 * one answers ok: false, a refused one ok: false with error:
 * uri_not_allowed. makeCover({albumId, coverUri, trackUris}) writes
 * the album's cover, from coverUri or else from the first track of the
 * first EMBEDDED_TRIES that embeds a picture, as a JPEG of long edge
 * MAX_EDGE at media_covers/<albumId>.jpg under getExternalFilesDir(null),
 * and resolves its file:// URL (rejecting uri_not_allowed when coverUri or
 * one of trackUris is refused), or null when no picture decodes; a source
 * that cannot be read or a failed write keeps the former cover. That URL
 * is the same each time an album's cover is rewritten.
 * deleteCovers({keep}) deletes the cover files of every album not in keep.
 * Tags and covers run on the readers threads; a call that comes after
 * handleOnDestroy has stopped them rejects failed.
 *
 * This plugin is the second taker of persistable grants, beside
 * NoteFilePlugin. At start, releaseUnusedGrants gives back every grant no
 * note references, except the URIs it reads through kept: the library's
 * folder roots (MediaLibraryStore.safRootUris).
 */
@CapacitorPlugin(name = "MediaLibrary")
public class MediaLibraryPlugin extends Plugin {

    /** Name of a root whose provider gives neither a display name nor a usable document id. */
    private static final String FALLBACK_NAME = "folder";

    /** Least time between two scanProgress events of one scan. */
    private static final long PROGRESS_EVERY_MS = 250;

    /** Thread of the picked roots' names: a provider's query never runs on the main thread. */
    private final ExecutorService picks = Executors.newSingleThreadExecutor();

    /** Thread of the scans; runningScan keeps it to one at a time. */
    private final ExecutorService scans = Executors.newSingleThreadExecutor();

    /** Threads of the tags and covers, which decode media and images. */
    private final ExecutorService readers = Executors.newFixedThreadPool(2);

    /** scanId of the scan accepted and not yet answered, or null. */
    private final AtomicReference<String> runningScan = new AtomicReference<>();

    /** Cancel flag of each scan accepted and not yet answered, by scanId. */
    private final Map<String, AtomicBoolean> cancels = new ConcurrentHashMap<>();

    /** Lock of each album id a cover was asked for: two makeCover calls for one album write in turn. */
    private final Map<String, Object> coverLocks = new ConcurrentHashMap<>();

    private ContentResolver resolver() {
        return getContext().getContentResolver();
    }

    /** Runs work on the readers threads; once they are stopped, call rejects failed. */
    private void onReaders(PluginCall call, Runnable work) {
        try {
            readers.execute(work);
        } catch (RejectedExecutionException e) {
            call.reject("MediaLibrary: stopped", "failed", e);
        }
    }

    /** The URIs this plugin may open now: the trees of the app's persisted read grants. */
    private MediaUris.Allowed allowed() {
        List<String> trees = new ArrayList<>();
        for (UriPermission p : resolver().getPersistedUriPermissions()) {
            if (p.isReadPermission()) trees.add(p.getUri().toString());
        }
        return new MediaUris.Allowed(trees, getContext().getPackageName());
    }

    @PluginMethod
    public void pickRoot(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.putExtra(Intent.EXTRA_LOCAL_ONLY, true);
        intent.addFlags(TreeGrant.ASK);
        try {
            startActivityForResult(call, intent, "rootPicked");
        } catch (ActivityNotFoundException e) {
            getBridge().releaseCall(call);
            call.reject("no_picker", "no_picker");
        }
    }

    /**
     * Takes the persistable grant of the tree chosen, on the main thread
     * while the picker's grant is fresh: read + write when the answer
     * carries both, read only when the provider refuses that, else
     * not_persisted. The root's name is then read on the picks thread,
     * which resolves or rejects the call.
     */
    @ActivityCallback
    private void rootPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        Uri uri = data == null ? null : data.getData();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) {
            JSObject answer = new JSObject();
            answer.put("root", JSONObject.NULL);
            call.resolve(answer);
            return;
        }
        int taken = TreeGrant.toTake(data.getFlags());
        if (!TreeGrant.readable(taken)) {
            call.reject("not_persisted", "not_persisted");
            return;
        }
        try {
            resolver().takePersistableUriPermission(uri, taken);
        } catch (SecurityException e) {
            if (!TreeGrant.writable(taken)) {
                call.reject("not_persisted", "not_persisted");
                return;
            }
            taken = Intent.FLAG_GRANT_READ_URI_PERMISSION;
            try {
                resolver().takePersistableUriPermission(uri, taken);
            } catch (SecurityException readRefused) {
                call.reject("not_persisted", "not_persisted");
                return;
            }
        }
        final int held = taken;
        picks.execute(() -> describeRoot(call, uri, held));
    }

    /**
     * Resolves call with uri's root, its name read from the provider. A
     * failure gives back the modes taken and rejects the call.
     */
    private void describeRoot(PluginCall call, Uri uri, int taken) {
        try {
            String treeId = DocumentsContract.getTreeDocumentId(uri);
            String name = displayName(DocumentsContract.buildDocumentUriUsingTree(uri, treeId));
            if (name == null || name.isEmpty()) name = nameOfTreeId(treeId);
            JSObject root = new JSObject();
            root.put("uri", uri.toString());
            root.put("name", name);
            root.put("writable", TreeGrant.writable(taken));
            JSObject answer = new JSObject();
            answer.put("root", root);
            call.resolve(answer);
        } catch (RuntimeException e) {
            releaseQuietly(uri, taken);
            call.reject("MediaLibrary pickRoot: " + e.getMessage(), "failed", e);
        }
    }

    /** COLUMN_DISPLAY_NAME of document, or null when the provider gives none or refuses the query. */
    private String displayName(Uri document) {
        String[] projection = {DocumentsContract.Document.COLUMN_DISPLAY_NAME};
        try (Cursor cursor = resolver().query(document, projection, null, null, null)) {
            if (cursor == null || !cursor.moveToFirst() || cursor.isNull(0)) return null;
            return cursor.getString(0);
        } catch (RuntimeException e) {
            return null;
        }
    }

    /**
     * The last segment of the path after a tree document id's last ':'
     * (« primary:Music/Example » gives « Example »), or FALLBACK_NAME when
     * that path is empty, as for the root of a storage volume.
     */
    private static String nameOfTreeId(String treeId) {
        if (treeId == null) return FALLBACK_NAME;
        String path = treeId.substring(treeId.lastIndexOf(':') + 1);
        String name = path.substring(path.lastIndexOf('/') + 1);
        return name.isEmpty() ? FALLBACK_NAME : name;
    }

    /** Gives back the persistable modes of uri; a grant not held is no error. */
    private void releaseQuietly(Uri uri, int modes) {
        try {
            resolver().releasePersistableUriPermission(uri, modes);
        } catch (SecurityException e) {
            // no persisted grant on that URI: already released
        }
    }

    @PluginMethod
    public void releaseRoot(PluginCall call) {
        String uri = call.getString("uri");
        if (uri == null || uri.isEmpty()) {
            call.reject("uri is required");
            return;
        }
        try {
            resolver().releasePersistableUriPermission(Uri.parse(uri), TreeGrant.RELEASE);
        } catch (SecurityException e) {
            // no persisted grant on that URI: already released
        }
        call.resolve();
    }

    /**
     * Walks the tree of uri on the scans thread. Rejects invalid_arguments
     * without scanId or uri or with a source other than "saf",
     * uri_not_allowed for a uri that is not a held tree, busy while another
     * scan runs. The answer comes after runningScan is cleared, so a scan
     * asked as soon as one resolves is accepted.
     */
    @PluginMethod
    public void scan(PluginCall call) {
        String scanId = call.getString("scanId");
        String uri = call.getString("uri");
        if (scanId == null || scanId.isEmpty() || uri == null || uri.isEmpty()
            || !"saf".equals(call.getString("source"))) {
            call.reject("invalid_arguments", "invalid_arguments");
            return;
        }
        if (!allowed().tree(uri)) {
            call.reject(MediaUris.NOT_ALLOWED, MediaUris.NOT_ALLOWED);
            return;
        }
        if (!runningScan.compareAndSet(null, scanId)) {
            call.reject("busy", "busy");
            return;
        }
        AtomicBoolean cancelled = new AtomicBoolean(false);
        cancels.put(scanId, cancelled);
        try {
            scans.execute(() -> runScan(call, scanId, Uri.parse(uri), cancelled));
        } catch (RuntimeException e) {
            cancels.remove(scanId);
            runningScan.set(null);
            call.reject("MediaLibrary scan: " + e.getMessage(), "failed", e);
        }
    }

    private void runScan(PluginCall call, String scanId, Uri tree, AtomicBoolean cancelled) {
        JSObject answer = null;
        String code;
        String message;
        try {
            DocumentsChildren docs = new DocumentsChildren(resolver(), tree);
            TreeWalk.Result result = TreeWalk.walk(DocumentsContract.getTreeDocumentId(tree), docs, docs,
                cancelled, progressOf(scanId));
            if (cancelled.get()) throw new CancellationException();
            answer = scanAnswer(result);
            code = null;
            message = null;
        } catch (SecurityException e) {
            code = "denied";
            message = "denied";
        } catch (FileNotFoundException | IllegalArgumentException e) {
            code = "gone";
            message = "gone";
        } catch (CancellationException e) {
            code = "cancelled";
            message = "cancelled";
        } catch (IOException | RuntimeException | OutOfMemoryError e) {
            code = "failed";
            message = "MediaLibrary scan: " + e.getMessage();
        } finally {
            cancels.remove(scanId);
            runningScan.set(null);
        }
        if (answer != null) {
            call.resolve(answer);
        } else {
            call.reject(message, code);
        }
    }

    /** The progress of one scan as scanProgress events, the first at once, then at most every PROGRESS_EVERY_MS. */
    private TreeWalk.Progress progressOf(String scanId) {
        long[] last = {Long.MIN_VALUE};
        return (folders, files) -> {
            long now = SystemClock.elapsedRealtime();
            if (last[0] != Long.MIN_VALUE && now - last[0] < PROGRESS_EVERY_MS) return;
            last[0] = now;
            JSObject event = new JSObject();
            event.put("scanId", scanId);
            event.put("folders", folders);
            event.put("files", files);
            notifyListeners("scanProgress", event);
        };
    }

    /** {folders: [{relPath, name, coverUri, coverModified, files: [...]}], skipped}; tags are null, read later. */
    private static JSObject scanAnswer(TreeWalk.Result result) {
        JSArray folders = new JSArray();
        for (TreeWalk.Folder folder : result.folders) {
            JSArray files = new JSArray();
            for (TreeWalk.File file : folder.files) {
                JSObject f = new JSObject();
                f.put("name", file.name);
                f.put("uri", file.uri);
                f.put("kind", file.kind);
                f.put("mime", orNull(file.mime));
                f.put("size", orNull(file.size));
                f.put("lastModified", orNull(file.lastModified));
                f.put("tags", JSONObject.NULL);
                files.put(f);
            }
            JSObject f = new JSObject();
            f.put("relPath", folder.relPath);
            f.put("name", folder.name);
            f.put("coverUri", orNull(folder.coverUri));
            f.put("coverModified", orNull(folder.coverModified));
            f.put("files", files);
            folders.put(f);
        }
        JSObject answer = new JSObject();
        answer.put("folders", folders);
        answer.put("skipped", result.skipped);
        return answer;
    }

    private static Object orNull(Object value) {
        return value == null ? JSONObject.NULL : value;
    }

    /** Sets the cancel flag of scanId; a scan already answered or unknown is no error. */
    @PluginMethod
    public void cancelScan(PluginCall call) {
        String scanId = call.getString("scanId");
        AtomicBoolean cancelled = scanId == null ? null : cancels.get(scanId);
        if (cancelled != null) cancelled.set(true);
        call.resolve();
    }

    /** {tags: [{uri, ok, durationMs, title, artist, album}]}, one per uri in order. */
    @PluginMethod
    public void readTags(PluginCall call) {
        JSArray uris = call.getArray("uris");
        if (uris == null) {
            call.reject("uris is required");
            return;
        }
        MediaUris.Allowed allowed = allowed();
        onReaders(call, () -> {
            JSArray tags = new JSArray();
            for (int i = 0; i < uris.length(); i++) tags.put(tagsOf(uris.optString(i, null), allowed));
            JSObject answer = new JSObject();
            answer.put("tags", tags);
            call.resolve(answer);
        });
    }

    /**
     * The tags of uri; ok: false with null fields when the retriever cannot
     * read it, and also error: uri_not_allowed when allowed refuses it.
     */
    private JSObject tagsOf(String uri, MediaUris.Allowed allowed) {
        JSObject tags = new JSObject();
        tags.put("uri", orNull(uri));
        tags.put("ok", false);
        tags.put("durationMs", JSONObject.NULL);
        tags.put("title", JSONObject.NULL);
        tags.put("artist", JSONObject.NULL);
        tags.put("album", JSONObject.NULL);
        if (uri == null) return tags;
        if (!allowed.item(uri)) {
            tags.put("error", MediaUris.NOT_ALLOWED);
            return tags;
        }
        MediaMetadataRetriever r = new MediaMetadataRetriever();
        try {
            r.setDataSource(getContext(), Uri.parse(uri));
            String artist = MediaTags.clean(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST));
            if (artist == null) {
                artist = MediaTags.clean(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUMARTIST));
            }
            tags.put("durationMs", orNull(MediaTags.durationMs(
                r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION))));
            tags.put("title", orNull(MediaTags.clean(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE))));
            tags.put("artist", orNull(artist));
            tags.put("album", orNull(MediaTags.clean(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM))));
            tags.put("ok", true);
        } catch (RuntimeException e) {
            // an unreadable or unsupported file answers ok: false
        } finally {
            releaseQuietly(r);
        }
        return tags;
    }

    /** MediaMetadataRetriever.release, which declares IOException from API 29. */
    private static void releaseQuietly(MediaMetadataRetriever retriever) {
        try {
            retriever.release();
        } catch (Exception ignored) {
            // nothing left to free
        }
    }

    /**
     * Writes the cover of albumId and resolves {uri}, the file:// URL of
     * media_covers/<albumId>.jpg, the same at each rewrite. When every
     * source is read and no picture decodes, {uri: null}, and a former cover
     * file of that album is deleted. When a source cannot be opened or read,
     * or the cover cannot be written, the former cover file stays and is
     * answered ({uri: null} when there is none). Two calls for one album
     * write in turn. Rejects invalid_id for an id that is not 24 lower-case
     * hex, uri_not_allowed when coverUri or one of trackUris is refused, no
     * storage without an external files folder.
     */
    @PluginMethod
    public void makeCover(PluginCall call) {
        String albumId = call.getString("albumId");
        if (!MediaCovers.isAlbumId(albumId)) {
            call.reject("invalid_id", "invalid_id");
            return;
        }
        File base = getContext().getExternalFilesDir(null);
        if (base == null) {
            call.reject("no storage");
            return;
        }
        String relative = MediaCovers.relativeFile(albumId);
        File target;
        String served;
        try {
            target = NoteFilePaths.copyTarget(base, relative);
            served = Uri.fromFile(NoteFilePaths.servedFile(base, relative)).toString();
        } catch (IllegalArgumentException e) {
            call.reject("MediaLibrary makeCover: " + e.getMessage(), "failed", e);
            return;
        }
        String coverUri = call.getString("coverUri");
        JSArray trackUris = call.getArray("trackUris", new JSArray());
        MediaUris.Allowed allowed = allowed();
        boolean refused = coverUri != null && !coverUri.isEmpty() && !allowed.item(coverUri);
        for (int i = 0; i < trackUris.length() && !refused; i++) {
            String track = trackUris.optString(i, null);
            refused = track != null && !allowed.item(track);
        }
        if (refused) {
            call.reject(MediaUris.NOT_ALLOWED, MediaUris.NOT_ALLOWED);
            return;
        }
        Object lock = coverLocks.computeIfAbsent(albumId, id -> new Object());
        onReaders(call, () -> {
            String uri;
            synchronized (lock) {
                uri = writeCover(coverUri, trackUris, target, served);
            }
            JSObject answer = new JSObject();
            answer.put("uri", uri == null ? JSONObject.NULL : uri);
            call.resolve(answer);
        });
    }

    /**
     * Writes the cover to target and answers served; deletes target and
     * answers null when no picture decodes; keeps target and answers served,
     * or null when target does not exist, when a source cannot be read or
     * the write fails.
     */
    private String writeCover(String coverUri, JSONArray trackUris, File target, String served) {
        Bitmap cover;
        try {
            cover = coverBitmap(coverUri, trackUris);
        } catch (IOException | RuntimeException | OutOfMemoryError e) {
            return target.isFile() ? served : null;
        }
        if (cover == null) {
            //noinspection ResultOfMethodCallIgnored
            target.delete();
            return null;
        }
        try {
            writeJpeg(cover, target);
            return served;
        } catch (IOException | RuntimeException | OutOfMemoryError e) {
            return target.isFile() ? served : null;
        } finally {
            cover.recycle();
        }
    }

    /**
     * The folder's cover image, else the first embedded picture among the
     * first EMBEDDED_TRIES tracks; null when none decodes. A cover image
     * that cannot be opened or read, with no embedded picture standing in,
     * throws its IOException: the cover is then unknown rather than absent.
     */
    private Bitmap coverBitmap(String coverUri, JSONArray trackUris) throws IOException {
        IOException unreadable = null;
        if (coverUri != null && !coverUri.isEmpty()) {
            try {
                Bitmap image = imageScaled(Uri.parse(coverUri));
                if (image != null) return image;
            } catch (IOException e) {
                unreadable = e;
            }
        }
        int tries = Math.min(MediaCovers.EMBEDDED_TRIES, trackUris.length());
        for (int i = 0; i < tries; i++) {
            String track = trackUris.optString(i, null);
            byte[] picture = track == null ? null : embeddedPicture(Uri.parse(track));
            if (picture == null) continue;
            Bitmap image = bytesScaled(picture);
            if (image != null) return image;
        }
        if (unreadable != null) throw unreadable;
        return null;
    }

    /**
     * The image at uri decoded at a power-of-two reduction, scaled to
     * MAX_EDGE and turned upright by its EXIF orientation; null when it does
     * not decode. Throws IOException when uri cannot be opened or read.
     */
    private Bitmap imageScaled(Uri uri) throws IOException {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        try (InputStream in = open(uri)) {
            BitmapFactory.decodeStream(in, null, bounds);
        }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null;
        int orientation;
        try (InputStream in = open(uri)) {
            orientation = orientationOf(in);
        }
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inSampleSize = NoteFilePaths.sampleSize(bounds.outWidth, bounds.outHeight, MediaCovers.MAX_EDGE);
        try (InputStream in = open(uri)) {
            Bitmap decoded = BitmapFactory.decodeStream(in, null, options);
            return decoded == null ? null : upright(scaled(decoded), orientation);
        }
    }

    /** A stream on uri; a provider that refuses it or answers none throws IOException. */
    private InputStream open(Uri uri) throws IOException {
        InputStream in;
        try {
            in = resolver().openInputStream(uri);
        } catch (RuntimeException e) {
            throw new IOException("cannot open " + uri, e);
        }
        if (in == null) throw new IOException("no stream for " + uri);
        return in;
    }

    /** An embedded picture decoded at a power-of-two reduction, scaled to MAX_EDGE and turned upright; null when it does not decode. */
    private static Bitmap bytesScaled(byte[] picture) {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(picture, 0, picture.length, bounds);
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null;
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inSampleSize = NoteFilePaths.sampleSize(bounds.outWidth, bounds.outHeight, MediaCovers.MAX_EDGE);
        Bitmap decoded = BitmapFactory.decodeByteArray(picture, 0, picture.length, options);
        return decoded == null ? null
            : upright(scaled(decoded), orientationOf(new ByteArrayInputStream(picture)));
    }

    /** The EXIF orientation an image stream carries; ORIENTATION_NORMAL when it carries none or cannot be parsed. */
    private static int orientationOf(InputStream in) {
        try {
            return new ExifInterface(in).getAttributeInt(
                ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
        } catch (IOException | RuntimeException e) {
            return ExifInterface.ORIENTATION_NORMAL;
        }
    }

    /** source shown upright for its EXIF orientation; source itself when normal, else recycled. */
    private static Bitmap upright(Bitmap source, int orientation) {
        Matrix m = new Matrix();
        switch (orientation) {
            case ExifInterface.ORIENTATION_FLIP_HORIZONTAL: m.postScale(-1, 1); break;
            case ExifInterface.ORIENTATION_ROTATE_180: m.postRotate(180); break;
            case ExifInterface.ORIENTATION_FLIP_VERTICAL: m.postScale(1, -1); break;
            case ExifInterface.ORIENTATION_TRANSPOSE: m.postRotate(90); m.postScale(-1, 1); break;
            case ExifInterface.ORIENTATION_ROTATE_90: m.postRotate(90); break;
            case ExifInterface.ORIENTATION_TRANSVERSE: m.postRotate(-90); m.postScale(-1, 1); break;
            case ExifInterface.ORIENTATION_ROTATE_270: m.postRotate(-90); break;
            default: return source;
        }
        Bitmap result = Bitmap.createBitmap(source, 0, 0, source.getWidth(), source.getHeight(), m, true);
        if (result != source) source.recycle();
        return result;
    }

    /** The picture a media file embeds, or null when it has none or cannot be read. */
    private byte[] embeddedPicture(Uri track) {
        MediaMetadataRetriever r = new MediaMetadataRetriever();
        try {
            r.setDataSource(getContext(), track);
            return r.getEmbeddedPicture();
        } catch (RuntimeException e) {
            return null;
        } finally {
            releaseQuietly(r);
        }
    }

    /** source reduced so its long edge is MAX_EDGE; source itself when already within it, else recycled. */
    private static Bitmap scaled(Bitmap source) {
        int[] size = NoteFilePaths.scaledSize(source.getWidth(), source.getHeight(), MediaCovers.MAX_EDGE);
        if (size[0] == source.getWidth() && size[1] == source.getHeight()) return source;
        Bitmap result = Bitmap.createScaledBitmap(source, size[0], size[1], true);
        if (result != source) source.recycle();
        return result;
    }

    /**
     * Writes bitmap to target as a JPEG of JPEG_QUALITY, its folder created:
     * to target's name + MediaCovers.PART first, renamed over target once
     * complete, so target is the former cover or the new one, never a part.
     * A bitmap with transparency is laid on white first, as JPEG has no
     * alpha. Throws IOException when any step fails; target is then as it
     * was.
     */
    private static void writeJpeg(Bitmap bitmap, File target) throws IOException {
        File parent = target.getParentFile();
        if (parent != null && !parent.isDirectory() && !parent.mkdirs()) {
            throw new IOException("cannot make " + parent.getName());
        }
        Bitmap opaque = bitmap;
        if (bitmap.hasAlpha()) {
            opaque = Bitmap.createBitmap(bitmap.getWidth(), bitmap.getHeight(), Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(opaque);
            canvas.drawColor(Color.WHITE);
            canvas.drawBitmap(bitmap, 0, 0, null);
        }
        File part = new File(parent, target.getName() + MediaCovers.PART);
        try {
            try (FileOutputStream out = new FileOutputStream(part)) {
                if (!opaque.compress(Bitmap.CompressFormat.JPEG, MediaCovers.JPEG_QUALITY, out)) {
                    throw new IOException("JPEG encoding failed");
                }
                out.getFD().sync();
            }
            if (!part.renameTo(target)) throw new IOException("cannot rename to " + target.getName());
        } finally {
            //noinspection ResultOfMethodCallIgnored
            if (part.exists()) part.delete();
            if (opaque != bitmap) opaque.recycle();
        }
    }

    /**
     * Deletes every media_covers/<id>.jpg, and any <id>.jpg.part left by
     * a write cut short, whose id is not in keep and resolves {deleted};
     * other files of that folder stay. A missing keep
     * is rejected rather than read as an empty list, which would delete
     * every cover.
     */
    @PluginMethod
    public void deleteCovers(PluginCall call) {
        JSArray keep = call.getArray("keep");
        if (keep == null) {
            call.reject("keep is required");
            return;
        }
        Set<String> kept = new HashSet<>();
        for (int i = 0; i < keep.length(); i++) {
            String id = keep.optString(i, null);
            if (id != null) kept.add(id);
        }
        File base = getContext().getExternalFilesDir(null);
        onReaders(call, () -> {
            int deleted = 0;
            File[] files = base == null ? null : new File(base, MediaCovers.DIR).listFiles();
            if (files != null) {
                for (File file : files) {
                    String id = MediaCovers.idOfFile(file.getName());
                    if (id != null && !kept.contains(id) && file.delete()) deleted++;
                }
            }
            JSObject answer = new JSObject();
            answer.put("deleted", deleted);
            call.resolve(answer);
        });
    }

    @Override
    protected void handleOnDestroy() {
        for (AtomicBoolean cancelled : cancels.values()) cancelled.set(true);
        picks.shutdownNow();
        scans.shutdownNow();
        readers.shutdownNow();
    }
}
