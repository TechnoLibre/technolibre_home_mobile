package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.security.SecureRandom;

import org.junit.Test;

/**
 * The Wi-Fi Direct permission by Android version: none below 10, the
 * precise location from 10 to 12 (approximate alone is refused), nearby
 * devices from 13; why a phone cannot use Wi-Fi Direct, in the order the
 * screens name it; and the random credentials of a group.
 */
public class WifiAccessTest {

    @Test
    public void alias_by_sdk() {
        assertFalse(WifiAccess.supported(28));
        assertNull(WifiAccess.alias(28));
        for (int sdk = 29; sdk <= 32; sdk++) {
            assertTrue(WifiAccess.supported(sdk));
            assertEquals("sdk " + sdk, WifiAccess.LOCATION, WifiAccess.alias(sdk));
        }
        for (int sdk : new int[] {33, 34, 36}) {
            assertEquals("sdk " + sdk, WifiAccess.NEARBY, WifiAccess.alias(sdk));
        }
    }

    @Test
    public void approximate_only_is_denied() {
        for (int sdk : new int[] {29, 31, 32}) {
            // Approximate alone grants COARSE, never FINE.
            assertEquals("sdk " + sdk, "denied", WifiAccess.state(sdk, false, false));
            assertEquals("sdk " + sdk, "denied", WifiAccess.state(sdk, false, true));
            assertEquals("sdk " + sdk, "granted", WifiAccess.state(sdk, true, false));
        }
        assertEquals("granted", WifiAccess.state(33, false, true));
        assertEquals("denied", WifiAccess.state(33, true, false));
        assertEquals("denied", WifiAccess.state(28, true, true));
    }

    @Test
    public void block_names_the_first_missing_piece() {
        assertEquals(WifiReason.RECEIVER_OLD, WifiAccess.block(28, true, true, true));
        assertEquals(WifiReason.RECEIVER_OLD, WifiAccess.block(24, false, false, false));
        assertEquals(WifiReason.NO_WIFI_DIRECT, WifiAccess.block(29, false, false, false));
        assertEquals(WifiReason.WIFI_OFF, WifiAccess.block(31, true, false, false));
        for (int sdk = 29; sdk <= 32; sdk++) {
            assertEquals("sdk " + sdk, WifiReason.LOCATION_OFF, WifiAccess.block(sdk, true, true, false));
            assertEquals("sdk " + sdk, WifiReason.NONE, WifiAccess.block(sdk, true, true, true));
        }
        // From Android 13 the location services are no condition.
        assertEquals(WifiReason.NONE, WifiAccess.block(33, true, true, false));
        assertEquals(WifiReason.WIFI_OFF, WifiAccess.block(35, true, false, true));
    }

    @Test
    public void credentials_fit_wifi_info() throws Exception {
        SecureRandom rnd = new SecureRandom();
        for (int k = 0; k < 50; k++) {
            String ssid = WifiAccess.newSsid(rnd);
            String pass = WifiAccess.newPassphrase(rnd);
            assertTrue(ssid, ssid.matches("DIRECT-EL-[a-z0-9]{4}"));
            assertTrue(pass, pass.matches("[A-Za-z0-9]{16}"));
            Frames.WifiBody back = Frames.WifiBody.decode(new Frames.WifiBody(ssid, pass, 40_123).encode());
            assertEquals(ssid, back.ssid);
            assertEquals(pass, back.pass);
        }
    }
}
