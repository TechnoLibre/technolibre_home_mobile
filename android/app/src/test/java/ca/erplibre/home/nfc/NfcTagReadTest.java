package ca.erplibre.home.nfc;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.io.Closeable;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

/**
 * Every touched card ends in exactly one event, {@code tag} or
 * {@code readError}, even when a call through a stale Tag throws a
 * SecurityException; and a failed release of the connection never
 * replaces the outcome of the read it ends.
 */
public class NfcTagReadTest {

    /** The SecurityException every call through a stale Tag throws. */
    private static SecurityException stale() {
        return new SecurityException("Tag is out of date");
    }

    /** A tag technology whose close() throws as a stale Tag does. */
    private static final class StaleTech implements Closeable {
        boolean closed;

        @Override
        public void close() {
            closed = true;
            throw stale();
        }
    }

    /** Records each outcome as "tag:<event>" or "readError:<reason>". */
    private static final class Events implements NfcTagRead.Outcome<String> {
        final List<String> got = new ArrayList<>();

        @Override
        public void tag(String event) {
            got.add("tag:" + event);
        }

        @Override
        public void readError(String reason, Exception cause) {
            got.add("readError:" + reason);
        }
    }

    @Test
    public void card_read_in_full_emits_one_tag() {
        Events events = new Events();
        NfcTagRead.once(() -> "card", events);
        assertEquals(List.of("tag:card"), events.got);
    }

    @Test
    public void stale_tag_during_the_read_emits_one_io() {
        Events events = new Events();
        NfcTagRead.once(() -> {
            throw stale();
        }, events);
        assertEquals(List.of("readError:io"), events.got);
    }

    @Test
    public void io_failure_during_the_read_emits_one_io() {
        Events events = new Events();
        NfcTagRead.once(() -> {
            throw new IOException("transceive failed");
        }, events);
        assertEquals(List.of("readError:io"), events.got);
    }

    @Test
    public void stale_tag_on_release_keeps_the_card_read() {
        StaleTech tech = new StaleTech();
        Events events = new Events();
        NfcTagRead.once(() -> {
            try {
                return "card";
            } finally {
                NfcTagRead.closeQuietly(tech);
            }
        }, events);
        assertTrue(tech.closed);
        assertEquals(List.of("tag:card"), events.got);
    }

    @Test
    public void stale_tag_on_release_after_a_failed_read_keeps_one_io() {
        StaleTech tech = new StaleTech();
        Events events = new Events();
        NfcTagRead.once(() -> {
            try {
                throw new IOException("read failed");
            } finally {
                NfcTagRead.closeQuietly(tech);
            }
        }, events);
        assertEquals(List.of("readError:io"), events.got);
    }

    @Test
    public void release_ignores_a_stale_tag_and_a_lost_one() throws Exception {
        NfcTagRead.closeQuietly(new StaleTech());
        NfcTagRead.closeQuietly(() -> {
            throw new IOException("tag lost");
        });
    }

    /** NfcPlugin's source, from the app module where the tests run. */
    private static String pluginSource() throws IOException {
        File file = new File("src/main/java/ca/erplibre/home/nfc/NfcPlugin.java");
        assertTrue(file.getAbsolutePath(), file.isFile());
        return new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
    }

    private static int count(String source, String needle) {
        int n = 0;
        for (int i = source.indexOf(needle); i >= 0; i = source.indexOf(needle, i + 1)) n++;
        return n;
    }

    /** The plugin reads a card only through once: readTag is declared and
     *  called once, as the read once runs. */
    @Test
    public void plugin_reads_a_card_only_through_once() throws IOException {
        String source = pluginSource();
        assertTrue(source.contains("NfcTagRead.once(() -> readTag(tag),"));
        assertEquals(2, count(source, "readTag("));
    }

    /** The plugin releases a tag technology only through
     *  NfcTagRead.closeQuietly, never by a close() of its own. */
    @Test
    public void plugin_releases_tag_techs_only_through_close_quietly() throws IOException {
        String source = pluginSource();
        assertEquals(0, count(source, ".close()"));
        assertTrue(count(source, "closeQuietly(") > 0);
        assertEquals(count(source, "closeQuietly("), count(source, "NfcTagRead.closeQuietly("));
    }
}
