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
 * lock screen, and unlocks only through TagLock's gate, its request made
 * by KeyguardAsk on API 26 and later; a notification the app may not post
 * becomes a message, shown in its own window on a locked phone, where
 * Android hides a Toast; and it releases its controller.
 */
public class MediaTagActivitySourceTest {

    /** Gradle runs unit tests from the module directory. */
    private static final Path ACTIVITY =
        Paths.get("src/main/java/ca/erplibre/home/media/MediaTagActivity.java");
    private static final Path ASK =
        Paths.get("src/main/java/ca/erplibre/home/media/KeyguardAsk.java");

    /** The activity's source without its comments, so that only code is checked. */
    private static String code() throws IOException {
        return code(ACTIVITY);
    }

    private static String code(Path path) throws IOException {
        String src = new String(Files.readAllBytes(path), StandardCharsets.UTF_8);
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
        assertTrue(body(src, "private void runTag(").contains("TagRoute.of("));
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
        assertFalse("no timeout while the unlock prompt may show", create.contains("postDelayed(timeout"));
        assertTrue("the timeout counts from the run", body(src, "private void runTag(")
            .contains("postDelayed(timeout, TIMEOUT_MS)"));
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
            "FLAG_DISMISS_KEYGUARD", "KeyguardDismissCallback"}) {
            assertFalse(forbidden, src.contains(forbidden));
        }
        assertTrue(body(src, "protected void onCreate(").contains("showOverLockScreen();"));
    }

    @Test
    public void every_action_passes_the_lock_gate_first() throws IOException {
        String src = code();
        String create = body(src, "protected void onCreate(");
        int gate = create.indexOf("TagLock.gate(TagLock.read(PlayerPrefs.of(this)), keyguard(),");
        assertTrue("the gate reads the mode from the player's prefs", gate >= 0);
        assertTrue("the route is decided in runTag", create.indexOf("TagRoute.of(") < 0);
        assertTrue("a dismissed keyguard runs the tag", create.indexOf("runTag(tag)", gate) > gate);
        String run = body(src, "private void runTag(");
        assertTrue(run.contains("TagRoute.of("));
        assertTrue("a late answer after the outcome runs nothing", run.indexOf("if (done) return;") >= 0
            && run.indexOf("if (done) return;") < run.indexOf("TagRoute.of("));
        assertTrue("unlock_first is a message", create.contains("new TagNotice.Notice(TagLock.UNLOCK_FIRST, true)"));
        assertTrue("a cancel says nothing", create.contains("fail(null)"));
    }

    @Test
    public void the_unlock_request_is_api_26_and_guarded() throws IOException {
        String src = code();
        String keyguard = body(src, "private TagLock.Keyguard keyguard(");
        assertTrue(keyguard.contains("keyguardLocked()"));
        assertTrue(body(src, "private boolean keyguardLocked(").contains("isKeyguardLocked()"));
        assertTrue("asked only on API 26 and later", keyguard.contains("Build.VERSION.SDK_INT >= 26"));
        assertTrue(keyguard.contains("KeyguardAsk.ask("));
        String ask = code(ASK);
        assertTrue(ask.contains("@RequiresApi(26)"));
        assertTrue(ask.contains("requestDismissKeyguard("));
        for (String answer : new String[] {"onDismissSucceeded", "onDismissCancelled", "onDismissError"}) {
            assertTrue(answer, ask.contains("public void " + answer + "()"));
        }
        assertTrue(ask.contains("TagLock.Answer.DISMISSED"));
        assertTrue(ask.contains("TagLock.Answer.CANCELLED"));
        assertTrue(ask.contains("TagLock.Answer.ERROR"));
    }

    @Test
    public void falls_back_to_a_toast() throws IOException {
        String src = code();
        String say = body(src, "private boolean say(");
        assertTrue(say.contains("areNotificationsEnabled()"));
        assertTrue(say.contains("TagNotice.where(n, enabled, keyguardLocked())"));
        assertTrue(say.contains("PlayerNotice.tagFailed("));
        assertTrue(say.contains("Toast.makeText(getApplicationContext()"));
    }

    @Test
    public void a_message_on_a_locked_phone_shows_in_the_window() throws IOException {
        String src = code();
        String say = body(src, "private boolean say(");
        int window = say.indexOf("case WINDOW:");
        assertTrue(window >= 0);
        int shown = say.indexOf("showMessage(text);", window);
        assertTrue("the window says it", shown > window);
        assertTrue("and finishes itself", say.indexOf("return true;", shown) > shown);
        String show = body(src, "private void showMessage(");
        assertTrue("touchable", show.contains("clearFlags(WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE)"));
        int alpha = show.indexOf("alpha = 1f");
        assertTrue("visible", alpha >= 0 && show.indexOf("setAttributes(", alpha) > alpha);
        assertTrue(show.contains("setContentView("));
        assertTrue("a tap finishes", show.contains("setOnClickListener(v -> finish())"));
        assertTrue("finishes after MESSAGE_MS", show.contains("postDelayed(this::finish, MESSAGE_MS)"));
        assertTrue(src.contains("static final long MESSAGE_MS = 3_500"));
        String fail = body(src, "private void fail(");
        int said = fail.indexOf("if (n != null && say(n)) return;");
        assertTrue("a message in the window does not finish at once", said >= 0 && fail.indexOf("finish()") > said);
    }

    @Test
    public void releases_the_controller() throws IOException {
        assertTrue(body(code(), "protected void onDestroy(").contains("MediaController.releaseFuture("));
    }
}
