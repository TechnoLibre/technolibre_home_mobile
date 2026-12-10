package ca.erplibre.home.nfc;

import android.nfc.FormatException;
import android.nfc.TagLostException;

import java.io.Closeable;
import java.io.IOException;

/**
 * Ends the read of one touched card in exactly one event, and releases a
 * tag technology without letting its close() fail the caller. Takes no
 * Tag, so it runs under JUnit.
 *
 * <p>A Tag goes stale once the NFC service discovers another one: a card
 * that leaves the field and comes back, or a reader that changes its UID.
 * Every call through a stale Tag, close() included, then throws a
 * SecurityException ("Tag ... is out of date"), which close() does not
 * catch. A RuntimeException is therefore an outcome of any tag call, the
 * release of the connection included.
 */
public final class NfcTagRead {

    /** {@code readError} reason: the card left the field mid-read. */
    public static final String LOST = "lost";
    /** {@code readError} reason: the card's NDEF message is malformed. */
    public static final String FORMAT = "format";
    /** {@code readError} reason: any other failure of the tag or of its service. */
    public static final String IO = "io";

    private NfcTagRead() {}

    /**
     * Builds the {@code tag} event of a card. Connects and releases the
     * tag technologies it reads.
     *
     * @param <T> the event object
     */
    public interface Read<T> {
        T run() throws IOException, FormatException;
    }

    /** Receives the single outcome of {@link #once}. */
    public interface Outcome<T> {
        /** The card was read in full. */
        void tag(T event);

        /**
         * The read failed with {@code reason} ({@link #LOST}, {@link #FORMAT}
         * or {@link #IO}); {@code cause} is the exception thrown.
         */
        void readError(String reason, Exception cause);
    }

    /**
     * Runs {@code read} and hands {@code outcome} exactly one call: tag()
     * with the event built, or readError() with the reason of whatever
     * {@code read} threw. A half-built event is never passed to tag().
     */
    public static <T> void once(Read<T> read, Outcome<T> outcome) {
        T event;
        try {
            event = read.run();
        } catch (TagLostException e) {
            outcome.readError(LOST, e);
            return;
        } catch (FormatException e) {
            outcome.readError(FORMAT, e);
            return;
        } catch (IOException | RuntimeException e) {
            outcome.readError(IO, e);
            return;
        }
        outcome.tag(event);
    }

    /**
     * Closes {@code tech}, ignoring an IOException (the tag is gone) and a
     * RuntimeException (the Tag is stale). Called from a finally block, so
     * that a failed release never replaces the outcome of the read or the
     * write it ends.
     */
    public static void closeQuietly(Closeable tech) {
        try {
            tech.close();
        } catch (IOException | RuntimeException ignored) {
            // Nothing is left to release on a lost or stale tag.
        }
    }
}
