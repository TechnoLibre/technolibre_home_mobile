package ca.erplibre.home.nfctransfer;

import java.security.SecureRandom;
import java.util.function.Predicate;

/**
 * Where a received file goes in the phone's shared storage, per family
 * (« image » or « audio », as ContentSniff names them), and how a free file
 * name is chosen in a folder where MediaStore does not rename duplicates
 * (API 24–28). Pure: no android.* import, so the paths are the text of
 * Environment.DIRECTORY_PICTURES and DIRECTORY_MUSIC, which are not
 * compile-time constants of the platform stubs.
 */
public final class ReceivedPlace {

    /** MediaStore RELATIVE_PATH of a received picture (API 29+). */
    public static final String RELATIVE_PICTURES = "Pictures/ERPLibre/Reçus/";

    /** MediaStore RELATIVE_PATH of a received song (API 29+). */
    public static final String RELATIVE_MUSIC = "Music/ERPLibre/Reçus/";

    /** Counted names tried before a random suffix: « name (1).ext » … « name (999).ext ». */
    static final int MAX_COUNTED = 999;

    /** Random suffixes tried once the counted names are taken; 48 bits each. */
    static final int MAX_HASHED = 16;

    private static final SecureRandom RANDOM = new SecureRandom();
    private static final char[] HEX = "0123456789abcdef".toCharArray();

    private ReceivedPlace() {}

    /** RELATIVE_PICTURES for « image », RELATIVE_MUSIC for « audio »; anything else → IllegalArgumentException. */
    public static String relativePath(String family) {
        if ("image".equals(family)) return RELATIVE_PICTURES;
        if ("audio".equals(family)) return RELATIVE_MUSIC;
        throw new IllegalArgumentException("family " + family);
    }

    /**
     * The same folder below API 29, relative to the external storage root
     * and without the trailing slash: « Pictures/ERPLibre/Reçus » or
     * « Music/ERPLibre/Reçus ». Anything else → IllegalArgumentException.
     */
    public static String legacyDir(String family) {
        String relative = relativePath(family);
        return relative.substring(0, relative.length() - 1);
    }

    /**
     * name itself when taken answers false for it, else « base (n).ext »
     * for the first n in 1..999 that is free, else « base-&lt;12 hex&gt;.ext »
     * drawn from SecureRandom (up to MAX_HASHED draws). The extension is the
     * text from the last dot, a dot at index 0 excluded; a name without one
     * gets the suffix at its end. The input is at most MAX_NAME_BYTES, so the
     * suffix stays far below the 255-byte file name limit. Every name taken →
     * IllegalStateException.
     */
    public static String freeName(String name, Predicate<String> taken) {
        if (!taken.test(name)) return name;
        int dot = name.lastIndexOf('.');
        String base = dot > 0 ? name.substring(0, dot) : name;
        String ext = dot > 0 ? name.substring(dot) : "";
        for (int n = 1; n <= MAX_COUNTED; n++) {
            String candidate = base + " (" + n + ")" + ext;
            if (!taken.test(candidate)) return candidate;
        }
        byte[] draw = new byte[6];
        for (int i = 0; i < MAX_HASHED; i++) {
            RANDOM.nextBytes(draw);
            StringBuilder hex = new StringBuilder(12);
            for (byte b : draw) hex.append(HEX[(b >> 4) & 0x0F]).append(HEX[b & 0x0F]);
            String candidate = base + "-" + hex + ext;
            if (!taken.test(candidate)) return candidate;
        }
        throw new IllegalStateException("no free name");
    }
}
