package ca.erplibre.home.nfctransfer;

import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;

/** Random read access to the bytes of the file being sent. */
public interface SegmentSource {

    /** Exactly len bytes from offset; fewer available → IOException. */
    byte[] read(long offset, int len) throws IOException;

    /** Releases the file; never throws, and a second call does nothing. */
    void close();

    /** The file opened read-only. */
    static SegmentSource of(File f) throws IOException {
        final RandomAccessFile raf = new RandomAccessFile(f, "r");
        return new SegmentSource() {
            @Override
            public byte[] read(long offset, int len) throws IOException {
                byte[] out = new byte[len];
                raf.seek(offset);
                raf.readFully(out);
                return out;
            }

            @Override
            public void close() {
                try {
                    raf.close();
                } catch (IOException ignored) {
                    // A read-only file that fails to close holds no data to lose.
                }
            }
        };
    }
}
