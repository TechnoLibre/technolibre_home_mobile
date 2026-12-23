package ca.erplibre.home.nfctransfer;

import android.nfc.Tag;
import android.nfc.TagLostException;
import android.nfc.tech.IsoDep;

import java.io.IOException;

/**
 * One contact with a sending phone, read in reader mode: the receiver's
 * Link over IsoDep. open connects; select sends the SELECT of the ERPLibre
 * AID and chooses the frame size. With extended APDUs supported, a PROBE
 * of LARGE_FRAME in an extended APDU decides: a PROBE_R of exactly
 * LARGE_FRAME bytes with 90 00 gives LARGE_FRAME. Any other answer (wrong
 * length, another status word, an IOException other than TagLostException)
 * closes the connection, connects again and selects again in SHORT_FRAME,
 * so the contact goes on from a fresh connection in short APDUs. A lost
 * tag ends the contact, and probeLost tells the caller it was lost at the
 * PROBE, so it may open the next contact of the session with shortOnly:
 * no PROBE, SHORT_FRAME.
 */
public final class IsoDepLink implements Link {

    private final IsoDep iso;
    private final boolean shortOnly;
    private int maxFrame = TransferProtocol.SHORT_FRAME;
    private volatile boolean probeLost;

    private IsoDepLink(IsoDep iso, boolean shortOnly) {
        this.iso = iso;
        this.shortOnly = shortOnly;
    }

    /**
     * Connects to the tag's ISO-DEP side with ISODEP_TIMEOUT_MS; IOException
     * when it has none or is gone. shortOnly: select sends no PROBE and the
     * contact runs in SHORT_FRAME.
     */
    public static IsoDepLink open(Tag tag, boolean shortOnly) throws IOException {
        IsoDep iso = IsoDep.get(tag);
        if (iso == null) throw new IOException("no ISO-DEP");
        try {
            iso.connect();
            iso.setTimeout(TransferProtocol.ISODEP_TIMEOUT_MS);
        } catch (IOException | RuntimeException e) {
            closeQuietly(iso);
            throw e instanceof IOException ? (IOException) e : new IOException(e);
        }
        return new IsoDepLink(iso, shortOnly);
    }

    @Override
    public SelectInfo select() throws IOException {
        maxFrame = TransferProtocol.SHORT_FRAME;
        SelectInfo info = SelectInfo.fromResponse(transceive(Apdu.select()));
        if (shortOnly || !info.erplibre || !iso.isExtendedLengthApduSupported()) return info;
        if (probeLarge()) {
            maxFrame = TransferProtocol.LARGE_FRAME;
            return info;
        }
        closeQuietly(iso);
        try {
            iso.connect();
            iso.setTimeout(TransferProtocol.ISODEP_TIMEOUT_MS);
        } catch (RuntimeException e) {
            throw new IOException(e);
        }
        return SelectInfo.fromResponse(transceive(Apdu.select()));
    }

    /** True when the card answers a PROBE of LARGE_FRAME with a PROBE_R of that length. */
    private boolean probeLarge() throws TagLostException {
        byte[] probe = new Frames.Probe(TransferProtocol.LARGE_FRAME).encode();
        try {
            byte[] answer = Apdu.dataOf(transceive(Apdu.exchange(probe, true)));
            return answer.length == TransferProtocol.LARGE_FRAME && Frames.ProbeR.decode(answer).n == answer.length;
        } catch (TagLostException e) {
            probeLost = true;
            throw e;
        } catch (IOException | FrameException e) {
            return false;
        }
    }

    /** True when the tag was lost during the PROBE of LARGE_FRAME. */
    public boolean probeLost() {
        return probeLost;
    }

    @Override
    public int maxFrame() {
        return maxFrame;
    }

    @Override
    public byte[] exchange(byte[] frame) throws IOException {
        return Apdu.dataOf(transceive(Apdu.exchange(frame, maxFrame == TransferProtocol.LARGE_FRAME)));
    }

    /** Releases the connection; never throws. */
    public void close() {
        closeQuietly(iso);
    }

    /** IsoDep.transceive, with the RuntimeExceptions of a tag gone mid-call read as a lost link. */
    private byte[] transceive(byte[] apdu) throws IOException {
        try {
            return iso.transceive(apdu);
        } catch (SecurityException | IllegalStateException e) {
            throw new TagLostException(e.getMessage());
        }
    }

    private static void closeQuietly(IsoDep iso) {
        try {
            iso.close();
        } catch (IOException | RuntimeException ignored) {
            // A connection that fails to close holds nothing of the session.
        }
    }
}
