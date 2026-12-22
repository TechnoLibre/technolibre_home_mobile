package ca.erplibre.home;

import java.io.IOException;
import java.util.concurrent.TimeUnit;

import okhttp3.CookieJar;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;
import okio.BufferedSource;

/**
 * The range fetch of the leaked password check, compiled in every build
 * but a {@code -PnoHibp} one, which compiles the stub of src/nohibp
 * instead: the leaked password check's only call to a third party.
 *
 * <p>{@link #fetch(String)} sends {@code GET <RANGE_URL><prefix>} with
 * {@code Add-Padding: true}, so that the size of the answer tells nothing
 * of the prefix, and {@code User-Agent: ERPLibre-mobile}; no cookie is
 * sent nor kept, and a redirect is not followed. The prefix is checked by
 * the caller ({@link HibpMath#validPrefix}). It returns the body whole
 * (the hash suffixes of that prefix and their counts), or throws a
 * {@link HibpMath.Failure}: {@code rate_limited} for HTTP 429,
 * {@code failed} for any other status but 200, a redirect or a body over
 * {@link #MAX_BODY_BYTES}, {@code unreachable} when no answer comes within
 * {@link #TIMEOUT_MS}. Nothing is logged.
 */
final class HibpRanges {

    static final String RANGE_URL = "https://api.pwnedpasswords.com/range/";
    static final int TIMEOUT_MS = 10_000;
    static final int MAX_BODY_BYTES = 1 << 20;

    private static final OkHttpClient CLIENT = new OkHttpClient();

    private HibpRanges() {}

    static String fetch(String prefix) throws HibpMath.Failure {
        return fetch(CLIENT, RANGE_URL, prefix);
    }

    /** {@link #fetch(String)} through {@code client}, from {@code baseUrl}, with this class's own limits. */
    static String fetch(OkHttpClient client, String baseUrl, String prefix) throws HibpMath.Failure {
        OkHttpClient c = client.newBuilder()
            .followRedirects(false)
            .followSslRedirects(false)
            .cookieJar(CookieJar.NO_COOKIES)
            .callTimeout(TIMEOUT_MS, TimeUnit.MILLISECONDS)
            .connectTimeout(TIMEOUT_MS, TimeUnit.MILLISECONDS)
            .readTimeout(TIMEOUT_MS, TimeUnit.MILLISECONDS)
            .build();
        Request request;
        try {
            request = new Request.Builder()
                .url(baseUrl + prefix)
                .get()
                .header("Add-Padding", "true")
                .header("User-Agent", "ERPLibre-mobile")
                .build();
        } catch (IllegalArgumentException e) {
            throw new HibpMath.Failure("failed");
        }
        try (Response response = c.newCall(request).execute()) {
            if (response.code() == 429) throw new HibpMath.Failure("rate_limited");
            if (response.code() != 200) throw new HibpMath.Failure("failed");
            ResponseBody body = response.body();
            if (body == null) throw new HibpMath.Failure("failed");
            BufferedSource source = body.source();
            // More than the cap buffered means a body over it: refused before it is read whole
            if (source.request(MAX_BODY_BYTES + 1L)) throw new HibpMath.Failure("failed");
            return source.readUtf8();
        } catch (IOException e) {
            throw new HibpMath.Failure("unreachable");
        }
    }
}
