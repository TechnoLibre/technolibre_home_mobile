package ca.erplibre.home.streamdeck;

import static org.junit.Assert.*;
import org.junit.Test;

/**
 * Every deck method of the plugin starts by finding its session from the
 * call's deckId, the deck's serial, through SessionLookup.
 */
public class SessionLookupTest {

    private static SessionRegistry<SessionRegistryTest.FakeSession> registry() {
        SessionRegistryTest.FakeHooks hooks = new SessionRegistryTest.FakeHooks();
        SessionRegistry<SessionRegistryTest.FakeSession> r = new SessionRegistry<>(hooks);
        hooks.registry = r;
        return r;
    }

    @Test
    public void a_missing_deck_id_is_refused() {
        SessionLookup.Found<SessionRegistryTest.FakeSession> f = SessionLookup.find(null, registry());
        assertEquals("missing:deckId", f.error);
        assertNull(f.session);
    }

    @Test
    public void an_unknown_deck_id_is_refused_by_name() {
        SessionLookup.Found<SessionRegistryTest.FakeSession> f = SessionLookup.find("SN9", registry());
        assertEquals("no_such_deck:SN9", f.error);
        assertNull(f.session);
    }

    @Test
    public void a_registered_deck_is_found_by_its_serial() {
        SessionRegistry<SessionRegistryTest.FakeSession> r = registry();
        SessionRegistryTest.FakeSession s = new SessionRegistryTest.FakeSession();
        assertTrue(r.reserve("/dev/a") && r.register("/dev/a", "SN1", s));
        SessionLookup.Found<SessionRegistryTest.FakeSession> f = SessionLookup.find("SN1", r);
        assertNull(f.error);
        assertSame(s, f.session);
    }

    @Test
    public void a_deck_still_being_opened_is_not_found() {
        SessionRegistry<SessionRegistryTest.FakeSession> r = registry();
        assertTrue(r.reserve("/dev/a"));
        assertEquals("no_such_deck:SN1", SessionLookup.find("SN1", r).error);
    }

    /** The plugin's requireSession goes through SessionLookup. */
    @Test
    public void the_plugin_looks_sessions_up_through_session_lookup() throws Exception {
        String src = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
            "src/main/java/ca/erplibre/home/streamdeck/StreamDeckPlugin.java")),
            java.nio.charset.StandardCharsets.UTF_8);
        int at = src.indexOf("private DeckSession requireSession(PluginCall call)");
        assertTrue("requireSession exists", at >= 0);
        String body = src.substring(at, src.indexOf("\n    }", at));
        assertTrue(body, body.contains("SessionLookup.find("));
    }
}
