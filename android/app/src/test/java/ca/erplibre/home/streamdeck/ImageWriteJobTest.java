package ca.erplibre.home.streamdeck;

import static org.junit.Assert.*;
import org.junit.Test;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

import ca.erplibre.home.streamdeck.encoder.ImageEncoder;
import ca.erplibre.home.streamdeck.transport.DeckTransport;

/**
 * How a key image write settles: its call, or writeFailed for a
 * fire-and-forget write. A failed transfer is also rethrown for the
 * writer to count (see WriterStep).
 */
public class ImageWriteJobTest {

    /** Records what the job settles; resolve and reject never reach a bridge. */
    static final class FakeCall extends PluginCall {
        final List<String> rejections = new ArrayList<>();
        final List<JSObject> resolutions = new ArrayList<>();
        FakeCall() { super(null, "StreamDeck", "cb", "setKeyImage", new JSObject()); }
        @Override public void reject(String msg) { rejections.add(msg); }
        @Override public void resolve(JSObject data) { resolutions.add(data); }
    }

    /** A deck whose encoder and transfer fail on demand. */
    static final class FakeTarget implements KeyWriteTarget {
        String encodeFailure;
        String transferFailure;
        boolean encoded;
        final List<List<byte[]>> written = new ArrayList<>();
        final List<Integer> succeeded = new ArrayList<>();
        final List<String> reported = new ArrayList<>();

        @Override public DeckSpec spec() { return DeckRegistry.lookup(0x0080); }
        @Override public ImageEncoder encoder() {
            return new ImageEncoder() {
                @Override public String inputFormat() { return "jpeg"; }
                @Override public byte[] encode(byte[] in, int w, int h) throws ImageEncodeException {
                    encoded = true;
                    if (encodeFailure != null) throw new ImageEncodeException(encodeFailure);
                    return in;
                }
                @Override public byte[] blank(int w, int h) { return new byte[0]; }
            };
        }
        @Override public DeckTransport transport() {
            return new DeckTransport() {
                @Override public List<byte[]> paginateKeyImage(int key, byte[] img) {
                    return Collections.singletonList(img);
                }
                @Override public int pageSize() { return 1024; }
            };
        }
        @Override public void writePages(List<byte[]> pages) throws DeckSession.DeckIoException {
            if (transferFailure != null) throw new DeckSession.DeckIoException(transferFailure);
            written.add(pages);
        }
        @Override public void writeSucceeded(int key) { succeeded.add(key); }
        @Override public void reportWriteFailure(int key, String reason) {
            reported.add(key + ":" + reason);
        }
    }

    private final FakeTarget deck = new FakeTarget();
    private final FakeCall call = new FakeCall();

    @Test
    public void a_written_image_resolves_not_dropped() throws Exception {
        new ImageWriteJob(deck, 3, new byte[] {1, 2}, call).runTransport();
        assertEquals(1, deck.written.size());
        assertTrue(call.rejections.isEmpty());
        assertEquals(1, call.resolutions.size());
        assertFalse(call.resolutions.get(0).getBoolean("dropped"));
    }

    @Test
    public void an_encoder_failure_rejects_with_its_reason_and_is_not_rethrown() throws Exception {
        deck.encodeFailure = "format_mismatch:jpeg_model_requires_jpeg";
        new ImageWriteJob(deck, 3, new byte[] {1}, call).runTransport();
        assertEquals(Collections.singletonList("format_mismatch:jpeg_model_requires_jpeg"),
            call.rejections);
        assertTrue(deck.written.isEmpty());
    }

    @Test
    public void a_failed_transfer_rejects_with_its_reason_and_is_rethrown() {
        deck.transferFailure = "bulk_write_short:0/1024";
        try {
            new ImageWriteJob(deck, 3, new byte[] {1}, call).runTransport();
            fail("expected the DeckIoException for the writer");
        } catch (DeckSession.DeckIoException e) {
            assertEquals("bulk_write_short:0/1024", e.getMessage());
        }
        assertEquals(Collections.singletonList("bulk_write_short:0/1024"), call.rejections);
    }

    @Test
    public void a_fire_and_forget_failure_reports_through_write_failed() throws Exception {
        deck.encodeFailure = "image_decode_failed";
        new ImageWriteJob(deck, 7, new byte[] {1}, null).runTransport();
        assertEquals(Collections.singletonList("7:image_decode_failed"), deck.reported);
    }

    @Test
    public void a_fire_and_forget_transfer_failure_reports_and_is_rethrown() {
        deck.transferFailure = "session_closed";
        try {
            new ImageWriteJob(deck, 7, new byte[] {1}, null).runTransport();
            fail("expected the DeckIoException for the writer");
        } catch (DeckSession.DeckIoException e) {
            assertEquals("session_closed", e.getMessage());
        }
        assertEquals(Collections.singletonList("7:session_closed"), deck.reported);
    }

    @Test
    public void a_fire_and_forget_success_rearms_the_failure_report() throws Exception {
        new ImageWriteJob(deck, 7, new byte[] {1}, null).runTransport();
        assertEquals(Collections.singletonList(7), deck.succeeded);
        assertTrue(deck.reported.isEmpty());
    }

    @Test
    public void a_pre_encoded_image_skips_the_encoder() throws Exception {
        deck.encodeFailure = "never";
        ImageWriteJob.preEncoded(deck, 0, new byte[] {1}, call).runTransport();
        assertFalse(deck.encoded);
        assertEquals(1, deck.written.size());
        assertTrue(call.rejections.isEmpty());
    }

    @Test
    public void a_dropped_job_resolves_dropped_and_a_fire_and_forget_one_nothing() throws Exception {
        new ImageWriteJob(deck, 0, new byte[] {1}, call).resolveDropped();
        assertTrue(call.resolutions.get(0).getBoolean("dropped"));
        new ImageWriteJob(deck, 0, new byte[] {1}, null).resolveDropped();
    }
}
