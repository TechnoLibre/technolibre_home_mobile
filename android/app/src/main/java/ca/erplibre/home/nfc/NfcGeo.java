package ca.erplibre.home.nfc;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Checks the URI that {@code NfcPlugin.openGeo} hands to the system, as a
 * plain string so it runs under JUnit.
 *
 * <p>The URI is dispatched as an {@code ACTION_VIEW} intent to the map
 * app. Only the form that geoUri (src/services/nfc/geo.ts) writes from a
 * displayed point passes: {@code geo:<lat>,<lon>?q=<lat>,<lon>}, the same
 * pair twice, then an optional label in parentheses made of the chars
 * {@code encodeURIComponent} leaves as is, minus the parentheses, and of
 * {@code %XX} escapes. A free-text query, a second pair, a
 * {@code ;} or {@code &} parameter, another scheme, a space or a control
 * char is refused, so the map app receives no text the screen did not
 * show.
 */
public final class NfcGeo {

    /** Longest URI accepted, in chars; a card's whole message is shorter. */
    static final int MAX_LENGTH = 2048;

    private static final String NUM = "-?\\d+(?:\\.\\d+)?";

    // The label is one char class repeated, never a repeated alternation:
    // java.util.regex recurses once per repetition of a group, which
    // overflows the stack on a label of a few thousand chars. labelEscapes
    // checks the %XX escapes afterwards.
    private static final Pattern CANONICAL = Pattern.compile(
            "geo:(" + NUM + "," + NUM + ")\\?q=(" + NUM + "," + NUM + ")"
                    + "(?:\\(([A-Za-z0-9\\-_.!~*'%]+)\\))?");

    private NfcGeo() {}

    /**
     * @return true when {@code uri} is at most {@link #MAX_LENGTH} chars
     *     and matches the geoUri form whole, its {@code q} pair equal to
     *     the pair after {@code geo:}
     */
    static boolean isGeoUri(String uri) {
        if (uri == null || uri.length() > MAX_LENGTH) return false;
        Matcher m = CANONICAL.matcher(uri);
        if (!m.matches() || !m.group(1).equals(m.group(2))) return false;
        return m.group(3) == null || labelEscapes(m.group(3));
    }

    /** @return true when every {@code %} of {@code label} starts a {@code %XX} hex escape */
    private static boolean labelEscapes(String label) {
        for (int i = 0; i < label.length(); i++) {
            if (label.charAt(i) != '%') continue;
            if (i + 2 >= label.length() || !isHex(label.charAt(i + 1)) || !isHex(label.charAt(i + 2))) {
                return false;
            }
            i += 2;
        }
        return true;
    }

    private static boolean isHex(char c) {
        return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
    }
}
