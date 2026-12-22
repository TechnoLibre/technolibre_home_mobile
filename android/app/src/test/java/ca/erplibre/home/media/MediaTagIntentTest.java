package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Intent;
import android.nfc.NdefMessage;
import android.nfc.NdefRecord;

import ca.erplibre.home.nfc.NfcLaunchGuard;

import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;

/**
 * The intent MediaTagActivity receives is read through NfcLaunchGuard, as
 * MainActivity's is: a replay from Recents, an intent already handled and
 * an intent without the card's Tag give no message, which is then never
 * read. MediaTagIntent reads the same extras as NfcPlugin's launch reader.
 */
public class MediaTagIntentTest {

    /** Gradle runs unit tests from the module directory. */
    private static final Path SOURCE =
        Paths.get("src/main/java/ca/erplibre/home/media/MediaTagIntent.java");

    /** A launch intent as NfcLaunchGuard.take reads it, recording the reads of its message. */
    private static final class FakeIntent implements NfcLaunchGuard.LaunchIntent<NdefMessage> {
        final List<String> reads = new ArrayList<>();
        final int flags;
        boolean handled;
        final boolean tag;

        FakeIntent(int flags, boolean handled, boolean tag) {
            this.flags = flags;
            this.handled = handled;
            this.tag = tag;
        }

        @Override public int flags() { return flags; }
        @Override public boolean handled() { return handled; }
        @Override public void markHandled() { handled = true; }
        @Override public boolean hasTag() { reads.add("tag"); return tag; }
        @Override public NdefMessage firstMessage() { reads.add("message"); return null; }
        @Override public void unreadable(RuntimeException e) { reads.add("unreadable"); }
    }

    @Test
    public void an_intent_without_a_tag_is_dropped() {
        FakeIntent noTag = new FakeIntent(0, false, false);
        assertNull(NfcLaunchGuard.take(noTag));
        assertTrue(noTag.handled);
        assertFalse(noTag.reads.contains("message"));

        FakeIntent fromRecents = new FakeIntent(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY, false, true);
        assertNull(NfcLaunchGuard.take(fromRecents));
        assertTrue(fromRecents.reads.isEmpty());

        FakeIntent handled = new FakeIntent(0, true, true);
        assertNull(NfcLaunchGuard.take(handled));
        assertTrue(handled.reads.isEmpty());

        FakeIntent touched = new FakeIntent(0, false, true);
        NfcLaunchGuard.take(touched);
        assertEquals(List.of("tag", "message"), touched.reads);
    }

    @Test
    public void first_record_of_an_empty_message_is_null() {
        assertNull(MediaTagIntent.firstRecord(null));
        assertNull(MediaTagIntent.first(null));
        assertNull(MediaTagIntent.first(new NdefRecord[0]));
    }

    @Test
    public void reads_the_extras_of_nfc_plugin_launch_reader() throws IOException {
        String src = new String(Files.readAllBytes(SOURCE), StandardCharsets.UTF_8);
        assertTrue(src.contains("implements NfcLaunchGuard.LaunchIntent<NdefMessage>"));
        assertTrue(src.contains("NfcLaunchGuard.EXTRA_HANDLED"));
        assertTrue(src.contains("NfcPlugin.markLaunchHandled(intent)"));
        assertTrue(src.contains("getParcelableExtra(NfcAdapter.EXTRA_TAG) instanceof Tag"));
        assertTrue(src.contains("getParcelableArrayExtra(NfcAdapter.EXTRA_NDEF_MESSAGES)"));
        assertTrue(src.contains("instanceof NdefMessage"));
    }
}
