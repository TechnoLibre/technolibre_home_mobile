package ca.erplibre.home.nfctransfer;

import java.io.EOFException;
import java.io.IOException;
import java.io.RandomAccessFile;

/**
 * Random access to the bytes of one file whose length does not change while
 * it is read: the sender's immutable copy, or a received file once decrypted.
 * The content checks read through it, so the JVM tests run them on a byte
 * array and the phone on a file. Not thread-safe: one reader at a time.
 */
public interface ByteSource {

    /** Number of bytes of the source. */
    long length();

    /**
     * Reads up to {@code len} bytes at {@code offset} into {@code b} from
     * {@code off}; answers the number read, or -1 when {@code offset} is at or
     * past the end.
     */
    int read(long offset, byte[] b, int off, int len) throws IOException;

    /**
     * Fills {@code b[off .. off + len)} from {@code offset}, or throws
     * {@link EOFException} when the source ends first.
     */
    default void readFully(long offset, byte[] b, int off, int len) throws IOException {
        int done = 0;
        while (done < len) {
            int n = read(offset + done, b, off + done, len - done);
            if (n <= 0) throw new EOFException("source ends at " + (offset + done));
            done += n;
        }
    }

    /**
     * A source over an open file. Its length is read once, here: the file is
     * one that no longer changes. The caller keeps the file open while the
     * source is used and closes it.
     */
    static ByteSource of(RandomAccessFile f) throws IOException {
        final long length = f.length();
        return new ByteSource() {
            @Override
            public long length() {
                return length;
            }

            @Override
            public int read(long offset, byte[] b, int off, int len) throws IOException {
                if (offset < 0) throw new IOException("offset " + offset);
                if (offset >= length) return -1;
                f.seek(offset);
                return f.read(b, off, (int) Math.min(len, length - offset));
            }
        };
    }

    /** A source over an array, not copied: the caller does not change it while it is read. */
    static ByteSource of(byte[] data) {
        return new ByteSource() {
            @Override
            public long length() {
                return data.length;
            }

            @Override
            public int read(long offset, byte[] b, int off, int len) throws IOException {
                if (offset < 0) throw new IOException("offset " + offset);
                if (offset >= data.length) return -1;
                int n = (int) Math.min(len, data.length - offset);
                System.arraycopy(data, (int) offset, b, off, n);
                return n;
            }
        };
    }
}
