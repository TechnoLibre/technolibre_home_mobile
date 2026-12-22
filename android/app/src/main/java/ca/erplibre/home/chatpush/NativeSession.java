package ca.erplibre.home.chatpush;

/**
 * The native copy of an account's Odoo session. toString() never shows the session id. Public as a type
 * only, for the session a live call keeps in memory (forCall); its fields stay inside this package.
 */
public final class NativeSession {

    final String configId;
    final String odooUrl;
    final String database;
    final String sessionId;
    final long savedAt;

    NativeSession(String configId, String odooUrl, String database, String sessionId, long savedAt) {
        this.configId = configId;
        this.odooUrl = odooUrl;
        this.database = database;
        this.sessionId = sessionId;
        this.savedAt = savedAt;
    }

    /** A session that is never stored: the one a live call hands to native code (savedAt 0). */
    public static NativeSession forCall(String configId, String odooUrl, String database, String sessionId) {
        return new NativeSession(configId, odooUrl, database, sessionId, 0L);
    }

    @Override
    public String toString() {
        return "NativeSession{" + configId + "}";
    }
}
