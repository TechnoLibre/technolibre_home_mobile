package ca.erplibre.home.streamdeck;

/**
 * Decodes the base64 "bytes" argument of an image call into the plugin's
 * rejection code or the bytes. The decoder is passed in: the app's is
 * android.util.Base64, which JUnit cannot run, and minSdk 24 rules out
 * java.util.Base64 (API 26).
 */
final class Base64Arg {

    /** Decodes base64, throwing IllegalArgumentException on bad input. */
    interface Decoder {
        byte[] decode(String b64);
    }

    /** Exactly one of {@code bytes} and {@code error} is non-null. */
    static final class Decoded {
        final byte[] bytes;
        final String error;

        private Decoded(byte[] bytes, String error) {
            this.bytes = bytes;
            this.error = error;
        }
    }

    private Base64Arg() {}

    /** "missing:bytes" when {@code b64} is null, "bad_base64" when the
     *  decoder refuses it, else its bytes. */
    static Decoded decode(String b64, Decoder decoder) {
        if (b64 == null) return new Decoded(null, "missing:bytes");
        try {
            return new Decoded(decoder.decode(b64), null);
        } catch (IllegalArgumentException e) {
            return new Decoded(null, "bad_base64");
        }
    }
}
