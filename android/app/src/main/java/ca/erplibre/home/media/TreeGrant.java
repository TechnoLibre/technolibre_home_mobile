package ca.erplibre.home.media;

import android.content.Intent;

/**
 * The flags of a library root's tree grant. ASK goes on the
 * ACTION_OPEN_DOCUMENT_TREE intent: read, write, persistable, and the
 * prefix flag that covers every document under the tree. The picker's
 * answer carries the modes granted; toTake keeps read and write from it,
 * the only modes a persistable grant holds. RELEASE gives both back. The
 * values are compile-time constants, testable without a device.
 */
final class TreeGrant {

    static final int ASK = Intent.FLAG_GRANT_READ_URI_PERMISSION
        | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION;

    static final int RELEASE = Intent.FLAG_GRANT_READ_URI_PERMISSION
        | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;

    private TreeGrant() {
    }

    /** The read and write modes of a picker answer's flags, nothing else. */
    static int toTake(int resultFlags) {
        return resultFlags & RELEASE;
    }

    /** Whether the modes taken include write. */
    static boolean writable(int taken) {
        return (taken & Intent.FLAG_GRANT_WRITE_URI_PERMISSION) != 0;
    }

    /** Whether the modes taken include read: a root without it cannot be scanned. */
    static boolean readable(int taken) {
        return (taken & Intent.FLAG_GRANT_READ_URI_PERMISSION) != 0;
    }
}
