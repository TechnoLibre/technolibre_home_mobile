package ca.erplibre.home.chatpush;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;

import ca.erplibre.home.ForegroundNotice;
import java.util.Collections;
import org.junit.Test;

public class RealtimeNoticeTest {

    @Test
    public void theRealtimeChannelIsItsOwnAtLowImportance() {
        ForegroundNotice.Channel c = RealtimeNotice.channel("Clavardage en temps réel");
        assertEquals("erplibre_chat_realtime", c.id);
        assertEquals("Clavardage en temps réel", c.name);
        assertNull(c.description);
        assertEquals(2, c.importance); // NotificationManager.IMPORTANCE_LOW
    }

    @Test
    public void theRealtimeChannelIsNeitherTheSmsGatewaysNorOneSyncChannelsDeletes() {
        String id = RealtimeNotice.channel("x").id;
        assertNotEquals("erplibre_sms_gateway", id);
        // erplibre_permanent may exist at IMPORTANCE_MIN, which Android never raises
        assertNotEquals("erplibre_permanent", id);
        assertFalse(id.startsWith("chat."));
        assertFalse(id.startsWith("inbox."));
    }

    @Test
    public void theChannelNameFallsBackToFrenchBeforeTheAppMirrorsItsStrings() {
        assertEquals("Clavardage en temps réel",
                new PushStrings(Collections.<String, String>emptyMap()).get("channel_realtime"));
    }

    @Test
    public void theRealtimeNotificationIdIsNotTheSmsGateways() {
        assertNotEquals(9101, RealtimeNotice.ID);
    }
}
