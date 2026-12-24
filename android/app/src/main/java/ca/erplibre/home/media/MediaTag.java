package ca.erplibre.home.media;

import org.json.JSONException;
import org.json.JSONObject;

import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.regex.Pattern;

/**
 * The action a media tag carries, on an NFC record of external type TYPE
 * or as the text of a QR code: play/pause, next, previous, volume down or
 * up, or an album named by its root id, its relative path and its name,
 * with the file to start at (null for the first) and whether the rest of
 * the album plays after it ("continue") or that file alone ("single").
 *
 * The text is a JSON object whose keys come in one order and no other:
 * {"t":"erplibre.media","v":1,"a":"toggle"} for a control action, and
 * {"t":"erplibre.media","v":1,"a":"album","r":…,"p":…,"n":…[,"f":…],"m":…}
 * for an album. A tag is external input, read here and by mediaTag.ts in
 * the app, with two different JSON parsers. parse therefore accepts a text
 * only when encode gives it back exactly: duplicate keys, reordered keys,
 * whitespace, Unicode escapes, an escaped slash and 1.0 are refused alike by
 * both readers, whatever each parser makes of them. The shared fixture
 * src/__tests__/fixtures/mediaTags.json holds the cases both sides check.
 *
 * Every value is bounded and holds no control character and no lone
 * surrogate. rootId is "phone" or "saf-" and 16 lower-case hex. relPath is
 * "" or display names joined by « / » with no empty, "." or ".." segment.
 * The name is not blank, the file name has no « / » and is not "." or
 * "..". No relPath, name or file starts like a hierarchical URI
 * (scheme://): the tag names an album of the library, never a location,
 * and the files it plays still pass AlbumLoader's guard. A colon alone is
 * accepted, folder and file names hold some.
 */
final class MediaTag {

    static final String TYPE = "erplibre.ca:media";
    static final String MARK = "erplibre.media";
    static final int VERSION = 1;
    static final int MAX_BYTES = 512;
    static final int MAX_PATH = 300;
    static final int MAX_NAME = 120;
    static final int MAX_FILE = 255;

    /** NdefRecord.TNF_EXTERNAL_TYPE, written out so the class needs no Android type. */
    static final short TNF_EXTERNAL = 4;

    private static final String CONTINUE = "continue";
    private static final String SINGLE = "single";
    private static final Pattern ROOT_ID = Pattern.compile("^(saf-[0-9a-f]{16}|phone)$");
    private static final Pattern URI_START = Pattern.compile("^[A-Za-z][A-Za-z0-9+.-]*://");

    /** The closed list of actions; wire is the value of key "a". */
    enum Action {
        TOGGLE("toggle"),
        NEXT("next"),
        PREVIOUS("previous"),
        VOLUME_DOWN("volume_down"),
        VOLUME_UP("volume_up"),
        ALBUM("album");

        final String wire;

        Action(String wire) {
            this.wire = wire;
        }

        /** The action whose wire value is exactly wire, or null for any other text and for null. */
        static Action of(String wire) {
            for (Action a : values()) {
                if (a.wire.equals(wire)) return a;
            }
            return null;
        }
    }

    final Action action;
    /** Null except for ALBUM. */
    final String rootId;
    final String relPath;
    final String name;
    /** The file to start at; null for the album's first file, and for a control action. */
    final String file;
    /** True for "single" (that file alone), false for "continue" and for a control action. */
    final boolean single;

    private MediaTag(Action action, String rootId, String relPath, String name, String file, boolean single) {
        this.action = action;
        this.rootId = rootId;
        this.relPath = relPath;
        this.name = name;
        this.file = file;
        this.single = single;
    }

    /** A control tag; IllegalArgumentException for null and for ALBUM. */
    static MediaTag control(Action a) {
        if (a == null || a == Action.ALBUM) throw AlbumRef.invalid();
        return new MediaTag(a, null, null, null, null, false);
    }

    /**
     * An album tag, after checking each value against the rules of the
     * class comment; IllegalArgumentException("invalid_arguments") otherwise.
     * file null starts at the album's first file.
     */
    static MediaTag album(String rootId, String relPath, String name, String file, boolean single) {
        if (rootId == null || !ROOT_ID.matcher(rootId).matches()) throw AlbumRef.invalid();
        if (!validPath(relPath) || !validName(name)) throw AlbumRef.invalid();
        if (file != null && !validFile(file)) throw AlbumRef.invalid();
        return new MediaTag(Action.ALBUM, rootId, relPath, name, file, single);
    }

    /**
     * The tag the text carries. The UTF-8 size comes first, then the JSON,
     * the exact key set of the action, the typed values and their rules,
     * and last the canonical form: encode must give text back.
     * IllegalArgumentException("invalid_arguments") for anything else.
     */
    static MediaTag parse(String text) {
        if (text == null || text.getBytes(StandardCharsets.UTF_8).length > MAX_BYTES) throw AlbumRef.invalid();
        JSONObject o;
        try {
            o = new JSONObject(text);
        } catch (JSONException e) {
            throw AlbumRef.invalid();
        }
        if (!MARK.equals(AlbumRef.string(o, "t")) || !isVersion(o.opt("v"))) throw AlbumRef.invalid();
        Action action = Action.of(AlbumRef.string(o, "a"));
        if (action == null) throw AlbumRef.invalid();
        MediaTag tag;
        if (action == Action.ALBUM) {
            boolean withFile = o.has("f");
            if (o.length() != (withFile ? 8 : 7)) throw AlbumRef.invalid();
            String mode = AlbumRef.string(o, "m");
            if (!CONTINUE.equals(mode) && !SINGLE.equals(mode)) throw AlbumRef.invalid();
            String file = withFile ? AlbumRef.string(o, "f") : null;
            if (withFile && file == null) throw AlbumRef.invalid();
            tag = album(AlbumRef.string(o, "r"), AlbumRef.string(o, "p"), AlbumRef.string(o, "n"), file,
                SINGLE.equals(mode));
        } else {
            if (o.length() != 3) throw AlbumRef.invalid();
            tag = control(action);
        }
        if (!tag.encode().equals(text)) throw AlbumRef.invalid();
        return tag;
    }

