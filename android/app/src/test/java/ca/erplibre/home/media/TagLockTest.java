package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.junit.Test;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * The locked-phone mode of the media tags: stored in the player's prefs,
 * PLAY when none was chosen; PLAY or an unlocked phone runs at once;
 * UNLOCK on a locked phone runs only once the keyguard is dismissed, and
 * nothing on a cancel, an error or a phone that cannot be asked.
 */
public class TagLockTest {

    /** PlayerPrefs.Backing over a map. */
    private static final class Memory implements PlayerPrefs.Backing {
        final Map<String, String> values = new HashMap<>();

        @Override
        public String get(String key) {
            return values.get(key);
        }

        @Override
        public void put(String key, String value) {
            values.put(key, value);
        }

        @Override
        public void remove(String key) {
            values.remove(key);
        }

        @Override
        public Set<String> keys() {
            return values.keySet();
        }
    }

    /** A keyguard whose lock and ability are set by the test, holding the reply until the test answers. */
    private static final class FakeKeyguard implements TagLock.Keyguard {
        final boolean locked;
        final boolean canAsk;
        int asked;
        TagLock.Reply reply;

        FakeKeyguard(boolean locked, boolean canAsk) {
            this.locked = locked;
            this.canAsk = canAsk;
        }

        @Override
        public boolean locked() {
            return locked;
        }

        @Override
        public boolean canAsk() {
            return canAsk;
        }

        @Override
        public void ask(TagLock.Reply reply) {
            asked++;
            this.reply = reply;
        }
    }

    /** The outcomes gate called, in order. */
    private static final class Seen implements TagLock.Outcome {
        final List<String> calls = new ArrayList<>();

        @Override
        public void run() {
            calls.add("run");
        }

        @Override
        public void unlockFirst() {
            calls.add("unlock_first");
        }

        @Override
        public void cancelled() {
            calls.add("cancelled");
        }
    }

    @Test
    public void no_choice_reads_as_play() {
        Memory prefs = new Memory();
        assertEquals(TagLock.PLAY, TagLock.read(prefs));
        prefs.put(TagLock.KEY, "later");
        assertEquals("a value of another version reads as play", TagLock.PLAY, TagLock.read(prefs));
        prefs.put(TagLock.KEY, "");
        assertEquals(TagLock.PLAY, TagLock.read(prefs));
    }

    @Test
    public void a_written_mode_is_read_back() {
        Memory prefs = new Memory();
        TagLock.write(prefs, TagLock.UNLOCK);
        assertEquals("unlock", prefs.values.get("tag_lock"));
        assertEquals(TagLock.UNLOCK, TagLock.read(prefs));
        TagLock.write(prefs, TagLock.PLAY);
        assertEquals(TagLock.PLAY, TagLock.read(prefs));
    }

    @Test
    public void another_mode_is_refused_and_not_written() {
        Memory prefs = new Memory();
        for (String bad : new String[] {null, "", "Unlock", "ask"}) {
            assertFalse(String.valueOf(bad), TagLock.isMode(bad));
            try {
                TagLock.write(prefs, bad);
                fail("write accepted " + bad);
            } catch (IllegalArgumentException expected) {
                // refused
            }
        }
        assertNull(prefs.values.get(TagLock.KEY));
        assertTrue(TagLock.isMode("play"));
        assertTrue(TagLock.isMode("unlock"));
    }

    @Test
    public void an_unlocked_phone_runs_at_once_in_either_mode() {
        for (String mode : new String[] {TagLock.PLAY, TagLock.UNLOCK}) {
            FakeKeyguard keyguard = new FakeKeyguard(false, true);
            Seen seen = new Seen();
            TagLock.gate(mode, keyguard, seen);
            assertEquals(mode, List.of("run"), seen.calls);
            assertEquals("the keyguard is not asked", 0, keyguard.asked);
        }
    }

    @Test
    public void play_on_a_locked_phone_runs_without_asking() {
        for (boolean canAsk : new boolean[] {true, false}) {
            FakeKeyguard keyguard = new FakeKeyguard(true, canAsk);
            Seen seen = new Seen();
            TagLock.gate(TagLock.PLAY, keyguard, seen);
            assertEquals(List.of("run"), seen.calls);
            assertEquals(0, keyguard.asked);
        }
    }

    @Test
    public void unlock_on_a_locked_phone_asks_then_runs_once_dismissed() {
        FakeKeyguard keyguard = new FakeKeyguard(true, true);
        Seen seen = new Seen();
        TagLock.gate(TagLock.UNLOCK, keyguard, seen);
        assertEquals(1, keyguard.asked);
        assertTrue("nothing runs while the prompt shows", seen.calls.isEmpty());
        keyguard.reply.answer(TagLock.Answer.DISMISSED);
        assertEquals(List.of("run"), seen.calls);
    }

    @Test
    public void a_cancelled_unlock_runs_nothing_and_says_nothing() {
        FakeKeyguard keyguard = new FakeKeyguard(true, true);
        Seen seen = new Seen();
        TagLock.gate(TagLock.UNLOCK, keyguard, seen);
        keyguard.reply.answer(TagLock.Answer.CANCELLED);
        assertEquals(List.of("cancelled"), seen.calls);
    }

    @Test
    public void an_unlock_error_runs_nothing_and_says_to_unlock_first() {
        FakeKeyguard keyguard = new FakeKeyguard(true, true);
        Seen seen = new Seen();
        TagLock.gate(TagLock.UNLOCK, keyguard, seen);
        keyguard.reply.answer(TagLock.Answer.ERROR);
        assertEquals(List.of("unlock_first"), seen.calls);
    }

    @Test
    public void a_phone_that_cannot_be_asked_says_to_unlock_first() {
        FakeKeyguard keyguard = new FakeKeyguard(true, false);
        Seen seen = new Seen();
        TagLock.gate(TagLock.UNLOCK, keyguard, seen);
        assertEquals(0, keyguard.asked);
        assertEquals(List.of("unlock_first"), seen.calls);
    }

    @Test
    public void only_the_first_answer_counts() {
        FakeKeyguard keyguard = new FakeKeyguard(true, true);
        Seen seen = new Seen();
        TagLock.gate(TagLock.UNLOCK, keyguard, seen);
        keyguard.reply.answer(TagLock.Answer.CANCELLED);
        keyguard.reply.answer(TagLock.Answer.DISMISSED);
        keyguard.reply.answer(TagLock.Answer.ERROR);
        assertEquals(List.of("cancelled"), seen.calls);
    }

    @Test
    public void the_unlock_notice_falls_back_to_french() {
        assertEquals("tag_unlock_first", TagLock.UNLOCK_FIRST);
        assertEquals("Déverrouillez le téléphone, puis touchez le tag à nouveau.",
            new PlayerStrings(null).get(TagLock.UNLOCK_FIRST));
    }
}
