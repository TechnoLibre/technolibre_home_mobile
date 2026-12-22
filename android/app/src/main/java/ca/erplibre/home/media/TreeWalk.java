package ca.erplibre.home.media;

import java.io.IOException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Deque;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CancellationException;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * One walk over a folder tree, breadth first, that returns the folders
 * holding audio or video: the albums of a root. No Android type: the
 * provider is reached through Children and Uris (DocumentsChildren on a
 * device, a map in the tests).
 *
 * The root is depth 0; a folder deeper than MAX_DEPTH is not entered and
 * counts in skipped. Hidden names (leading dot) are left out, folders and
 * files alike, and counted nowhere; so is a child without a document id
 * or a name. A name a folder lists twice (a provider that is not a file
 * system may) keeps its first entry, folders and files apart; each later
 * one is left out and counted, so relPath and a file's name stay unique
 * within an album. A subfolder whose listing fails (IOException,
 * SecurityException, IllegalArgumentException) is skipped and counted;
 * only the root's own failure propagates, so a lost grant or a moved root
 * fails the whole walk while one unreadable subfolder costs only itself.
 * When a subfolder's listing has failed, the root is listed once more at
 * the end and that listing's failure propagates too: a volume unplugged or
 * a grant withdrawn during the walk fails it instead of answering a root
 * emptied of every folder listed after the loss.
 * cancelled is read before each folder: once set, the walk throws
 * CancellationException. progress receives, after each folder listed, the
 * folders listed so far and the non-hidden files seen.
 *
 * Folders come out in NaturalOrder.compareText order of relPath, their
 * files in NaturalOrder.compareFiles order; relPath is the display names
 * from the root joined by « / », "" for the root itself.
 */
final class TreeWalk {

    static final int MAX_DEPTH = 24;

    /** One entry of a folder's listing, as the provider describes it. */
    static final class Child {
        final String docId;
        final String name;
        final String mime;
        final Long size;
        final Long lastModified;
        final boolean dir;

        Child(String docId, String name, String mime, Long size, Long lastModified, boolean dir) {
            this.docId = docId;
            this.name = name;
            this.mime = mime;
            this.size = size;
            this.lastModified = lastModified;
            this.dir = dir;
        }
    }

    /** The children of a folder; a folder that cannot be listed throws. */
    interface Children {
        List<Child> list(String docId) throws IOException;
    }

    /** The URI JavaScript and the player read a document by. */
    interface Uris {
        String document(String docId);
    }

    interface Progress {
        void at(int folders, int files);
    }

    /**
     * A media file of an album. tagged is true when the source gave its
     * tags with the listing (MediaStore); durationMs, title, artist and
     * album are then those tags, null for one it does not carry. A walked
     * file is not tagged: its tags are read later, by readTags.
     */
    static final class File {
        final String name;
        final String uri;
        final String kind;
        final String mime;
        final Long size;
        final Long lastModified;
        final boolean tagged;
        final Long durationMs;
        final String title;
        final String artist;
        final String album;

        File(String name, String uri, String kind, String mime, Long size, Long lastModified) {
            this(name, uri, kind, mime, size, lastModified, false, null, null, null, null);
        }

        File(String name, String uri, String kind, String mime, Long size, Long lastModified,
             boolean tagged, Long durationMs, String title, String artist, String album) {
            this.name = name;
            this.uri = uri;
            this.kind = kind;
            this.mime = mime;
            this.size = size;
            this.lastModified = lastModified;
            this.tagged = tagged;
            this.durationMs = durationMs;
            this.title = title;
            this.artist = artist;
            this.album = album;
        }
    }

    /** A folder holding media: its path, name, files and best-ranked cover image (MediaCovers.rank), if any. */
    static final class Folder {
        final String relPath;
        final String name;
        final List<File> files;
        final String coverUri;
        final Long coverModified;

        Folder(String relPath, String name, List<File> files, String coverUri, Long coverModified) {
            this.relPath = relPath;
            this.name = name;
            this.files = files;
            this.coverUri = coverUri;
            this.coverModified = coverModified;
        }
    }

    static final class Result {
        final List<Folder> folders;
        final int skipped;

        Result(List<Folder> folders, int skipped) {
            this.folders = folders;
            this.skipped = skipped;
        }
    }

    /** A folder waiting in the queue. */
    private static final class Pending {
        final String docId;
        final String relPath;
        final String name;
        final int depth;

        Pending(String docId, String relPath, String name, int depth) {
            this.docId = docId;
            this.relPath = relPath;
            this.name = name;
            this.depth = depth;
        }
    }

    private TreeWalk() {}

    static Result walk(String rootDocId, Children children, Uris uris, AtomicBoolean cancelled,
                       Progress progress) throws IOException {
        Deque<Pending> queue = new ArrayDeque<>();
        queue.add(new Pending(rootDocId, "", "", 0));
        List<Folder> folders = new ArrayList<>();
        int skipped = 0;
        int unlisted = 0;
        int listed = 0;
        int seen = 0;
        while (!queue.isEmpty()) {
            if (cancelled.get()) throw new CancellationException();
            Pending folder = queue.poll();
            List<Child> kids;
            if (folder.depth == 0) {
                kids = children.list(folder.docId);
            } else {
                try {
                    kids = children.list(folder.docId);
                } catch (IOException | SecurityException | IllegalArgumentException e) {
                    skipped++;
                    unlisted++;
                    continue;
                }
            }
            Set<String> dirNames = new HashSet<>();
            Set<String> fileNames = new HashSet<>();
            List<File> files = new ArrayList<>();
            String coverUri = null;
            Long coverModified = null;
            int coverRank = Integer.MAX_VALUE;
            for (Child child : kids) {
                if (child.docId == null || child.name == null || MediaKinds.hidden(child.name)) continue;
                if (child.dir) {
                    if (!dirNames.add(child.name) || folder.depth + 1 > MAX_DEPTH) {
                        skipped++;
                    } else {
                        String path = folder.relPath.isEmpty() ? child.name : folder.relPath + "/" + child.name;
                        queue.add(new Pending(child.docId, path, child.name, folder.depth + 1));
                    }
                    continue;
                }
                seen++;
                if (!fileNames.add(child.name)) {
                    skipped++;
                    continue;
                }
                String kind = MediaKinds.kindOf(child.name, child.mime);
                if (kind != null) {
                    files.add(new File(child.name, uris.document(child.docId), kind, child.mime,
                        child.size, child.lastModified));
                    continue;
                }
                int rank = MediaCovers.rank(child.name);
                if (rank >= 0 && rank < coverRank) {
                    coverRank = rank;
                    coverUri = uris.document(child.docId);
                    coverModified = child.lastModified;
                }
            }
            listed++;
            progress.at(listed, seen);
            if (files.isEmpty()) continue;
            Collections.sort(files, (a, b) -> NaturalOrder.compareFiles(a.name, b.name));
            folders.add(new Folder(folder.relPath, folder.name, files, coverUri, coverModified));
        }
        if (unlisted > 0) children.list(rootDocId);
        Collections.sort(folders, (a, b) -> NaturalOrder.compareText(a.relPath, b.relPath));
        return new Result(folders, skipped);
    }
}
