package ca.erplibre.home.nfc;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Intent;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.junit.Test;

/**
 * An NDEF_DISCOVERED intent counts as a card touched now only when it is
 * neither relaunched from Recents nor already delivered; its message is
 * taken only when the intent also carries the card's Tag, and an extra
 * that throws while read skips the intent instead of stopping the app.
 */
public class NfcLaunchGuardTest {

    @Test
    public void plain_discovery_is_fresh() {
        assertTrue(NfcLaunchGuard.isFresh(0, false));
    }

    @Test
    public void unrelated_flags_stay_fresh() {
        int flags = Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP;
        assertTrue(NfcLaunchGuard.isFresh(flags, false));
    }

    @Test
    public void relaunch_from_recents_is_a_replay() {
        int flags = Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY;
        assertFalse(NfcLaunchGuard.isFresh(flags, false));
    }

    @Test
    public void handled_intent_is_a_replay() {
        assertFalse(NfcLaunchGuard.isFresh(0, true));
    }

    @Test
    public void handled_and_from_recents_is_a_replay() {
        assertFalse(NfcLaunchGuard.isFresh(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY, true));
    }

    /** An intent as take reads it; a read named in {@code throwing} throws. */
    private static final class FakeIntent implements NfcLaunchGuard.LaunchIntent<String> {
        final List<String> reads = new ArrayList<>();
        final int flags;
        boolean handled;
        final boolean tag;
        final String message;
        final String throwing;
        RuntimeException failure;

        FakeIntent(int flags, boolean handled, boolean tag, String message, String throwing) {
            this.flags = flags;
            this.handled = handled;
            this.tag = tag;
            this.message = message;
            this.throwing = throwing;
        }

        private void read(String name) {
            reads.add(name);
            if (name.equals(throwing)) {
                if (name.equals("tag")) throw new IllegalStateException("ClassNotFoundException when unmarshalling");
                if (name.equals("message")) throw new NegativeArraySizeException("-1");
                throw new IllegalArgumentException("malformed bundle");
            }
        }

        @Override public int flags() { return flags; }
        @Override public boolean handled() { read("handled"); return handled; }
        @Override public void markHandled() { handled = true; }
        @Override public boolean hasTag() { read("tag"); return tag; }
        @Override public String firstMessage() { read("message"); return message; }
        @Override public void unreadable(RuntimeException e) { failure = e; }
    }

    @Test
    public void fresh_intent_with_its_tag_is_taken_and_marked() {
        FakeIntent intent = new FakeIntent(Intent.FLAG_ACTIVITY_NEW_TASK, false, true, "records", null);
        assertEquals("records", NfcLaunchGuard.take(intent));
        assertTrue(intent.handled);
        assertNull(intent.failure);
    }

    @Test
    public void intent_without_a_tag_is_refused() {
        FakeIntent intent = new FakeIntent(Intent.FLAG_ACTIVITY_NEW_TASK, false, false, "records", null);
        assertNull(NfcLaunchGuard.take(intent));
        assertFalse(intent.reads.contains("message"));
    }

    @Test
    public void replay_is_refused_before_any_extra_but_handled() {
        FakeIntent handled = new FakeIntent(0, true, true, "records", null);
        assertNull(NfcLaunchGuard.take(handled));
        assertEquals(Arrays.asList("handled"), handled.reads);

        FakeIntent recents = new FakeIntent(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY, false, true, "records", null);
        assertNull(NfcLaunchGuard.take(recents));
        assertFalse(recents.reads.contains("tag"));
    }

    @Test
    public void tag_extra_of_a_foreign_class_is_skipped_not_thrown() {
        FakeIntent intent = new FakeIntent(0, false, true, "records", "tag");
        assertNull(NfcLaunchGuard.take(intent));
        assertTrue(intent.failure instanceof IllegalStateException);
    }

    @Test
    public void malformed_message_is_skipped_not_thrown() {
        FakeIntent intent = new FakeIntent(0, false, true, "records", "message");
        assertNull(NfcLaunchGuard.take(intent));
        assertTrue(intent.failure instanceof NegativeArraySizeException);
    }

    @Test
    public void unreadable_bundle_is_skipped_not_thrown() {
        FakeIntent intent = new FakeIntent(0, false, true, "records", "handled");
        assertNull(NfcLaunchGuard.take(intent));
        assertTrue(intent.failure instanceof IllegalArgumentException);
    }

    @Test
    public void intent_that_threw_is_marked_and_not_read_again() {
        FakeIntent intent = new FakeIntent(0, false, true, "records", "message");
        NfcLaunchGuard.take(intent);
        intent.reads.clear();

        assertNull(NfcLaunchGuard.take(intent));
        assertEquals(Arrays.asList("handled"), intent.reads);
    }
}
