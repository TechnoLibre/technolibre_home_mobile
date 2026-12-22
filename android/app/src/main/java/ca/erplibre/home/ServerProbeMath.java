package ca.erplibre.home;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Pure rules behind {@link ServerProbe}, run without Android: the timeout
 * a probe gets for each step and for the whole, the one request it sends,
 * where the answer's head ends, the status and headers it keeps, the
 * names a certificate covers and the digest that identifies it.
 */
final class ServerProbeMath {

    private ServerProbeMath() {}

    /** The timeout of a probe that names none, in milliseconds: for the connection, then for each read. */
    static final int DEFAULT_TIMEOUT_MS = 10_000;
    static final int MIN_TIMEOUT_MS = 1_000;
    static final int MAX_TIMEOUT_MS = 30_000;

    /** The page a probe asks for: Odoo's login page, which any visitor may load. */
    static final String PROBE_PATH = "/web/login";

    /** The most bytes read for the answer's head; a longer head is cut there. */
    static final int MAX_HEAD_BYTES = 32 * 1024;

    /** The answer headers a probe keeps, lowercase; every other one is dropped. */
    static final String[] KEPT_HEADERS = {"strict-transport-security", "server", "x-powered-by", "location"};

    /** subjectAltName entry types of RFC 5280: dNSName and iPAddress. */
    static final int SAN_DNS = 2;
    static final int SAN_IP = 7;

    /** The timeout to use: {@code ms} kept between the bounds, the default when null. */
    static int timeout(Integer ms) {
        if (ms == null) return DEFAULT_TIMEOUT_MS;
        return Math.max(MIN_TIMEOUT_MS, Math.min(MAX_TIMEOUT_MS, ms));
    }

    /** Steps a whole probe may last, each of {@code timeout}: the name lookup and the connections count in. */
    static final int BUDGET_STEPS = 3;

    /** How long a whole probe may last from its start, in milliseconds. */
    static long budgetMs(int timeout) {
        return (long) BUDGET_STEPS * timeout;
    }

    /**
     * The timeout of the probe's next step: {@code timeout}, or what is
     * left before {@code deadlineMs} when that is shorter; 0 once the
     * deadline is past. A socket reads 0 as « no timeout », so the caller
     * treats 0 as a timeout instead of passing it on.
     */
    static int stepTimeout(long deadlineMs, long nowMs, int timeout) {
        long left = deadlineMs - nowMs;
        if (left <= 0) return 0;
        return (int) Math.min(timeout, left);
    }

    /** 443 for https, 80 for http: the port of a URL that names none. */
    static int defaultPort(boolean https) {
        return https ? 443 : 80;
    }

    /**
     * The request a probe sends: a GET of {@link #PROBE_PATH} with no
     * cookie, no authorization and nothing else that names the user, on a
     * connection closed after the answer. The Host header carries the port
     * only when it is not the scheme's, and an IPv6 literal in brackets.
     */
    static byte[] request(String host, int port, boolean https) {
        String h = host.indexOf(':') >= 0 && !host.startsWith("[") ? "[" + host + "]" : host;
        if (port != defaultPort(https)) h = h + ":" + port;
        String req = "GET " + PROBE_PATH + " HTTP/1.1\r\n"
            + "Host: " + h + "\r\n"
            + "User-Agent: ERPLibre-security-check\r\n"
            + "Accept: text/html\r\n"
            + "Connection: close\r\n"
            + "\r\n";
        return req.getBytes(StandardCharsets.US_ASCII);
    }

    /** The index just past the blank line that ends the head in {@code buf[0, len)}, or -1. */
    static int headEnd(byte[] buf, int len) {
        for (int i = 3; i < len; i++) {
            if (buf[i - 3] == '\r' && buf[i - 2] == '\n' && buf[i - 1] == '\r' && buf[i] == '\n') return i + 1;
        }
        return -1;
    }

    /** An answer's status and the headers of {@link #KEPT_HEADERS} it carries, each its first value. */
    static final class Head {
        final int status;
        final Map<String, String> headers;

        Head(int status, Map<String, String> headers) {
            this.status = status;
            this.headers = headers;
        }
    }

    /**
     * Reads an answer's head: the status of its first line, -1 when that
     * line is not {@code HTTP/x.y NNN}, and the first value of each kept
     * header, names lowercased, values trimmed.
     */
    static Head parseHead(String head) {
        String[] lines = head.split("\r\n");
        int status = -1;
        if (lines.length > 0) {
            String[] parts = lines[0].split(" ");
            if (parts.length >= 2 && parts[0].startsWith("HTTP/") && parts[1].matches("\\d{3}")) {
                status = Integer.parseInt(parts[1]);
            }
        }
        Map<String, String> headers = new LinkedHashMap<>();
        for (int i = 1; i < lines.length; i++) {
            int colon = lines[i].indexOf(':');
            if (colon <= 0) continue;
            String name = lines[i].substring(0, colon).trim().toLowerCase(Locale.ROOT);
            if (!kept(name) || headers.containsKey(name)) continue;
            headers.put(name, lines[i].substring(colon + 1).trim());
        }
        return new Head(status, headers);
    }

    private static boolean kept(String name) {
        for (String k : KEPT_HEADERS) {
            if (k.equals(name)) return true;
        }
        return false;
    }

    /**
     * The DNS names and IP addresses a certificate covers, from
     * X509Certificate.getSubjectAlternativeNames: each entry is a list of
     * its type and its value. Other types are left out; null gives none.
     */
    static List<String> sanNames(Collection<List<?>> sans) {
        List<String> out = new ArrayList<>();
        if (sans == null) return out;
        for (List<?> entry : sans) {
            if (entry == null || entry.size() < 2) continue;
            Object type = entry.get(0);
            Object value = entry.get(1);
            if (!(type instanceof Integer) || !(value instanceof String)) continue;
            int t = (Integer) type;
            if (t == SAN_DNS || t == SAN_IP) out.add((String) value);
        }
        return out;
    }

    /**
     * The SHA-256 of {@code der}, a certificate's DER encoding, in lowercase
     * hex: the value the security log compares to tell one certificate of
     * a server from the next.
     */
    static String sha256Hex(byte[] der) {
        byte[] digest;
        try {
            digest = MessageDigest.getInstance("SHA-256").digest(der);
        } catch (NoSuchAlgorithmException e) {
            // Every Java and Android runtime provides SHA-256
            throw new IllegalStateException(e);
        }
        StringBuilder hex = new StringBuilder(digest.length * 2);
        for (byte b : digest) hex.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        return hex.toString();
    }

    /**
     * An issuer as the page names it: its CN and, when it differs, its O in
     * parentheses ("R11 (Let's Encrypt)"); the whole name when it has
     * neither. Null for a null or empty name.
     */
    static String issuerLabel(String rfc2253) {
        if (rfc2253 == null || rfc2253.isEmpty()) return null;
        String cn = SecurityMath.rdnValue(rfc2253, "CN");
        String o = SecurityMath.rdnValue(rfc2253, "O");
        if (cn != null && o != null && !cn.equals(o)) return cn + " (" + o + ")";
        if (cn != null) return cn;
        return o != null ? o : rfc2253;
    }
}
