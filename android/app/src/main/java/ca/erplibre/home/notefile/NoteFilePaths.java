package ca.erplibre.home.notefile;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The pure rules of the NoteFile plugin: the picker's MIME filter, the
 * file a stored path names, the copy target kept inside the app's folder,
 * the thumbnail's size, and the dates and rotation read from a media
 * file's metadata, in the forms JavaScript reads. No Android type.
 */
public final class NoteFilePaths {

    private static final String CAPACITOR_FILE = "/_capacitor_file";

    /** yyyyMMdd'T'HHmmss, then anything (« .SSS'Z' » most often). */
    private static final Pattern VIDEO_DATE =
        Pattern.compile("^(\\d{4})(\\d{2})(\\d{2})T(\\d{2})(\\d{2})(\\d{2})");
    private static final Pattern EXIF_DATE =
        Pattern.compile("^(\\d{4}):(\\d{2}):(\\d{2}) (\\d{2}):(\\d{2}):(\\d{2})");
    private static final Pattern EXIF_OFFSET = Pattern.compile("^[+-]\\d{2}:\\d{2}$");

    /** Year of the MP4 epoch: the date a file carries when it has none. */
    private static final int MP4_EPOCH_YEAR = 1904;

    private NoteFilePaths() {}

    /** The picker's MIME filter for a kind: video, image or any. Throws IllegalArgumentException for any other. */
    public static String mimeFilter(String kind) {
        if ("video".equals(kind)) return "video/*";
        if ("image".equals(kind)) return "image/*";
        if ("any".equals(kind)) return "*/*";
        throw new IllegalArgumentException("unknown kind " + kind);
    }

    /** Whether path is a content:// URI, read through a ContentResolver rather than as a file. */
    public static boolean isContentUri(String path) {
        return path != null && path.startsWith("content://");
    }

    /**
     * The file a stored path names, or null for a content:// URI (or a null
     * path). Accepted forms: a WebView URL holding « /_capacitor_file_ »
     * followed by the absolute path, a file:// URL, both percent-decoded
     * as UTF-8; an absolute path, taken as is; any other string, a path
     * relative to filesDir. A malformed escape stays as written.
     */
    public static File localFile(String path, File filesDir) {
        if (path == null || isContentUri(path)) return null;
        int cap = path.indexOf(CAPACITOR_FILE);
        if (cap >= 0) {
            int start = cap + CAPACITOR_FILE.length();
            while (start < path.length() && path.charAt(start) == '_') start++;
            return new File(percentDecode(path.substring(start)));
        }
        if (path.startsWith("file://")) return new File(percentDecode(path.substring("file://".length())));
        if (path.startsWith("/")) return new File(path);
        return new File(filesDir, path);
    }

    /**
     * The canonical file relative names inside base. Throws
     * IllegalArgumentException for a null base, an empty or absolute
     * relative, a « .. » segment, a backslash or a control character, and
     * for any result that does not lie strictly under base once symbolic
     * links are resolved (base itself included).
     */
    public static File copyTarget(File base, String relative) {
        if (base == null) throw new IllegalArgumentException("no base folder");
        if (relative == null || relative.isEmpty()) throw new IllegalArgumentException("empty target");
        if (relative.startsWith("/")) throw new IllegalArgumentException("absolute target");
        for (int i = 0; i < relative.length(); i++) {
            char c = relative.charAt(i);
            if (c == '\\' || Character.isISOControl(c)) throw new IllegalArgumentException("forbidden character in target");
        }
        for (String segment : relative.split("/")) {
            if ("..".equals(segment)) throw new IllegalArgumentException("parent segment in target");
        }
        try {
            File target = new File(base, relative).getCanonicalFile();
            String root = base.getCanonicalPath() + File.separator;
            if (!target.getPath().startsWith(root)) throw new IllegalArgumentException("target outside base");
            return target;
        } catch (IOException e) {
            throw new IllegalArgumentException("target unresolvable: " + e.getMessage(), e);
        }
    }

    /**
     * The file relative names inside base, in the form returned to
     * JavaScript: base as given joined with relative, not resolved, so it
     * compares with the URL Filesystem.getUri builds for the same folder.
     * It is checked by copyTarget first and throws IllegalArgumentException
     * for what copyTarget refuses.
     */
    public static File servedFile(File base, String relative) {
        copyTarget(base, relative);
        return new File(base, relative);
    }

    /**
     * The BitmapFactory inSampleSize for a w×h image: the largest power of
     * two that keeps the long edge at maxEdge or more, 1 for an image
     * already within maxEdge or of unknown size.
     */
    public static int sampleSize(int w, int h, int maxEdge) {
        int edge = Math.max(w, h);
        int sample = 1;
        if (maxEdge <= 0) return sample;
        while (edge / (sample * 2) >= maxEdge) sample *= 2;
        return sample;
    }

