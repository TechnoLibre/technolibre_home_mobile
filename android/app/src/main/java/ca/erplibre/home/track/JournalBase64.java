package ca.erplibre.home.track;

/**
 * Standard base64 (RFC 4648, padded) for journal lines. The journal runs
 * under JUnit, where android.util.Base64 is a stub, and minSdk 24 rules out
 * java.util.Base64 (API 26), so it carries its own codec.
 */
final class JournalBase64 {

    private static final char[] ALPHABET =
            "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".toCharArray();
    private static final int[] VALUES = new int[128];

    static {
        java.util.Arrays.fill(VALUES, -1);
        for (int i = 0; i < ALPHABET.length; i++) {
            VALUES[ALPHABET[i]] = i;
        }
    }

    private JournalBase64() {}

    static String encode(byte[] bytes) {
        StringBuilder out = new StringBuilder((bytes.length + 2) / 3 * 4);
        for (int i = 0; i < bytes.length; i += 3) {
            int n = (bytes[i] & 0xff) << 16;
            int left = bytes.length - i;
            if (left > 1) n |= (bytes[i + 1] & 0xff) << 8;
            if (left > 2) n |= bytes[i + 2] & 0xff;
            out.append(ALPHABET[(n >> 18) & 63]).append(ALPHABET[(n >> 12) & 63]);
            out.append(left > 1 ? ALPHABET[(n >> 6) & 63] : '=');
            out.append(left > 2 ? ALPHABET[n & 63] : '=');
        }
        return out.toString();
    }

    /** Throws IllegalArgumentException on a length or character that is not base64. */
    static byte[] decode(String text) {
        int length = text.length();
        if (length % 4 != 0) {
            throw new IllegalArgumentException("base64 length not a multiple of 4");
        }
        int pad = length == 0 ? 0 : (text.charAt(length - 1) == '=' ? (text.charAt(length - 2) == '=' ? 2 : 1) : 0);
        byte[] out = new byte[length / 4 * 3 - pad];
        int o = 0;
        for (int i = 0; i < length; i += 4) {
            int n = 0;
            for (int j = 0; j < 4; j++) {
                char c = text.charAt(i + j);
                int v;
                if (c == '=' && i + 4 == length && j >= 4 - pad) {
                    v = 0;
                } else if (c < 128 && VALUES[c] >= 0) {
                    v = VALUES[c];
                } else {
                    throw new IllegalArgumentException("not a base64 character");
                }
                n = (n << 6) | v;
            }
            out[o++] = (byte) (n >> 16);
            if (o < out.length) out[o++] = (byte) (n >> 8);
            if (o < out.length) out[o++] = (byte) n;
        }
        return out;
    }
}
