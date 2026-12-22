package ca.erplibre.home.call;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import com.getcapacitor.JSObject;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

public class CallTelecomBackendTest {

    private static final String CALL = "a/7";

    /** Records each platform request as one line; main looper posts run at once. */
    private static final class FakePlatform implements CallTelecomBackend.Platform {
        final List<String> log = new ArrayList<>();
        final List<JSObject> events = new ArrayList<>();
        boolean permitted = true;
        boolean refuseAdd;
        /** The call whose connection exists; null for none. */
        String connection;

        @Override public boolean placeCall(String token) { log.add("place " + token); return permitted; }
        @Override public boolean incomingPermitted() { return permitted; }
        @Override public void addIncoming(String token) {
            if (refuseAdd) throw new SecurityException("refused");
            log.add("add " + token);
        }
        @Override public void silent(CallSession s) { log.add("silent " + s.callId); }
        @Override public void cancelInvitation() { log.add("cancel invitation"); }
        @Override public void missed(CallSession s) { log.add("missed " + s.callId); }
        @Override public void serve(String callId, boolean micLive) { log.add("serve " + callId + " " + micLive); }
        @Override public void setMuted(boolean muted) { log.add("muted " + muted); }
        @Override public void stopService() { log.add("stop service"); }
        @Override public void post(Runnable r) { r.run(); }
        @Override public void answerWhenCreated(String callId) { log.add("answer when created " + callId); }
        @Override public void dropAnswer(String callId) { log.add("drop answer " + callId); }
        @Override public boolean activate(String callId) {
            if (!callId.equals(connection)) return false;
            log.add("activate " + callId);
            return true;
        }
        @Override public void hold(String callId) { log.add("hold " + callId); }
        @Override public void endConnection(String callId, String cause) { log.add("end " + callId + " " + cause); }
        @Override public boolean requestEndpoint(String callId, String endpointId) {
            return callId.equals(connection) && "speaker".equals(endpointId);
        }
        @Override public void emit(JSObject ev) { events.add(ev); }
        @Override public void warn(String message) { log.add("warn"); }

        int count(String line) {
            return Collections.frequency(log, line);
        }
    }

    private FakePlatform platform;
    private CallTelecomBackend backend;

    @Before
    public void setUp() {
        platform = new FakePlatform();
        backend = new CallTelecomBackend(platform);
    }

    @After
    public void tearDown() {
        CallSession.drop(CallSession.currentId());
        CallRegistry.get().end(CallRegistry.get().current());
    }

    /** Claims the line and holds the call as CallPlugin does before it calls the backend. */
    private static CallSession hold(String callId, boolean incoming, boolean silent) {
        assertTrue(CallRegistry.get().begin(callId));
        CallSession.hold(callId, "Ana", CallLabels.from(null), incoming, silent, null, null, null);
        return CallSession.current();
    }

    @Test
    public void anOutgoingCallIsPlacedAtItsTokenAndServed() {
        CallSession s = hold(CALL, false, false);
        assertTrue(backend.startOutgoing(CALL));
        assertEquals(List.of("place " + s.token, "serve " + CALL + " false"), platform.log);
    }

    @Test
    public void aCallTelecomDoesNotPermitIsRefusedUnserved() {
        hold(CALL, false, false);
        platform.permitted = false;
        assertFalse(backend.startOutgoing(CALL));
        assertEquals(0, platform.count("serve " + CALL + " false"));
    }

    @Test
    public void onlyTheHeldCallIsPlacedOrRung() {
        hold(CALL, false, false);
        assertFalse(backend.startOutgoing("a/8"));
        assertFalse(backend.reportIncoming("a/8", false));
        assertTrue(platform.log.isEmpty());
    }

    @Test
    public void aRingingInvitationIsAddedToTelecom() {
        CallSession s = hold(CALL, true, false);
        assertTrue(backend.reportIncoming(CALL, false));
        assertEquals(List.of("add " + s.token), platform.log);
    }

    @Test
    public void anInvitationTelecomDoesNotPermitIsRefused() {
        hold(CALL, true, false);
        platform.permitted = false;
        assertFalse(backend.reportIncoming(CALL, false));
        assertTrue(platform.log.isEmpty());
    }

    @Test
    public void aRefusedRingingInvitationIsRefused() {
        hold(CALL, true, false);
        platform.refuseAdd = true;
        assertFalse(backend.reportIncoming(CALL, false));
        assertEquals(List.of("warn"), platform.log);
    }

