package ca.erplibre.home.media;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * An album as the player and its session name it: the album id, its name,
 * and where its files live, a root (its id, kind and URI) and the path of
 * the folder under it. No Android type.
 *
 * parse accepts only what a scan of MediaLibraryPlugin answers: albumId
 * 24 lower-case hex (MediaCovers.isAlbumId), a non-empty rootId, rootKind
 * "saf" with a content:// rootUri, "mediastore" with rootUri
 * "mediastore:external" or "received" (the songs received by NFC) with
 * rootUri "mediastore:received", and a relPath of display names joined by « / »
 * ("" for the root itself), with no leading or trailing slash and no
 * empty, "." or ".." segment, so the path never climbs out of its root. Anything else throws
 * IllegalArgumentException("invalid_arguments"). A missing albumName
 * reads as "".
 */
final class AlbumRef {

    static final String SAF = "saf";
    static final String MEDIASTORE = "mediastore";
    static final String MEDIASTORE_URI = "mediastore:external";
    static final String RECEIVED = "received";
    static final String RECEIVED_URI = "mediastore:received";

    final String albumId;
    final String albumName;
    final String rootId;
    final String rootKind;
    final String rootUri;
    final String relPath;

    private AlbumRef(String albumId, String albumName, String rootId, String rootKind, String rootUri,
                     String relPath) {
        this.albumId = albumId;
        this.albumName = albumName;
        this.rootId = rootId;
        this.rootKind = rootKind;
        this.rootUri = rootUri;
        this.relPath = relPath;
    }

    static AlbumRef parse(JSONObject o) {
        if (o == null) throw invalid();
        String albumId = string(o, "albumId");
        String albumName = string(o, "albumName");
        String rootId = string(o, "rootId");
        String rootKind = string(o, "rootKind");
        String rootUri = string(o, "rootUri");
        String relPath = string(o, "relPath");
        if (!MediaCovers.isAlbumId(albumId) || !validRoot(rootId, rootKind, rootUri) || relPath == null
            || !safePath(relPath)) {
            throw invalid();
        }
        return new AlbumRef(albumId, albumName == null ? "" : albumName, rootId, rootKind, rootUri, relPath);
    }

    JSONObject toJson() {
        JSONObject o = new JSONObject();
        try {
            o.put("albumId", albumId);
            o.put("albumName", albumName);
            o.put("rootId", rootId);
            o.put("rootKind", rootKind);
            o.put("rootUri", rootUri);
            o.put("relPath", relPath);
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        return o;
    }

    /**
     * Whether a root passes parse's rule: a non-empty id, kind "saf" with a
     * content:// URI, "mediastore" with MEDIASTORE_URI or "received" with
     * RECEIVED_URI.
     */
    static boolean validRoot(String rootId, String rootKind, String rootUri) {
        if (rootId == null || rootId.isEmpty() || rootUri == null) return false;
        if (SAF.equals(rootKind)) return rootUri.startsWith("content://");
        if (MEDIASTORE.equals(rootKind)) return MEDIASTORE_URI.equals(rootUri);
        return RECEIVED.equals(rootKind) && RECEIVED_URI.equals(rootUri);
    }

    /** Whether path is "" or segments joined by « / », none empty, "." or "..". */
    private static boolean safePath(String path) {
        if (path.isEmpty()) return true;
        for (String segment : path.split("/", -1)) {
            if (segment.isEmpty() || ".".equals(segment) || "..".equals(segment)) return false;
        }
        return true;
    }

    /** The string under key, or null when it is missing, JSON null or not a string. */
    static String string(JSONObject o, String key) {
        if (!o.has(key) || o.isNull(key)) return null;
        Object value = o.opt(key);
        return value instanceof String ? (String) value : null;
    }

    static IllegalArgumentException invalid() {
        return new IllegalArgumentException("invalid_arguments");
    }
}
