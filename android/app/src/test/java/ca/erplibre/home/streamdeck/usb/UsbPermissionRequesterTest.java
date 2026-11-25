package ca.erplibre.home.streamdeck.usb;

import static org.junit.Assert.*;
import org.junit.Test;

/**
 * Timing of UsbPermissionRequester, whose BroadcastReceiver JUnit cannot
 * run. The constant is inlined here, so the class never loads; the waits
 * themselves are PermissionWaits', given this timeout.
 */
public class UsbPermissionRequesterTest {

    @Test
    public void a_permission_nobody_answers_fails_after_30_seconds() {
        assertEquals(30_000L, UsbPermissionRequester.TIMEOUT_MS);
    }
}
