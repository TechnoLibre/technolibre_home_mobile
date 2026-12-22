package ca.erplibre.home.call;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import com.getcapacitor.JSObject;

import org.json.JSONArray;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

public class CallLegacyBackendTest {

    private static final String CALL = "a/7";
    private static final int NORMAL = 0;
    private static final int IN_COMMUNICATION = 3;

    /** Records each platform request as one line, and plays AudioManager's mode and speakerphone flag. */
    private static final class FakePlatform implements CallLegacyBackend.Platform {
        final List<String> log = new ArrayList<>();
        final List<JSObject> events = new ArrayList<>();
        int mode = NORMAL;
        boolean speakerphone;

        @Override public int audioMode() { return mode; }
        @Override public void setAudioMode(int m) { mode = m; log.add("mode " + m); }
        @Override public boolean speakerphoneOn() { return speakerphone; }
        @Override public void setSpeakerphoneOn(boolean on) { speakerphone = on; log.add("speaker " + on); }
        @Override public void requestAudioFocus() { log.add("focus"); }
        @Override public void abandonAudioFocus() { log.add("abandon"); }
        @Override public void proximity(boolean held) { log.add("proximity " + held); }
        @Override public void invitation(CallSession s, boolean silent) {
            log.add("invitation " + s.callId + (silent ? " silent" : " ring"));
        }
        @Override public void cancelInvitation() { log.add("cancel invitation"); }
        @Override public void missed(CallSession s) { log.add("missed " + s.callId); }
        @Override public void serve(String callId, boolean micLive) { log.add("serve " + callId + " " + micLive); }
        @Override public void setMuted(boolean muted) { log.add("muted " + muted); }
        @Override public void stopService() { log.add("stop service"); }
        @Override public void emit(JSObject ev) { events.add(ev); }

        int count(String line) {
            return Collections.frequency(log, line);
        }
    }

    private FakePlatform platform;
    private CallLegacyBackend backend;

    @Before
    public void setUp() {
        platform = new FakePlatform();
        backend = new CallLegacyBackend(platform);
    }

    @After
    public void tearDown() {
        CallSession.drop(CallSession.currentId());
        CallRegistry.get().end(CallRegistry.get().current());
    }

    /** Claims the line and holds the call as CallPlugin does before it calls the backend. */
    private static void hold(String callId, boolean incoming, boolean silent) {
        assertTrue(CallRegistry.get().begin(callId));
        CallSession.hold(callId, "Ana", CallLabels.from(null), incoming, silent, null, null, null);
    }

    @Test
    public void forSdkPicksLegacyBelow26() {
        assertEquals("CallLegacyBackend", CallBackend.forSdk(24, null).getClass().getSimpleName());
        assertEquals("CallLegacyBackend", CallBackend.forSdk(25, null).getClass().getSimpleName());
        assertEquals("CallTelecomBackend", CallBackend.forSdk(26, null).getClass().getSimpleName());
        assertEquals("CallTelecomBackend", CallBackend.forSdk(36, null).getClass().getSimpleName());
    }

    @Test
    public void anOutgoingCallStartsTheServiceAndLeavesTheAudioAlone() {
        hold(CALL, false, false);
        assertTrue(backend.startOutgoing(CALL));
        backend.setState(CALL, "dialing", true);
        assertEquals(List.of("serve a/7 false", "serve a/7 true"), platform.log);
    }

    @Test
    public void activeTakesTheCommunicationModeAndTheFocusOnce() {
        hold(CALL, false, false);
        backend.startOutgoing(CALL);
        backend.setState(CALL, "active", true);
        backend.setState(CALL, "active", true);
        assertEquals(IN_COMMUNICATION, platform.mode);
        assertEquals(1, platform.count("mode 3"));
        assertEquals(1, platform.count("focus"));
        assertFalse(platform.speakerphone);
        assertTrue(platform.log.contains("proximity true"));
    }

    @Test
    public void endRestoresTheModeTurnsTheSpeakerOffAndAbandonsTheFocus() {
        hold(CALL, false, false);
        backend.startOutgoing(CALL);
        backend.setState(CALL, "active", true);
        backend.requestEndpoint(CALL, "speaker");
        platform.log.clear();
        backend.end(CALL, "local");
        assertEquals(NORMAL, platform.mode);
        assertFalse(platform.speakerphone);
        assertTrue(platform.log.contains("abandon"));
        assertTrue(platform.log.contains("proximity false"));
        assertTrue(platform.log.contains("stop service"));
        assertNull(CallSession.current());
        assertNull(CallRegistry.get().current());
    }

    @Test
    public void aCommunicationModeSetBeforeTheCallEndsNormal() {
        platform.mode = IN_COMMUNICATION;
        hold(CALL, false, false);
        backend.startOutgoing(CALL);
        backend.setState(CALL, "active", false);
        backend.end(CALL, "local");
        assertEquals(NORMAL, platform.mode);
    }

