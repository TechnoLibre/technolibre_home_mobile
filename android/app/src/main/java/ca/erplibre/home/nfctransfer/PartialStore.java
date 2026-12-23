package ca.erplibre.home.nfctransfer;

import java.io.Closeable;
import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.util.BitSet;

/**
 * The segments of one incoming file as they arrived: still encrypted
 * (ciphertext ‖ GCM tag of each DATA), so nothing readable sits on disk
 * before the whole file is verified. Slot i lives at offset i ×
 * (segmentSize + GCM_TAG_BYTES) of the part file, the last slot shorter;
 * which slots are filled is kept in memory only.
 *
 * put refuses a body whose length is not the one of its slot, so a slot
 * never spills into its neighbour. Not thread-safe: the receive session
 * calls it under its own lock.
 */
public final class PartialStore implements Closeable {

    private final File part;
    private final int segmentSize;
    private final long segmentCount;
    private final long size;
    private final RandomAccessFile file;
    private final BitSet stored = new BitSet();
    private long storedBytes;

    /**
     * Opens (and creates) part for size bytes cut into segmentCount
     * segments of segmentSize. segmentCount must be ⌈size / segmentSize⌉
     * and at most MAX_SEGMENTS, else IllegalArgumentException.
     */
    public PartialStore(File part, int segmentSize, long segmentCount, long size) throws IOException {
        if (segmentSize < 1 || size < 1 || segmentCount > TransferProtocol.MAX_SEGMENTS
            || segmentCount != (size + segmentSize - 1) / segmentSize) {
            throw new IllegalArgumentException("segments " + segmentCount + " × " + segmentSize + " for " + size);
        }
        this.part = part;
        this.segmentSize = segmentSize;
        this.segmentCount = segmentCount;
        this.size = size;
        this.file = new RandomAccessFile(part, "rw");
    }

    /** Plaintext length of segment i of a file of size bytes in segments of segmentSize. */
    static int plainLen(int segmentSize, long segmentCount, long size, long i) {
        if (i < 0 || i >= segmentCount) throw new IllegalArgumentException("segment " + i);
        return i == segmentCount - 1 ? (int) (size - (segmentCount - 1) * (long) segmentSize) : segmentSize;
    }

    public int expectedPlainLen(long i) {
        return plainLen(segmentSize, segmentCount, size, i);
    }

    /** Stores the sealed body (ciphertext ‖ tag) of segment i; another length → IllegalArgumentException, nothing written. */
    public void put(long i, byte[] sealedBody) throws IOException {
        int expected = expectedPlainLen(i) + TransferProtocol.GCM_TAG_BYTES;
        if (sealedBody == null || sealedBody.length != expected) {
            throw new IllegalArgumentException("segment " + i + ": " + (sealedBody == null ? 0 : sealedBody.length)
                + " bytes instead of " + expected);
        }
        file.seek(slot(i));
        file.write(sealedBody);
        if (!stored.get((int) i)) {
            stored.set((int) i);
            storedBytes += expectedPlainLen(i);
        }
    }

    public boolean has(long i) {
        return i >= 0 && i < segmentCount && stored.get((int) i);
    }

    /** The first segment not stored yet, or -1 once every segment is. */
    public long firstMissing() {
        int n = stored.nextClearBit(0);
        return n >= segmentCount ? -1 : n;
    }

    /** Plaintext bytes of the stored segments. */
    public long storedBytes() {
        return storedBytes;
    }

    /** The sealed body of a stored segment; a segment not stored → IllegalStateException. */
    public byte[] get(long i) throws IOException {
        if (!has(i)) throw new IllegalStateException("segment " + i + " not stored");
        byte[] b = new byte[expectedPlainLen(i) + TransferProtocol.GCM_TAG_BYTES];
        file.seek(slot(i));
        file.readFully(b);
        return b;
    }

    @Override
    public void close() {
        try {
            file.close();
        } catch (IOException ignored) {
            // The file is deleted or verified next; a failed close loses nothing.
        }
    }

    /** Closes and deletes the part file. */
    public void delete() {
        close();
        if (part.exists() && !part.delete()) part.deleteOnExit();
    }

    private long slot(long i) {
        return i * (segmentSize + (long) TransferProtocol.GCM_TAG_BYTES);
    }
}
