package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

/**
 * Source check on MediaTagActivity, which needs a device, an NFC intent
 * and Media3's session to run. It reads its intent through the launch
 * guard and starts nothing of the web layer; it stays visible until the
 * player answers and a moment after, so the player's foreground start is
 * allowed; a timeout supersedes the tag still loading; it shows over the
 * lock screen without unlocking it; a notification the app may not post
 * becomes a message; and it releases its controller.
 */
public class MediaTagActivitySourceTest {

    /** Gradle runs unit tests from the module directory. */
    private static final Path ACTIVITY =
        Paths.get("src/main/java/ca/erplibre/home/media/MediaTagActivity.java");

    /** The source without its comments, so that only code is checked. */
    private static String code() throws IOException {
        String src = new String(Files.readAllBytes(ACTIVITY), StandardCharsets.UTF_8);
        return src.replaceAll("(?s)/\\*.*?\\*/", "").replaceAll("//[^\n]*", "");
    }

    /**
     * From {@code signature} up to the brace that closes its body, braces
     * counted from the first one after it.
     */
    private static String body(String src, String signature) {
        int at = src.indexOf(signature);
        assertTrue(signature + " exists", at >= 0);
        int depth = 0;
        for (int i = src.indexOf('{', at); i < src.length(); i++) {
            char c = src.charAt(i);
            if (c == '{') depth++;
            if (c == '}' && --depth == 0) return src.substring(at, i + 1);
        }
        throw new AssertionError(signature + " has no closing brace");
    }

    private static int count(String src, String needle) {
        int n = 0;
        for (int at = src.indexOf(needle); at >= 0; at = src.indexOf(needle, at + 1)) n++;
        return n;
    }

    @Test
    public void reads_through_the_launch_guard_and_starts_no_webview() throws IOException {
        String src = code();
        assertTrue(src.contains("public class MediaTagActivity extends Activity"));
        String create = body(src, "protected void onCreate(");
        assertTrue(create.contains("NfcLaunchGuard.take(new MediaTagIntent(getIntent()))"));
        int saved = create.indexOf("savedInstanceState != null");
        int marked = create.indexOf("NfcPlugin.markLaunchHandled(getIntent())");
        assertTrue("a rebuilt activity marks its intent handled", saved >= 0 && marked > saved);
        assertTrue("a rebuilt activity reads nothing", marked < create.indexOf("NfcLaunchGuard.take("));
        assertTrue(create.contains("MediaTag.ofRecord("));
        assertTrue(create.contains("TagRoute.of("));
        for (String forbidden : new String[] {"com.getcapacitor", "BridgeActivity", "WebView", "MainActivity",
            "AppCompat"}) {
            assertFalse(forbidden, src.contains(forbidden));
        }
    }

    @Test
    public void waits_for_the_result_before_finishing() throws IOException {
        String src = code();
        assertTrue(src.contains("static final long TIMEOUT_MS = 8_000"));
        assertTrue(src.contains("static final long AFTER_RESULT_MS = 1_500"));
        String create = body(src, "protected void onCreate(");
        assertTrue(create.contains("FLAG_NOT_TOUCHABLE"));
        int alpha = create.indexOf("alpha = 0f");
        assertTrue("window alpha 0", alpha >= 0);
        assertTrue("alpha applied", create.indexOf("setAttributes(", alpha) > alpha);
        assertTrue("the timeout counts from onCreate", create.contains("postDelayed(timeout, TIMEOUT_MS)"));
        String answered = body(src, "private void answered(");
        int success = answered.indexOf("RESULT_SUCCESS");
        String successBranch = answered.substring(success, answered.indexOf("return;", success));
        assertTrue(successBranch.contains("postDelayed(this::finish, AFTER_RESULT_MS)"));
        assertEquals("finish only after AFTER_RESULT_MS", 1, count(successBranch, "finish"));
    }

    @Test
    public void a_timeout_supersedes_the_pending_tag() throws IOException {
        String src = code();
        String timedOut = body(src, "private void timedOut(");
        int cancel = timedOut.indexOf("PlayerCommands.TAG_CANCEL");
        assertTrue("TAG_CANCEL sent", cancel >= 0);
        assertTrue("then tag_failed", timedOut.indexOf("TagNotice.FAILED") > cancel);
        String connected = body(src, "private void connected(");
        int done = connected.indexOf("if (done)");
        assertTrue("a late connection sends nothing", done >= 0);
        assertTrue(connected.indexOf("return;", done) < connected.indexOf("sendCustomCommand("));
        assertTrue(connected.contains("PlayerCommands.TAG,"));
        assertTrue("TAG_CANCEL only once TAG was sent", timedOut.indexOf("sent") < cancel);
    }

    @Test
    public void shows_over_the_lock_screen_without_unlocking() throws IOException {
        String src = code();
        String lock = body(src, "private void showOverLockScreen(");
        int check = lock.indexOf("Build.VERSION.SDK_INT >= 27");
        int show = lock.indexOf("setShowWhenLocked(true)");
        int otherwise = lock.indexOf("} else {");
        int flag = lock.indexOf("FLAG_SHOW_WHEN_LOCKED");
        assertTrue(check >= 0 && show > check && otherwise > show && flag > otherwise);
        for (String forbidden : new String[] {"setTurnScreenOn", "FLAG_TURN_SCREEN_ON", "requestDismissKeyguard",
            "FLAG_DISMISS_KEYGUARD"}) {
            assertFalse(forbidden, src.contains(forbidden));
        }
        assertTrue(body(src, "protected void onCreate(").contains("showOverLockScreen();"));
    }

    @Test
    public void falls_back_to_a_toast() throws IOException {
        String src = code();
        String say = body(src, "private void say(");
        assertTrue(say.contains("areNotificationsEnabled()"));
        assertTrue(say.contains("TagNotice.asToast("));
        assertTrue(say.contains("PlayerNotice.tagFailed("));
        assertTrue(say.contains("Toast.makeText(getApplicationContext()"));
    }

    @Test
    public void releases_the_controller() throws IOException {
        assertTrue(body(code(), "protected void onDestroy(").contains("MediaController.releaseFuture("));
    }
}
