package ca.erplibre.home;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import okhttp3.OkHttpClient;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import okio.Buffer;

/**
 * The range fetch of the leaked password check against a local server
 * (the src/hibp class: tests build without -PnoHibp), and a source check
 * of the stub a -PnoHibp build compiles instead.
 */
public class HibpRangesTest {

    private MockWebServer server;

    @Before
    public void setUp() throws IOException {
        server = new MockWebServer();
        server.start();
    }

    @After
    public void tearDown() throws IOException {
        server.shutdown();
    }

    private String base() {
        return server.url("/range/").toString();
    }

    /** The failure code of a fetch from {@code url}; fails the test when the fetch succeeds. */
    private static String failure(String url, String prefix) {
        try {
            HibpRanges.fetch(new OkHttpClient(), url, prefix);
        } catch (HibpMath.Failure f) {
            return f.code;
        }
        fail("no failure");
        return null;
    }

    @Test
    public void sends_the_prefix_with_padding() throws Exception {
        String body = "1E4C9B93F3F0682250B6CF8331B7EE68FD8:3861493\r\nABCDEF0123456789ABCDEF0123456789ABC:0";
        server.enqueue(new MockResponse().setBody(body));
        assertEquals(body, HibpRanges.fetch(new OkHttpClient(), base(), "5BAA6"));
        RecordedRequest req = server.takeRequest(1, TimeUnit.SECONDS);
        assertEquals("GET", req.getMethod());
        assertEquals("/range/5BAA6", req.getPath());
        assertEquals("true", req.getHeader("Add-Padding"));
        assertEquals("ERPLibre-mobile", req.getHeader("User-Agent"));
        assertNull(req.getHeader("Cookie"));
    }

    @Test
    public void rate_limited_and_errors() throws Exception {
        server.enqueue(new MockResponse().setResponseCode(429));
        assertEquals("rate_limited", failure(base(), "5BAA6"));
        server.enqueue(new MockResponse().setResponseCode(500));
        assertEquals("failed", failure(base(), "5BAA6"));

        int before = server.getRequestCount();
        server.enqueue(new MockResponse().setResponseCode(301).setHeader("Location", server.url("/elsewhere")));
        assertEquals("failed", failure(base(), "5BAA6"));
        assertEquals(before + 1, server.getRequestCount());

        Buffer big = new Buffer().write(new byte[2 << 20]);
        server.enqueue(new MockResponse().setBody(big));
        assertEquals("failed", failure(base(), "5BAA6"));

        String url = base();
        server.shutdown();
        assertEquals("unreachable", failure(url, "5BAA6"));
    }

    @Test
    public void removed_stub_contacts_nothing() throws IOException {
        String stub = new String(Files.readAllBytes(Paths.get("src/nohibp/java/ca/erplibre/home/HibpRanges.java")),
            StandardCharsets.UTF_8);
        Matcher m = Pattern.compile("static String fetch\\([^)]*\\)\\s*throws HibpMath\\.Failure\\s*\\{(.*?)\\}",
            Pattern.DOTALL).matcher(stub);
        List<String> bodies = new ArrayList<>();
        while (m.find()) bodies.add(m.group(1).trim());
        assertTrue("the stub declares fetch", !bodies.isEmpty());
        for (String body : bodies) assertEquals("throw new HibpMath.Failure(\"removed\");", body);
    }
}
