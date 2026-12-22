package ca.erplibre.home;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.List;

/**
 * Pure rules behind ServerProbe, run without Android, and a source check
 * of the probe, which needs a device and a server to run.
 */
public class ServerProbeMathTest {

    @Test
    public void timeout_defaults_and_stays_between_bounds() {
        assertEquals(10_000, ServerProbeMath.timeout(null));
        assertEquals(1_000, ServerProbeMath.timeout(10));
        assertEquals(30_000, ServerProbeMath.timeout(600_000));
        assertEquals(5_000, ServerProbeMath.timeout(5_000));
    }

    @Test
    public void whole_probe_lasts_three_steps_and_each_step_is_cut_to_what_is_left() {
        assertEquals(30_000L, ServerProbeMath.budgetMs(10_000));
        // Far from the deadline: a whole step
        assertEquals(10_000, ServerProbeMath.stepTimeout(100_000L, 50_000L, 10_000));
        // Close to it: only what is left
        assertEquals(1_500, ServerProbeMath.stepTimeout(100_000L, 98_500L, 10_000));
        // At or past it: 0, which the probe reads as a timeout, never as « no timeout »
        assertEquals(0, ServerProbeMath.stepTimeout(100_000L, 100_000L, 10_000));
        assertEquals(0, ServerProbeMath.stepTimeout(100_000L, 120_000L, 10_000));
    }

    @Test
    public void request_is_a_bare_get_of_the_login_page() {
        String req = new String(ServerProbeMath.request("odoo.example.org", 443, true), StandardCharsets.US_ASCII);
        assertEquals("GET /web/login HTTP/1.1\r\n"
            + "Host: odoo.example.org\r\n"
            + "User-Agent: ERPLibre-security-check\r\n"
            + "Accept: text/html\r\n"
            + "Connection: close\r\n\r\n", req);
        String lower = req.toLowerCase();
        assertFalse(lower.contains("cookie"));
        assertFalse(lower.contains("authorization"));
    }

    @Test
    public void host_header_carries_a_port_off_the_default_and_brackets_ipv6() {
        String a = new String(ServerProbeMath.request("192.0.2.10", 8069, false), StandardCharsets.US_ASCII);
        assertTrue(a.contains("\r\nHost: 192.0.2.10:8069\r\n"));
        String b = new String(ServerProbeMath.request("192.0.2.10", 80, false), StandardCharsets.US_ASCII);
        assertTrue(b.contains("\r\nHost: 192.0.2.10\r\n"));
        String c = new String(ServerProbeMath.request("2001:db8::1", 443, true), StandardCharsets.US_ASCII);
        assertTrue(c.contains("\r\nHost: [2001:db8::1]\r\n"));
        String d = new String(ServerProbeMath.request("2001:db8::1", 8443, true), StandardCharsets.US_ASCII);
        assertTrue(d.contains("\r\nHost: [2001:db8::1]:8443\r\n"));
    }

    @Test
    public void head_ends_after_the_blank_line() {
        byte[] buf = "HTTP/1.1 200 OK\r\nServer: x\r\n\r\n<html>".getBytes(StandardCharsets.US_ASCII);
        assertEquals(30, ServerProbeMath.headEnd(buf, buf.length));
        assertEquals(-1, ServerProbeMath.headEnd(buf, 20));
        assertEquals(-1, ServerProbeMath.headEnd(new byte[0], 0));
    }

    @Test
    public void head_keeps_the_status_and_the_listed_headers_only() {
        ServerProbeMath.Head h = ServerProbeMath.parseHead("HTTP/1.1 303 SEE OTHER\r\n"
            + "Server: nginx/1.0.0\r\n"
            + "Set-Cookie: session_id=abc\r\n"
            + "STRICT-Transport-Security:  max-age=63072000; includeSubDomains \r\n"
            + "Strict-Transport-Security: max-age=0\r\n"
            + "Location: /web/database/selector\r\n"
            + "X-Powered-By: Example\r\n"
            + "broken line\r\n\r\n");
        assertEquals(303, h.status);
        assertEquals(Arrays.asList("server", "strict-transport-security", "location", "x-powered-by"),
            Arrays.asList(h.headers.keySet().toArray(new String[0])));
        assertEquals("max-age=63072000; includeSubDomains", h.headers.get("strict-transport-security"));
        assertEquals("nginx/1.0.0", h.headers.get("server"));
        assertFalse(h.headers.containsKey("set-cookie"));
    }

