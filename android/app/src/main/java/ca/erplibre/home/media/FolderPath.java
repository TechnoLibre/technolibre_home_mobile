package ca.erplibre.home.media;

import java.io.FileNotFoundException;
import java.io.IOException;

/**
 * The document id of an album's folder, found from its root by its
 * relPath, the way TreeWalk named it. No Android type.
 *
 * "" is the root itself. Each segment is matched against the children of
 * the folder reached so far: the first directory, in listing order, whose
 * display name is exactly that segment (TreeWalk keeps the first of a name
 * listed twice). A file of that name is passed over. A hidden segment
 * (leading dot) or a path deeper than TreeWalk.MAX_DEPTH names no album a
 * scan answers, and neither does a missing segment: each throws
 * FileNotFoundException(relPath). The root's own failure, SecurityException
 * for a withdrawn grant, propagates as is.
 */
final class FolderPath {

    private FolderPath() {}

    static String resolve(TreeWalk.Children children, String rootDocId, String relPath) throws IOException {
        if (relPath.isEmpty()) return rootDocId;
        String[] segments = relPath.split("/", -1);
        if (segments.length > TreeWalk.MAX_DEPTH) throw new FileNotFoundException(relPath);
        String current = rootDocId;
        for (String segment : segments) {
            if (MediaKinds.hidden(segment)) throw new FileNotFoundException(relPath);
            String next = null;
            for (TreeWalk.Child child : children.list(current)) {
                if (child.dir && child.docId != null && segment.equals(child.name)) {
                    next = child.docId;
                    break;
                }
            }
            if (next == null) throw new FileNotFoundException(relPath);
            current = next;
        }
        return current;
    }
}
