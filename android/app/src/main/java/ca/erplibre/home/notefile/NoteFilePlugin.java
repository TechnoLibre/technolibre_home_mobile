package ca.erplibre.home.notefile;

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
import android.content.Context;
import android.content.Intent;
import android.content.UriPermission;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.media.ExifInterface;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.StatFs;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;

import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * The files a note links to, read where they are: a content:// URI kept
 * by a persistable read permission, or a file of the app (any form
 * NoteFilePaths.localFile reads). Nothing here deletes, moves or writes a
 * linked file; writes go only under getExternalFilesDir(null).
 *
 * pick({kind}) opens the system picker (ACTION_OPEN_DOCUMENT) and takes a
 * persistable read permission on the URI chosen; {file: null} when the
 * picker is closed, and a pick that fails after taking the permission
 * gives it back. probe({path, light}) never rejects for a file that is
 * gone: {exists: false}; a permission withdrawn gives {exists: true,
 * readable: false}. light skips the media metadata (MediaMetadataRetriever,
 * Exif); GPS tags are never read. thumbnail({path, out, maxEdge}) writes a
 * JPEG of a video's first frame or an image, its long edge at most maxEdge,
 * to out (relative to the external files folder); {uri: null} when no
 * thumbnail can be made. probe and thumbnail share two threads; a pick
 * is described on a thread of its own.
 *
 * copyIn({id, path, to}) copies on a thread of its own through NoteFileCopy
 * to to, relative to the external files folder and kept inside it by
 * NoteFilePaths.copyTarget; it resolves {uri, bytes}. The uri of copyIn and
 * thumbnail is NoteFilePaths.servedFile's: the file:// URL of that folder
 * joined with the relative path, not its canonical form, so it compares
 * with Filesystem.getUri({directory: External}). A copy's id is
 * reserved on the bridge thread, so a cancel() that comes first still
 * stops it; an id held by a copy still running is rejected (« id in
 * use »). cancel({id}) stops the copy at its next buffer, which rejects
 * with code CANCELLED and leaves no file. Event copyProgress {id, done,
 * total} (total -1 when the source does not say its size) is emitted at
 * most every 250 ms per copy.
 *
 * thumbnail, copyIn and freeSpace reject « no storage » while the external
 * files folder is unavailable. release({uri}) gives a persistable
 * permission back; persisted() lists the ones held. open({path, mimeType}) hands the file to Android's
 * chooser: a content:// URI as is, a local file through the app's
 * FileProvider, which rejects « no uri » for a file outside file_paths.xml.
 */
@CapacitorPlugin(name = "NoteFile")
public class NoteFilePlugin extends Plugin {

    static final String CANCELLED = "CANCELLED";

    private static final long PROGRESS_EVERY_MS = 250;
    private static final int JPEG_QUALITY = 75;
    /** Exif OffsetTimeOriginal, named by ExifInterface only from API 29; older versions return null for it. */
    private static final String TAG_OFFSET_TIME_ORIGINAL = "OffsetTimeOriginal";

    /** Threads of the copies, one per copy running: a copy mostly waits on storage. */
    private final ExecutorService copies = Executors.newCachedThreadPool();
    /** Threads of probe and thumbnail: two at a time, so many entries never decode many full-size frames at once. */
    private final ExecutorService readers = Executors.newFixedThreadPool(2);
    /** Thread of the picks' descriptions: a pick is described without waiting behind the thumbnails queued on readers. */
    private final ExecutorService picks = Executors.newSingleThreadExecutor();
    /** The cancel flag of each copy running, by id. */
    private final Map<String, AtomicBoolean> running = new ConcurrentHashMap<>();

    /** What a provider's cursor says of a document; null for a column it lacks. */
    private static final class Columns {
        String name;
        Long size;
        Long lastModified;
        String mimeType;
    }

    private ContentResolver resolver() {
        return getContext().getContentResolver();
    }

