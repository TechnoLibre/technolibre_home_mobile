package ca.erplibre.home.nfctransfer;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.RectF;
import android.media.ExifInterface;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.security.DigestOutputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/**
 * Shrinks a prepared photo to ReduceMath.LONG_SIDE pixels on its long
 * side, as a new copy in the work folder. The decoder reads it sampled
 * down by a power of 2, the drawing scales it to the exact size and turns
 * it as its EXIF orientation says, and the result is written as a JPEG
 * (a transparent picture drawn on white) or a lossy WebP. No EXIF is
 * written: the location and camera data of the original stay behind. The
 * copy is hashed while it is written and its type read again from its
 * bytes, as for any prepared file. The original copy is left to the
 * caller.
 */
final class ImageReducer {

    private ImageReducer() {}

    /** { width, height } read from the file's header, or { -1, -1 } when Android cannot decode it. */
    static int[] bounds(File f) {
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inJustDecodeBounds = true;
        BitmapFactory.decodeFile(f.getPath(), o);
        return new int[] {o.outWidth, o.outHeight};
    }

    /**
     * The shrunk copy of in, written to outDir/sendId.bin. An IOException
     * (not decodable, not written, not read back as a picture) deletes
     * that file; so does an OutOfMemoryError, which goes on to the caller.
     */
    static SendFile reduce(SendFile in, String sendId, File outDir) throws IOException {
        int[] wh = bounds(in.file);
        if (wh[0] <= 0 || wh[1] <= 0) throw new IOException("not decodable");
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inSampleSize = ReduceMath.sampleSize(wh[0], wh[1], ReduceMath.LONG_SIDE);
        o.inPreferredConfig = Bitmap.Config.ARGB_8888;
        File out = new File(outDir, sendId + ".bin");
        Bitmap src = null;
        Bitmap drawn = null;
        boolean ok = false;
        try {
            src = BitmapFactory.decodeFile(in.file.getPath(), o);
            if (src == null) throw new IOException("decode failed");
            String mime = ReduceMath.outputMime(in.mime);
            boolean webp = "image/webp".equals(mime);
            drawn = draw(src, orientation(in.file), !webp);
            byte[] sha = write(drawn, webp, out);
            ContentSniff.Type type;
            try (RandomAccessFile raf = new RandomAccessFile(out, "r")) {
                type = ContentSniff.sniffFile(ByteSource.of(raf));
            }
            if (type == null || !"image".equals(type.family)) throw new IOException("not a picture once written");
            SendFile f = new SendFile(sendId, out, ReduceMath.reducedName(in.name, type.mime), type.mime,
                out.length(), sha);
            ok = true;
            return f;
        } finally {
            if (src != null) src.recycle();
            if (drawn != null && drawn != src) drawn.recycle();
            if (!ok && !out.delete() && out.exists()) out.deleteOnExit();
        }
    }

    /** The EXIF orientation of f, 1 (as is) when it has none or cannot be read. */
    private static int orientation(File f) {
        try (InputStream in = new FileInputStream(f)) {
            return new ExifInterface(in).getAttributeInt(ExifInterface.TAG_ORIENTATION,
                ExifInterface.ORIENTATION_NORMAL);
        } catch (IOException | RuntimeException e) {
            return ExifInterface.ORIENTATION_NORMAL;
        }
    }

    /**
     * src scaled to ReduceMath.target, turned and mirrored as orientation
     * says, in a new bitmap whose size is that of the turned picture. An
     * opaque one is filled with white first, so transparent pixels do not
     * turn black in a JPEG.
     */
    private static Bitmap draw(Bitmap src, int orientation, boolean opaque) {
        int[] t = ReduceMath.target(src.getWidth(), src.getHeight(), ReduceMath.LONG_SIDE);
        Matrix m = new Matrix();
        m.setScale((float) t[0] / src.getWidth(), (float) t[1] / src.getHeight());
        m.postRotate(ReduceMath.degrees(orientation));
        if (ReduceMath.mirrored(orientation)) m.postScale(-1, 1);
        RectF r = new RectF(0, 0, src.getWidth(), src.getHeight());
        m.mapRect(r);
        m.postTranslate(-r.left, -r.top);
        Bitmap out = Bitmap.createBitmap(Math.max(1, Math.round(r.width())), Math.max(1, Math.round(r.height())),
            Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(out);
        if (opaque) c.drawColor(Color.WHITE);
        c.drawBitmap(src, m, new Paint(Paint.FILTER_BITMAP_FLAG));
        return out;
    }

    /**
     * Compresses b into out and answers its SHA-256. WEBP, deprecated from
     * API 30, exists on every API and writes a lossy WebP below quality 100.
     */
    @SuppressWarnings("deprecation")
    private static byte[] write(Bitmap b, boolean webp, File out) throws IOException {
        MessageDigest sha;
        try {
            sha = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is part of every Java platform", e);
        }
        Bitmap.CompressFormat format = webp ? Bitmap.CompressFormat.WEBP : Bitmap.CompressFormat.JPEG;
        try (OutputStream os = new DigestOutputStream(new FileOutputStream(out), sha)) {
            if (!b.compress(format, ReduceMath.JPEG_QUALITY, os)) throw new IOException("compress failed");
        }
        return sha.digest();
    }
}
