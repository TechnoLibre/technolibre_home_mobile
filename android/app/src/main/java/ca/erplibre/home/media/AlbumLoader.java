package ca.erplibre.home.media;

import android.Manifest;
import android.content.ContentResolver;
import android.content.Context;
import android.content.UriPermission;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.DocumentsContract;
import android.provider.MediaStore;

import androidx.core.content.ContextCompat;

import java.io.FileNotFoundException;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Lists an album's queue natively from its root and relative path, the way
 * MediaLibraryPlugin's scan (TreeWalk, MediaStoreFolders) found it, so an
 * album starts without the WebView. Runs off the main thread: it queries a
 * provider.
 *
 * Every URI passes the library's guard (MediaUris.Allowed, rebuilt from the
 * grants and permissions held now) before it is queued: a "saf" root must
 * be a tree the app holds a persisted read grant on, and each file a
 * document of it; a "mediastore" file an item of a kind whose read
 * permission is granted; a "received" file an item of the audio
 * collection, read from the received music folder only. A refusal throws
 * PlayerCommands.NotAllowed.
 *
 * "saf": the folder is found by FolderPath under the tree's document id,
 * then its listing gives the queue (AlbumQueue.fromChildren). "mediastore":
 * the granted collections of the media index are read and grouped as the
 * scan groups them, with the same primary root; the folder whose relPath
 * equals the album's gives the queue, none throws FileNotFoundException.
 * With neither kind granted, SecurityException("denied"). "received": the
 * same over MediaStoreQuery.receivedRows, SecurityException("denied")
 * when MediaAccess.receivedReadable refuses. A provider's failure
 * propagates (SecurityException, IOException).
 *
 * reachable answers, without listing anything, whether the album's root
 * is still open to the app: a persisted read grant on a "saf" tree, a
 * granted read permission for "mediastore", MediaAccess.receivedReadable
 * for "received". It reads only the grants and
 * permissions, so any thread may call it.
 */
final class AlbumLoader {

    private AlbumLoader() {}

    static List<AlbumQueue.Item> load(Context c, AlbumRef a) throws IOException {
        ContentResolver resolver = c.getContentResolver();
        int sdk = Build.VERSION.SDK_INT;
        boolean audio = granted(c, MediaAccess.audioAlias(sdk));
        boolean video = granted(c, MediaAccess.videoAlias(sdk));
        MediaUris.Allowed allowed = allowed(c, resolver, audio, video);
        List<AlbumQueue.Item> items;
        if (AlbumRef.SAF.equals(a.rootKind)) {
            if (!allowed.tree(a.rootUri)) throw new PlayerCommands.NotAllowed();
            Uri tree = Uri.parse(a.rootUri);
            DocumentsChildren dc = new DocumentsChildren(resolver, tree);
            String folder = FolderPath.resolve(dc, DocumentsContract.getTreeDocumentId(tree), a.relPath);
            items = AlbumQueue.fromChildren(dc.list(folder), dc);
        } else if (AlbumRef.RECEIVED.equals(a.rootKind)) {
            if (!receivedReadable(c, sdk)) throw new SecurityException("denied");
            items = folderOf(MediaStoreQuery.receivedRows(resolver, sdk, c.getPackageName(), new AtomicBoolean(false)),
                a.relPath);
            // Every row comes from the received folder's own query: each URI need only be an audio item.
            allowed = new MediaUris.Allowed(new ArrayList<>(), c.getPackageName(),
                MediaStore.Audio.Media.EXTERNAL_CONTENT_URI.toString(), true,
                MediaStore.Video.Media.EXTERNAL_CONTENT_URI.toString(), false);
        } else {
            if (!audio && !video) throw new SecurityException("denied");
            List<MediaStoreFolders.Row> rows = MediaStoreQuery.rows(resolver, sdk, audio, video,
                new AtomicBoolean(false));
            items = folderOf(rows, a.relPath);
        }
        AlbumQueue.requireAllowed(items, allowed::item);
        return items;
    }

    /** The queue of the folder relPath among rows, grouped as a scan groups them; none throws FileNotFoundException. */
    private static List<AlbumQueue.Item> folderOf(List<MediaStoreFolders.Row> rows, String relPath)
            throws FileNotFoundException {
        for (TreeWalk.Folder f : MediaStoreFolders.group(rows, MediaStoreFolders.primaryRoot())) {
            if (f.relPath.equals(relPath)) return AlbumQueue.fromFolder(f);
        }
        throw new FileNotFoundException(relPath);
    }

    static boolean reachable(Context c, AlbumRef a) {
        int sdk = Build.VERSION.SDK_INT;
        if (AlbumRef.RECEIVED.equals(a.rootKind)) return receivedReadable(c, sdk);
        boolean audio = granted(c, MediaAccess.audioAlias(sdk));
        boolean video = granted(c, MediaAccess.videoAlias(sdk));
        if (AlbumRef.SAF.equals(a.rootKind)) {
            return allowed(c, c.getContentResolver(), audio, video).tree(a.rootUri);
        }
        return audio || video;
    }

    /** MediaAccess.receivedReadable with the storage grants the app holds now. */
    private static boolean receivedReadable(Context c, int sdk) {
        return MediaAccess.receivedReadable(sdk, granted(c, MediaAccess.STORAGE),
            ContextCompat.checkSelfPermission(c, Manifest.permission.WRITE_EXTERNAL_STORAGE)
                == PackageManager.PERMISSION_GRANTED);
    }

    /** The guard of MediaLibraryPlugin, from the grants and permissions the app holds now. */
    private static MediaUris.Allowed allowed(Context c, ContentResolver resolver, boolean audio, boolean video) {
        List<String> trees = new ArrayList<>();
        for (UriPermission p : resolver.getPersistedUriPermissions()) {
            if (p.isReadPermission()) trees.add(p.getUri().toString());
        }
        return new MediaUris.Allowed(trees, c.getPackageName(),
            MediaStore.Audio.Media.EXTERNAL_CONTENT_URI.toString(), audio,
            MediaStore.Video.Media.EXTERNAL_CONTENT_URI.toString(), video);
    }

    /** Whether the permission behind a MediaAccess alias is granted. */
    private static boolean granted(Context c, String alias) {
        String permission;
        if (MediaAccess.AUDIO.equals(alias)) {
            permission = Manifest.permission.READ_MEDIA_AUDIO;
        } else if (MediaAccess.VIDEO.equals(alias)) {
            permission = Manifest.permission.READ_MEDIA_VIDEO;
        } else {
            permission = Manifest.permission.READ_EXTERNAL_STORAGE;
        }
        return ContextCompat.checkSelfPermission(c, permission) == PackageManager.PERMISSION_GRANTED;
    }
}
