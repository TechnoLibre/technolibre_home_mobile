package ca.erplibre.home.map;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.concurrent.atomic.AtomicBoolean;

import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/**
 * The fetch and the atomic write of MapTiles: what a status leaves on
 * disk, the User-Agent sent, and that no temporary file stays behind.
 */
public class MapTilesPluginTest {

    @Rule
    public TemporaryFolder dir = new TemporaryFolder();

    private static String[] namesIn(File parent) {
        String[] names = parent.list();
        return names == null ? new String[0] : names;
    }

    @Test
    public void write_atomically_stores_the_body_under_new_directories() throws IOException {
        File target = new File(dir.getRoot(), "src/tiles/layer/14/4823/5911");
        byte[] body = "tile body".getBytes(StandardCharsets.UTF_8);

        MapTilesPlugin.writeAtomically(target, new ByteArrayInputStream(body), null);

        assertArrayEquals(body, Files.readAllBytes(target.toPath()));
        assertArrayEquals(new String[] {"5911"}, namesIn(target.getParentFile()));
    }

    @Test
    public void write_atomically_without_a_stream_leaves_an_empty_file() throws IOException {
        File target = new File(dir.getRoot(), "a/b/0");

        MapTilesPlugin.writeAtomically(target, null, null);

        assertTrue(target.isFile());
        assertEquals(0, target.length());
    }

    @Test
    public void a_cancelled_write_leaves_nothing() {
        File target = new File(dir.getRoot(), "a/b/0");
        try {
            MapTilesPlugin.writeAtomically(
                target, new ByteArrayInputStream(new byte[] {1, 2, 3}), new AtomicBoolean(true));
        } catch (IOException expected) {
            // The cancelled flag aborts the copy.
        }
        assertFalse(target.exists());
        assertArrayEquals(new String[0], namesIn(target.getParentFile()));
    }

    @Test
    public void fetch_writes_a_2xx_body_and_sends_the_user_agent() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(new MockResponse().setResponseCode(200).setBody("glyphs"));
            server.start();
            File target = new File(dir.getRoot(), "src/glyphs/Some Font/0-255.pbf");

            int status = MapTilesPlugin.fetch(
                server.url("/fonts/0-255.pbf").toString(), "ERPLibre-mobile/1.0", target, false, null);

            assertEquals(200, status);
            assertEquals("glyphs", new String(Files.readAllBytes(target.toPath()), StandardCharsets.UTF_8));
            RecordedRequest request = server.takeRequest();
            assertEquals("ERPLibre-mobile/1.0", request.getHeader("User-Agent"));
        }
    }

    @Test
    public void fetch_of_a_missing_tile_writes_an_empty_file() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(new MockResponse().setResponseCode(404));
            server.start();
            File target = new File(dir.getRoot(), "src/tiles/layer/3/1/2");

            int status = MapTilesPlugin.fetch(server.url("/3/1/2").toString(), "ua", target, true, null);

            assertEquals(404, status);
            assertTrue(target.isFile());
            assertEquals(0, target.length());
        }
    }

    @Test
    public void fetch_of_an_error_status_writes_nothing() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(new MockResponse().setResponseCode(503).setBody("busy"));
            server.start();
            File target = new File(dir.getRoot(), "src/tiles/layer/3/1/2");

            int status = MapTilesPlugin.fetch(server.url("/3/1/2").toString(), "ua", target, true, null);

            assertEquals(503, status);
            assertFalse(target.exists());
        }
    }
}
