package ca.erplibre.home;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import okhttp3.WebSocket;

/** The close of every socket of ChatSocketPlugin, free of Capacitor for JUnit. */
final class ChatSockets {

    private ChatSockets() {}

    /**
     * Takes every socket out of sockets under lock, then cancels each
     * outside it: a callback of one of them, which checks the map under the
     * same lock, finds its id gone and emits nothing. cancel() releases the
     * connection at once, without the close handshake, so no socket outlives
     * its plugin pinging with the session cookie. Returns how many there were.
     */
    static int cancelAll(Map<String, WebSocket> sockets, Object lock) {
        List<WebSocket> open;
        synchronized (lock) {
            open = new ArrayList<>(sockets.values());
            sockets.clear();
        }
        for (WebSocket ws : open) ws.cancel();
        return open.size();
    }
}
