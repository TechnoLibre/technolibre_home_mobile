package ca.erplibre.home.streamdeck;

import java.util.List;

import ca.erplibre.home.streamdeck.encoder.ImageEncoder;
import ca.erplibre.home.streamdeck.transport.DeckTransport;

/**
 * What an ImageWriteJob needs of its deck: DeckSession in the app, a fake
 * under JUnit.
 */
interface KeyWriteTarget {
    DeckSpec spec();
    ImageEncoder encoder();
    DeckTransport transport();

    /** Writes every page; a failed transfer throws. */
    void writePages(List<byte[]> pages) throws DeckSession.DeckIoException;

    /** A fire-and-forget write to {@code key} went through. */
    void writeSucceeded(int key);

    /** A fire-and-forget write to {@code key} failed with {@code reason}. */
    void reportWriteFailure(int key, String reason);
}
