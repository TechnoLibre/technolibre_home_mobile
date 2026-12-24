package ca.erplibre.home.media;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * The files an album plays, in the order its page shows them. No Android
 * type.
 *
 * fromChildren applies TreeWalk's rules to one folder's listing: a child
 * without a document id or a name, a hidden one or a directory is left
 * out; a file name listed twice keeps its first entry, whatever its kind;
 * then a file MediaKinds names neither audio nor video is left out. The
 * rest is sorted by NaturalOrder.compareFiles, as TreeWalk sorts an
 * album's files. fromFolder keeps the files of a MediaStoreFolders folder,
 * sorted the same way. startOf finds where to begin, a file gone from the
 * folder falling back to another or to the first; only keeps the one
 * file a song played alone queues; requireAllowed holds
 * every URI to the library's guard before anything is queued; title names
 * a file from its tag or its name.
 */
final class AlbumQueue {

    /** One file of the queue: its name (the media id), the URI the player opens, its kind and MIME. */
    static final class Item {
        final String fileName;
        final String uri;
        final String kind;
        final String mime;

        Item(String fileName, String uri, String kind, String mime) {
            this.fileName = fileName;
            this.uri = uri;
            this.kind = kind;
            this.mime = mime;
        }
    }

    /** The index of the first file played and the position in it. */
    static final class Start {
        final int index;
        final long positionMs;

        Start(int index, long positionMs) {
            this.index = index;
            this.positionMs = positionMs;
        }
    }

    /** Whether the library may open a URI: MediaUris.Allowed.item on a device. */
    interface UriCheck {
        boolean item(String uri);
    }

    private AlbumQueue() {}

    static List<Item> fromChildren(List<TreeWalk.Child> children, TreeWalk.Uris uris) {
        Set<String> names = new HashSet<>();
        List<Item> items = new ArrayList<>();
        for (TreeWalk.Child child : children) {
            if (child.docId == null || child.name == null || MediaKinds.hidden(child.name) || child.dir) continue;
            if (!names.add(child.name)) continue;
            String kind = MediaKinds.kindOf(child.name, child.mime);
            if (kind == null) continue;
            items.add(new Item(child.name, uris.document(child.docId), kind, child.mime));
        }
        sort(items);
        return items;
    }

    static List<Item> fromFolder(TreeWalk.Folder folder) {
        List<Item> items = new ArrayList<>(folder.files.size());
        for (TreeWalk.File f : folder.files) items.add(new Item(f.name, f.uri, f.kind, f.mime));
        sort(items);
        return items;
    }

    /** startFile's index with positionMs; (0, 0) when startFile is null or not in items. */
    static Start startOf(List<Item> items, String startFile, long positionMs) {
        return startOf(items, startFile, positionMs, null);
    }

    /**
     * startFile's index with positionMs; when startFile is null or not in
     * items, fallbackFile's index at 0; (0, 0) when neither is in items.
     */
    static Start startOf(List<Item> items, String startFile, long positionMs, String fallbackFile) {
        int index = indexOf(items, startFile);
        if (index >= 0) return new Start(index, Math.max(0L, positionMs));
        return new Start(Math.max(0, indexOf(items, fallbackFile)), 0L);
    }

    /** The index of fileName in items; -1 when fileName is null or absent. */
    private static int indexOf(List<Item> items, String fileName) {
        if (fileName == null) return -1;
        for (int i = 0; i < items.size(); i++) {
            if (items.get(i).fileName.equals(fileName)) return i;
        }
        return -1;
    }

    /**
     * The queue of one song played alone: the item named fileName, the
     * first item when fileName is null, nothing when the name is not in
     * items or items is empty.
     */
    static List<Item> only(List<Item> items, String fileName) {
        if (items.isEmpty()) return Collections.emptyList();
        if (fileName == null) return Collections.singletonList(items.get(0));
        for (Item item : items) {
            if (item.fileName.equals(fileName)) return Collections.singletonList(item);
        }
        return Collections.emptyList();
    }

    /** Throws PlayerCommands.NotAllowed when check refuses the URI of any item. */
    static void requireAllowed(List<Item> items, UriCheck check) {
        for (Item item : items) {
            if (!check.item(item.uri)) throw new PlayerCommands.NotAllowed();
        }
    }

    /**
     * The title a file shows: its tag title when it holds more than blanks,
     * else displayTitle (the file name without its extension) when it does,
     * else "". The notification, the app's state and the last session all
     * name a file through it.
     */
    static CharSequence title(CharSequence title, CharSequence displayTitle) {
        if (title != null && !title.toString().trim().isEmpty()) return title;
        if (displayTitle != null && !displayTitle.toString().trim().isEmpty()) return displayTitle;
        return "";
    }

    /** fileName without its last ".ext"; a name whose only dot leads it is kept whole. */
    static String stem(String fileName) {
        int dot = fileName.lastIndexOf('.');
        return dot > 0 ? fileName.substring(0, dot) : fileName;
    }

    private static void sort(List<Item> items) {
        Collections.sort(items, (a, b) -> NaturalOrder.compareFiles(a.fileName, b.fileName));
    }
}
