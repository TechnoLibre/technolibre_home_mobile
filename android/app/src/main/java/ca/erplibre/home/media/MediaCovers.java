package ca.erplibre.home.media;

import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The rules of an album's cover: which image of its folder stands for it,
 * and the file the cover is written to, media_covers/<albumId>.jpg under
 * the app's external files folder. An album id is 24 lower-case hex, so a
 * file name built from one never leaves that folder. A cover is written to
 * <albumId>.jpg.part beside it and renamed once complete, so the served
 * file is never a JPEG cut short. No Android type.
 */
final class MediaCovers {

    static final String DIR = "media_covers";
    static final int MAX_EDGE = 512;
    static final int JPEG_QUALITY = 80;
    /** Tracks, in file order, whose embedded picture is tried when the folder has no cover image. */
    static final int EMBEDDED_TRIES = 3;
    /** Suffix of a cover being written, appended to its file name. */
    static final String PART = ".part";

    /** Cover names by rank, compared lower-cased: the lowest rank of a folder is its cover. */
    private static final List<String> NAMES = Arrays.asList(
        "cover.jpg", "cover.jpeg", "cover.png",
        "folder.jpg", "folder.jpeg", "folder.png",
        "front.jpg", "front.jpeg", "front.png");

    private static final Pattern ALBUM_ID = Pattern.compile("[0-9a-f]{24}");
    private static final Pattern COVER_FILE = Pattern.compile("([0-9a-f]{24})\\.jpg(?:\\.part)?");

    private MediaCovers() {}

    /** The rank of name among the cover names, case ignored; -1 when it is none of them. */
    static int rank(String name) {
        return name == null ? -1 : NAMES.indexOf(name.toLowerCase(Locale.ROOT));
    }

    static boolean isAlbumId(String id) {
        return id != null && ALBUM_ID.matcher(id).matches();
    }

    /** The cover's path relative to the external files folder; albumId must pass isAlbumId. */
    static String relativeFile(String albumId) {
        return DIR + "/" + albumId + ".jpg";
    }

    /** The album id a cover file name, or that of a cover being written, carries; null for any other file. */
    static String idOfFile(String fileName) {
        if (fileName == null) return null;
        Matcher m = COVER_FILE.matcher(fileName);
        return m.matches() ? m.group(1) : null;
    }
}
