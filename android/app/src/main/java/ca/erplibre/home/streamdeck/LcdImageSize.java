package ca.erplibre.home.streamdeck;

import ca.erplibre.home.streamdeck.encoder.ImageHeader;

/**
 * Size checks of the JPEGs sent to the Plus touch strip and to the Neo
 * info screen, which the deck shows as they are, unscaled, as it does a
 * JPEG key (see KeyImages.checkSize). Each returns
 * "image_oversized:WxH>TWxTH" when the image's header declares more
 * pixels than its target on either side, or null; an image whose header
 * cannot be read passes, and its write job refuses it as no JPEG.
 */
final class LcdImageSize {

    private LcdImageSize() {}

    /** Against the whole LCD of {@code spec}. */
    static String full(DeckSpec spec, byte[] jpeg) {
        return ImageHeader.oversized(jpeg, spec.lcdW, spec.lcdH);
    }

    /** Against an LCD rectangle of {@code w} x {@code h}. */
    static String region(int w, int h, byte[] jpeg) {
        return ImageHeader.oversized(jpeg, w, h);
    }

    /** Against the info screen of {@code spec}. */
    static String infoBar(DeckSpec spec, byte[] jpeg) {
        return ImageHeader.oversized(jpeg, spec.infoBarW, spec.infoBarH);
    }
}
