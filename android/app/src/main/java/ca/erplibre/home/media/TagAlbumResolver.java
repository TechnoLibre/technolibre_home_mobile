package ca.erplibre.home.media;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * The album a media tag names, found in the library's native mirror.
 *
 * 1. The album of the tag's root whose relPath is the tag's path.
 * 2. Otherwise, the albums whose name, cut as the writer cuts it
 *    (MediaTag.cutName) and folded (fold), equals the tag's folded name:
 *    one is the album; of several, those whose relPath is the tag's path
 *    or ends with « / » and that path are kept (the path "" keeps only a
 *    root's own folder), and one left is the album.
 * Several left answer "ambiguous", none "not_found", and a control tag
 * "invalid_arguments". The second step finds an album whose folder was
 * added again from another tree, under another root id, and the path
 * still tells apart two albums of the same name.
 *
 * Only albums of a listed root count. The AlbumRef answered is the
 * mirror's: its root kind and URI and its album id, never a value of the
 * tag. Pure, no Android type.
 */
final class TagAlbumResolver {

    static final String NOT_FOUND = "not_found";
    static final String AMBIGUOUS = "ambiguous";

    /** Either album (code null) or code (album null). */
    static final class Result {
        final AlbumRef album;
        final String code;

        private Result(AlbumRef album, String code) {
            this.album = album;
            this.code = code;
        }

        static Result of(AlbumRef album) {
            return new Result(album, null);
        }

        static Result failed(String code) {
            return new Result(null, code);
        }
    }

    private TagAlbumResolver() {}

    static Result resolve(MediaTag tag, List<LibraryMirror.Root> roots, List<LibraryMirror.Album> albums) {
        if (tag == null || tag.action != MediaTag.Action.ALBUM) return Result.failed("invalid_arguments");
        Set<String> listed = new HashSet<>();
        for (LibraryMirror.Root r : roots) listed.add(r.id);
        List<LibraryMirror.Album> named = new ArrayList<>();
        String name = fold(tag.name);
        for (LibraryMirror.Album a : albums) {
            if (!listed.contains(a.rootId)) continue;
            if (a.rootId.equals(tag.rootId) && a.relPath.equals(tag.relPath)) return Result.of(a.ref());
            if (fold(MediaTag.cutName(a.name)).equals(name)) named.add(a);
        }
        if (named.isEmpty()) return Result.failed(NOT_FOUND);
        if (named.size() == 1) return Result.of(named.get(0).ref());
        LibraryMirror.Album match = null;
        int matches = 0;
        for (LibraryMirror.Album a : named) {
            if (pathTells(a.relPath, tag.relPath)) {
                match = a;
                matches++;
            }
        }
        return matches == 1 ? Result.of(match.ref()) : Result.failed(AMBIGUOUS);
    }

    /** s trimmed, in Unicode NFC, lower-cased without regard to the phone's locale. */
    static String fold(String s) {
        return Normalizer.normalize(s.trim(), Normalizer.Form.NFC).toLowerCase(Locale.ROOT);
    }

    /** Whether relPath is path, or ends with « / » and path when path is not "". */
    private static boolean pathTells(String relPath, String path) {
        if (relPath.equals(path)) return true;
        return !path.isEmpty() && relPath.endsWith("/" + path);
    }
}
