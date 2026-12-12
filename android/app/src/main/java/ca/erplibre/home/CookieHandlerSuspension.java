package ca.erplibre.home;

import java.net.CookieHandler;

/**
 * Keeps the process-wide {@link CookieHandler} unset while at least one
 * exchange is in flight, and puts the saved handler back when the last one
 * ends.
 *
 * Exchanges run concurrently, so a save and restore per exchange does not
 * hold: the second to start saves the null the first one set and, ending
 * last, restores that null for good. Here the first {@link #enter} saves the
 * handler, the last {@link #leave} restores it, under one lock. Every enter
 * is paired with one leave, in a finally block.
 *
 * A handler installed while exchanges are in flight (a recreated bridge
 * installs its own) is the newest: an enter that finds it set takes it as
 * the one to restore, and the last leave restores nothing over it.
 */
final class CookieHandlerSuspension {

    private final Object lock = new Object();
    private int active;
    private CookieHandler saved;

    /**
     * Unsets the handler, saving it when no other exchange is in flight or
     * when one was installed since the last save.
     */
    void enter() {
        synchronized (lock) {
            CookieHandler current = CookieHandler.getDefault();
            if (active == 0 || current != null) {
                saved = current;
                CookieHandler.setDefault(null);
            }
            active++;
        }
    }

    /**
     * Restores the saved handler if this was the last exchange in flight
     * and no handler was installed since.
     *
     * @throws IllegalStateException when no enter is pending
     */
    void leave() {
        synchronized (lock) {
            if (active == 0) {
                throw new IllegalStateException("leave without enter");
            }
            if (--active == 0) {
                if (CookieHandler.getDefault() == null) {
                    CookieHandler.setDefault(saved);
                }
                saved = null;
            }
        }
    }
}
