package ca.erplibre.home;

import android.net.http.X509TrustManagerExtensions;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.security.cert.CertificateEncodingException;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Collections;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import org.json.JSONObject;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SNIHostName;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSession;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509TrustManager;

/**
 * Probes one Odoo server for SecurityPlugin.probeServer: resolves its host,
 * connects, and for https reads the certificate chain and whether Android
 * trusts it, then asks for the login page and keeps a few answer headers.
 *
 * Nothing that names the user is sent: no cookie (the socket is raw, so
 * the WebView's cookie handler never sees it), no authorization, only the
 * request of {@link ServerProbeMath#request}. The chain is judged by the
 * app's own trust (its network security config, through
 * X509TrustManagerExtensions with the host name), and the handshake fails
 * on a chain that trust refuses: the chain is still returned, and no byte
 * of a request goes over that connection. A host name the certificate does
 * not cover, by Android's default verifier, sends no request either.
 *
 * The whole probe ends within {@link ServerProbeMath#budgetMs} of its
 * start: the lookup, each connection, the handshake and each read wait
 * one step at most, cut to what is left of that budget.
 *
 * Result {@code {scheme, host, port, addresses, address, tls, http,
 * httpError}}: {@code address} is the one the probe reached, the first of
 * {@code addresses} that answered. {@code tls} is null for http, else
 * {@code {protocol, cipher, trusted, trustError, hostnameMatch, chain,
 * san}}, the chain leaf first, each {@code {subject, issuer, notBefore,
 * notAfter, selfSigned, sha256}} (dates in epoch milliseconds, sha256 the
 * lowercase hex digest of its DER encoding); {@code trusted} is
 * null when the app's trust accepted the chain and the handshake failed
 * afterwards. {@code http} is {@code {status, headers}} or null when no
 * answer was read, {@code httpError} then says why: untrusted, hostname,
 * handshake_failed, timeout or read_failed.
 *
 * Throws {@link Failure} with a code: bad_url, unresolved, unreachable,
 * timeout, tls_failed (a handshake that failed before any certificate),
 * probe_failed (a lookup that failed otherwise than on an unknown name).
 */
final class ServerProbe {

    private ServerProbe() {}

    /** Why a probe gave nothing: {@link #code} is what the plugin rejects with. */
    static final class Failure extends Exception {
        final String code;

        Failure(String code, String message) {
            super(message);
            this.code = code;
        }
    }

    /**
     * The X509TrustManager of the handshake: it keeps the chain it is shown,
     * then judges it with the app's trust for {@code host}, and throws, as
     * the default would, when that trust refuses it.
     */
    private static final class KeepingTrustManager implements X509TrustManager {
        private final X509TrustManagerExtensions trust;
        private final String host;
        X509Certificate[] chain;
        String refusal;

        KeepingTrustManager(X509TrustManager platform, String host) {
            this.trust = new X509TrustManagerExtensions(platform);
            this.host = host;
        }

        @Override
        public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException {
            throw new CertificateException("client certificates are not checked here");
        }

        @Override
        public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
            this.chain = chain;
            try {
                trust.checkServerTrusted(chain, authType, host);
            } catch (CertificateException e) {
                refusal = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
                throw e;
            }
        }

