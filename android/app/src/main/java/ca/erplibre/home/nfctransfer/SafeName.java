package ca.erplibre.home.nfctransfer;

import java.text.Normalizer;

/**
 * Names that come from the other phone (a file name in an OFFER, a device
 * name in a HELLO) or from another app (a shared file's display name), made
 * safe to show and to save under.
 *
 * Cleaning, in this order: Unicode NFC; removal of the C0 and C1 controls,
 * DEL, the path and shell characters {@code / \ : * ? " < > |}, the
 * direction marks and embeddings / isolates (U+061C, U+200E, U+200F,
 * U+202A–U+202E, U+2066–U+2069, which can make « gpj.exe » read « exe.jpg »),
 * U+FEFF and any lone surrogate; each run of white space becomes one space;
 * spaces and dots are trimmed at both ends (no hidden name, no « .. »).
 * Bounds are UTF-8 bytes, and a name is cut on a code point boundary, so a
 * surrogate pair is kept or dropped whole.
 */
public final class SafeName {

    private SafeName() {}

    /** Base of a saved file whose cleaned name is empty. */
    public static final String FALLBACK_BASE = "fichier-recu";
    /** Longest extension, after its dot, that {@link #forSave} replaces. */
    static final int MAX_EXT_CHARS = 10;

    /**
     * The name shown to the user, at most {@link TransferProtocol#MAX_NAME_BYTES}:
     * a name above it is cut in its base so that its extension stays. May be
     * empty (OfferCheck then refuses the offer as « name »).
     */
    public static String display(String raw) {
        String s = clean(raw);
        if (utf8Length(s) <= TransferProtocol.MAX_NAME_BYTES) return s;
        int dot = extensionDot(s);
        if (dot > 0) {
            String ext = s.substring(dot);
            String base = trimEnd(cut(s.substring(0, dot), TransferProtocol.MAX_NAME_BYTES - utf8Length(ext)));
            if (!base.isEmpty()) return base + ext;
        }
        return trimEnd(cut(s, TransferProtocol.MAX_NAME_BYTES));
    }

    /**
     * The name a received file is saved under: the cleaned name without its
     * own extension, followed by {@code ext} (the one read from the content,
     * dot included), at most {@link TransferProtocol#MAX_NAME_BYTES} in all.
     * An empty base becomes {@link #FALLBACK_BASE}.
     */
    public static String forSave(String raw, String ext) {
        String e = ext == null ? "" : ext;
        String s = clean(raw);
        int dot = extensionDot(s);
        if (dot >= 0) s = trimEnd(s.substring(0, dot));
        String base = trimEnd(cut(s, TransferProtocol.MAX_NAME_BYTES - utf8Length(e)));
        if (base.isEmpty()) base = FALLBACK_BASE;
        return base + e;
    }

    /** A device name, at most {@link TransferProtocol#MAX_DEVICE_BYTES}; may be empty. */
    public static String device(String raw) {
        return trimEnd(cut(clean(raw), TransferProtocol.MAX_DEVICE_BYTES));
    }

    /** The longest prefix of {@code s} made of whole code points whose UTF-8 form fits in {@code maxBytes}. */
    public static String cut(String s, int maxBytes) {
        if (s == null || maxBytes <= 0) return "";
        int bytes = 0;
        int i = 0;
        while (i < s.length()) {
            int cp = s.codePointAt(i);
            int n = utf8Length(cp);
            if (bytes + n > maxBytes) break;
            bytes += n;
            i += Character.charCount(cp);
        }
        return s.substring(0, i);
    }

    static String clean(String raw) {
        if (raw == null) return "";
        String s = Normalizer.normalize(raw, Normalizer.Form.NFC);
        StringBuilder out = new StringBuilder(s.length());
        boolean space = false;
        int i = 0;
        while (i < s.length()) {
            int cp = s.codePointAt(i);
            i += Character.charCount(cp);
            if (removed(cp)) continue;
            if (Character.isWhitespace(cp) || Character.isSpaceChar(cp)) {
                space = true;
                continue;
            }
            if (space && out.length() > 0) out.append(' ');
            space = false;
            out.appendCodePoint(cp);
        }
        // A run of spaces at the end is dropped by not being written; dots and spaces are then trimmed together.
        return trimEnd(trimStart(out.toString()));
    }

    private static boolean removed(int cp) {
        if (cp <= 0x1F || (cp >= 0x7F && cp <= 0x9F)) return true;
        switch (cp) {
            case '/': case '\\': case ':': case '*': case '?': case '"': case '<': case '>': case '|':
            case 0x061C: case 0x200E: case 0x200F: case 0xFEFF:
                return true;
            default:
                break;
        }
        if (cp >= 0x202A && cp <= 0x202E) return true;
        if (cp >= 0x2066 && cp <= 0x2069) return true;
        // codePointAt answers a lone surrogate as itself: it encodes as nothing valid.
        return cp >= Character.MIN_SURROGATE && cp <= Character.MAX_SURROGATE;
    }

    /**
     * Index of the dot that starts the extension of {@code s}, or -1: the last
     * dot, not the first character, followed by 1 to {@link #MAX_EXT_CHARS}
     * letters or digits.
     */
    private static int extensionDot(String s) {
        int dot = s.lastIndexOf('.');
        if (dot <= 0) return -1;
        String ext = s.substring(dot + 1);
        int count = ext.codePointCount(0, ext.length());
        if (count < 1 || count > MAX_EXT_CHARS) return -1;
        for (int i = 0; i < ext.length(); ) {
            int cp = ext.codePointAt(i);
            if (!Character.isLetterOrDigit(cp)) return -1;
            i += Character.charCount(cp);
        }
        return dot;
    }

    private static boolean trimmed(char c) {
        return c == ' ' || c == '.';
    }

    private static String trimStart(String s) {
        int i = 0;
        while (i < s.length() && trimmed(s.charAt(i))) i++;
        return s.substring(i);
    }

    private static String trimEnd(String s) {
        int j = s.length();
        while (j > 0 && trimmed(s.charAt(j - 1))) j--;
        return s.substring(0, j);
    }

    static int utf8Length(String s) {
        int bytes = 0;
        for (int i = 0; i < s.length(); ) {
            int cp = s.codePointAt(i);
            bytes += utf8Length(cp);
            i += Character.charCount(cp);
        }
        return bytes;
    }

    private static int utf8Length(int cp) {
        if (cp < 0x80) return 1;
        if (cp < 0x800) return 2;
        if (cp < 0x10000) return 3;
        return 4;
    }
}
