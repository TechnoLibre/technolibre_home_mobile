package ca.erplibre.home.call;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.List;

import org.json.JSONObject;
import org.junit.Test;

public class CallSpeakerGuardTest {

    private static final int EARPIECE = CallSpeakerPolicy.ROUTE_EARPIECE;
    private static final int BLUETOOTH = CallSpeakerPolicy.ROUTE_BLUETOOTH;
    private static final int SPEAKER = CallSpeakerPolicy.ROUTE_SPEAKER;
    private static final int ALL = EARPIECE | SPEAKER | BLUETOOTH;

    /**
     * A connection and an AudioManager in memory, on a manual clock: posted
     * tasks run when advance() reaches their time. stickOn keeps the flag on
     * whatever the guard requests, as when the WebView's request wins.
     */
    private static final class FakeHost implements CallSpeakerGuard.Host {
        boolean live = true;
        boolean otherCallLive = false;
        int route = CallSpeakerPolicy.NO_ROUTE;
        boolean on = false;
        boolean stickOn = false;
        /** The value the flag takes once a request has settled, null for at once. */
        Boolean settlesTo = null;
        final List<Boolean> requests = new ArrayList<>();
        int restores = 0;
        Runnable listener;
        int unlistened = 0;
        final List<String> lines = new ArrayList<>();
        long now = 1000;
        private final List<long[]> due = new ArrayList<>();
        private final List<Runnable> tasks = new ArrayList<>();
        private long nextToken = 1;

        @Override
        public boolean isLive() {
            return live;
        }

        @Override
        public int telecomRoute() {
            return route;
        }

        @Override
        public void restoreRoute() {
            restores++;
        }

        @Override
        public boolean speakerphoneOn() {
            return on;
        }

        @Override
        public void setSpeakerphoneOn(boolean value) {
            requests.add(value);
            if (stickOn) return;
            if (settlesTo != null) {
                post(() -> on = settlesTo, 100);
                return;
            }
            on = value;
        }

        @Override
        public boolean anyCallLive() {
            return otherCallLive;
        }

        @Override
        public void listen(Runnable onSpeakerphoneChanged) {
            listener = onSpeakerphoneChanged;
        }

        @Override
        public void unlisten() {
            listener = null;
            unlistened++;
        }

        @Override
        public Object post(Runnable r, long delayMs) {
            long token = nextToken++;
            due.add(new long[] {now + delayMs, token});
            tasks.add(r);
            return token;
        }

        @Override
        public void cancel(Object token) {
            for (int i = 0; i < due.size(); i++) {
                if (due.get(i)[1] == (Long) token) {
                    due.remove(i);
                    tasks.remove(i);
                    return;
                }
            }
        }

        @Override
        public long now() {
            return now;
        }

        @Override
        public void log(String line) {
            lines.add(line);
        }

        /** Runs every task due up to now + ms, in time order, then sets the clock there. */
        void advance(long ms) {
            long until = now + ms;
            while (true) {
                int next = -1;
                for (int i = 0; i < due.size(); i++) {
                    if (due.get(i)[0] <= until && (next < 0 || due.get(i)[0] < due.get(next)[0])) next = i;
                }
                if (next < 0) break;
                now = Math.max(now, due.get(next)[0]);
                due.remove(next);
                tasks.remove(next).run();
            }
            now = until;
        }

        /** The "by" of every speakerphone line, in order. */
        List<String> speakerBys() throws Exception {
            List<String> out = new ArrayList<>();
            for (String l : lines) {
                JSONObject o = parse(l);
                if ("speakerphone".equals(o.getString("kind"))) out.add(o.getString("by"));
            }
            return out;
        }

        int count(String kind) throws Exception {
            int n = 0;
            for (String l : lines) if (kind.equals(parse(l).getString("kind"))) n++;
            return n;
        }
    }

    private static JSONObject parse(String line) throws Exception {
        assertTrue(line, line.startsWith("[call] "));
        return new JSONObject(line.substring("[call] ".length()));
    }

    private static CallSpeakerGuard started(FakeHost h, int sdk) {
        CallSpeakerGuard g = new CallSpeakerGuard(h, 1, sdk);
        g.start();
        return g;
    }

    /** Telecom reports route; the connection's latest state carries it too. */
    private static void route(FakeHost h, CallSpeakerGuard g, int route) {
        h.route = route;
        g.onAudioState(route, ALL);
    }