    @Test
    public void head_without_a_status_line_has_none() {
        assertEquals(-1, ServerProbeMath.parseHead("SSH-2.0-OpenSSH\r\n\r\n").status);
        assertEquals(-1, ServerProbeMath.parseHead("").status);
        assertEquals(-1, ServerProbeMath.parseHead("HTTP/1.1 abc\r\n").status);
    }

    @Test
    public void san_keeps_dns_names_and_addresses() {
        Collection<List<?>> sans = Arrays.asList(
            Arrays.asList(2, "odoo.example.org"),
            Arrays.asList(1, "rfc822-name"),
            Arrays.asList(7, "192.0.2.10"),
            Arrays.asList(2, "*.example.org"),
            Collections.singletonList(2),
            null);
        assertEquals(Arrays.asList("odoo.example.org", "192.0.2.10", "*.example.org"), ServerProbeMath.sanNames(sans));
        assertTrue(ServerProbeMath.sanNames(null).isEmpty());
    }

    @Test
    public void issuer_label_gives_cn_and_organisation() {
        assertEquals("Essai R1 (Autorité d'exemple)", ServerProbeMath.issuerLabel("CN=Essai R1,O=Autorité d'exemple,C=CA"));
        assertEquals("Exemple", ServerProbeMath.issuerLabel("CN=Exemple,O=Exemple"));
        assertEquals("Exemple, inc.", ServerProbeMath.issuerLabel("O=Exemple\\, inc.,C=CA"));
        assertEquals("C=CA", ServerProbeMath.issuerLabel("C=CA"));
        assertNull(ServerProbeMath.issuerLabel(null));
    }

    @Test
    public void rdn_value_reads_any_case_and_skips_empty_values() {
        assertEquals("a", SecurityMath.rdnValue("cn=,CN=a,O=b", "CN"));
        assertEquals("b", SecurityMath.rdnValue("CN=a,o=b", "O"));
        assertNull(SecurityMath.rdnValue("CN=a", "O"));
        assertNull(SecurityMath.rdnValue(null, "CN"));
    }

    // ── Source check ─────────────────────────────────────────────────────────

    private static String read(String path) throws IOException {
        return new String(Files.readAllBytes(Paths.get(path)), StandardCharsets.UTF_8);
    }

    @Test
    public void sha256_of_der_is_lowercase_hex() throws IOException {
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            ServerProbeMath.sha256Hex(new byte[]{0x61, 0x62, 0x63}));
        // Each certificate of the chain carries the digest of its DER encoding
        String probe = read("src/main/java/ca/erplibre/home/ServerProbe.java");
        assertTrue(probe.contains("put(o, \"sha256\", ServerProbeMath.sha256Hex(c.getEncoded()))"));
    }

    @Test
    public void probe_trusts_as_the_app_does_and_sends_nothing_on_a_refused_chain() throws IOException {
        String probe = read("src/main/java/ca/erplibre/home/ServerProbe.java");
        // The chain is judged by the app's trust, with the host name, and a refusal fails the handshake
        assertTrue(probe.contains("trust.checkServerTrusted(chain, authType, host);"));
        assertTrue(probe.contains("throw e;"));
        // No verifier that accepts every name, and the default one decides before any request
        assertFalse(probe.contains("verify(String hostname, SSLSession session) { return true"));
        assertTrue(probe.indexOf("getDefaultHostnameVerifier().verify(host, session)")
            < probe.indexOf("exchange(channel, host, port, https, deadline, timeout)"));
        // A chain the trust accepted, then a failed handshake, is not called untrusted
        assertTrue(probe.contains("keeping.refusal != null ? \"untrusted\" : \"handshake_failed\""));
        // Every address is tried, and each read is bounded by the probe's deadline
        assertTrue(probe.contains("for (InetAddress address : addresses)"));
        assertTrue(probe.contains("channel.setSoTimeout(step(deadline, timeout));"));
        // A raw socket: the WebView's cookie handler never adds a cookie
        assertFalse(probe.contains("HttpURLConnection conn"));
        String plugin = read("src/main/java/ca/erplibre/home/SecurityPlugin.java");
        assertTrue(plugin.contains("ServerProbe.probe(url, timeoutMs)"));
        assertTrue(plugin.contains("\"probe_failed\""));
        // One thread per probe: a slow server never queues the probe of another
        assertTrue(plugin.contains("Executors.newCachedThreadPool()"));
        assertFalse(plugin.contains("newSingleThreadExecutor"));
    }
}
