package ca.erplibre.home.streamdeck;

import static org.junit.Assert.*;
import org.junit.Test;

import java.util.Base64;

/**
 * The plugin's "bytes" argument. The app decodes with android.util.Base64,
 * a stub under JUnit; java.util.Base64 throws the same
 * IllegalArgumentException on malformed input, so it stands in here.
 */
public class Base64ArgTest {

    private static final Base64Arg.Decoder JVM = s -> Base64.getDecoder().decode(s);

    @Test
    public void valid_base64_gives_its_bytes() {
        Base64Arg.Decoded d = Base64Arg.decode("AQID", JVM);
        assertNull(d.error);
        assertArrayEquals(new byte[] {1, 2, 3}, d.bytes);
    }

    @Test
    public void malformed_base64_is_bad_base64() {
        Base64Arg.Decoded d = Base64Arg.decode("not base64!", JVM);
        assertEquals("bad_base64", d.error);
        assertNull(d.bytes);
    }

    @Test
    public void a_missing_argument_is_missing_bytes() {
        Base64Arg.Decoded d = Base64Arg.decode(null, JVM);
        assertEquals("missing:bytes", d.error);
        assertNull(d.bytes);
    }

    /** The plugin's decoder is android.util.Base64, which JUnit cannot run. */
    @Test
    public void the_plugin_decodes_through_base64_arg() throws Exception {
        String src = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
            "src/main/java/ca/erplibre/home/streamdeck/StreamDeckPlugin.java")),
            java.nio.charset.StandardCharsets.UTF_8);
        assertFalse("decodes base64 outside Base64Arg",
            src.replace("Base64.decode(s, Base64.NO_WRAP)", "").contains("Base64.decode("));
    }
}
