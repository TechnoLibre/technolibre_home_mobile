package ca.erplibre.home;

import java.util.concurrent.Executor;

/**
 * The screen-on state of KeepAwakePlugin, without any Android type so a
 * plain JUnit test drives it.
 *
 * set() queues one task on the UI executor; that task changes the window
 * flag through Screen, records the requested state, then gives it to
 * Answer. Nothing runs before the executor runs the task, so the caller
 * never hears a state the window does not carry yet. isEnabled() reads
 * the last state applied, from any thread.
 */
final class KeepAwakeSwitch {

    /** Sets or clears the keep-screen-on flag; called on the UI thread. */
    interface Screen {
        void keepOn(boolean on);
    }

    /** Receives the state just applied; called on the UI thread. */
    interface Answer {
        void enabled(boolean on);
    }

    private volatile boolean enabled = false;

    boolean isEnabled() {
        return enabled;
    }

    void set(boolean want, Executor ui, Screen screen, Answer answer) {
        ui.execute(() -> {
            screen.keepOn(want);
            enabled = want;
            answer.enabled(want);
        });
    }
}
