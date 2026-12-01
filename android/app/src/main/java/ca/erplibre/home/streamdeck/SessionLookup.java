package ca.erplibre.home.streamdeck;

/**
 * Finds the session a deck call names by its deckId, the deck's serial,
 * among the registered sessions; a device still being opened has none.
 * Free of Android types so JUnit covers the rejection codes every deck
 * method of the plugin shares.
 */
final class SessionLookup {

    /** Exactly one of {@code session} and {@code error} is non-null. */
    static final class Found<S> {
        final S session;
        final String error;

        private Found(S session, String error) {
            this.session = session;
            this.error = error;
        }
    }

    private SessionLookup() {}

    /** "missing:deckId" when {@code deckId} is null, "no_such_deck:<id>"
     *  when no registered session has that serial, else the session. */
    static <S> Found<S> find(String deckId, SessionRegistry<S> registry) {
        if (deckId == null) return new Found<>(null, "missing:deckId");
        S s = registry.bySerial(deckId);
        if (s == null) return new Found<>(null, "no_such_deck:" + deckId);
        return new Found<>(s, null);
    }
}