    @Test
    public void belowAndroid12TheFlagIsCorrectedToTheRoute() throws Exception {
        FakeHost h = new FakeHost();
        h.on = true;
        CallSpeakerGuard g = started(h, 30);
        route(h, g, EARPIECE);
        h.advance(CallSpeakerGuard.SETTLE_MS - 1);
        assertTrue("debounced", h.requests.isEmpty());
        h.advance(1);
        assertEquals(List.of(false), h.requests);
        assertEquals(List.of("corrected"), h.speakerBys());
    }

    @Test
    public void aMatchingFlagIsOnlyLogged() throws Exception {
        FakeHost h = new FakeHost();
        h.on = true;
        CallSpeakerGuard g = started(h, 30);
        route(h, g, SPEAKER);
        h.advance(CallSpeakerGuard.SETTLE_MS);
        assertTrue(h.requests.isEmpty());
        assertEquals(List.of("telecom"), h.speakerBys());
    }

    @Test
    public void fromAndroid12TheFlagIsNeverSet() throws Exception {
        FakeHost h = new FakeHost();
        h.on = true;
        CallSpeakerGuard g = started(h, 31);
        route(h, g, EARPIECE);
        h.advance(CallSpeakerGuard.SETTLE_MS);
        assertTrue(h.requests.isEmpty());
        assertEquals(List.of("limit"), h.speakerBys());
        g.stop();
        h.advance(10_000);
        assertTrue("nothing is cleared either", h.requests.isEmpty());
    }

    @Test
    public void correctionsOfOneRouteAreBounded() throws Exception {
        FakeHost h = new FakeHost();
        h.on = true;
        h.stickOn = true;
        CallSpeakerGuard g = started(h, 30);
        route(h, g, EARPIECE);
        for (int i = 0; i < CallSpeakerPolicy.MAX_CORRECTIONS + 2; i++) {
            h.advance(CallSpeakerGuard.SETTLE_MS + CallSpeakerGuard.READBACK_SETTLE_MS);
            h.listener.run();
        }
        h.advance(CallSpeakerGuard.SETTLE_MS + CallSpeakerGuard.READBACK_SETTLE_MS);
        assertEquals(CallSpeakerPolicy.MAX_CORRECTIONS, h.requests.size());
        assertTrue(h.speakerBys().contains("limit"));
    }

    @Test
    public void theSpeakerphoneBroadcastSchedulesACheck() throws Exception {
        FakeHost h = new FakeHost();
        CallSpeakerGuard g = started(h, 30);
        route(h, g, EARPIECE);
        h.advance(CallSpeakerGuard.SETTLE_MS);
        assertTrue(h.requests.isEmpty());
        h.on = true;
        h.listener.run();
        h.advance(CallSpeakerGuard.SETTLE_MS);
        assertEquals(List.of(false), h.requests);
    }

    @Test
    public void aRouteChangeReplacesThePendingCheck() throws Exception {
        FakeHost h = new FakeHost();
        h.on = true;
        CallSpeakerGuard g = started(h, 30);
        route(h, g, EARPIECE);
        h.advance(CallSpeakerGuard.SETTLE_MS / 2);
        route(h, g, SPEAKER);
        h.advance(CallSpeakerGuard.SETTLE_MS);
        assertTrue("the earpiece check never ran", h.requests.isEmpty());
        assertEquals(List.of("telecom"), h.speakerBys());
    }

    @Test
    public void theWantedRouteIsAskedAgainWhenTelecomLandsOnSpeaker() throws Exception {
        FakeHost h = new FakeHost();
        CallSpeakerGuard g = started(h, 30);
        g.requested(EARPIECE);
        route(h, g, EARPIECE);
        route(h, g, SPEAKER);
        assertEquals(1, h.restores);
        JSONObject restore = null;
        for (String l : h.lines) if ("route_restore".equals(parse(l).getString("kind"))) restore = parse(l);
        assertEquals("earpiece", restore.getString("wanted"));
        assertEquals("speaker", restore.getString("from"));
        assertEquals(1, restore.getInt("attempt"));
    }

    @Test
    public void restoresAreBoundedThenDropped() throws Exception {
        FakeHost h = new FakeHost();
        CallSpeakerGuard g = started(h, 30);
        g.requested(EARPIECE);
        for (int i = 0; i < CallSpeakerPolicy.MAX_RESTORES + 1; i++) {
            route(h, g, EARPIECE);
            route(h, g, SPEAKER);
        }
        assertEquals(CallSpeakerPolicy.MAX_RESTORES, h.restores);
        boolean dropped = false;
        for (String l : h.lines) {
            JSONObject o = parse(l);
            if ("route_restore".equals(o.getString("kind")) && o.optBoolean("dropped")) dropped = true;
        }
        assertTrue(dropped);
    }

