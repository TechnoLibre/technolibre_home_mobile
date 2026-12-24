package ca.erplibre.home.nfctransfer;

import java.util.List;
import java.util.Locale;

/**
 * What a share from another app must be to reach the NFC send screen.
 * TransferShareActivity checks the sender's ACTION_SEND with it before
 * forwarding, and NfcTransferPlugin checks the forwarded intent again,
 * since MainActivity is exported and any app may start it with ACTION.
 *
 * A stream is read only under the sender's own read grant: the grant flag
 * set and the URI among the ClipData URIs, which the grant covers (it never
 * covers EXTRA_STREAM by itself). A provider of this app is never read for
 * a sender, grant or not: on Android releases whose grant check skips the
 * sender when the receiver already holds the provider, an app could name
 * any of this app's files. A file of the app goes out through its own
 * « Envoyer par NFC » buttons instead.
 *
 * The checks run on the URI parsed again from its string form, the form
 * the plugin keeps and prepareSend opens. A Uri unparcelled from another
 * app keeps the parts that app built, and its getAuthority() may differ
 * from the authority its toString() parses to: a check on the object as
 * received would vouch for another provider than the one read.
 *
 * Residual risk: on those releases, a provider this app reads through its
 * own permissions (media) lets an app without them name a picture or a
 * song of the phone. It is only shown on the send screen, which sends
 * nothing until this phone's user arms it and the receiving phone's user
 * accepts it.
 */
final class ShareForward {

    /** Action of the intent TransferShareActivity starts MainActivity with; not ACTION_SEND, which the send-intent plugin reads. */
    static final String ACTION = "ca.erplibre.home.nfctransfer.SEND";

    /** {@code Intent.FLAG_GRANT_READ_URI_PERMISSION}, kept here as a plain int. */
    static final int FLAG_GRANT_READ_URI_PERMISSION = 0x00000001;

    private ShareForward() {}

    /** A concrete or wildcard type of the picture or sound families, case ignored. */
    static boolean sendableType(String mime) {
        if (mime == null) return false;
        String m = mime.toLowerCase(Locale.ROOT);
        return (m.startsWith("image/") || m.startsWith("audio/")) && m.indexOf('/') < m.length() - 1;
    }

    /**
     * True for a content: URI under the intent's read grant ({@code covered}
     * from {@link #covered}) that {@link #foreign} accepts.
     */
    static boolean readable(String scheme, String authority, int intentFlags, boolean covered, String ownPackage) {
        if ((intentFlags & FLAG_GRANT_READ_URI_PERMISSION) == 0 || !covered) return false;
        return foreign(scheme, authority, ownPackage);
    }

    /**
     * True for a content: URI whose authority, its user prefix « n@ »
     * dropped, is neither ownPackage nor one of its sub-authorities.
     * prepareSend checks a shared URI with it again, where no intent
     * grant is left to read.
     */
    static boolean foreign(String scheme, String authority, String ownPackage) {
        if (scheme == null || !scheme.equalsIgnoreCase("content") || authority == null) return false;
        String a = authority.substring(authority.lastIndexOf('@') + 1).toLowerCase(Locale.ROOT);
        if (a.isEmpty()) return false;
        String own = ownPackage == null ? "" : ownPackage.toLowerCase(Locale.ROOT);
        return own.isEmpty() || !(a.equals(own) || a.startsWith(own + "."));
    }

    /** True when stream is one of the ClipData URIs, the ones an intent's grant covers. */
    static boolean covered(String stream, List<String> clipUris) {
        return stream != null && clipUris != null && clipUris.contains(stream);
    }
}
