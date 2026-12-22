package ca.erplibre.home.media;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/**
 * A time as JavaScript's Date.toISOString() writes it,
 * yyyy-MM-dd'T'HH:mm:ss.SSS'Z' in UTC, so two saved times compare as
 * strings on both sides. SimpleDateFormat rather than java.time, which
 * needs API 26; one formatter per call, as SimpleDateFormat is not thread
 * safe. No Android type.
 */
final class IsoTime {

    private IsoTime() {}

    static String of(long epochMs) {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date(epochMs));
    }
}