    @Test
    public void aSilentInvitationOnlyShowsItsNotification() {
        hold(CALL, true, true);
        assertTrue(backend.reportIncoming(CALL, true));
        assertEquals(List.of("silent " + CALL), platform.log);
    }

    @Test
    public void theAnswerOfASilentInvitationAddsTheTelecomCallOnce() {
        CallSession s = hold(CALL, true, true);
        backend.reportIncoming(CALL, true);
        backend.setState(CALL, "connecting", true);
        backend.setState(CALL, "active", true);
        assertEquals(1, platform.count("add " + s.token));
        assertEquals(2, platform.count("answer when created " + CALL));
        assertTrue(platform.events.isEmpty());
    }

    @Test
    public void theAnswerOfARingingInvitationWaitsForItsConnection() {
        CallSession s = hold(CALL, true, false);
        backend.reportIncoming(CALL, false);
        backend.setState(CALL, "connecting", true);
        assertEquals(1, platform.count("add " + s.token));
        assertEquals(1, platform.count("answer when created " + CALL));
        assertEquals(1, platform.count("cancel invitation"));
    }

    @Test
    public void anExistingConnectionIsActivatedOrHeld() {
        hold(CALL, false, false);
        platform.connection = CALL;
        backend.setState(CALL, "active", true);
        backend.setState(CALL, "held", true);
        assertEquals(1, platform.count("activate " + CALL));
        assertEquals(1, platform.count("hold " + CALL));
        assertEquals(0, platform.count("answer when created " + CALL));
        assertEquals(2, platform.count("serve " + CALL + " true"));
    }

    @Test
    public void anOutgoingCallWithoutItsConnectionWaitsForNoAnswer() {
        hold(CALL, false, false);
        backend.setState(CALL, "active", false);
        assertEquals(0, platform.count("answer when created " + CALL));
    }

    @Test
    public void aRefusedSilentAnswerEndsTheCallAsBusy() {
        hold(CALL, true, true);
        platform.refuseAdd = true;
        backend.setState(CALL, "connecting", true);
        assertEquals(1, platform.events.size());
        JSObject ev = platform.events.get(0);
        assertEquals(CALL, ev.getString("callId"));
        assertEquals("hangup", ev.getString("type"));
        assertEquals("busy", ev.getString("cause"));
    }

    @Test
    public void endEndsTheConnectionDropsTheWaitingAnswerAndForgetsTheCall() {
        hold(CALL, true, true);
        backend.setState(CALL, "connecting", true);
        platform.log.clear();
        backend.end(CALL, "local");
        assertEquals(List.of("end " + CALL + " local", "drop answer " + CALL, "cancel invitation", "stop service"),
            platform.log);
        assertNull(CallRegistry.get().current());
        assertNull(CallSession.current());
    }

    @Test
    public void aMissedCallLeavesItsNotification() {
        hold(CALL, true, false);
        backend.end(CALL, "missed");
        assertEquals(1, platform.count("missed " + CALL));
    }

    @Test
    public void theSameSilentCallAnsweredAgainAfterItsEndIsAddedAgain() {
        CallSession first = hold(CALL, true, true);
        backend.setState(CALL, "connecting", true);
        backend.end(CALL, "rejected");
        CallSession second = hold(CALL, true, true);
        backend.setState(CALL, "connecting", true);
        assertEquals(1, platform.count("add " + first.token));
        assertEquals(1, platform.count("add " + second.token));
    }

    @Test
    public void endOfAnotherCallOnlyFreesItsSlot() {
        hold(CALL, false, false);
        backend.end("a/8", "local");
        assertTrue(platform.log.isEmpty());
        assertEquals(CALL, CallRegistry.get().current());
        assertEquals(CALL, CallSession.currentId());
    }

    @Test
    public void statesAndMuteOfAnotherCallChangeNothing() {
        hold(CALL, false, false);
        backend.setState("a/8", "active", true);
        backend.setMuted("a/8", true);
        assertTrue(platform.log.isEmpty());
        backend.setMuted(CALL, true);
        assertEquals(List.of("muted true"), platform.log);
    }

    @Test
    public void aRouteNeedsTheCallsConnection() {
        hold(CALL, false, false);
        assertFalse(backend.requestEndpoint(CALL, "speaker"));
        platform.connection = CALL;
        assertTrue(backend.requestEndpoint(CALL, "speaker"));
        assertFalse(backend.requestEndpoint(CALL, null));
        assertFalse(backend.requestEndpoint(CALL, "bt:00"));
    }
}
