package ca.erplibre.home.call;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class CallRegistryTest {

    @Test
    public void holdsOneCallAtATime() {
        CallRegistry r = new CallRegistry();
        assertNull(r.current());
        assertTrue(r.begin("a/1"));
        assertEquals("a/1", r.current());
        assertFalse(r.begin("b/2"));
        assertEquals("a/1", r.current());
        r.end("b/2");
        assertEquals("a/1", r.current());
        r.end("a/1");
        assertNull(r.current());
        assertTrue(r.begin("b/2"));
        assertEquals("b/2", r.current());
    }

    @Test
    public void aSecondBeginOfTheHeldCallClaimsNothing() {
        CallRegistry r = new CallRegistry();
        assertTrue(r.begin("a/1"));
        assertFalse(r.begin("a/1"));
        assertEquals("a/1", r.current());
        r.end("a/1");
        assertNull(r.current());
    }

    @Test
    public void refusesANullCall() {
        CallRegistry r = new CallRegistry();
        assertFalse(r.begin(null));
        assertNull(r.current());
        r.end(null);
        assertNull(r.current());
    }

    @Test
    public void isOneRegistryForTheProcess() {
        assertSame(CallRegistry.get(), CallRegistry.get());
    }
}
