package ca.erplibre.home.call;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

/**
 * The Answer of a call notification opens the exported MainActivity: only
 * an intent carrying this process's key answers a call.
 */
public class CallNotifierAnswerTest {

    @Test
    public void anAnswerWithThisProcesssKeyNamesItsCall() {
        assertEquals("a/7", CallNotifier.answerOf("a/7", CallNotifier.key(), false));
    }

    @Test
    public void anAnswerWithAnotherKeyOrNoneAnswersNothing() {
        assertNull(CallNotifier.answerOf("a/7", null, false));
        assertNull(CallNotifier.answerOf("a/7", "", false));
        assertNull(CallNotifier.answerOf("a/7", "0123456789abcdef0123456789abcdef", false));
        assertNull(CallNotifier.answerOf("a/7", CallNotifier.key().toUpperCase(java.util.Locale.ROOT), false));
    }

    @Test
    public void aRelaunchFromRecentsAnswersNothing() {
        assertNull(CallNotifier.answerOf("a/7", CallNotifier.key(), true));
    }

    @Test
    public void theKeyIsRandomHex() {
        assertEquals(32, CallNotifier.key().length());
        assertEquals(CallNotifier.key(), CallNotifier.key());
        assertEquals(true, CallNotifier.key().matches("[0-9a-f]{32}"));
    }
}
