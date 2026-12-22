package ca.erplibre.home.media;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * The natural order of the media library, the same rules as
 * src/services/media/naturalOrder.ts: « 2 » before « 10 », case and accents
 * folded, no locale. Both sides sort src/__tests__/fixtures/mediaNaturalOrder.json
 * in their tests, so a queue built here plays the order the album shows.
 *
 * fold: NFD, every U+0300–U+036F combining mark removed, lower-cased with
 * Locale.ROOT. runs: both folded texts split into maximal runs of ASCII
 * digits and of non-digits, compared run by run: two digit runs by value
 * (leading zeros stripped, then the shorter string first, then code-unit
 * order, so a run of any length compares without overflow), a digit run
 * before a text run, two text runs by UTF-16 code units; when every run of
 * the shorter list ties, the one with fewer runs comes first.
 */
final class NaturalOrder {

    private static final Pattern COMBINING_MARKS = Pattern.compile("[\\u0300-\\u036f]");

    private NaturalOrder() {}

    /** Order of texts (album names, relative paths): runs, then the originals' code units. */
    static int compareText(String a, String b) {
        int c = runs(a, b);
        return c != 0 ? c : Integer.signum(a.compareTo(b));
    }

    /**
     * Order of file names: their stems by runs (« Track » before « Track 2 »
     * whatever the extensions), then the whole names by runs, then code units.
     */
    static int compareFiles(String a, String b) {
        int c = runs(stem(a), stem(b));
        if (c != 0) return c;
        c = runs(a, b);
        return c != 0 ? c : Integer.signum(a.compareTo(b));
    }

    static String fold(String s) {
        String decomposed = Normalizer.normalize(s, Normalizer.Form.NFD);
        return COMBINING_MARKS.matcher(decomposed).replaceAll("").toLowerCase(Locale.ROOT);
    }

    /** The file name without its last extension; a name whose only dot leads keeps it. */
    private static String stem(String name) {
        int dot = name.lastIndexOf('.');
        return dot > 0 ? name.substring(0, dot) : name;
    }

    private static boolean digit(char c) {
        return c >= '0' && c <= '9';
    }

    /** s cut into maximal runs of ASCII digits and of other characters, in order. */
    private static List<String> split(String s) {
        List<String> out = new ArrayList<>();
        int start = 0;
        for (int i = 1; i <= s.length(); i++) {
            if (i == s.length() || digit(s.charAt(i)) != digit(s.charAt(start))) {
                out.add(s.substring(start, i));
                start = i;
            }
        }
        return out;
    }

    /** A digit run without its leading zeros; a run of zeros reads "0". */
    private static String digitValue(String run) {
        int i = 0;
        while (i < run.length() && run.charAt(i) == '0') i++;
        return i == run.length() ? "0" : run.substring(i);
    }

    private static int compareRun(String x, String y) {
        boolean xDigits = digit(x.charAt(0));
        boolean yDigits = digit(y.charAt(0));
        if (xDigits && yDigits) {
            String vx = digitValue(x);
            String vy = digitValue(y);
            if (vx.length() != vy.length()) return vx.length() < vy.length() ? -1 : 1;
            return Integer.signum(vx.compareTo(vy));
        }
        if (xDigits) return -1;
        if (yDigits) return 1;
        return Integer.signum(x.compareTo(y));
    }

    private static int runs(String a, String b) {
        List<String> ra = split(fold(a));
        List<String> rb = split(fold(b));
        int shared = Math.min(ra.size(), rb.size());
        for (int i = 0; i < shared; i++) {
            int c = compareRun(ra.get(i), rb.get(i));
            if (c != 0) return c;
        }
        return Integer.compare(ra.size(), rb.size());
    }
}
