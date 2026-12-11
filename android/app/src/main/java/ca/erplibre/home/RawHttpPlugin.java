package ca.erplibre.home;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.CookieHandler;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.security.cert.Certificate;
import java.security.cert.X509Certificate;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLPeerUnverifiedException;

/**
 * Minimal HTTP GET/POST plugin that bypasses Capacitor's CookieHandler.
 *
 * Problem: CapacitorCookies installs a CookieHandler via
 * CookieHandler.setDefault(). Android's HttpURLConnection calls
 * handler.get() to retrieve cookies before every request. For HTTP
 * connections to IP addresses, WebKit's cookie store is empty, so
 * handler.get() returns nothing — and in the process Android replaces
 * our manually-set Cookie header with an empty value (session_expired).
 *
 * Fix: temporarily set CookieHandler.setDefault(null) so that
 * HttpURLConnection ignores all cookie management and our explicit
 * Cookie header passes through untouched.
 */
@CapacitorPlugin(name = "RawHttp")
public class RawHttpPlugin extends Plugin {

    /** Error code of a post whose connection failed: no byte of it reached the server. */
    static final String UNSENT = "UNSENT";

    /**
     * Computes the SHA-256 fingerprint of a certificate's public key (SPKI).
     */
    private static String sha256Fingerprint(X509Certificate cert) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        byte[] hash = digest.digest(cert.getPublicKey().getEncoded());
        StringBuilder sb = new StringBuilder();
        for (byte b : hash) {
            sb.append(String.format("%02x", b));
        }
        return sb.toString();
    }

    /**
     * Verifies that the HTTPS connection's leaf certificate matches the expected pin.
     * @throws SecurityException if the pin doesn't match.
     */
    private void verifyCertificatePin(HttpsURLConnection httpsConn, String expectedPin)
            throws SSLPeerUnverifiedException, Exception {
        Certificate[] certs = httpsConn.getServerCertificates();
        if (certs.length == 0) {
            throw new SecurityException("No server certificates presented");
        }
        X509Certificate leaf = (X509Certificate) certs[0];
        String actualPin = sha256Fingerprint(leaf);
        if (!actualPin.equalsIgnoreCase(expectedPin)) {
            throw new SecurityException(
                "Certificate pin mismatch — possible MITM attack. "
                + "Expected: " + expectedPin.substring(0, 16) + "… "
                + "Got: " + actualPin.substring(0, 16) + "…"
            );
        }
    }

    /**
     * Returns the SHA-256 fingerprint of a server's leaf certificate.
     * Used to establish the pin on first connection.
     */
    @PluginMethod
    public void getCertificatePin(PluginCall call) {
        String urlStr = call.getString("url");
        if (urlStr == null || urlStr.isEmpty()) {
            call.reject("url is required");
            return;
        }

        new Thread(() -> {
            HttpsURLConnection conn = null;
            try {
                URL url = new URL(urlStr);
                conn = (HttpsURLConnection) url.openConnection();
                conn.setConnectTimeout(10000);
                conn.connect();

                Certificate[] certs = conn.getServerCertificates();
                if (certs.length == 0) {
                    call.reject("No server certificates");
                    return;
                }
                X509Certificate leaf = (X509Certificate) certs[0];
                JSObject result = new JSObject();
                result.put("pin", sha256Fingerprint(leaf));
                result.put("subject", leaf.getSubjectX500Principal().getName());
                result.put("issuer", leaf.getIssuerX500Principal().getName());
                result.put("expires", leaf.getNotAfter().toInstant().toString());
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Failed to get certificate: " + e.getMessage(), e);
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    @PluginMethod
    public void post(PluginCall call) {
        execute(call, "POST", true);
    }

    /**
     * Sends a GET or a POST. Reads {@code method} (GET or POST, anything else
     * rejected) and {@code followRedirects} (default {@code true}; with
     * {@code false} a 3xx answer is returned as is). The answer carries
     * {@code setCookies}, every Set-Cookie directive in the order received.
     */
    @PluginMethod
    public void request(PluginCall call) {
        String method = call.getString("method");
        if (!"GET".equals(method) && !"POST".equals(method)) {
            call.reject("method must be GET or POST");
            return;
        }
        execute(call, method, call.getBoolean("followRedirects", true));
    }

    /**
     * Runs one exchange for {@link #post} and {@link #request}: applies the
     * caller's headers with the global CookieHandler unset, writes
     * {@code body} for POST only, checks {@code certPin} when given, and
     * resolves with {@code status}, {@code headers} (first value of each
     * name, in lower case), {@code setCookies} and {@code data}.
     */
    private void execute(PluginCall call, String method, boolean followRedirects) {
        String urlStr = call.getString("url");
        JSObject headers = call.getObject("headers", new JSObject());
        String body = call.getString("body", "");
        String certPin = call.getString("certPin", null);

        if (urlStr == null || urlStr.isEmpty()) {
            call.reject("url is required");
            return;
        }

        // Temporarily disable the global CookieHandler so that our explicit
        // Cookie request header is not overwritten by the cookie machinery.
        CookieHandler savedHandler = CookieHandler.getDefault();
        CookieHandler.setDefault(null);

        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod(method);
            conn.setInstanceFollowRedirects(followRedirects);
            conn.setConnectTimeout(30000);
            conn.setReadTimeout(30000);

            // Apply caller-supplied headers (includes Cookie: session_id=…)
            if (headers != null) {
                Iterator<String> keys = headers.keys();
                while (keys.hasNext()) {
                    String key = keys.next();
                    conn.setRequestProperty(key, headers.getString(key));
                }
            }

            // A body is written for POST only; its length is fixed before
            // the connection opens.
            byte[] bodyBytes = null;
            if ("POST".equals(method)) {
                conn.setDoOutput(true);
                bodyBytes = (body != null ? body : "").getBytes("UTF-8");
                conn.setFixedLengthStreamingMode(bodyBytes.length);
            }

            // A failure to connect (refused, unknown host, unreachable, TLS
            // handshake, connect timeout) comes before any byte of the
            // request leaves: it is rejected with the code UNSENT, so the
            // caller knows the server never saw the request. The pin check
            // below needs the TLS session this opens.
            try {
                conn.connect();
            } catch (Exception e) {
                call.reject("RawHttp error: " + e.getMessage(), UNSENT, e);
                return;
            }

            // Send body
            if (bodyBytes != null) {
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(bodyBytes);
                }
            }

            // Verify certificate pin if provided (before reading response)
            if (certPin != null && !certPin.isEmpty() && conn instanceof HttpsURLConnection) {
                verifyCertificatePin((HttpsURLConnection) conn, certPin);
            }

            // Read response
            int status = conn.getResponseCode();
            java.io.InputStream stream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            StringBuilder sb = new StringBuilder();
            if (stream != null) {
                try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, "UTF-8"))) {
                    String line;
                    while ((line = reader.readLine()) != null) {
                        sb.append(line).append('\n');
                    }
                }
            }

            // Collect response headers. headers keeps the first value of each
            // field; setCookies keeps every Set-Cookie directive in the order
            // received, the field name matched without regard to case: a
            // server that sets other cookies before session_id would
            // otherwise hide the session.
            JSObject respHeaders = new JSObject();
            JSArray setCookies = new JSArray();
            for (Map.Entry<String, List<String>> entry : conn.getHeaderFields().entrySet()) {
                if (entry.getKey() != null && entry.getValue() != null && !entry.getValue().isEmpty()) {
                    respHeaders.put(entry.getKey().toLowerCase(), entry.getValue().get(0));
                    if (entry.getKey().equalsIgnoreCase("Set-Cookie")) {
                        for (String value : entry.getValue()) {
                            setCookies.put(value);
                        }
                    }
                }
            }

            JSObject result = new JSObject();
            result.put("status", status);
            result.put("headers", respHeaders);
            result.put("setCookies", setCookies);
            result.put("data", sb.toString().trim());
            call.resolve(result);

        } catch (Exception e) {
            call.reject("RawHttp error: " + e.getMessage(), e);
        } finally {
            if (conn != null) conn.disconnect();
            CookieHandler.setDefault(savedHandler); // Always restore
        }
    }
}