    @Test
    public void aReadbackSettlesBeforeTheCorrectionIsIneffective() throws Exception {
        FakeHost h = new FakeHost();
        h.on = true;
        h.settlesTo = false;
        CallSpeakerGuard g = started(h, 30);
        route(h, g, EARPIECE);
        h.advance(CallSpeakerGuard.SETTLE_MS);
        assertTrue("first read still on: no line yet", h.speakerBys().isEmpty());
        h.advance(CallSpeakerGuard.READBACK_SETTLE_MS);
        assertEquals(List.of("corrected"), h.speakerBys());
    }

    @Test
    public void aCorrectionStillWrongOnceSettledIsIneffective() throws Exception {
        FakeHost h = new FakeHost();
        h.on = true;
        h.stickOn = true;
        CallSpeakerGuard g = started(h, 30);
        route(h, g, EARPIECE);
        h.advance(CallSpeakerGuard.SETTLE_MS);
        assertTrue(h.speakerBys().isEmpty());
        h.advance(CallSpeakerGuard.READBACK_SETTLE_MS);
        assertEquals(List.of("ineffective"), h.speakerBys());
        JSONObject line = parse(h.lines.get(h.lines.size() - 1));
        assertTrue("the value read back, never the one requested", line.getBoolean("on"));
    }

    @Test
    public void aStaleGuardStopsItself() throws Exception {
        FakeHost h = new FakeHost();
        h.on = true;
        CallSpeakerGuard g = started(h, 30);
        h.live = false;
        route(h, g, EARPIECE);
        h.advance(CallSpeakerGuard.SETTLE_MS);
        assertEquals(1, h.count("guard_stale"));
        assertNull("receiver dropped", h.listener);
        assertEquals(1, h.unlistened);
        route(h, g, EARPIECE);
        assertEquals("a stopped guard says nothing more", 1, h.count("guard_stale"));
        assertTrue(h.speakerBys().stream().noneMatch("corrected"::equals));
    }

    @Test
    public void afterTheCallTheFlagIsRequestedOffAndLoggedOnce() throws Exception {
        FakeHost h = new FakeHost();
        h.on = true;
        CallSpeakerGuard g = started(h, 30);
        g.stop();
        g.stop();
        h.advance(10_000);
        assertEquals(List.of(false, false, false), h.requests);
        assertEquals(List.of("cleared"), h.speakerBys());
        assertEquals(1, h.unlistened);
    }

    @Test
    public void afterTheCallAnotherLiveCallIsLeftAlone() throws Exception {
        FakeHost h = new FakeHost();
        CallSpeakerGuard g = started(h, 30);
        h.otherCallLive = true;
        g.stop();
        h.advance(10_000);
        assertTrue(h.requests.isEmpty());
    }

    @Test
    public void linesNameTheirGuard() throws Exception {
        JSONObject o = parse(CallSpeakerGuard.speakerphoneLine(7, true, "speaker", "telecom", 1234L));
        assertEquals("speakerphone", o.getString("kind"));
        assertEquals(7, o.getInt("guard"));
        assertTrue(o.getBoolean("on"));
        assertEquals("speaker", o.getString("route"));
        assertEquals("telecom", o.getString("by"));
        assertEquals(1234L, o.getLong("t"));
        JSONObject stale = parse(CallSpeakerGuard.staleLine(3, 99L));
        assertEquals("guard_stale", stale.getString("kind"));
        assertEquals(3, stale.getInt("guard"));
        assertFalse(stale.has("on"));
    }

    @Test
    public void routeTypesAreNamed() {
        assertEquals("earpiece", CallSpeakerGuard.typeOfRoute(EARPIECE));
        assertEquals("bluetooth", CallSpeakerGuard.typeOfRoute(BLUETOOTH));
        assertEquals("wired", CallSpeakerGuard.typeOfRoute(CallSpeakerPolicy.ROUTE_WIRED_HEADSET));
        assertEquals("speaker", CallSpeakerGuard.typeOfRoute(SPEAKER));
        assertEquals("none", CallSpeakerGuard.typeOfRoute(CallSpeakerPolicy.NO_ROUTE));
    }
}
