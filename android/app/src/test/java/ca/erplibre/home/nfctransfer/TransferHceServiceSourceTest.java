package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

import org.junit.Test;

/**
 * Source check of TransferHceService, which needs the NFC service to run.
 * processCommandApdu runs on the main thread, shared with the WebView: it
 * only hands the APDU to the service's single apdu thread and returns null,
 * and that thread routes it and sends the response. The field's loss goes
 * through the same thread, after the last APDU, and the thread ends with
 * the service.
 */
public class TransferHceServiceSourceTest {

    /** Gradle runs unit tests from the module directory. */
    private static final Path SERVICE =
        Paths.get("src/nfctransfer/java/ca/erplibre/home/nfctransfer/TransferHceService.java");

    private static String source() throws IOException {
        assertTrue(SERVICE.toAbsolutePath().toString(), Files.isRegularFile(SERVICE));
        return new String(Files.readAllBytes(SERVICE), StandardCharsets.UTF_8);
    }

    /** The body, braces included, of the first method whose header contains {@code header}. */
    private static String body(String src, String header) {
        int at = src.indexOf(header);
        assertTrue(header, at >= 0);
        int open = src.indexOf('{', at);
        int depth = 0;
        for (int i = open; i < src.length(); i++) {
            char c = src.charAt(i);
            if (c == '{') depth++;
            if (c == '}' && --depth == 0) return src.substring(open, i + 1);
        }
        throw new AssertionError("unbalanced " + header);
    }

    private static int count(String src, String needle) {
        int n = 0;
        for (int at = src.indexOf(needle); at >= 0; at = src.indexOf(needle, at + 1)) n++;
        return n;
    }

    @Test
    public void answers_off_the_main_thread() throws Exception {
        String src = source();
        assertTrue(src.contains("extends HostApduService"));
        assertTrue(src.contains("Executors.newSingleThreadExecutor("));
        String process = body(src, "public byte[] processCommandApdu(");
        assertTrue(process, process.contains("apdu.execute("));
        assertTrue(process, process.contains("return null;"));
        assertFalse(process, process.contains("ApduRouter.handle"));
        assertFalse(process, process.contains("sendResponseApdu"));
        assertEquals("one route, one send", 1, count(src, "ApduRouter.handle("));
        assertEquals(1, count(src, "sendResponseApdu("));
        String answer = body(src, "private void answer(");
        assertTrue(answer, answer.contains("ApduRouter.handle(") && answer.contains("OutgoingSlot.get()"));
        assertTrue(answer, answer.contains("sendResponseApdu("));
    }

    @Test
    public void a_failed_route_still_answers() throws Exception {
        String answer = body(source(), "private void answer(");
        assertTrue(answer, answer.contains("catch (RuntimeException"));
        assertTrue(answer, answer.contains("TransferProtocol.SW_UNKNOWN"));
    }

    @Test
    public void link_lost_after_the_last_apdu() throws Exception {
        String deactivated = body(source(), "public void onDeactivated(");
        assertTrue(deactivated, deactivated.contains("apdu.execute("));
        int slot = deactivated.indexOf("OutgoingSlot.get()");
        assertTrue("the slot is read on the apdu thread", slot > deactivated.indexOf("apdu.execute("));
        assertTrue(deactivated, deactivated.contains(".linkLost()"));
    }

    @Test
    public void thread_ends_with_the_service() throws Exception {
        String destroy = body(source(), "public void onDestroy(");
        assertTrue(destroy, destroy.contains("apdu.shutdown"));
        assertTrue(destroy, destroy.contains("super.onDestroy()"));
    }
}
