package ca.erplibre.home.media;

/** The forms in which MediaMetadataRetriever's text values reach JavaScript. No Android type. */
final class MediaTags {

    private MediaTags() {}

    /** raw without NUL characters and outer spaces; null when nothing is left or raw is null. */
    static String clean(String raw) {
        if (raw == null) return null;
        String text = raw.replace("\u0000", "").trim();
        return text.isEmpty() ? null : text;
    }

    /** METADATA_KEY_DURATION as a number of ms; null when it is absent, not a number or negative. */
    static Long durationMs(String raw) {
        if (raw == null) return null;
        try {
            long value = Long.parseLong(raw.trim());
            return value < 0 ? null : value;
        } catch (NumberFormatException e) {
            return null;
        }
    }
}
