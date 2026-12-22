package ca.erplibre.home.media;

import android.content.ContentResolver;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;

import java.io.FileNotFoundException;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

/**
 * TreeWalk's view of a SAF tree: a folder's children read through
 * DocumentsContract under the tree's grant, and the document URI of each.
 *
 * The query is the five-argument ContentResolver.query, available from
 * API 1. A null cursor (the provider no longer knows the document) throws
 * FileNotFoundException. A cursor whose extras carry EXTRA_LOADING = true
 * is a listing the provider is still filling, as a network-backed one
 * does: it throws IOException("loading"), so the folder is never indexed
 * half. A SecurityException (grant withdrawn) propagates as is.
 */
final class DocumentsChildren implements TreeWalk.Children, TreeWalk.Uris {

    private static final String[] COLUMNS = {
        Document.COLUMN_DOCUMENT_ID,
        Document.COLUMN_DISPLAY_NAME,
        Document.COLUMN_MIME_TYPE,
        Document.COLUMN_SIZE,
        Document.COLUMN_LAST_MODIFIED,
    };

    private final ContentResolver resolver;
    private final Uri tree;

    DocumentsChildren(ContentResolver resolver, Uri tree) {
        this.resolver = resolver;
        this.tree = tree;
    }

    @Override
    public List<TreeWalk.Child> list(String docId) throws IOException {
        Uri uri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId);
        try (Cursor cursor = resolver.query(uri, COLUMNS, null, null, null)) {
            if (cursor == null) throw new FileNotFoundException("no listing for " + docId);
            if (cursor.getExtras() != null
                && cursor.getExtras().getBoolean(DocumentsContract.EXTRA_LOADING, false)) {
                throw new IOException("loading");
            }
            List<TreeWalk.Child> out = new ArrayList<>(cursor.getCount());
            while (cursor.moveToNext()) {
                String mime = cursor.isNull(2) ? null : cursor.getString(2);
                out.add(new TreeWalk.Child(
                    cursor.getString(0),
                    cursor.isNull(1) ? null : cursor.getString(1),
                    mime,
                    cursor.isNull(3) ? null : cursor.getLong(3),
                    cursor.isNull(4) ? null : cursor.getLong(4),
                    Document.MIME_TYPE_DIR.equals(mime)));
            }
            return out;
        }
    }

    @Override
    public String document(String docId) {
        return DocumentsContract.buildDocumentUriUsingTree(tree, docId).toString();
    }
}
