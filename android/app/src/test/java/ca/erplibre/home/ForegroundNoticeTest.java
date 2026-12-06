package ca.erplibre.home;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.Test;

public class ForegroundNoticeTest {

    /** Channels by id; created records every create, and nothing can delete. */
    private static final class FakeChannels implements ForegroundNotice.Channels {
        final Map<String, ForegroundNotice.Channel> held = new HashMap<>();
        final List<String> created = new ArrayList<>();

        @Override
        public String nameOf(String id) {
            ForegroundNotice.Channel c = held.get(id);
            return c == null ? null : c.name;
        }

        @Override
        public void create(ForegroundNotice.Channel c) {
            created.add(c.id);
            held.put(c.id, c);
        }
    }

    private static final int IMPORTANCE_LOW = 2;

    @Test
    public void theSmsGatewayKeepsItsOwnLowChannel() {
        ForegroundNotice.Channel c = SmsGatewayService.CHANNEL;
        assertEquals("erplibre_sms_gateway", c.id);
        assertEquals("Passerelle SMS", c.name);
        assertEquals("Maintient l'envoi des SMS du studio.", c.description);
        assertEquals(IMPORTANCE_LOW, c.importance);
    }

    @Test
    public void aMissingChannelIsCreated() {
        FakeChannels channels = new FakeChannels();
        assertTrue(ForegroundNotice.ensure(channels, SmsGatewayService.CHANNEL));
        assertEquals(Collections.singletonList("erplibre_sms_gateway"), channels.created);
    }

    @Test
    public void aChannelDeletedEarlierIsCreatedAgainUnderTheSameId() {
        // a deleted channel is absent from what Android reports: ensuring it creates it again
        FakeChannels channels = new FakeChannels();
        ForegroundNotice.ensure(channels, SmsGatewayService.CHANNEL);
        channels.held.remove("erplibre_sms_gateway");
        assertTrue(ForegroundNotice.ensure(channels, SmsGatewayService.CHANNEL));
        assertEquals(Arrays.asList("erplibre_sms_gateway", "erplibre_sms_gateway"), channels.created);
        assertEquals(IMPORTANCE_LOW, channels.held.get("erplibre_sms_gateway").importance);
    }

    @Test
    public void anExistingChannelWithItsNameIsLeftAlone() {
        FakeChannels channels = new FakeChannels();
        ForegroundNotice.ensure(channels, SmsGatewayService.CHANNEL);
        assertFalse(ForegroundNotice.ensure(channels, SmsGatewayService.CHANNEL));
        assertEquals(1, channels.created.size());
    }

    @Test
    public void aRenamedChannelIsCreatedAgainUnderItsIdAndOthersAreUntouched() {
        FakeChannels channels = new FakeChannels();
        ForegroundNotice.ensure(channels, SmsGatewayService.CHANNEL);
        ForegroundNotice.Channel en = new ForegroundNotice.Channel("svc", "Realtime chat", null, IMPORTANCE_LOW);
        ForegroundNotice.Channel fr = new ForegroundNotice.Channel("svc", "Clavardage en temps réel", null,
                IMPORTANCE_LOW);
        ForegroundNotice.ensure(channels, en);
        assertTrue(ForegroundNotice.ensure(channels, fr));
        assertEquals("Clavardage en temps réel", channels.nameOf("svc"));
        assertEquals("Passerelle SMS", channels.nameOf("erplibre_sms_gateway"));
        assertEquals(2, channels.held.size());
    }

    // ---- a foreground start Android may refuse ----

    @Test
    public void anAcceptedForegroundStartSkipsTheFallback() {
        List<String> log = new ArrayList<>();
        assertNull(ForegroundNotice.tryForeground(() -> log.add("start"), () -> log.add("fallback")));
        assertEquals(Collections.singletonList("start"), log);
    }

    @Test
    public void aRefusedForegroundStartRunsTheFallbackAndNamesTheRefusal() {
        List<String> log = new ArrayList<>();
        String refusal = ForegroundNotice.tryForeground(() -> {
            // ForegroundServiceStartNotAllowedException is an IllegalStateException
            throw new IllegalStateException("startForeground not allowed");
        }, () -> log.add("fallback"));
        assertEquals("IllegalStateException", refusal);
        assertEquals(Collections.singletonList("fallback"), log);
        assertEquals("IllegalStateException", ForegroundNotice.tryForeground(() -> {
            throw new IllegalStateException("refused");
        }, null));
    }

    @Test(expected = SecurityException.class)
    public void anotherFailureOfTheStartIsNotSwallowed() {
        ForegroundNotice.tryForeground(() -> {
            throw new SecurityException("missing permission");
        }, null);
    }
}