        @Override
        public X509Certificate[] getAcceptedIssuers() {
            return new X509Certificate[0];
        }
    }

    static JSObject probe(String url, Integer timeoutMs) throws Failure {
        int timeout = ServerProbeMath.timeout(timeoutMs);
        long deadline = nowMs() + ServerProbeMath.budgetMs(timeout);
        URI uri;
        try {
            uri = new URI(url == null ? "" : url.trim());
        } catch (URISyntaxException e) {
            throw new Failure("bad_url", e.getMessage());
        }
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        String host = uri.getHost();
        if (!("https".equals(scheme) || "http".equals(scheme)) || host == null || host.isEmpty()) {
            throw new Failure("bad_url", "not an http(s) URL with a host");
        }
        if (host.startsWith("[") && host.endsWith("]")) host = host.substring(1, host.length() - 1);
        boolean https = "https".equals(scheme);
        int port = uri.getPort() > 0 ? uri.getPort() : ServerProbeMath.defaultPort(https);

        InetAddress[] addresses = resolve(host, deadline, timeout);
        JSObject ret = new JSObject();
        put(ret, "scheme", scheme);
        put(ret, "host", host);
        put(ret, "port", port);
        JSArray addrs = new JSArray();
        for (InetAddress a : addresses) addrs.put(a.getHostAddress());
        put(ret, "addresses", addrs);

        Socket plain = connect(addresses, port, deadline, timeout);
        put(ret, "address", plain.getInetAddress().getHostAddress());
        try {
            Socket channel = plain;
            if (https) {
                X509TrustManager platform = platformTrust();
                KeepingTrustManager keeping;
                SSLSocket tls;
                try {
                    keeping = new KeepingTrustManager(platform, host);
                    SSLContext ctx = SSLContext.getInstance("TLS");
                    ctx.init(null, new TrustManager[]{keeping}, null);
                    tls = (SSLSocket) ctx.getSocketFactory().createSocket(plain, host, port, true);
                    if (!isIpLiteral(host)) {
                        SSLParameters params = tls.getSSLParameters();
                        params.setServerNames(Collections.singletonList(new SNIHostName(host)));
                        tls.setSSLParameters(params);
                    }
                } catch (GeneralSecurityException | IOException | IllegalArgumentException e) {
                    throw new Failure("tls_failed", String.valueOf(e.getMessage()));
                }
                channel = tls;
                try {
                    tls.setSoTimeout(step(deadline, timeout));
                    tls.startHandshake();
                } catch (SocketTimeoutException e) {
                    throw new Failure("timeout", "handshake: " + e.getMessage());
                } catch (IOException e) {
                    if (keeping.chain == null) throw new Failure("tls_failed", String.valueOf(e.getMessage()));
                    // A chain the app's trust accepted, then a failure it did not cause: a
                    // client certificate the server demands, or an alert after the chain.
                    put(ret, "tls", tlsInfo(null, keeping, null));
                    put(ret, "http", null);
                    put(ret, "httpError", keeping.refusal != null ? "untrusted" : "handshake_failed");
                    return ret;
                }
                SSLSession session = tls.getSession();
                boolean match = HttpsURLConnection.getDefaultHostnameVerifier().verify(host, session);
                put(ret, "tls", tlsInfo(session, keeping, match));
                if (!match) {
                    put(ret, "http", null);
                    put(ret, "httpError", "hostname");
                    return ret;
                }
            } else {
                put(ret, "tls", null);
            }
            try {
                put(ret, "http", exchange(channel, host, port, https, deadline, timeout));
                put(ret, "httpError", null);
            } catch (SocketTimeoutException e) {
                put(ret, "http", null);
                put(ret, "httpError", "timeout");
            } catch (IOException e) {
                put(ret, "http", null);
                put(ret, "httpError", "read_failed");
            }
            return ret;
        } finally {
            closeQuietly(plain);
        }
    }

    /** Monotonic milliseconds, for the probe's deadline: a change of the phone's clock moves nothing. */
    private static long nowMs() {
        return System.nanoTime() / 1_000_000L;
    }

    /**
     * The timeout of the next step, from {@link ServerProbeMath#stepTimeout};
     * throws once the probe's deadline is past.
     */
    private static int step(long deadline, int timeout) throws SocketTimeoutException {
        int ms = ServerProbeMath.stepTimeout(deadline, nowMs(), timeout);
        if (ms <= 0) throw new SocketTimeoutException("probe deadline passed");
        return ms;
    }

    /**
     * The host's addresses. InetAddress has no timeout of its own, so the
     * lookup runs on a daemon thread that the probe waits for one step at
     * most: a lookup still running after that is left to end alone.
     */
    private static InetAddress[] resolve(String host, long deadline, int timeout) throws Failure {
        int wait;
        try {
            wait = step(deadline, timeout);
        } catch (SocketTimeoutException e) {
            throw new Failure("timeout", "lookup: " + e.getMessage());
        }
        FutureTask<InetAddress[]> lookup = new FutureTask<>(() -> InetAddress.getAllByName(host));
        Thread thread = new Thread(lookup, "server-probe-lookup");
        thread.setDaemon(true);
        thread.start();
        try {
            return lookup.get(wait, TimeUnit.MILLISECONDS);
        } catch (TimeoutException e) {
            lookup.cancel(true);
            throw new Failure("timeout", "lookup: no answer");
        } catch (ExecutionException e) {
            Throwable cause = e.getCause();
            if (cause instanceof UnknownHostException) throw new Failure("unresolved", String.valueOf(cause.getMessage()));
            throw new Failure("probe_failed", "lookup: " + cause);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new Failure("timeout", "lookup: interrupted");
        }
    }

    /**
     * A socket connected to the first of {@code addresses} that answers,
     * tried in the order the lookup gave them: a server that listens on
     * IPv4 only is still reached when its name also has an IPv6 address.
     * Fails, with the code of the last attempt, once every address failed
     * or the probe's deadline passed.
     */
    private static Socket connect(InetAddress[] addresses, int port, long deadline, int timeout) throws Failure {
        Failure last = new Failure("unreachable", "no address");
        for (InetAddress address : addresses) {
            int wait;
            try {
                wait = step(deadline, timeout);
            } catch (SocketTimeoutException e) {
                throw new Failure("timeout", "connect: " + e.getMessage());
            }
            Socket socket = new Socket();
            try {
                socket.connect(new InetSocketAddress(address, port), wait);
                return socket;
            } catch (SocketTimeoutException e) {
                closeQuietly(socket);
                last = new Failure("timeout", "connect: " + e.getMessage());
            } catch (IOException e) {
                closeQuietly(socket);
                last = new Failure("unreachable", String.valueOf(e.getMessage()));
            }
        }
        throw last;
    }

    private static void closeQuietly(Socket socket) {
        try {
            socket.close();
        } catch (IOException ignored) {
            // Closing is best effort: the answer is already built, or the attempt already failed.
        }
    }

    /** Puts {@code value}, or JSON null for null: a plain put would drop the key. */
    private static void put(JSObject o, String key, Object value) {
        o.put(key, value == null ? JSONObject.NULL : value);
    }

    /** The platform's X509TrustManager, the one the app's network security config shapes. */
    private static X509TrustManager platformTrust() throws Failure {
        try {
            TrustManagerFactory f = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
            f.init((KeyStore) null);
            for (TrustManager tm : f.getTrustManagers()) {
                if (tm instanceof X509TrustManager) return (X509TrustManager) tm;
            }
        } catch (GeneralSecurityException e) {
            throw new Failure("tls_failed", String.valueOf(e.getMessage()));
        }
        throw new Failure("tls_failed", "no X509TrustManager");
    }

    /** True for an IPv4 or IPv6 literal, to which no SNI name is sent. */
    private static boolean isIpLiteral(String host) {
        return host.indexOf(':') >= 0 || host.matches("\\d{1,3}(\\.\\d{1,3}){3}");
    }

    /** The tls object of the result; {@code session} and {@code match} are null when the handshake failed. */
    private static JSObject tlsInfo(SSLSession session, KeepingTrustManager keeping, Boolean match) {
        JSObject tls = new JSObject();
        put(tls, "protocol", session != null ? session.getProtocol() : null);
        put(tls, "cipher", session != null ? session.getCipherSuite() : null);
        // Refused by the app's trust: false; accepted and negotiated: true;
        // accepted, then a failed handshake: null, nothing is known.
        put(tls, "trusted", keeping.refusal != null ? Boolean.FALSE : session != null ? Boolean.TRUE : null);
        put(tls, "trustError", keeping.refusal);
        put(tls, "hostnameMatch", match);
        JSArray chain = new JSArray();
        X509Certificate[] certs = keeping.chain != null ? keeping.chain : new X509Certificate[0];
        for (X509Certificate c : certs) {
            JSObject o = new JSObject();
            put(o, "subject", SecurityMath.subjectLabel(c.getSubjectX500Principal().getName()));
            put(o, "issuer", ServerProbeMath.issuerLabel(c.getIssuerX500Principal().getName()));
            put(o, "notBefore", c.getNotBefore().getTime());
            put(o, "notAfter", c.getNotAfter().getTime());
            put(o, "selfSigned", selfSigned(c));
            try {
                put(o, "sha256", ServerProbeMath.sha256Hex(c.getEncoded()));
            } catch (CertificateEncodingException e) {
                // A certificate that cannot be encoded has no digest: the log then compares nothing for it
                put(o, "sha256", null);
            }
            chain.put(o);
        }
        put(tls, "chain", chain);
        JSArray san = new JSArray();
        if (certs.length > 0) {
            try {
                for (String name : ServerProbeMath.sanNames(certs[0].getSubjectAlternativeNames())) san.put(name);
            } catch (CertificateException e) {
                // An unparsable extension lists no name: the page then says the certificate covers none.
            }
        }
        put(tls, "san", san);
        return tls;
    }

    /** True when the certificate names itself as issuer and its own key signs it. */
    private static boolean selfSigned(X509Certificate c) {
        if (!c.getSubjectX500Principal().equals(c.getIssuerX500Principal())) return false;
        try {
            c.verify(c.getPublicKey());
            return true;
        } catch (GeneralSecurityException e) {
            return false;
        }
    }

    /**
     * Sends the probe request and reads the answer's head, up to
     * {@link ServerProbeMath#MAX_HEAD_BYTES}. Each read waits one step at
     * most, cut to what is left before the deadline: a server that sends
     * its head a few bytes at a time ends with a timeout, not later.
     */
    private static JSObject exchange(Socket channel, String host, int port, boolean https,
                                     long deadline, int timeout) throws IOException {
        OutputStream out = channel.getOutputStream();
        out.write(ServerProbeMath.request(host, port, https));
        out.flush();
        InputStream in = channel.getInputStream();
        byte[] buf = new byte[ServerProbeMath.MAX_HEAD_BYTES];
        int len = 0;
        int end = -1;
        while (len < buf.length) {
            channel.setSoTimeout(step(deadline, timeout));
            int n = in.read(buf, len, buf.length - len);
            if (n < 0) break;
            len += n;
            end = ServerProbeMath.headEnd(buf, len);
            if (end >= 0) break;
        }
        if (len == 0) throw new IOException("empty answer");
        String head = new String(buf, 0, end >= 0 ? end : len, StandardCharsets.ISO_8859_1);
        ServerProbeMath.Head parsed = ServerProbeMath.parseHead(head);
        JSObject http = new JSObject();
        put(http, "status", parsed.status >= 0 ? parsed.status : null);
        JSObject headers = new JSObject();
        for (Map.Entry<String, String> e : parsed.headers.entrySet()) headers.put(e.getKey(), e.getValue());
        put(http, "headers", headers);
        return http;
    }
}
