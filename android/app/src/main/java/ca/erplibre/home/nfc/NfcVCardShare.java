package ca.erplibre.home.nfc;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Future;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Pure checks and bounded reads behind the vCard that {@code NfcPlugin}
 * takes from the contacts provider or from a share, with no Android type
 * in a signature so it runs under JUnit.
 *
 * <p>A shared vCard comes from whichever app sent the intent, so it is read
 * as untrusted: at most {@link #MAX_BYTES} bytes, decoded as UTF-8 with
 * malformed sequences replaced, and only from a {@code content:} URI that
 * the sender itself may read. This app holds READ_CONTACTS, READ_CALL_LOG
 * and, up to API 32, READ_EXTERNAL_STORAGE: a URI read through those
 * permissions on behalf of a sender that lacks them would hand it data it
 * cannot reach. {@link #isReadableStream} therefore demands the sender's
 * read grant, refuses the providers this app reads through its own
 * permissions and its own providers, and accepts the Contacts provider only
 * under the Contacts app's vCard export path.
 *
 * <p>Residual risk: on Android releases whose grant check skips the sender
 * when the receiver already holds the provider's permission, an app that
 * knows a contact's lookup key can make this app display that one contact.
 * It is shown in this app's own form only and never returned to the sender.
 */
public final class NfcVCardShare {

    /** Most bytes read of one vCard; a contact's fields fit in far less. */
    public static final int MAX_BYTES = 64 * 1024;

    /** {@code Intent.FLAG_GRANT_READ_URI_PERMISSION}, kept here as a plain int. */
    public static final int FLAG_GRANT_READ_URI_PERMISSION = 0x00000001;

    /** Authority of the Contacts provider, readable only by its vCard export path. */
    private static final String CONTACTS_AUTHORITY = "com.android.contacts";

    /**
     * Providers this app reads through its own permissions (contacts, SIM
     * contacts, call log, media, telephony), or that serve settings and
     * personal data; never read for a sender, grant or not.
     */
    private static final Set<String> DENIED_AUTHORITIES = new HashSet<>(Arrays.asList(
        "call_log", "media", "contacts", "icc", "sms", "mms", "mms-sms", "telephony",
        "com.android.calendar", "settings", "user_dictionary"));

    private NfcVCardShare() {}

    /** A bounded read: the decoded text and whether bytes were left unread. */
    public static final class Read {
        public final String text;
        public final boolean truncated;

        Read(String text, boolean truncated) {
            this.text = text;
            this.truncated = truncated;
        }
    }

    /**
     * @param mimeType the intent's type, parameters included or not
     * @return true for {@code text/x-vcard} and {@code text/vcard}, in any
     *     case, whatever parameters follow the {@code ;}
     */
    public static boolean isVCardMime(String mimeType) {
        if (mimeType == null) return false;
        int semi = mimeType.indexOf(';');
        String base = (semi < 0 ? mimeType : mimeType.substring(0, semi)).trim().toLowerCase(Locale.ROOT);
        return base.equals("text/x-vcard") || base.equals("text/vcard");
    }

    /**
     * Whether a shared stream may be read for the app that sent it.
     *
     * <p>The stream is read only under {@link #FLAG_GRANT_READ_URI_PERMISSION}:
     * with that flag the system checks, when the sender starts the activity,
     * that the sender itself may read the URI before granting it. The sender's
     * Instrumentation copies EXTRA_STREAM into the ClipData and adds the flag
     * for every ACTION_SEND that carries no ClipData of its own, so such a
     * sender without it has stripped it.
     *
     * <p>The authority is compared without case and without its
     * {@code <user>@} prefix, which ContentResolver strips to find the
     * provider. {@code com.android.contacts} is readable only as
     * {@code /contacts/as_vcard/<lookup key>} or
     * {@code /contacts/as_multi_vcard/<lookup key>}, the URIs the Contacts
     * app shares: they need a lookup key, which an app without READ_CONTACTS
     * does not know, and the grant check above applies to them too.
     *
     * @param scheme the URI's scheme
     * @param authority the URI's authority
     * @param pathSegments the URI's decoded path segments
     * @param intentFlags the flags of the intent that carries the URI; 0 when
     *     the URI lies outside what the intent's grant covers
     * @param ownPackage this app's package name; its providers are named
     *     after it ({@code <package>.fileprovider})
     * @return true for a {@code content:} URI under the read grant whose
     *     authority is set, is neither this app's nor a denied one, and, for
     *     the Contacts provider, has the vCard export path
     */
    public static boolean isReadableStream(
        String scheme, String authority, List<String> pathSegments, int intentFlags, String ownPackage) {
        if ((intentFlags & FLAG_GRANT_READ_URI_PERMISSION) == 0) return false;
        if (scheme == null || !scheme.equalsIgnoreCase("content")) return false;
        if (authority == null) return false;
        String a = authority.substring(authority.lastIndexOf('@') + 1).toLowerCase(Locale.ROOT);
        if (a.isEmpty() || DENIED_AUTHORITIES.contains(a)) return false;
        String own = ownPackage == null ? "" : ownPackage.toLowerCase(Locale.ROOT);
        if (!own.isEmpty() && (a.equals(own) || a.startsWith(own + "."))) return false;
        return !a.equals(CONTACTS_AUTHORITY) || isContactsShare(pathSegments);
    }

    /** {@code contacts}, {@code as_vcard} or {@code as_multi_vcard}, then one non-empty lookup key. */
    private static boolean isContactsShare(List<String> pathSegments) {
        if (pathSegments == null || pathSegments.size() != 3) return false;
        String kind = pathSegments.get(1);
        String key = pathSegments.get(2);
        return "contacts".equals(pathSegments.get(0))
            && ("as_vcard".equals(kind) || "as_multi_vcard".equals(kind))
            && key != null && !key.isEmpty();
    }

    /**
     * Whether the intent's read grant covers a stream. The grant applies to
     * the intent's data and ClipData URIs, never to EXTRA_STREAM itself, so
     * an EXTRA_STREAM the ClipData does not carry is never checked against
     * the sender.
     *
     * @param stream the URI about to be read, as a string
     * @param clipUris the ClipData items' URIs as strings, null entries allowed
     * @return true when {@code stream} is set and is one of {@code clipUris}
     */
    public static boolean isCoveredByGrant(String stream, List<String> clipUris) {
        return stream != null && clipUris != null && clipUris.contains(stream);
    }

    /**
     * Reads at most {@code maxBytes} bytes of {@code in}, then one more to
     * learn whether the stream goes on; the stream is left open. A UTF-8
     * sequence cut at the limit decodes to U+FFFD.
     */
    public static Read readCapped(InputStream in, int maxBytes) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream(Math.min(maxBytes, 8192));
        byte[] buf = new byte[4096];
        int total = 0;
        while (total < maxBytes) {
            int n = in.read(buf, 0, Math.min(buf.length, maxBytes - total));
            if (n < 0) break;
            out.write(buf, 0, n);
            total += n;
        }
        boolean truncated = total >= maxBytes && in.read() >= 0;
        return new Read(decodeUtf8(out.toByteArray()), truncated);
    }

    /** Reader threads {@link #shareReaders} keeps at most. */
    public static final int MAX_SHARE_READERS = 4;

    /**
     * The executor for {@link #readCappedWithin}: a thread per read, at most
     * {@code max} at once, idle ones ended after 30 s. A provider that never
     * returns from its open holds its thread for good, since a binder call
     * ignores the interrupt; with {@code max} threads held, submitting a
     * read throws RejectedExecutionException instead of starting a thread
     * more, and nothing is queued behind a blocked read.
     */
    public static ExecutorService shareReaders(int max) {
        return new ThreadPoolExecutor(0, max, 30, TimeUnit.SECONDS, new SynchronousQueue<>());
    }

    /** Opens the stream of a share; may block, may return null. */
    public interface StreamOpener {
        InputStream open() throws Exception;
    }

    /**
     * Opens and reads a stream with {@link #readCapped} on a thread of
     * {@code readers}, and waits at most {@code timeoutMs} for it. The
     * stream is closed once read. On timeout the waiting thread closes the
     * stream if it is open, which on Android ends a read blocked on a pipe,
     * cancels the task and throws: a sender that never closes its end, or
     * whose provider never returns from the open, holds only that reader
     * thread. {@code readers} must not queue a task behind a blocked one
     * for the next read to start.
     *
     * @throws IOException when the open returns null or fails, or the read fails
     * @throws TimeoutException when the open and the read take longer than {@code timeoutMs}
     * @throws java.util.concurrent.RejectedExecutionException when {@code readers}
     *     refuses the read, as {@link #shareReaders} does with every thread held
     */
    public static Read readCappedWithin(
            StreamOpener opener, int maxBytes, ExecutorService readers, long timeoutMs)
            throws IOException, TimeoutException {
        AtomicReference<InputStream> opened = new AtomicReference<>();
        AtomicBoolean abandoned = new AtomicBoolean(false);
        Future<Read> task = readers.submit(() -> {
            InputStream in = opener.open();
            if (in == null) throw new IOException("no stream");
            opened.set(in);
            // Set, then checked: either this side sees the waiter gave up
            // or the waiter sees the stream, so it is always closed.
            if (abandoned.get()) {
                closeQuietly(in);
                throw new IOException("timed out");
            }
            try {
                return readCapped(in, maxBytes);
            } finally {
                closeQuietly(in);
            }
        });
        try {
            return task.get(timeoutMs, TimeUnit.MILLISECONDS);
        } catch (ExecutionException e) {
            Throwable cause = e.getCause();
            if (cause instanceof IOException) throw (IOException) cause;
            if (cause instanceof RuntimeException) throw (RuntimeException) cause;
            throw new IOException(cause);
        } catch (TimeoutException e) {
            abandon(task, abandoned, opened);
            throw e;
        } catch (InterruptedException e) {
            abandon(task, abandoned, opened);
            Thread.currentThread().interrupt();
            throw new IOException("interrupted", e);
        }
    }

    private static void abandon(
            Future<Read> task, AtomicBoolean abandoned, AtomicReference<InputStream> opened) {
        abandoned.set(true);
        task.cancel(true);
        InputStream in = opened.get();
        if (in != null) closeQuietly(in);
    }

    /** Closes {@code in}; a failing close is ignored. */
    private static void closeQuietly(InputStream in) {
        try {
            in.close();
        } catch (IOException | RuntimeException ignored) {
            // the stream is dropped either way
        }
    }

    /** Cuts {@code text} to {@code maxChars} chars; null stays null. */
    public static Read capText(String text, int maxChars) {
        if (text == null || text.length() <= maxChars) return new Read(text, false);
        return new Read(text.substring(0, maxChars), true);
    }

    private static String decodeUtf8(byte[] bytes) {
        CharsetDecoder decoder = StandardCharsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPLACE)
            .onUnmappableCharacter(CodingErrorAction.REPLACE);
        try {
            return decoder.decode(ByteBuffer.wrap(bytes)).toString();
        } catch (CharacterCodingException e) {
            // REPLACE never throws; kept for the checked signature.
            return new String(bytes, StandardCharsets.UTF_8);
        }
    }
}
