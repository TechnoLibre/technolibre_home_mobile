package ca.erplibre.home;

/**
 * One scan at a time across the plugins that scan: the security scans
 * ({@code "security"}) and the SSH discovery ({@code "ssh"}). The owner
 * that acquired the lock is the only one that releases it, and does so
 * once its probes have ended.
 */
final class ScanLock {

    private static String owner;

    private ScanLock() {}

    /** Takes the lock for {@code owner}; false when any owner, itself included, holds it. */
    static synchronized boolean tryAcquire(String owner) {
        if (ScanLock.owner != null) return false;
        ScanLock.owner = owner;
        return true;
    }

    /** Frees the lock when {@code owner} holds it; does nothing for another owner. */
    static synchronized void release(String owner) {
        if (owner != null && owner.equals(ScanLock.owner)) ScanLock.owner = null;
    }

    /** The owner holding the lock, or null. */
    static synchronized String owner() {
        return owner;
    }
}
