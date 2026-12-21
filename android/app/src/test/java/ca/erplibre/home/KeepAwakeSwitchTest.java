package ca.erplibre.home;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.Executor;

import org.junit.Test;

public class KeepAwakeSwitchTest {

    /** Holds the tasks posted to the UI thread until drain() runs them. */
    private static final class QueuedExecutor implements Executor {
        final List<Runnable> tasks = new ArrayList<>();

        @Override
        public void execute(Runnable r) {
            tasks.add(r);
        }

        void drain() {
            while (!tasks.isEmpty()) {
                tasks.remove(0).run();
            }
        }
    }

    private final List<String> record = new ArrayList<>();
    private final KeepAwakeSwitch.Screen screen = on -> record.add("screen:" + on);
    private final KeepAwakeSwitch.Answer answer = on -> record.add("answer:" + on);

    private String last() {
        return record.get(record.size() - 1);
    }

    @Test
    public void answersOnlyOnceTheFlagIsApplied() {
        KeepAwakeSwitch toggle = new KeepAwakeSwitch();
        QueuedExecutor ui = new QueuedExecutor();
        toggle.set(true, ui, screen, answer);
        assertEquals(Collections.emptyList(), record);
        ui.drain();
        assertEquals(Arrays.asList("screen:true", "answer:true"), record);
    }

    @Test
    public void answerIsTheRequestedState() {
        KeepAwakeSwitch toggle = new KeepAwakeSwitch();
        QueuedExecutor ui = new QueuedExecutor();
        toggle.set(true, ui, screen, answer);
        ui.drain();
        assertEquals("answer:true", last());
        toggle.set(false, ui, screen, answer);
        ui.drain();
        assertEquals("answer:false", last());
    }

    @Test
    public void isEnabledFollowsTheAppliedState() {
        KeepAwakeSwitch toggle = new KeepAwakeSwitch();
        QueuedExecutor ui = new QueuedExecutor();
        toggle.set(true, ui, screen, answer);
        assertFalse(toggle.isEnabled());
        ui.drain();
        assertTrue(toggle.isEnabled());
    }
}