    private File localFile(String path) {
        return NoteFilePaths.localFile(path, getContext().getFilesDir());
    }

    @PluginMethod
    public void pick(PluginCall call) {
        String type;
        try {
            type = NoteFilePaths.mimeFilter(call.getString("kind"));
        } catch (IllegalArgumentException e) {
            call.reject("NoteFile pick: " + e.getMessage());
            return;
        }
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(type);
        try {
            startActivityForResult(call, intent, "picked");
        } catch (ActivityNotFoundException e) {
            getBridge().releaseCall(call);
            call.reject("no picker");
        }
    }

    /**
     * Resolves {file} from the picker's answer. The persistable permission
     * is asked for first, on the main thread while the picker's grant is
     * fresh; a provider that refuses it (SecurityException) gives
     * persisted: false, the URI then readable until the app stops. The
     * provider's columns and type are read on the picks thread, which
     * resolves or rejects the call: a slow provider never blocks the UI,
     * and the probes and thumbnails of the note's entries never delay it.
     */
    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        Uri uri = data == null ? null : data.getData();
        JSObject answer = new JSObject();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) {
            answer.put("file", JSONObject.NULL);
            call.resolve(answer);
            return;
        }
        boolean persisted;
        try {
            resolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            persisted = true;
        } catch (SecurityException e) {
            persisted = false;
        }
        final boolean held = persisted;
        picks.execute(() -> describePicked(call, uri, held, answer));
    }

    /**
     * Resolves call with uri's name, type, size and date read from its
     * provider. A failure rejects the call and gives back the persisted
     * permission, if held: JavaScript never receives that URI.
     */
    private void describePicked(PluginCall call, Uri uri, boolean persisted, JSObject answer) {
        try {
            Columns columns = columns(uri);
            JSObject file = new JSObject();
            file.put("uri", uri.toString());
            String name = columns == null ? null : columns.name;
            if (name == null) name = uri.getLastPathSegment();
            file.put("name", name == null ? "file" : name);
            String mime = mimeType(uri, columns);
            file.put("mimeType", mime == null ? "application/octet-stream" : mime);
            file.put("size", columns == null || columns.size == null ? JSONObject.NULL : columns.size);
            file.put("lastModified", columns == null || columns.lastModified == null
                ? JSONObject.NULL : columns.lastModified);
            file.put("persisted", persisted);
            answer.put("file", file);
            call.resolve(answer);
        } catch (RuntimeException e) {
            if (persisted) releaseQuietly(uri);
            call.reject("NoteFile pick: " + e.getMessage(), e);
        }
    }

    /** Gives back the persistable read permission of uri; one not held is no error. */
    private void releaseQuietly(Uri uri) {
        try {
            resolver().releasePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (SecurityException e) {
            // no persisted permission on that URI: already released
        }
    }

    @PluginMethod
    public void probe(PluginCall call) {
        String path = call.getString("path");
        if (path == null || path.isEmpty()) {
            call.reject("path is required");
            return;
        }
        boolean light = Boolean.TRUE.equals(call.getBoolean("light", false));
        readers.execute(() -> {
            try {
                call.resolve(NoteFilePaths.isContentUri(path)
                    ? probeContent(Uri.parse(path), light)
                    : probeLocal(localFile(path), light));
            } catch (RuntimeException e) {
                call.reject("NoteFile probe: " + e.getMessage(), e);
            }
        });
    }

    private static JSObject presence(boolean exists, boolean readable) {
        JSObject info = new JSObject();
        info.put("exists", exists);
        info.put("readable", readable);
        return info;
    }

    /** A provider with no row for uri (a null or empty cursor) gives exists: false; a SecurityException readable: false. */
    private JSObject probeContent(Uri uri, boolean light) {
        Columns columns;
        String mime;
        try {
            columns = columns(uri);
            if (columns == null) return presence(false, false);
            mime = mimeType(uri, columns);
        } catch (SecurityException e) {
            return presence(true, false);
        }
        JSObject info = presence(true, true);
        if (columns.name != null) info.put("name", columns.name);
        if (mime != null) info.put("mimeType", mime);
        if (columns.size != null) info.put("size", columns.size);
        if (columns.lastModified != null) info.put("lastModified", columns.lastModified);
        info.put("persisted", isPersisted(uri));
        if (!light) putMedia(info, uri.toString(), mime);
        return info;
    }

    private JSObject probeLocal(File f, boolean light) {
        if (f == null || !f.isFile()) return presence(false, false);
        if (!f.canRead()) return presence(true, false);
        JSObject info = presence(true, true);
        info.put("name", f.getName());
        String mime = extensionMimeType(f.getName());
        if (mime != null) info.put("mimeType", mime);
        info.put("size", f.length());
        info.put("lastModified", f.lastModified());
        if (!light) putMedia(info, f.getAbsolutePath(), mime);
        return info;
    }

    private boolean isPersisted(Uri uri) {
        for (UriPermission p : resolver().getPersistedUriPermissions()) {
            if (p.isReadPermission() && uri.equals(p.getUri())) return true;
        }
        return false;
    }

    /** The provider's row for uri, or null when it has none. */
    private Columns columns(Uri uri) {
        try (Cursor c = resolver().query(uri, null, null, null, null)) {
            if (c == null || !c.moveToFirst()) return null;
            Columns columns = new Columns();
            columns.name = string(c, OpenableColumns.DISPLAY_NAME);
            columns.size = number(c, OpenableColumns.SIZE);
            columns.lastModified = number(c, DocumentsContract.Document.COLUMN_LAST_MODIFIED);
            columns.mimeType = string(c, DocumentsContract.Document.COLUMN_MIME_TYPE);
            return columns;
        }
    }

    private static String string(Cursor c, String column) {
        int i = c.getColumnIndex(column);
        return i < 0 || c.isNull(i) ? null : c.getString(i);
    }

    private static Long number(Cursor c, String column) {
        int i = c.getColumnIndex(column);
        return i < 0 || c.isNull(i) ? null : c.getLong(i);
    }

    /** The provider's type for uri, else the cursor's MIME column. */
    private String mimeType(Uri uri, Columns columns) {
        String type = resolver().getType(uri);
        if (type == null && columns != null) type = columns.mimeType;
        return type;
    }

    /** The MIME type of a file name's extension, null when Android knows none. */
    private static String extensionMimeType(String name) {
        int dot = name.lastIndexOf('.');
        if (dot < 0 || dot == name.length() - 1) return null;
        return MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substring(dot + 1).toLowerCase(Locale.ROOT));
    }

    /** The MIME type of a stored path, whatever its form; null when unknown. */
    private String mimeTypeOf(String path) {
        if (NoteFilePaths.isContentUri(path)) return mimeType(Uri.parse(path), null);
        File f = localFile(path);
        return f == null ? null : extensionMimeType(f.getName());
    }

    private InputStream openSource(String path) throws IOException {
        if (NoteFilePaths.isContentUri(path)) {
            InputStream in = resolver().openInputStream(Uri.parse(path));
            if (in == null) throw new FileNotFoundException("provider gave no stream");
            return in;
        }
        return new FileInputStream(localFile(path));
    }

    /** Size in bytes of a stored path, -1 when the source does not say. */
    private long sizeOf(String path) {
        try {
            if (NoteFilePaths.isContentUri(path)) {
                Columns columns = columns(Uri.parse(path));
                return columns == null || columns.size == null ? -1 : columns.size;
            }
            File f = localFile(path);
            return f != null && f.isFile() ? f.length() : -1;
        } catch (RuntimeException e) {
            return -1;
        }
    }

    /** source is a content:// URI string or an absolute file path. */
    private void setSource(MediaMetadataRetriever retriever, String source) {
        if (NoteFilePaths.isContentUri(source)) {
            retriever.setDataSource(getContext(), Uri.parse(source));
        } else {
            retriever.setDataSource(source);
        }
    }

    /** MediaMetadataRetriever.release, which declares IOException from API 29. */
    private static void releaseQuietly(MediaMetadataRetriever retriever) {
        try {
            retriever.release();
        } catch (Exception ignored) {
            // nothing left to free
        }
    }

    /** Adds the media metadata of a video, an audio or an image; a source that cannot be read leaves them out. */
    private void putMedia(JSObject info, String source, String mime) {
        if (mime == null) return;
        if (mime.startsWith("video/") || mime.startsWith("audio/")) {
            putRetrieved(info, source);
        } else if (mime.startsWith("image/")) {
            putImage(info, source);
        }
    }

    private void putRetrieved(JSObject info, String source) {
        MediaMetadataRetriever r = new MediaMetadataRetriever();
        try {
            setSource(r, source);
            putLong(info, "durationMs", r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
            putLong(info, "width", r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH));
            putLong(info, "height", r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT));
            putLong(info, "rotation", r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION));
            putLong(info, "bitrate", r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_BITRATE));
            String captured = NoteFilePaths.videoDate(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DATE));
            if (captured != null) info.put("capturedAt", captured);
        } catch (RuntimeException e) {
            // an unreadable or unsupported media keeps only its file fields
        } finally {
            releaseQuietly(r);
        }
    }

    private static void putLong(JSObject info, String key, String value) {
        if (value == null) return;
        try {
            info.put(key, Long.parseLong(value.trim()));
        } catch (NumberFormatException ignored) {
            // a value that is not a number is left out
        }
    }

    /** Size from the image's header only, rotation and capture date from Exif; GPS tags are not read. */
    private void putImage(JSObject info, String source) {
        try (InputStream in = openMedia(source)) {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeStream(in, null, bounds);
            if (bounds.outWidth > 0 && bounds.outHeight > 0) {
                info.put("width", bounds.outWidth);
                info.put("height", bounds.outHeight);
            }
        } catch (IOException | RuntimeException e) {
            return;
        }
        try (InputStream in = openMedia(source)) {
            ExifInterface exif = new ExifInterface(in);
            info.put("rotation", NoteFilePaths.exifRotation(
                exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_UNDEFINED)));
            String captured = NoteFilePaths.exifDate(exif.getAttribute(ExifInterface.TAG_DATETIME_ORIGINAL),
                exif.getAttribute(TAG_OFFSET_TIME_ORIGINAL));
            if (captured != null) info.put("capturedAt", captured);
        } catch (IOException | RuntimeException e) {
            // an image without readable Exif keeps its size only
        }
    }

    /** source is a content:// URI string or an absolute file path. */
    private InputStream openMedia(String source) throws IOException {
        return NoteFilePaths.isContentUri(source) ? openSource(source) : new FileInputStream(source);
    }

    @PluginMethod
    public void thumbnail(PluginCall call) {
        String path = call.getString("path");
        String out = call.getString("out");
        Integer maxEdge = call.getInt("maxEdge");
        if (path == null || out == null || maxEdge == null || maxEdge <= 0) {
            call.reject("path, out and maxEdge are required");
            return;
        }
        File base = getContext().getExternalFilesDir(null);
        if (base == null) {
            call.reject("no storage");
            return;
        }
        File target;
        String uri;
        try {
            target = NoteFilePaths.copyTarget(base, out);
            uri = Uri.fromFile(NoteFilePaths.servedFile(base, out)).toString();
        } catch (IllegalArgumentException e) {
            call.reject("NoteFile thumbnail: " + e.getMessage());
            return;
        }
        readers.execute(() -> {
            JSObject answer = new JSObject();
            Bitmap bitmap = null;
            try {
                String mime = mimeTypeOf(path);
                if (mime != null && mime.startsWith("video/")) {
                    bitmap = videoFrame(path, maxEdge);
                } else if (mime != null && mime.startsWith("image/")) {
                    bitmap = imageScaled(path, maxEdge);
                }
                answer.put("uri", bitmap != null && writeJpeg(bitmap, target) ? uri : JSONObject.NULL);
            } catch (Exception | OutOfMemoryError e) {
                answer.put("uri", JSONObject.NULL);
            } finally {
                if (bitmap != null) bitmap.recycle();
            }
            call.resolve(answer);
        });
    }

    private Bitmap videoFrame(String path, int maxEdge) {
        MediaMetadataRetriever r = new MediaMetadataRetriever();
        try {
            setSource(r, NoteFilePaths.isContentUri(path) ? path : localFile(path).getAbsolutePath());
            Bitmap frame = r.getFrameAtTime(0, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
            return frame == null ? null : scaled(frame, maxEdge);
        } finally {
            releaseQuietly(r);
        }
    }

    /** The image decoded at a power-of-two reduction, scaled to maxEdge, then turned upright by its Exif orientation. */
    private Bitmap imageScaled(String path, int maxEdge) throws IOException {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        try (InputStream in = openSource(path)) {
            BitmapFactory.decodeStream(in, null, bounds);
        }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null;
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inSampleSize = NoteFilePaths.sampleSize(bounds.outWidth, bounds.outHeight, maxEdge);
        Bitmap decoded;
        try (InputStream in = openSource(path)) {
            decoded = BitmapFactory.decodeStream(in, null, options);
        }
        if (decoded == null) return null;
        Bitmap bitmap = scaled(decoded, maxEdge);
        int rotation = 0;
        try (InputStream in = openSource(path)) {
            rotation = NoteFilePaths.exifRotation(new ExifInterface(in)
                .getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_UNDEFINED));
        } catch (IOException | RuntimeException e) {
            // no readable Exif: the image is taken as upright
        }
        if (rotation == 0) return bitmap;
        Matrix matrix = new Matrix();
        matrix.postRotate(rotation);
        Bitmap upright = Bitmap.createBitmap(bitmap, 0, 0, bitmap.getWidth(), bitmap.getHeight(), matrix, true);
        if (upright != bitmap) bitmap.recycle();
        return upright;
    }

    /** source reduced so its long edge is maxEdge; source itself when already within it, else recycled. */
    private static Bitmap scaled(Bitmap source, int maxEdge) {
        int[] size = NoteFilePaths.scaledSize(source.getWidth(), source.getHeight(), maxEdge);
        if (size[0] == source.getWidth() && size[1] == source.getHeight()) return source;
        Bitmap result = Bitmap.createScaledBitmap(source, size[0], size[1], true);
        if (result != source) source.recycle();
        return result;
    }

    /** Writes bitmap to target as a JPEG (parent folder created); a failed write deletes target. */
    private static boolean writeJpeg(Bitmap bitmap, File target) {
        File parent = target.getParentFile();
        if (parent != null && !parent.isDirectory() && !parent.mkdirs()) return false;
        boolean written;
        try (OutputStream out = new FileOutputStream(target)) {
            written = bitmap.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, out);
        } catch (IOException e) {
            written = false;
        }
        //noinspection ResultOfMethodCallIgnored
        if (!written) target.delete();
        return written;
    }

    @PluginMethod
    public void copyIn(PluginCall call) {
        String id = call.getString("id");
        String path = call.getString("path");
        String to = call.getString("to");
        if (id == null || path == null || to == null) {
            call.reject("id, path and to are required");
            return;
        }
        File base = getContext().getExternalFilesDir(null);
        if (base == null) {
            call.reject("no storage");
            return;
        }
        File target;
        String uri;
        try {
            target = NoteFilePaths.copyTarget(base, to);
            uri = Uri.fromFile(NoteFilePaths.servedFile(base, to)).toString();
        } catch (IllegalArgumentException e) {
            call.reject("NoteFile copyIn: " + e.getMessage());
            return;
        }
        AtomicBoolean cancelled = new AtomicBoolean();
        if (running.putIfAbsent(id, cancelled) != null) {
            call.reject("id in use");
            return;
        }
        copies.execute(() -> {
            try (InputStream in = openSource(path)) {
                long bytes = NoteFileCopy.copy(in, sizeOf(path), target, throttled(id), cancelled);
                JSObject result = new JSObject();
                result.put("uri", uri);
                result.put("bytes", bytes);
                call.resolve(result);
            } catch (NoteFileCopy.CancelledException e) {
                call.reject("NoteFile copy cancelled", CANCELLED, e);
            } catch (Exception e) {
                call.reject("NoteFile copyIn: " + e.getMessage(), e);
            } finally {
                running.remove(id, cancelled);
            }
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String id = call.getString("id");
        AtomicBoolean cancelled = id == null ? null : running.get(id);
        if (cancelled != null) cancelled.set(true);
        call.resolve();
    }

    @PluginMethod
    public void freeSpace(PluginCall call) {
        File base = getContext().getExternalFilesDir(null);
        if (base == null) {
            call.reject("no storage");
            return;
        }
        try {
            JSObject result = new JSObject();
            result.put("bytes", new StatFs(base.getPath()).getAvailableBytes());
            call.resolve(result);
        } catch (IllegalArgumentException e) {
            call.reject("NoteFile freeSpace: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void release(PluginCall call) {
        String uri = call.getString("uri");
        if (uri == null || uri.isEmpty()) {
            call.reject("uri is required");
            return;
        }
        releaseQuietly(Uri.parse(uri));
        call.resolve();
    }

    /** Resolves {uris}: the URIs of the persistable read permissions the app holds, as Uri.toString() gives them. */
    @PluginMethod
    public void persisted(PluginCall call) {
        try {
            JSArray uris = new JSArray();
            for (UriPermission p : resolver().getPersistedUriPermissions()) {
                if (p.isReadPermission()) uris.put(p.getUri().toString());
            }
            JSObject answer = new JSObject();
            answer.put("uris", uris);
            call.resolve(answer);
        } catch (RuntimeException e) {
            call.reject("NoteFile persisted: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void open(PluginCall call) {
        String path = call.getString("path");
        if (path == null || path.isEmpty()) {
            call.reject("path is required");
            return;
        }
        Context context = getContext();
        Uri uri;
        if (NoteFilePaths.isContentUri(path)) {
            uri = Uri.parse(path);
        } else {
            try {
                uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", localFile(path));
            } catch (IllegalArgumentException e) {
                call.reject("no uri");
                return;
            }
        }
        String mime = call.getString("mimeType");
        try {
            if (mime == null || mime.isEmpty()) mime = resolver().getType(uri);
            Intent view = new Intent(Intent.ACTION_VIEW);
            view.setDataAndType(uri, mime == null ? "*/*" : mime);
            view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            // createChooser carries the read grant over to the app picked
            Intent chooser = Intent.createChooser(view, null);
            Activity activity = getActivity();
            if (activity != null) {
                activity.startActivity(chooser);
            } else {
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(chooser);
            }
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("no app");
        } catch (RuntimeException e) {
            call.reject("NoteFile open: " + e.getMessage(), e);
        }
    }

    @Override
    protected void handleOnDestroy() {
        copies.shutdownNow();
        readers.shutdownNow();
        picks.shutdownNow();
    }

    /** Emits copyProgress for id, skipping updates that come within 250 ms of the last one sent. */
    private NoteFileCopy.Progress throttled(String id) {
        final long[] last = {0};
        return (done, total) -> {
            long now = System.currentTimeMillis();
            if (now - last[0] < PROGRESS_EVERY_MS) return;
            last[0] = now;
            JSObject data = new JSObject();
            data.put("id", id);
            data.put("done", done);
            data.put("total", total);
            notifyListeners("copyProgress", data);
        };
    }
}