    @Test
    public void anotherModeBeforeTheCallComesBack() {
        platform.mode = 1;
        hold(CALL, false, false);
        backend.startOutgoing(CALL);
        backend.setState(CALL, "active", false);
        backend.end(CALL, "local");
        assertEquals(1, platform.mode);
    }

    @Test
    public void aCallThatNeverWentActiveLeavesTheAudioAlone() {
        hold(CALL, false, false);
        backend.startOutgoing(CALL);
        backend.end(CALL, "local");
        assertEquals(0, platform.count("abandon"));
        assertEquals(0, platform.count("mode 0"));
        assertTrue(platform.log.contains("stop service"));
    }

    @Test
    public void onlyTheEarpieceAndTheSpeakerAreRoutes() {
        hold(CALL, false, false);
        backend.startOutgoing(CALL);
        assertTrue(backend.requestEndpoint(CALL, "speaker"));
        assertEquals("a route asked before active waits for it", 0, platform.count("speaker true"));
        backend.setState(CALL, "active", true);
        assertTrue(platform.speakerphone);
        assertTrue(platform.log.contains("proximity false"));
        assertTrue(backend.requestEndpoint(CALL, "earpiece"));
        assertFalse(platform.speakerphone);
        assertEquals("proximity true", platform.log.get(platform.log.size() - 1));
        assertFalse(backend.requestEndpoint(CALL, "bt:0"));
        assertFalse(backend.requestEndpoint(CALL, "wired"));
        assertFalse(backend.requestEndpoint(CALL, null));
    }

    @Test
    public void theRoutesGoToThePage() throws Exception {
        hold(CALL, false, false);
        backend.startOutgoing(CALL);
        backend.setState(CALL, "active", true);
        backend.requestEndpoint(CALL, "speaker");
        JSObject list = null;
        JSObject current = null;
        for (JSObject ev : platform.events) {
            assertEquals(CALL, ev.getString("callId"));
            if ("endpoints".equals(ev.getString("type"))) list = ev;
            if ("endpoint".equals(ev.getString("type"))) current = ev;
        }
        JSONArray routes = list.getJSONArray("endpoints");
        assertEquals(2, routes.length());
        assertEquals("earpiece", routes.getJSONObject(0).getString("id"));
        assertEquals("speaker", routes.getJSONObject(1).getString("id"));
        assertEquals("speaker", current.getString("endpoint"));
    }

    @Test
    public void heldTouchesNoAudio() {
        hold(CALL, false, false);
        backend.startOutgoing(CALL);
        backend.setState(CALL, "active", true);
        platform.log.clear();
        backend.setState(CALL, "held", true);
        assertEquals(IN_COMMUNICATION, platform.mode);
        assertEquals(0, platform.count("abandon"));
        assertTrue(platform.log.contains("serve a/7 true"));
    }

    @Test
    public void anInvitationRingsOrShowsSilently() {
        hold(CALL, true, false);
        assertTrue(backend.reportIncoming(CALL, false));
        assertEquals(List.of("invitation a/7 ring"), platform.log);
        backend.end(CALL, "declined");
        platform.log.clear();
        hold(CALL, true, true);
        assertTrue(backend.reportIncoming(CALL, true));
        assertEquals(List.of("invitation a/7 silent"), platform.log);
    }

    @Test
    public void theAnswerRemovesTheInvitationAndStartsTheService() {
        hold(CALL, true, false);
        backend.reportIncoming(CALL, false);
        platform.log.clear();
        backend.setState(CALL, "connecting", false);
        assertEquals("cancel invitation", platform.log.get(0));
        assertTrue(platform.log.contains("serve a/7 false"));
        assertEquals(0, platform.count("focus"));
    }

    @Test
    public void aMissedInvitationPostsTheMissedCall() {
        hold(CALL, true, false);
        backend.reportIncoming(CALL, false);
        backend.end(CALL, "missed");
        assertTrue(platform.log.contains("cancel invitation"));
        assertTrue(platform.log.contains("missed a/7"));
    }

    @Test
    public void anInvitationWithoutItsCallIsRefused() {
        assertFalse(backend.reportIncoming(CALL, false));
        assertTrue(platform.log.isEmpty());
    }

    @Test
    public void anotherCallIdChangesNothing() {
        hold(CALL, false, false);
        backend.startOutgoing(CALL);
        platform.log.clear();
        backend.setState("b/9", "active", true);
        backend.setMuted("b/9", true);
        assertFalse(backend.requestEndpoint("b/9", "speaker"));
        backend.end("b/9", "local");
        assertTrue(platform.log.isEmpty());
        assertEquals(CALL, CallSession.currentId());
        assertEquals(CALL, CallRegistry.get().current());
    }

    @Test
    public void muteShowsInTheOngoingNotification() {
        hold(CALL, false, false);
        backend.startOutgoing(CALL);
        backend.setMuted(CALL, true);
        assertTrue(platform.log.contains("muted true"));
    }
}
