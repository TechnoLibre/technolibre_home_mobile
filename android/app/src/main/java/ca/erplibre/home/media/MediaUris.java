package ca.erplibre.home.media;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.regex.Pattern;

/**
 * The URIs MediaLibraryPlugin opens on the WebView's behalf. No Android
 * type: URIs are read as the strings Uri.toString() gives.
 *
 * The plugin reads with the app's identity, so a URI string coming from
 * JavaScript is opened only when the person's own grant already covers
 * it. Two forms pass:
 *
 * (a) a SAF tree held by a persisted read grant, "content://<authority>
 * /tree/<treeId>" (tree(), the root a scan walks), or a document of that
 * tree, "content://<authority>/tree/<treeId>/document/<docId>" (item(),
 * the tracks and cover images the scan answered). Authority and decoded
 * tree id must equal a held tree's. Whether docId lies under treeId is
 * left to the provider: DocumentsProvider checks isChildDocument(treeId,
 * docId) on every tree URI it is asked to open or query, and throws
 * SecurityException otherwise. A document id is opaque to the caller
 * (numeric on an MTP device), so no prefix rule stands in for that check.
 *
 * (b) a MediaStore item, "<collection>/<id>" with collection the audio or
 * video EXTERNAL_CONTENT_URI and id decimal digits, only for a kind whose
 * read permission is granted (item()).
 *
 * Everything else is refused: other schemes (file:, http:, https:,
 * android.resource:), a query or fragment, a single-document grant, a
 * tree not held, a path of any other shape, an id that does not decode as
 * UTF-8, and any authority of the app's own package (its FileProvider),
 * held or not. Refusals read NOT_ALLOWED.
 */
final class MediaUris {

    /** Rejection code of a URI this class refuses. */
    static final String NOT_ALLOWED = "uri_not_allowed";

    private static final String CONTENT = "content://";

    private static final Pattern DIGITS = Pattern.compile("[0-9]{1,18}");

    /** What the plugin may open now: the trees held, the MediaStore kinds granted. */
    static final class Allowed {

        private final List<Tree> trees;
        private final String ownPackage;
        private final String audioCollection;
        private final boolean audio;
        private final String videoCollection;
        private final boolean video;

        /**
         * heldTrees: the URIs of the app's persisted read grants (entries
         * that are not a tree are ignored); ownPackage: the app's package
         * name; audioCollection, videoCollection: the MediaStore
         * EXTERNAL_CONTENT_URI of each kind, with audio, video whether
         * that kind's read permission is granted.
         */
        Allowed(List<String> heldTrees, String ownPackage, String audioCollection, boolean audio,
                String videoCollection, boolean video) {
            List<Tree> kept = new ArrayList<>();
            for (String held : heldTrees) {
                Parsed p = parse(held);
                if (p != null && p.segments.size() == 2 && "tree".equals(p.segments.get(0))) {
                    kept.add(new Tree(p.authority, p.segments.get(1)));
                }
            }
            this.trees = Collections.unmodifiableList(kept);
            this.ownPackage = ownPackage;
            this.audioCollection = audioCollection;
            this.audio = audio;
            this.videoCollection = videoCollection;
            this.video = video;
        }

        /** Whether uri is a held tree itself, the root a scan may walk. */
        boolean tree(String uri) {
            Parsed p = parse(uri);
            return p != null && p.segments.size() == 2 && "tree".equals(p.segments.get(0))
                && held(p.authority, p.segments.get(1));
        }

        /** Whether uri is a document of a held tree, or a MediaStore item of a granted kind. */
        boolean item(String uri) {
            if (uri == null) return false;
            if (audio && mediaItem(uri, audioCollection)) return true;
            if (video && mediaItem(uri, videoCollection)) return true;
            Parsed p = parse(uri);
            return p != null && p.segments.size() == 4 && "tree".equals(p.segments.get(0))
                && "document".equals(p.segments.get(2)) && !p.segments.get(3).isEmpty()
                && held(p.authority, p.segments.get(1));
        }

        private boolean held(String authority, String treeId) {
            if (own(authority)) return false;
            for (Tree t : trees) {
                if (t.authority.equals(authority) && t.id.equals(treeId)) return true;
            }
            return false;
        }

        private boolean own(String authority) {
            return ownPackage != null && !ownPackage.isEmpty()
                && (authority.equals(ownPackage) || authority.startsWith(ownPackage + "."));
        }
    }

    private MediaUris() {}

    /** Whether uri is collection + "/" + a decimal id, nothing before or after. */
    private static boolean mediaItem(String uri, String collection) {
        if (collection == null || collection.isEmpty() || !uri.startsWith(collection + "/")) return false;
        return DIGITS.matcher(uri.substring(collection.length() + 1)).matches();
    }

    private static final class Tree {
        final String authority;
        final String id;

        Tree(String authority, String id) {
            this.authority = authority;
            this.id = id;
        }
    }

    /** A content URI's authority and decoded path segments. */
    private static final class Parsed {
        final String authority;
        final List<String> segments;

        Parsed(String authority, List<String> segments) {
            this.authority = authority;
            this.segments = segments;
        }
    }

    /**
     * The authority and decoded segments of "content://<authority>/<s1>/...",
     * or null when uri is not of that form: another scheme, a query or
     * fragment, an empty authority or segment, an authority with user info
     * or port, a segment that does not decode.
     */
    private static Parsed parse(String uri) {
        if (uri == null || !uri.startsWith(CONTENT)) return null;
        if (uri.indexOf('?') >= 0 || uri.indexOf('#') >= 0) return null;
        String rest = uri.substring(CONTENT.length());
        int slash = rest.indexOf('/');
        if (slash <= 0) return null;
        String authority = rest.substring(0, slash);
        if (authority.indexOf('@') >= 0 || authority.indexOf(':') >= 0) return null;
        String[] raw = rest.substring(slash + 1).split("/", -1);
        List<String> segments = new ArrayList<>(raw.length);
        for (String s : raw) {
            String decoded = s.isEmpty() ? null : decode(s);
            if (decoded == null) return null;
            segments.add(decoded);
        }
        return new Parsed(authority, segments);
    }

    /** s with its %XX escapes decoded as UTF-8; null when an escape or the bytes are malformed. */
    private static String decode(String s) {
        if (s.indexOf('%') < 0) return s;
        ByteArrayOutputStream bytes = new ByteArrayOutputStream(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c != '%') {
                byte[] plain = String.valueOf(c).getBytes(StandardCharsets.UTF_8);
                bytes.write(plain, 0, plain.length);
                continue;
            }
            if (i + 2 >= s.length()) return null;
            int hi = Character.digit(s.charAt(i + 1), 16);
            int lo = Character.digit(s.charAt(i + 2), 16);
            if (hi < 0 || lo < 0) return null;
            bytes.write(hi * 16 + lo);
            i += 2;
        }
        try {
            return StandardCharsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
                .decode(ByteBuffer.wrap(bytes.toByteArray()))
                .toString();
        } catch (CharacterCodingException e) {
            return null;
        }
    }
}