    /** {width, height} of w×h scaled so its long edge is maxEdge, the ratio kept; never larger than w×h, never below 1. */
    public static int[] scaledSize(int w, int h, int maxEdge) {
        int edge = Math.max(w, h);
        if (edge <= maxEdge || edge <= 0) return new int[] {w, h};
        double ratio = maxEdge / (double) edge;
        return new int[] {
            Math.max(1, (int) Math.round(w * ratio)),
            Math.max(1, (int) Math.round(h * ratio)),
        };
    }

    /**
     * MediaMetadataRetriever's METADATA_KEY_DATE (« 20260101T120000.000Z »,
     * an MP4 creation time, so UTC) as ISO 8601 « 2026-01-01T12:00:00Z »;
     * null for a value of another form, an impossible date or the MP4 epoch.
     */
    public static String videoDate(String value) {
        if (value == null) return null;
        Matcher m = VIDEO_DATE.matcher(value);
        if (!m.find() || !plausible(m) || Integer.parseInt(m.group(1)) <= MP4_EPOCH_YEAR) return null;
        return iso(m) + "Z";
    }

    /**
     * Exif TAG_DATETIME_ORIGINAL (« 2026:01:01 12:00:00 », local time of the
     * camera) as ISO 8601 « 2026-01-01T12:00:00 », followed by offset when
     * it has the « ±HH:MM » form (Exif OffsetTimeOriginal); without it,
     * JavaScript reads the date as local time. Null for another form or an
     * impossible date (an unset Exif date is all zeros).
     */
    public static String exifDate(String dateTime, String offset) {
        if (dateTime == null) return null;
        Matcher m = EXIF_DATE.matcher(dateTime);
        if (!m.find() || !plausible(m)) return null;
        String iso = iso(m);
        return offset != null && EXIF_OFFSET.matcher(offset).matches() ? iso + offset : iso;
    }

    /** Clockwise degrees of an Exif orientation tag, mirrored forms included (as androidx's getRotationDegrees); 0 for unknown. */
    public static int exifRotation(int orientation) {
        switch (orientation) {
            case 3: // ORIENTATION_ROTATE_180
            case 4: // ORIENTATION_FLIP_VERTICAL
                return 180;
            case 5: // ORIENTATION_TRANSPOSE
            case 6: // ORIENTATION_ROTATE_90
                return 90;
            case 7: // ORIENTATION_TRANSVERSE
            case 8: // ORIENTATION_ROTATE_270
                return 270;
            default:
                return 0;
        }
    }

    /** Whether the six groups (year … second) of m form a possible date and time. */
    private static boolean plausible(Matcher m) {
        int month = Integer.parseInt(m.group(2));
        int day = Integer.parseInt(m.group(3));
        int hour = Integer.parseInt(m.group(4));
        int minute = Integer.parseInt(m.group(5));
        int second = Integer.parseInt(m.group(6));
        return Integer.parseInt(m.group(1)) > 0 && month >= 1 && month <= 12 && day >= 1 && day <= 31
            && hour <= 23 && minute <= 59 && second <= 60;
    }

    private static String iso(Matcher m) {
        return m.group(1) + "-" + m.group(2) + "-" + m.group(3)
            + "T" + m.group(4) + ":" + m.group(5) + ":" + m.group(6);
    }

    /** s with each %XX escape replaced by its byte, the bytes read as UTF-8; a malformed escape is kept. */
    private static String percentDecode(String s) {
        if (s.indexOf('%') < 0) return s;
        ByteArrayOutputStream out = new ByteArrayOutputStream(s.length());
        for (int i = 0; i < s.length(); ) {
            char c = s.charAt(i);
            if (c == '%' && i + 2 < s.length() && hex(s.charAt(i + 1)) >= 0 && hex(s.charAt(i + 2)) >= 0) {
                out.write(hex(s.charAt(i + 1)) * 16 + hex(s.charAt(i + 2)));
                i += 3;
            } else {
                int end = Character.isHighSurrogate(c) && i + 1 < s.length() ? i + 2 : i + 1;
                byte[] b = s.substring(i, end).getBytes(StandardCharsets.UTF_8);
                out.write(b, 0, b.length);
                i = end;
            }
        }
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    private static int hex(char c) {
        if (c >= '0' && c <= '9') return c - '0';
        if (c >= 'a' && c <= 'f') return c - 'a' + 10;
        if (c >= 'A' && c <= 'F') return c - 'A' + 10;
        return -1;
    }
}
