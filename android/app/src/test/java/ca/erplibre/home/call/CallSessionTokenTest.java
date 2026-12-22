package ca.erplibre.home.call;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.After;
import org.junit.Test;

/**
 * The token that names a call outside the app, its Telecom address
 * included: it carries no part of the call id, whose account holds the
 * server URL, the login and the database.
 */
public class CallSessionTokenTest {

    private static final String URL = "https://odoo.invalid.example";
    private static final String LOGIN = "someone@invalid.example";
    private static final String DATABASE = "exampledb";
    private static final String CALL = URL + "|" + LOGIN + "|" + DATABASE + "/42";

    @After
    public void tearDown() {
        CallSession.drop(CallSession.currentId());
    }

    private static CallSession hold(String callId) {
        CallSession.hold(callId, "Ana", CallLabels.from(null), true, false, null, null, null);
        return CallSession.current();
    }

    @Test
    public void theTokenCarriesNoPartOfTheCallId() {
        String token = hold(CALL).token;
        assertTrue(token, token.matches("[0-9a-f]{32}"));
        for (String part : new String[] { "odoo", "invalid", "example", "someone", DATABASE, "|", "/" }) {
            assertFalse(part, token.contains(part));
        }
    }

    @Test
    public void theTokenNamesTheHeldCallOnly() {
        String token = hold(CALL).token;
        assertEquals(CALL, CallSession.callIdOfToken(token));
        assertNull(CallSession.callIdOfToken("0123456789abcdef0123456789abcdef"));
        assertNull(CallSession.callIdOfToken(null));
        assertNull("the call id is no token", CallSession.callIdOfToken(CALL));
        CallSession.drop(CALL);
        assertNull(CallSession.callIdOfToken(token));
    }

    @Test
    public void eachHoldMakesANewToken() {
        String first = hold(CALL).token;
        String second = hold(CALL).token;
        assertNotEquals(first, second);
        assertNull(CallSession.callIdOfToken(first));
        assertEquals(CALL, CallSession.callIdOfToken(second));
    }
}
