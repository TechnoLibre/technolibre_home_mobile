package ca.erplibre.home.map;

/**
 * Pure helpers of the MapTiles plugin: filling an XYZ URL template, and
 * checking that a path given by JS stays inside the tile root.
 */
public final class TileUrl {

    private TileUrl() {}

    /** Replaces every {@code {z}}, {@code {x}} and {@code {y}} of the template. */
    public static String fill(String template, int z, int x, int y) {
        return template
            .replace("{z}", Integer.toString(z))
            .replace("{x}", Integer.toString(x))
            .replace("{y}", Integer.toString(y));
    }

    /**
     * True for a non-empty relative path whose segments never climb out of
     * the directory it is resolved against: no leading slash, no {@code ..}
     * segment, no backslash (an alternative separator) and no NUL. Dots
     * inside a name ({@code sprite@2x.json}) are allowed.
     */
    public static boolean isSafeRelative(String path) {
        if (path == null || path.isEmpty()) return false;
        if (path.startsWith("/")) return false;
        if (path.indexOf('\\') >= 0 || path.indexOf('\0') >= 0) return false;
        for (String segment : path.split("/", -1)) {
            if (segment.equals("..")) return false;
        }
        return true;
    }
}
