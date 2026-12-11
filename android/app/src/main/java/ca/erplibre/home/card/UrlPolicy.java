package ca.erplibre.home.card;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * The schemes CardActionsPlugin.openUrl hands to another app: http, https,
 * mailto and tel, in any case. Every other scheme (intent:, javascript:,
 * file:, content:, geo:, …) and a URL without a scheme are refused.
 *
 * The scheme is the text before the first ':', as Android's Uri.parse reads
 * it, so the scheme checked here is the one the intent carries. That text
 * must also be a valid RFC 3986 scheme (a letter, then letters, digits, '+',
 * '-' or '.'), which only refuses more. Pure Java: unit-tested off the
 * device.
 */
public final class UrlPolicy {

    private static final Set<String> ALLOWED =
        new HashSet<>(Arrays.asList("http", "https", "mailto", "tel"));

    private UrlPolicy() {}

    /** Whether url is non-null and its scheme, lower-cased, is one of the four allowed. */
    public static boolean allowed(String url) {
        if (url == null) return false;
        int colon = url.indexOf(':');
        if (colon < 1) return false;
        for (int i = 0; i < colon; i++) {
            char c = url.charAt(i);
            boolean letter = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
            boolean other = (c >= '0' && c <= '9') || c == '+' || c == '-' || c == '.';
            if (!letter && (i == 0 || !other)) return false;
        }
        return ALLOWED.contains(url.substring(0, colon).toLowerCase(Locale.ROOT));
    }
}
