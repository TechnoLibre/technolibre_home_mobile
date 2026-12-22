package ca.erplibre.home.media;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;

import androidx.activity.result.ActivityResult;

import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The folder roots of the media library: trees chosen in Android's folder
 * picker and kept by a persistable grant.
 *
 * pickRoot() opens ACTION_OPEN_DOCUMENT_TREE with TreeGrant.ASK, local
 * roots only (EXTRA_LOCAL_ONLY: the phone's storage, an SD card, USB
 * storage). The answer's read and write modes are taken persistably; a
 * provider that refuses write keeps a read-only root (writable: false),
 * and one that refuses read rejects not_persisted. It resolves {root:
 * {uri, name, writable}}, uri exactly as Uri.toString() gave it to
 * takePersistableUriPermission, or {root: null} when the picker is closed.
 * The folder's display name is read on a thread of its own; a failure
 * after the grant gives it back, so JavaScript never receives a URI it
 * does not keep. releaseRoot({uri}) gives both modes back; a grant not
 * held is no error.
 *
 * This plugin is the second taker of persistable grants, beside
 * NoteFilePlugin. At start, releaseUnusedGrants gives back every grant no
 * note references, except the URIs it reads through kept: the library's
 * folder roots (MediaLibraryStore.safRootUris).
 */
@CapacitorPlugin(name = "MediaLibrary")
public class MediaLibraryPlugin extends Plugin {

    /** Name of a root whose provider gives neither a display name nor a usable document id. */
    private static final String FALLBACK_NAME = "folder";

    /** Thread of the picked roots' names: a provider's query never runs on the main thread. */
    private final ExecutorService picks = Executors.newSingleThreadExecutor();

    private ContentResolver resolver() {
        return getContext().getContentResolver();
    }

    @PluginMethod
    public void pickRoot(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.putExtra(Intent.EXTRA_LOCAL_ONLY, true);
        intent.addFlags(TreeGrant.ASK);
        try {
            startActivityForResult(call, intent, "rootPicked");
        } catch (ActivityNotFoundException e) {
            getBridge().releaseCall(call);
            call.reject("no_picker", "no_picker");
        }
    }

    /**
     * Takes the persistable grant of the tree chosen, on the main thread
     * while the picker's grant is fresh: read + write when the answer
     * carries both, read only when the provider refuses that, else
     * not_persisted. The root's name is then read on the picks thread,
     * which resolves or rejects the call.
     */
    @ActivityCallback
    private void rootPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        Uri uri = data == null ? null : data.getData();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) {
            JSObject answer = new JSObject();
            answer.put("root", JSONObject.NULL);
            call.resolve(answer);
            return;
        }
        int taken = TreeGrant.toTake(data.getFlags());
        if (!TreeGrant.readable(taken)) {
            call.reject("not_persisted", "not_persisted");
            return;
        }
        try {
            resolver().takePersistableUriPermission(uri, taken);
        } catch (SecurityException e) {
            if (!TreeGrant.writable(taken)) {
                call.reject("not_persisted", "not_persisted");
                return;
            }
            taken = Intent.FLAG_GRANT_READ_URI_PERMISSION;
            try {
                resolver().takePersistableUriPermission(uri, taken);
            } catch (SecurityException readRefused) {
                call.reject("not_persisted", "not_persisted");
                return;
            }
        }
        final int held = taken;
        picks.execute(() -> describeRoot(call, uri, held));
    }

    /**
     * Resolves call with uri's root, its name read from the provider. A
     * failure gives back the modes taken and rejects the call.
     */
    private void describeRoot(PluginCall call, Uri uri, int taken) {
        try {
            String treeId = DocumentsContract.getTreeDocumentId(uri);
            String name = displayName(DocumentsContract.buildDocumentUriUsingTree(uri, treeId));
            if (name == null || name.isEmpty()) name = nameOfTreeId(treeId);
            JSObject root = new JSObject();
            root.put("uri", uri.toString());
            root.put("name", name);
            root.put("writable", TreeGrant.writable(taken));
            JSObject answer = new JSObject();
            answer.put("root", root);
            call.resolve(answer);
        } catch (RuntimeException e) {
            releaseQuietly(uri, taken);
            call.reject("MediaLibrary pickRoot: " + e.getMessage(), "failed", e);
        }
    }

    /** COLUMN_DISPLAY_NAME of document, or null when the provider gives none or refuses the query. */
    private String displayName(Uri document) {
        String[] projection = {DocumentsContract.Document.COLUMN_DISPLAY_NAME};
        try (Cursor cursor = resolver().query(document, projection, null, null, null)) {
            if (cursor == null || !cursor.moveToFirst() || cursor.isNull(0)) return null;
            return cursor.getString(0);
        } catch (RuntimeException e) {
            return null;
        }
    }

    /**
     * The last segment of the path after a tree document id's last ':'
     * (« primary:Music/Example » gives « Example »), or FALLBACK_NAME when
     * that path is empty, as for the root of a storage volume.
     */
    private static String nameOfTreeId(String treeId) {
        if (treeId == null) return FALLBACK_NAME;
        String path = treeId.substring(treeId.lastIndexOf(':') + 1);
        String name = path.substring(path.lastIndexOf('/') + 1);
        return name.isEmpty() ? FALLBACK_NAME : name;
    }

    /** Gives back the persistable modes of uri; a grant not held is no error. */
    private void releaseQuietly(Uri uri, int modes) {
        try {
            resolver().releasePersistableUriPermission(uri, modes);
        } catch (SecurityException e) {
            // no persisted grant on that URI: already released
        }
    }

    @PluginMethod
    public void releaseRoot(PluginCall call) {
        String uri = call.getString("uri");
        if (uri == null || uri.isEmpty()) {
            call.reject("uri is required");
            return;
        }
        try {
            resolver().releasePersistableUriPermission(Uri.parse(uri), TreeGrant.RELEASE);
        } catch (SecurityException e) {
            // no persisted grant on that URI: already released
        }
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        picks.shutdownNow();
    }
}
