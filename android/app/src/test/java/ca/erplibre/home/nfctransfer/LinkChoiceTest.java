package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * Wi-Fi Direct is suggested only strictly above the receiver's threshold,
 * when both phones can use it; a file above it that goes over NFC names
 * why: this phone's reason first, then the sender's, then the permission.
 */
public class LinkChoiceTest {

    private static final long THRESHOLD = 1_048_576L;

    @Test
    public void size_at_threshold_stays_nfc() {
        assertEquals("nfc", LinkChoice.choose(THRESHOLD, THRESHOLD, true, true));
    }

    @Test
    public void above_threshold_with_both_able_is_wifi() {
        assertEquals("wifi", LinkChoice.choose(THRESHOLD + 1, THRESHOLD, true, true));
    }

    @Test
    public void sender_not_offering_is_nfc() {
        assertEquals("nfc", LinkChoice.choose(THRESHOLD + 1, THRESHOLD, false, true));
    }

    @Test
    public void receiver_unable_is_nfc() {
        assertEquals("nfc", LinkChoice.choose(THRESHOLD + 1, THRESHOLD, true, false));
    }

    @Test
    public void no_reason_at_or_below_the_threshold() {
        assertEquals(WifiReason.NONE, LinkChoice.reason(THRESHOLD, THRESHOLD, false, WifiReason.RECEIVER_OLD));
        assertEquals(WifiReason.NONE, LinkChoice.acceptReason(false, THRESHOLD, THRESHOLD, false, WifiReason.WIFI_OFF));
    }

    @Test
    public void receiver_reason_comes_before_the_sender() {
        for (int block : new int[] {WifiReason.RECEIVER_OLD, WifiReason.NO_WIFI_DIRECT, WifiReason.WIFI_OFF,
            WifiReason.LOCATION_OFF}) {
            assertEquals(block, LinkChoice.reason(THRESHOLD + 1, THRESHOLD, false, block));
            assertEquals(block, LinkChoice.acceptReason(false, THRESHOLD + 1, THRESHOLD, true, block));
        }
    }

    @Test
    public void sender_without_wifi_is_sender_cannot() {
        assertEquals(WifiReason.SENDER_CANNOT, LinkChoice.reason(THRESHOLD + 1, THRESHOLD, false, WifiReason.NONE));
        assertEquals(WifiReason.SENDER_CANNOT,
            LinkChoice.acceptReason(false, THRESHOLD + 1, THRESHOLD, false, WifiReason.NONE));
    }

    @Test
    public void both_able_and_nfc_chosen_is_the_permission() {
        assertEquals(WifiReason.NONE, LinkChoice.reason(THRESHOLD + 1, THRESHOLD, true, WifiReason.NONE));
        assertEquals(WifiReason.PERMISSION, LinkChoice.acceptReason(false, THRESHOLD + 1, THRESHOLD, true, WifiReason.NONE));
        assertEquals(WifiReason.NONE, LinkChoice.acceptReason(true, THRESHOLD + 1, THRESHOLD, true, WifiReason.NONE));
    }

    @Test
    public void reason_list_is_closed_and_named() {
        assertNull(WifiReason.name(WifiReason.NONE));
        String[] names = {"receiver_old", "no_wifi_direct", "wifi_off", "location_off", "permission", "sender_cannot"};
        for (int code = 1; code <= WifiReason.LAST; code++) {
            assertTrue(WifiReason.valid(code));
            assertEquals(names[code - 1], WifiReason.name(code));
        }
        for (int code : new int[] {-1, WifiReason.LAST + 1, 255}) {
            assertFalse(WifiReason.valid(code));
            assertNull(WifiReason.name(code));
        }
    }
}
