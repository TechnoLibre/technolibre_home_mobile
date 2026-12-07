package ca.erplibre.home;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import okhttp3.Request;
import okhttp3.WebSocket;
import okio.ByteString;

import org.junit.Test;

public class ChatSocketsTest {

    /** A socket that records whether it was cancelled, and whether its id was still mapped then. */
    static final class FakeSocket implements WebSocket {
        final String id;
        final Map<String, WebSocket> sockets;
        boolean cancelled;
        boolean mappedWhenCancelled;

        FakeSocket(String id, Map<String, WebSocket> sockets) {
            this.id = id;
            this.sockets = sockets;
        }

        @Override public Request request() { return new Request.Builder().url("https://example.invalid/").build(); }
        @Override public long queueSize() { return 0; }
        @Override public boolean send(String text) { return true; }
        @Override public boolean send(ByteString bytes) { return true; }
        @Override public boolean close(int code, String reason) { return true; }

        @Override
        public void cancel() {
            cancelled = true;
            mappedWhenCancelled = sockets.get(id) == this;
        }
    }

    @Test
    public void everyOpenSocketIsCancelledAndForgotten() {
        Map<String, WebSocket> sockets = new ConcurrentHashMap<>();
        List<FakeSocket> made = new ArrayList<>();
        for (String id : new String[] {"cfg1", "cfg2", "cfg3"}) {
            FakeSocket s = new FakeSocket(id, sockets);
            made.add(s);
            sockets.put(id, s);
        }
        assertEquals(3, ChatSockets.cancelAll(sockets, new Object()));
        assertTrue(sockets.isEmpty());
        for (FakeSocket s : made) {
            assertTrue(s.id, s.cancelled);
            // unmapped first: its callbacks, checking the map, emit nothing more
            assertTrue(s.id, !s.mappedWhenCancelled);
        }
    }

    @Test
    public void noSocketCancelsNothing() {
        assertEquals(0, ChatSockets.cancelAll(new ConcurrentHashMap<String, WebSocket>(), new Object()));
    }
}
