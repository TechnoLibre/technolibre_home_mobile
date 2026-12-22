package ca.erplibre.home.media;

import android.os.Environment;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * The rows of Android's media index (MediaStore) grouped into the folders
 * of a scan, with the rules of TreeWalk. No Android type but in
 * primaryRoot(): MediaStoreQuery reads the rows on a device, the tests
 * build them. The scan and the player's queue both group with
 * primaryRoot(), so they derive the same relPath below Android 10.
 *
 * A row's folder is its relPath: RELATIVE_PATH (Android 10 and later)
 * without its outer slashes, prefixed by VOLUME_NAME on a volume other
 * than the primary one; below Android 10, the folder of DATA taken
 * relative to the primary storage, or the whole absolute folder without
 * its leading slash on another volume. A row whose folder has a hidden
 * segment (leading dot), a hidden or non-media name (MediaKinds), or no
 * path at all is left out. A name a folder lists twice keeps its first
 * row, so a file's name stays unique within an album.
 *
 * Each file is tagged with the row's duration, title, artist and album,
 * cleaned by MediaTags.clean, MediaStore's « <unknown> » read as null.
 * Folders come out in NaturalOrder.compareText order of relPath, their
 * files in NaturalOrder.compareFiles order; no folder has a cover image,
 * since the app holds no image permission.
 */
final class MediaStoreFolders {

    /** VOLUME_NAME values of the primary storage. */
    private static final Set<String> PRIMARY_VOLUMES = new HashSet<>(Arrays.asList("external_primary", "external"));

    /** The value MediaStore gives a tag the file does not carry. */
    private static final String UNKNOWN = "<unknown>";

    /** One row of the audio or video collection; null for a column the row leaves empty. */
    static final class Row {
        final long id;
        final String uri;
        final String name;
        final String mime;
        final Long size;
        final Long modifiedMs;
        final String relativePath;
        final String volume;
        final String data;
        final Long durationMs;
        final String title;
        final String artist;
        final String album;

        Row(long id, String uri, String name, String mime, Long size, Long modifiedMs, String relativePath,
            String volume, String data, Long durationMs, String title, String artist, String album) {
            this.id = id;
            this.uri = uri;
            this.name = name;
            this.mime = mime;
            this.size = size;
            this.modifiedMs = modifiedMs;
            this.relativePath = relativePath;
            this.volume = volume;
            this.data = data;
            this.durationMs = durationMs;
            this.title = title;
            this.artist = artist;
            this.album = album;
        }
    }

    private MediaStoreFolders() {}

    /** The absolute path of the primary storage, the primaryRoot every grouping of the app passes. */
    static String primaryRoot() {
        return Environment.getExternalStorageDirectory().getAbsolutePath();
    }

    /**
     * The relPath of a row's folder; "" for the top of the primary storage,
     * null when the row gives neither relativePath nor data. primaryRoot is
     * the absolute path of the primary storage, read only with data.
     */
    static String relPath(String relativePath, String volume, String data, String primaryRoot) {
        if (relativePath != null) {
            String path = segments(relativePath);
            if (volume == null || volume.isEmpty() || PRIMARY_VOLUMES.contains(volume)) return path;
            return path.isEmpty() ? volume : volume + "/" + path;
        }
        if (data == null) return null;
        String parent = data.substring(0, Math.max(data.lastIndexOf('/'), 0));
        if (primaryRoot != null) {
            String root = segments(primaryRoot);
            String folder = segments(parent);
            if (folder.equals(root)) return "";
            if (folder.startsWith(root + "/")) return folder.substring(root.length() + 1);
            return folder;
        }
        return segments(parent);
    }

    /** path's non-empty segments joined by « / »: no leading, trailing or doubled slash. */
    private static String segments(String path) {
        StringBuilder out = new StringBuilder();
        for (String part : path.split("/")) {
            if (part.isEmpty()) continue;
            if (out.length() > 0) out.append('/');
            out.append(part);
        }
        return out.toString();
    }

    /** Whether a segment of relPath starts with a dot. */
    private static boolean hiddenPath(String relPath) {
        for (String part : relPath.split("/")) {
            if (MediaKinds.hidden(part)) return true;
        }
        return false;
    }

    /** raw cleaned by MediaTags.clean; MediaStore's placeholder for a missing tag is null. */
    private static String tag(String raw) {
        String text = MediaTags.clean(raw);
        return UNKNOWN.equals(text) ? null : text;
    }

    /** The row's display name, else the last segment of data. */
    private static String nameOf(Row row) {
        if (row.name != null && !row.name.isEmpty()) return row.name;
        if (row.data == null) return null;
        String name = row.data.substring(row.data.lastIndexOf('/') + 1);
        return name.isEmpty() ? null : name;
    }

    /** The folders holding media among rows, as a scan answers them. */
    static List<TreeWalk.Folder> group(List<Row> rows, String primaryRoot) {
        Map<String, List<TreeWalk.File>> files = new HashMap<>();
        Map<String, Set<String>> names = new HashMap<>();
        for (Row row : rows) {
            String path = relPath(row.relativePath, row.volume, row.data, primaryRoot);
            if (path == null || hiddenPath(path)) continue;
            String name = nameOf(row);
            String kind = MediaKinds.kindOf(name, row.mime);
            if (kind == null) continue;
            Set<String> seen = names.get(path);
            if (seen == null) {
                seen = new HashSet<>();
                names.put(path, seen);
            }
            if (!seen.add(name)) continue;
            List<TreeWalk.File> list = files.get(path);
            if (list == null) {
                list = new ArrayList<>();
                files.put(path, list);
            }
            Long duration = row.durationMs != null && row.durationMs >= 0 ? row.durationMs : null;
            list.add(new TreeWalk.File(name, row.uri, kind, row.mime, row.size, row.modifiedMs,
                true, duration, tag(row.title), tag(row.artist), tag(row.album)));
        }
        List<TreeWalk.Folder> folders = new ArrayList<>();
        for (Map.Entry<String, List<TreeWalk.File>> entry : files.entrySet()) {
            String path = entry.getKey();
            List<TreeWalk.File> list = entry.getValue();
            Collections.sort(list, (a, b) -> NaturalOrder.compareFiles(a.name, b.name));
            folders.add(new TreeWalk.Folder(path, path.substring(path.lastIndexOf('/') + 1), list, null, null));
        }
        Collections.sort(folders, (a, b) -> NaturalOrder.compareText(a.relPath, b.relPath));
        return folders;
    }
}
