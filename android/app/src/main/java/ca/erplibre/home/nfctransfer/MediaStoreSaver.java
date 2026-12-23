package ca.erplibre.home.nfctransfer;

import android.annotation.SuppressLint;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;

import androidx.annotation.RequiresApi;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.function.BooleanSupplier;

/**
 * Saves a verified received file into the phone's pictures or music, under
 * ReceivedPlace's « ERPLibre/Reçus » folders. Its only input is the plain
 * file of the work folder, which the receive session hands over once the
 * SHA-256 and the type read from the bytes agree with the offer; the
 * session deletes that file afterwards, whatever the outcome.
 *
 * API 29+: a MediaStore row of the image or audio collection of the
 * primary volume, inserted with IS_PENDING = 1 (hidden from other apps),
 * filled, then published with IS_PENDING = 0; MediaStore renames a
 * duplicate name and the saved name is read back from the row. Anything
 * that fails after the insert deletes the row, so no half-written file
 * shows in the gallery. No permission is needed for the app's own rows.
 *
 * API 24–28: the public folder of the external storage, which needs
 * WRITE_EXTERNAL_STORAGE. The receive screen asks for it before any
 * contact (a permission dialog pauses the activity and stops reader mode);
 * the saver only reads the grant through legacyWriteGranted and answers
 * « storage_denied » without it. The file takes a free name of its own
 * (ReceivedPlace.freeName), then a MediaStore row of its collection is
 * inserted with DATA = its path, whose content URI the Saved answer
 * carries, so « Ouvrir » and the history work as from API 29; the media
 * scanner, called next, finds that row by its path and fills the rest
 * (dimensions, tags, duration). An insert that fails leaves the file
 * saved and scanned, with a null URI.
 */
public final class MediaStoreSaver implements Saver {

    /** MediaStore.VOLUME_EXTERNAL_PRIMARY (API 29), where the app's own rows need no permission. */
    static final String VOLUME = "external_primary";

    private static final int BUFFER = 64 * 1024;

    private final Context ctx;
    private final int sdk;
    private final BooleanSupplier legacyWriteGranted;

    /**
     * sdk is Build.VERSION.SDK_INT outside the tests; legacyWriteGranted
     * reads, never asks, whether WRITE_EXTERNAL_STORAGE is granted, and is
     * called only below API 29.
     */
    public MediaStoreSaver(Context ctx, int sdk, BooleanSupplier legacyWriteGranted) {
        this.ctx = ctx;
        this.sdk = sdk;
        this.legacyWriteGranted = legacyWriteGranted;
    }

