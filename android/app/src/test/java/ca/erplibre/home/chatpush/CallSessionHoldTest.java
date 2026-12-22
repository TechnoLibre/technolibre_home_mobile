package ca.erplibre.home.chatpush;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

import ca.erplibre.home.call.CallLabels;
import ca.erplibre.home.call.CallSession;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicInteger;
import okhttp3.OkHttpClient;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/**
 * The session of the live call, kept in memory by native code, and the
 * native leave_call that uses it when the app is swiped away mid-call.
 */
public class CallSessionHoldTest {

    private static final String CONFIG = "https://odoo.example.com|user|base";
    private static final String LIVE_SID = "sid_live_exemple";
    private static final String STORED_SID = "sid_stored_exemple";

    private MockWebServer liveServer;
    private MockWebServer storedServer;
    private OdooActions actions;

    @Before
    public void setUp() throws Exception {
        liveServer = new MockWebServer();
        liveServer.start();
        storedServer = new MockWebServer();
        storedServer.start();
        actions = new OdooActions(new OkHttpClient());
    }

    @After
    public void tearDown() throws Exception {
        CallSession.drop(CallSession.currentId());
        liveServer.shutdown();
        storedServer.shutdown();
    }

    private static String res(String name) throws Exception {
        try (InputStream in = CallSessionHoldTest.class.getResourceAsStream("/chatpush/actions/" + name + ".json")) {
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private static void aliveThenLeft(MockWebServer s) throws Exception {
        s.enqueue(new MockResponse().setBody(res("session_info")));
        s.enqueue(new MockResponse().setBody("{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":null}"));
    }

    private NativeSession live() {
        return NativeSession.forCall(CONFIG, liveServer.url("/").toString(), "base", LIVE_SID);
    }

    private NativeSession stored() {
        return new NativeSession(CONFIG, storedServer.url("/").toString(), "base", STORED_SID, 1L);
    }

    @Test
    public void leaveCallPrefersTheLiveCallsSession() throws Exception {
        aliveThenLeft(liveServer);
        assertTrue(ChatPushRuntime.leaveCall(live(), stored(), actions, true, 7));
        assertEquals(2, liveServer.getRequestCount());
        assertEquals(0, storedServer.getRequestCount());
        assertEquals("/web/session/get_session_info", liveServer.takeRequest().getPath());
        RecordedRequest leave = liveServer.takeRequest();
        assertEquals("/mail/rtc/channel/leave_call", leave.getPath());
        assertEquals("session_id=" + LIVE_SID, leave.getHeader("Cookie"));
        JSONObject params = new JSONObject(leave.getBody().readUtf8()).getJSONObject("params");
        assertEquals(7, params.getInt("channel_id"));
    }

    @Test
    public void leaveCallFallsBackOnTheStoredSession() throws Exception {
        aliveThenLeft(storedServer);
        assertTrue(ChatPushRuntime.leaveCall(null, stored(), actions, true, 7));
        assertEquals(2, storedServer.getRequestCount());
    }

    @Test
    public void withNeitherSessionNothingIsPosted() {
        assertFalse(ChatPushRuntime.leaveCall(null, null, actions, true, 7));
        assertEquals(0, liveServer.getRequestCount());
        assertEquals(0, storedServer.getRequestCount());
    }

    @Test
    public void aDeadSessionPostsNoLeave() throws Exception {
        liveServer.enqueue(new MockResponse().setBody(res("dead_session_info")));
        assertFalse(ChatPushRuntime.leaveCall(live(), null, actions, true, 7));
        assertEquals(1, liveServer.getRequestCount());
    }

    @Test
    public void anUnreachableServerIsAFailureNotAThrow() throws Exception {
        liveServer.shutdown();
        assertFalse(ChatPushRuntime.leaveCall(live(), null, actions, true, 7));
    }

    @Test
    public void doneRunsWithNeitherSession() {
        AtomicInteger done = new AtomicInteger();
        assertFalse(ChatPushRuntime.leaveCallThen(
            () -> ChatPushRuntime.leaveCall(null, null, actions, true, 7), done::incrementAndGet));
        assertEquals(1, done.get());
    }

    @Test
    public void doneRunsWhenTheServerFails() throws Exception {
        liveServer.enqueue(new MockResponse().setResponseCode(500));
        AtomicInteger done = new AtomicInteger();
        assertFalse(ChatPushRuntime.leaveCallThen(
            () -> ChatPushRuntime.leaveCall(live(), null, actions, true, 7), done::incrementAndGet));
        assertEquals(1, done.get());
    }

    @Test
    public void doneRunsWhenTheServerIsUnreachable() throws Exception {
        liveServer.shutdown();
        AtomicInteger done = new AtomicInteger();
        assertFalse(ChatPushRuntime.leaveCallThen(
            () -> ChatPushRuntime.leaveCall(live(), null, actions, true, 7), done::incrementAndGet));
        assertEquals(1, done.get());
    }

    @Test
    public void doneRunsAndNothingIsThrownWhenLeaveThrows() {
        AtomicInteger done = new AtomicInteger();
        assertFalse(ChatPushRuntime.leaveCallThen(() -> {
            throw new IllegalStateException("no store");
        }, done::incrementAndGet));
        assertEquals(1, done.get());
    }

    @Test
    public void doneRunsAfterALeaveSent() throws Exception {
        aliveThenLeft(liveServer);
        AtomicInteger done = new AtomicInteger();
        assertTrue(ChatPushRuntime.leaveCallThen(
            () -> ChatPushRuntime.leaveCall(live(), null, actions, true, 7), done::incrementAndGet));
        assertEquals(1, done.get());
    }

    @Test
    public void theHeldSessionIsTheLiveCallsUntilItsEnd() {
        String id = CONFIG + "/7";
        CallSession.hold(id, "Bruno", CallLabels.from(null), false, false,
            "https://odoo.example.com", "base", LIVE_SID);
        CallSession c = CallSession.current();
        assertEquals(id, c.callId);
        assertEquals(CONFIG, c.configId);
        assertEquals(7L, c.channelId);
        NativeSession s = CallSession.live();
        assertEquals(LIVE_SID, s.sessionId);
        assertEquals(CONFIG, s.configId);
        assertFalse("never shows the session id", s.toString().contains(LIVE_SID));
        assertFalse(c.toString().contains(LIVE_SID));
        CallSession.drop(CONFIG + "/8");
        assertSame("another call's end keeps it", c, CallSession.current());
        CallSession.drop(id);
        assertNull(CallSession.current());
        assertNull(CallSession.live());
    }

    @Test
    public void aCallWithoutASessionHoldsNone() {
        CallSession.hold(CONFIG + "/7", "Bruno", CallLabels.from(null), true, true, null, null, null);
        assertNull(CallSession.live());
        assertTrue(CallSession.current().incoming);
        assertTrue(CallSession.current().silent);
    }

    @Test
    public void callIdsSplitOnTheirLastSlash() {
        assertEquals(CONFIG, CallSession.configOf(CONFIG + "/42"));
        assertEquals(42L, CallSession.channelOf(CONFIG + "/42"));
        assertEquals(-1L, CallSession.channelOf("no-slash"));
        assertEquals(-1L, CallSession.channelOf(CONFIG + "/x"));
        assertNull(CallSession.configOf(null));
    }
}
