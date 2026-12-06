package ca.erplibre.home.chatpush;

import static org.junit.Assert.assertEquals;

import java.util.concurrent.atomic.AtomicInteger;

import org.junit.After;
import org.junit.Test;

public class ActionsListenerTest {

    @After
    public void tearDown() {
        ChatPushRuntime.setActionsListener(null);
    }

    @Test
    public void anOlderPluginsDestroyLeavesTheNewerListener() {
        AtomicInteger older = new AtomicInteger();
        AtomicInteger newer = new AtomicInteger();
        Runnable a = older::incrementAndGet;
        Runnable b = newer::incrementAndGet;
        ChatPushRuntime.setActionsListener(a);
        ChatPushRuntime.setActionsListener(b);
        ChatPushRuntime.clearActionsListener(a);
        ChatPushRuntime.announceActions();
        assertEquals(0, older.get());
        assertEquals(1, newer.get());
    }

    @Test
    public void aPluginsDestroyDropsItsOwnListener() {
        AtomicInteger told = new AtomicInteger();
        Runnable a = told::incrementAndGet;
        ChatPushRuntime.setActionsListener(a);
        ChatPushRuntime.clearActionsListener(a);
        ChatPushRuntime.announceActions();
        assertEquals(0, told.get());
    }
}