    /**
     * The tag an NDEF record carries, from the record's TNF, type and
     * payload. A record that is not of the external type TYPE, exactly and
     * in that case, is not a media tag: IllegalArgumentException("not_media").
     * A payload over MAX_BYTES is refused before it is decoded. The payload
     * is decoded as strict UTF-8, malformed bytes refused as ndef.ts's
     * strictText refuses them, then read by parse:
     * IllegalArgumentException("invalid_arguments") for any of these.
     */
    static MediaTag ofRecord(short tnf, byte[] type, byte[] payload) {
        if (tnf != TNF_EXTERNAL || type == null
            || !Arrays.equals(type, TYPE.getBytes(StandardCharsets.US_ASCII))) {
            throw new IllegalArgumentException("not_media");
        }
        if (payload == null || payload.length > MAX_BYTES) throw AlbumRef.invalid();
        String text;
        try {
            text = StandardCharsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
                .decode(ByteBuffer.wrap(payload))
                .toString();
        } catch (CharacterCodingException e) {
            throw AlbumRef.invalid();
        }
        return parse(text);
    }

    /** The canonical text: the keys in their one order, no whitespace, strings through quote. */
    String encode() {
        StringBuilder b = new StringBuilder(128)
            .append("{\"t\":").append(quote(MARK))
            .append(",\"v\":").append(VERSION)
            .append(",\"a\":").append(quote(action.wire));
        if (action == Action.ALBUM) {
            b.append(",\"r\":").append(quote(rootId))
                .append(",\"p\":").append(quote(relPath))
                .append(",\"n\":").append(quote(name));
            if (file != null) b.append(",\"f\":").append(quote(file));
            b.append(",\"m\":").append(quote(single ? SINGLE : CONTINUE));
        }
        return b.append('}').toString();
    }

    /**
     * s between double quotes, with « \ » written « \\ » and « " » written
     * « \" » and nothing else escaped: non-ASCII and « / » stay literal.
     * Control characters never reach it, the values refuse them first.
     */
    static String quote(String s) {
        return '"' + s.replace("\\", "\\\\").replace("\"", "\\\"") + '"';
    }

    /**
     * s cut to MAX_NAME UTF-16 units, one less when the cut would split a
     * surrogate pair; mediaTag.ts's cutMediaName cuts the same way. The
     * writer puts the cut album name in "n", and the album resolver compares
     * library names through it.
     */
    static String cutName(String s) {
        if (s.length() <= MAX_NAME) return s;
        int end = MAX_NAME;
        if (Character.isHighSurrogate(s.charAt(end - 1)) && Character.isLowSurrogate(s.charAt(end))) end--;
        return s.substring(0, end);
    }

    /** Whether v is the integer VERSION; 1.0 and "1" are not. */
    private static boolean isVersion(Object v) {
        return (v instanceof Integer || v instanceof Long) && ((Number) v).longValue() == VERSION;
    }

    /** "" or display names joined by « / », none empty, "." or "..", at most MAX_PATH units. */
    private static boolean validPath(String p) {
        if (p == null || p.length() > MAX_PATH || !plain(p)) return false;
        if (p.isEmpty()) return true;
        for (String segment : p.split("/", -1)) {
            if (segment.isEmpty() || ".".equals(segment) || "..".equals(segment)) return false;
        }
        return true;
    }

    /** 1 to MAX_NAME units, not only spaces. */
    private static boolean validName(String n) {
        return n != null && !n.isEmpty() && n.length() <= MAX_NAME && plain(n) && !onlySpaces(n);
    }

    /** 1 to MAX_FILE units, no « / », not "." or "..". */
    private static boolean validFile(String f) {
        return !f.isEmpty() && f.length() <= MAX_FILE && plain(f) && f.indexOf('/') < 0
            && !".".equals(f) && !"..".equals(f);
    }

    /**
     * No control character (U+0000 to U+001F, U+007F), no lone surrogate,
     * and no start like scheme://. A lone surrogate has no UTF-8 form, so
     * the two readers would count its bytes differently.
     */
    private static boolean plain(String s) {
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c < 0x20 || c == 0x7f) return false;
            if (Character.isHighSurrogate(c)) {
                if (i + 1 >= s.length() || !Character.isLowSurrogate(s.charAt(i + 1))) return false;
                i++;
            } else if (Character.isLowSurrogate(c)) {
                return false;
            }
        }
        return !URI_START.matcher(s).find();
    }

    /**
     * Whether s holds only U+0020. Once control characters are refused it is
     * the only character Java's trim removes, and the rule reads the same in
     * TypeScript, whose trim removes more.
     */
    private static boolean onlySpaces(String s) {
        for (int i = 0; i < s.length(); i++) {
            if (s.charAt(i) != ' ') return false;
        }
        return true;
    }
}