    // sdk is Build.VERSION.SDK_INT outside the tests: saveScoped runs from API 29 only.
    @SuppressLint("NewApi")
    @Override
    public Saved save(File plain, ContentSniff.Type type, String fileName) throws SaveException {
        if (sdk >= Build.VERSION_CODES.Q) return saveScoped(plain, type, fileName);
        return saveLegacy(plain, type, fileName);
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    private Saved saveScoped(File plain, ContentSniff.Type type, String fileName) throws SaveException {
        boolean image = "image".equals(type.family);
        ContentResolver resolver = ctx.getContentResolver();
        Uri uri;
        try {
            Uri collection = image
                ? MediaStore.Images.Media.getContentUri(VOLUME)
                : MediaStore.Audio.Media.getContentUri(VOLUME);
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, fileName);
            values.put(MediaStore.MediaColumns.MIME_TYPE, type.mime);
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, ReceivedPlace.relativePath(type.family));
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);
            if (!image) values.put(MediaStore.Audio.Media.IS_MUSIC, 1);
            uri = resolver.insert(collection, values);
        } catch (RuntimeException e) {
            throw new SaveException("save_failed");
        }
        if (uri == null) throw new SaveException("save_failed");
        try {
            try (OutputStream out = resolver.openOutputStream(uri)) {
                if (out == null) throw new IOException("no output stream");
                copy(plain, out);
            }
            ContentValues published = new ContentValues();
            published.put(MediaStore.MediaColumns.IS_PENDING, 0);
            if (resolver.update(uri, published, null, null) < 1) throw new IOException("not published");
        } catch (IOException | RuntimeException e) {
            try {
                resolver.delete(uri, null, null);
            } catch (RuntimeException ignored) {
                // A pending row the provider cannot delete stays hidden, and MediaStore expires it.
            }
            throw new SaveException("save_failed");
        }
        return new Saved(uri.toString(), savedName(resolver, uri, fileName), type.mime);
    }

    /** The row's DISPLAY_NAME, which MediaStore changes for a duplicate; fallback when it cannot be read. */
    private static String savedName(ContentResolver resolver, Uri uri, String fallback) {
        String[] projection = {MediaStore.MediaColumns.DISPLAY_NAME};
        try (Cursor c = resolver.query(uri, projection, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                String name = c.getString(0);
                if (name != null && !name.isEmpty()) return name;
            }
        } catch (RuntimeException e) {
            // The file is saved; the name it was asked under stands in.
        }
        return fallback;
    }

    // getExternalStoragePublicDirectory is deprecated from API 29, and this path runs below it only.
    @SuppressWarnings("deprecation")
    private Saved saveLegacy(File plain, ContentSniff.Type type, String fileName) throws SaveException {
        if (!legacyWriteGranted.getAsBoolean()) throw new SaveException("storage_denied");
        File target = null;
        boolean created = false;
        try {
            // « Pictures/ERPLibre/Reçus »: the public directory named by its first segment, then the rest.
            String relative = ReceivedPlace.legacyDir(type.family);
            int slash = relative.indexOf('/');
            final File dir = new File(
                Environment.getExternalStoragePublicDirectory(relative.substring(0, slash)),
                relative.substring(slash + 1));
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("no folder");
            target = new File(dir, ReceivedPlace.freeName(fileName, n -> new File(dir, n).exists()));
            // Claims the name: a file of the same name made in between is never overwritten.
            created = target.createNewFile();
            if (!created) throw new IOException("name taken");
            try (OutputStream out = new FileOutputStream(target)) {
                copy(plain, out);
            }
        } catch (SecurityException e) {
            if (created && !target.delete()) target.deleteOnExit();
            throw new SaveException("storage_denied");
        } catch (IOException | RuntimeException e) {
            if (created && !target.delete()) target.deleteOnExit();
            throw new SaveException("save_failed");
        }
        Uri uri = legacyRow(target, type);
        try {
            MediaScannerConnection.scanFile(
                ctx, new String[] {target.getAbsolutePath()}, new String[] {type.mime}, null);
        } catch (RuntimeException e) {
            // The file is saved; the next scan of the storage indexes it.
        }
        return new Saved(uri == null ? null : uri.toString(), target.getName(), type.mime);
    }

    /**
     * Below API 29: inserts the MediaStore row of target, named by its
     * path (DATA), into the image or audio collection, and returns its
     * content URI, or null when the provider refuses it.
     */
    // MediaColumns.DATA is deprecated from API 29, and this path runs below it only.
    @SuppressWarnings("deprecation")
    private Uri legacyRow(File target, ContentSniff.Type type) {
        boolean image = "image".equals(type.family);
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DATA, target.getAbsolutePath());
        String name = target.getName();
        int dot = name.lastIndexOf('.');
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        // The scanner replaces it with the file's own title tag, when it has one.
        values.put(MediaStore.MediaColumns.TITLE, dot > 0 ? name.substring(0, dot) : name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, type.mime);
        values.put(MediaStore.MediaColumns.SIZE, target.length());
        if (!image) values.put(MediaStore.Audio.Media.IS_MUSIC, 1);
        try {
            return ctx.getContentResolver().insert(
                image ? MediaStore.Images.Media.EXTERNAL_CONTENT_URI : MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
                values);
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** Copies the verified plain file into out; the only read of a file in this class. */
    private static void copy(File plain, OutputStream out) throws IOException {
        byte[] buf = new byte[BUFFER];
        try (InputStream in = new FileInputStream(plain)) {
            for (int n = in.read(buf); n >= 0; n = in.read(buf)) out.write(buf, 0, n);
        }
        out.flush();
    }
}
