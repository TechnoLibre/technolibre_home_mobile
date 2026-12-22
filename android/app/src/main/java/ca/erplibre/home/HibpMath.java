package ca.erplibre.home;

import android.content.Context;
import android.content.SharedPreferences;

import java.util.regex.Pattern;

/**
 * The rules of the leaked password check, shared by both builds: the only
 * prefix the range fetch accepts, the failures it reports, and the option
 * « Vérifier les mots de passe auprès de Have I Been Pwned » (SharedPreferences
 * {@link #PREFS}, key {@link #KEY_ENABLED}, on by default), which
 * SecurityPlugin.pwnedRange enforces itself.
 *
 * <p>The fetch lives in {@code HibpRanges}: the src/hibp class contacts the
 * service, the src/nohibp stub of a {@code -PnoHibp} build contacts nothing.
 */
final class HibpMath {

    static final String PREFS = "hibp";
    static final String KEY_ENABLED = "enabled";

    /** Five uppercase hexadecimal characters: the start of an uppercase SHA-1, nothing more. */
    private static final Pattern PREFIX = Pattern.compile("[0-9A-F]{5}");

    private HibpMath() {}

    /**
     * A failed range fetch, by its code: {@code removed} (a -PnoHibp
     * build), {@code rate_limited} (HTTP 429), {@code unreachable} (no
     * connection, or a timeout) or {@code failed} (another status, a
     * redirect, a body over the size cap). The message never holds the
     * prefix nor the body.
     */
    static final class Failure extends Exception {
        final String code;

        Failure(String code) {
            super(code);
            this.code = code;
        }
    }

    /** True for exactly five characters of {@code 0-9A-F}; null, lowercase or a trailing newline is false. */
    static boolean validPrefix(String p) {
        return p != null && PREFIX.matcher(p).matches();
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** The option; true until the user turns it off. */
    static boolean optionOn(Context ctx) {
        return prefs(ctx).getBoolean(KEY_ENABLED, true);
    }

    static void setOption(Context ctx, boolean on) {
        prefs(ctx).edit().putBoolean(KEY_ENABLED, on).apply();
    }
}
