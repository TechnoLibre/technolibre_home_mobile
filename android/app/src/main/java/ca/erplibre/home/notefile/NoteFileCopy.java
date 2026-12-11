package ca.erplibre.home.notefile;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * A stream copied into a file of the app: the bytes go through a 64 KiB
 * buffer to « target.part », which is renamed to target only once
 * complete, so a file of several GB never sits in memory and target never
 * holds a partial copy. Pure Java, no Android type.
 */
public final class NoteFileCopy {

    /** Bytes read from the source, and written to the part file, at a time. */
    static final int BUFFER_BYTES = 64 * 1024;

    private NoteFileCopy() {}

    /** Bytes written so far over the total given to copy (-1 when unknown), after each buffer. */
    public interface Progress {
        void onProgress(long done, long total);
    }

    /** The copy was stopped by the cancelled flag or a thread interrupt. */
    public static final class CancelledException extends IOException {
        CancelledException() {
            super("cancelled");
        }
    }

    /**
     * Copies in to target (its parent folder is created) and returns the
     * bytes written. total is only passed on to progress. cancelled and the
     * thread's interrupt are read before each buffer; once set, the copy
     * stops with CancelledException. On any failure the part file is
     * deleted before the exception goes up, and a target already there is
     * left untouched; on success it is replaced. in is not closed.
     */
    public static long copy(InputStream in, long total, File target, Progress progress,
                            AtomicBoolean cancelled) throws IOException {
        File parent = target.getParentFile();
        if (parent != null && !parent.isDirectory() && !parent.mkdirs()) {
            throw new IOException("cannot create " + parent.getName());
        }
        File part = new File(target.getPath() + ".part");
        long done = 0;
        try {
            try (OutputStream out = new FileOutputStream(part)) {
                byte[] buffer = new byte[BUFFER_BYTES];
                while (true) {
                    if (cancelled.get() || Thread.currentThread().isInterrupted()) throw new CancelledException();
                    int n = in.read(buffer);
                    if (n < 0) break;
                    out.write(buffer, 0, n);
                    done += n;
                    progress.onProgress(done, total);
                }
            }
            if (!part.renameTo(target)) throw new IOException("cannot rename to " + target.getName());
        } catch (IOException | RuntimeException e) {
            //noinspection ResultOfMethodCallIgnored
            part.delete();
            throw e;
        }
        return done;
    }
}
