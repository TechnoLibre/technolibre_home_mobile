package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

import org.junit.Test;

/**
 * Source check of TransferShareActivity, which needs another app's share to
 * run. It parses the stream again from its string before any check, and
 * forwards a picture or a sound under the sender's read grant to
 * MainActivity with the app's own action, so the send-intent plugin never
 * sees it, passes the read grant on with the URI in its ClipData, and
 * finishes whatever happens.
 */
public class TransferShareActivitySourceTest {

    /** Gradle runs unit tests from the module directory. */
    private static final Path ACTIVITY =
        Paths.get("src/nfctransfer/java/ca/erplibre/home/nfctransfer/TransferShareActivity.java");
    private static final Path STUB_DIR = Paths.get("src/nonfctransfer/java/ca/erplibre/home/nfctransfer");

    private static String source() throws IOException {
        assertTrue(ACTIVITY.toAbsolutePath().toString(), Files.isRegularFile(ACTIVITY));
        return new String(Files.readAllBytes(ACTIVITY), StandardCharsets.UTF_8);
    }

    private static void before(String where, String first, String then) {
        int a = where.indexOf(first);
        int b = where.indexOf(then);
        assertTrue(first + " in " + where, a >= 0);
        assertTrue(then + " in " + where, b >= 0);
        assertTrue(first + " before " + then, a < b);
    }

    @Test
    public void forwards_a_checked_share_only() throws Exception {
        String src = source();
        assertTrue(src.contains("extends Activity"));
        before(src, "Intent.ACTION_SEND.equals(", "startActivity(");
        before(src, "ShareForward.sendableType(", "startActivity(");
        before(src, "ShareForward.readable(", "startActivity(");
        before(src, "ShareForward.covered(", "startActivity(");
        assertTrue(src.contains("getPackageName()"));
        assertTrue(src.contains("catch (RuntimeException e)"));
    }

    @Test
    public void stream_parsed_again_before_the_checks() throws Exception {
        String src = source();
        int at = src.indexOf("private static Uri streamOf(Intent intent)");
        assertTrue(at >= 0);
        String streamOf = src.substring(at, src.indexOf("\n    }\n", at));
        assertTrue(streamOf, streamOf.contains("Uri.parse(raw.toString())"));
        before(src, "Uri stream = streamOf(in);", "accepted(in, stream)");
        before(src, "accepted(in, stream)", "forward(stream)");
    }

    @Test
    public void forwarded_intent_keeps_the_grant() throws Exception {
        String src = source();
        assertTrue(src.contains("new Intent(ShareForward.ACTION)"));
        assertTrue(src.contains("MainActivity.class"));
        assertTrue(src.contains("Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK"));
        assertTrue(src.contains("setClipData(ClipData.newRawUri(\"\", "));
        assertFalse("never the action the send-intent plugin reads", src.contains("new Intent(Intent.ACTION_SEND)"));
    }

    @Test
    public void always_finishes() throws Exception {
        String src = source();
        int create = src.indexOf("protected void onCreate(");
        assertTrue(create >= 0);
        before(src.substring(create), "finally", "finish();");
    }

    @Test
    public void no_stub_in_the_build_without_transfer() {
        assertFalse(Files.exists(STUB_DIR.resolve("TransferShareActivity.java")));
    }
}
