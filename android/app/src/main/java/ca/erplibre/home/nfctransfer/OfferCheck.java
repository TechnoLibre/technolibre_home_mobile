package ca.erplibre.home.nfctransfer;

import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;

/**
 * Bounds of an OFFER, checked by the receiver before its user sees it: no
 * field of the other phone is taken as is. The answer is null for a sound
 * offer, else the first fault in this order:
 * <ul>
 *   <li>« name »: nothing left once cleaned by {@link SafeName#display};</li>
 *   <li>« mime »: not an « image/ » or « audio/ » type of lowercase letters,
 *       digits and {@code . + -} (a type the content check would refuse anyway,
 *       such as « image/svg+xml », passes here: the bytes decide);</li>
 *   <li>« size »: below 1 byte or above {@link TransferProtocol#MAX_FILE_BYTES};</li>
 *   <li>« segments »: a segment size below {@link TransferProtocol#MIN_SEGMENT}
 *       or above what the session's frame carries, a count that is not
 *       ⌈size / segment size⌉, or above {@link TransferProtocol#MAX_SEGMENTS};</li>
 *   <li>« too_large »: above the receiver's own maximum. The only reason that
 *       is shown to the user, with « Refuser » alone; every other one ends the
 *       session before anything is shown.</li>
 * </ul>
 */
public final class OfferCheck {

    private OfferCheck() {}

    public static final String NAME = "name";
    public static final String MIME = "mime";
    public static final String SIZE = "size";
    public static final String SEGMENTS = "segments";
    public static final String TOO_LARGE = "too_large";

    private static final Pattern MIME_PATTERN = Pattern.compile("(image|audio)/[a-z0-9][a-z0-9.+-]{0,49}");

    /**
     * Checks {@code o} against the receiver's {@code maxReceive} and the
     * {@code maxFrame} of the session's FIRST HELLO_R, which fixed the segment
     * size for the whole session, even when the OFFER arrives on a later
     * contact with a smaller frame.
     */
    public static String check(Frames.OfferBody o, long maxReceive, int maxFrame) {
        if (SafeName.display(o.name).isEmpty()) return NAME;
        if (o.mime == null
                || o.mime.getBytes(StandardCharsets.UTF_8).length > TransferProtocol.MAX_MIME_BYTES
                || !MIME_PATTERN.matcher(o.mime).matches()) {
            return MIME;
        }
        if (o.size < 1 || o.size > TransferProtocol.MAX_FILE_BYTES) return SIZE;
        int maxSegment = Math.min(maxFrame - TransferProtocol.DATA_OVERHEAD, TransferProtocol.MAX_SEGMENT);
        if (o.segmentSize < TransferProtocol.MIN_SEGMENT || o.segmentSize > maxSegment) return SEGMENTS;
        long count = (o.size + o.segmentSize - 1) / o.segmentSize;
        if (o.segmentCount != count || o.segmentCount > TransferProtocol.MAX_SEGMENTS) return SEGMENTS;
        if (o.size > maxReceive) return TOO_LARGE;
        return null;
    }

    /** « image » or « audio » for a MIME type of that family, else null. */
    public static String family(String mime) {
        if (mime == null) return null;
        if (mime.startsWith("image/")) return "image";
        if (mime.startsWith("audio/")) return "audio";
        return null;
    }
}
