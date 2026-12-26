package ca.erplibre.home.nfctransfer;

import java.io.File;
import java.io.FileOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;
import java.util.List;

/**
 * The pure part of preparing a file to send: which local files may be
 * sent, the one copy into the work folder (hashed and counted while it is
 * written), the bounds of that copy, and the name the offer announces.
 * The plugin opens the streams and reads the provider's columns.
 *
 * A provider's stream may stall, or trickle bytes and never end: the
 * plugin reads it through Watched, which it cuts once STALL_MS pass with
 * no byte, or at once when a newer prepareSend or a cancel makes the copy
 * useless. A cut closes the source, which on Android ends a read blocked
 * on its descriptor, and every read after it throws, so copy deletes the
 * partial file instead of keeping a truncated one.
 */
public final class SendPrep {

    /** Free space kept besides the copy. */
    static final long SPACE_MARGIN_BYTES = 8L * 1024 * 1024;

    /** The announced name when neither the provider nor the path gives a usable one. */
    static final String FALLBACK_NAME = "fichier";

    /** The longest wait for a byte of the source before the copy is cut. */
    static final long STALL_MS = 30_000L;

    private static final int BUFFER = 64 * 1024;

    private SendPrep() {}

    /**
     * The source of a copy, whose reads another thread may end: cut closes
     * it, and cutIfStalled does so once STALL_MS pass since it was opened
     * or since its last byte. After a cut, every read throws, including
     * one that the source ends quietly with -1.
     */
    public static final class Watched extends FilterInputStream {
        private final Clock clock;
        private volatile long lastByteAt;
        private volatile boolean cut;

        public Watched(InputStream in, Clock clock) {
            super(in);
            this.clock = clock;
            this.lastByteAt = clock.now();
        }

        @Override
        public int read() throws IOException {
            checkCut();
            int b = super.read();
            checkCut();
            if (b >= 0) lastByteAt = clock.now();
            return b;
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            checkCut();
            int n = super.read(b, off, len);
            checkCut();
            if (n > 0) lastByteAt = clock.now();
            return n;
        }

        /** Closes the source, once; the reads in progress and to come throw. */
        public void cut() {
            if (cut) return;
            cut = true;
            try {
                in.close();
            } catch (IOException e) {
                // Closed or not, the cut flag already fails every read.
            }
        }

        /** Cuts the copy when no byte came for more than STALL_MS; true once it is cut. */
        public boolean cutIfStalled() {
            if (!cut && clock.now() - lastByteAt > STALL_MS) cut();
            return cut;
        }

        private void checkCut() throws IOException {
            if (cut) throw new IOException("copy cut");
        }
    }

    /** What copy wrote: the byte count, the SHA-256 and the first SNIFF_BYTES bytes. */
    public static final class Copied {
        public final long size;
        private final byte[] sha256;
        private final byte[] head;

        Copied(long size, byte[] sha256, byte[] head) {
            this.size = size;
            this.sha256 = sha256;
            this.head = head;
        }

        public byte[] sha256() {
            return sha256.clone();
        }

        public byte[] head() {
            return head.clone();
        }
    }

    /** The source had more than cap bytes; the partial copy is already deleted. */
    public static final class TooLarge extends IOException {

        private static final long serialVersionUID = 1L;

        public final long cap;

        TooLarge(long cap) {
            super("more than " + cap + " bytes");
            this.cap = cap;
        }
    }

    /**
     * True when f lies under one of roots, both read as canonical paths
     * (« .. » and links resolved first). A root's sibling that shares its
     * prefix (files2 next to files) and a root itself are not under it; a
     * null root is skipped.
     */
    public static boolean allowedFile(File f, List<File> roots) {
        if (f == null || roots == null) return false;
        String path;
        try {
            path = f.getCanonicalPath();
        } catch (IOException e) {
            return false;
        }
        for (File root : roots) {
            if (root == null) continue;
            String base;
            try {
                base = root.getCanonicalPath();
            } catch (IOException e) {
                continue;
            }
            String prefix = base.endsWith(File.separator) ? base : base + File.separator;
            if (path.startsWith(prefix) && path.length() > prefix.length()) return true;
        }
        return false;
    }

    /**
     * Copies in to out, at most cap bytes, while hashing it. One byte past
     * cap deletes out and throws TooLarge; any other IOException deletes
     * out too. The stream is not closed here.
     */
    public static Copied copy(InputStream in, File out, long cap) throws IOException {
        MessageDigest sha = sha256();
        byte[] head = new byte[ContentSniff.SNIFF_BYTES];
        int headLen = 0;
        long total = 0;
        boolean ok = false;
        try (OutputStream os = new FileOutputStream(out)) {
            byte[] buf = new byte[BUFFER];
            int n;
            while ((n = in.read(buf)) > 0) {
                if (total + n > cap) throw new TooLarge(cap);
                if (headLen < head.length) {
                    int k = Math.min(n, head.length - headLen);
                    System.arraycopy(buf, 0, head, headLen, k);
                    headLen += k;
                }
                sha.update(buf, 0, n);
                os.write(buf, 0, n);
                total += n;
            }
            ok = true;
        } finally {
            if (!ok && !out.delete() && out.exists()) out.deleteOnExit();
        }
        return new Copied(total, sha.digest(), Arrays.copyOf(head, headLen));
    }

    /**
     * The cap of a copy into a folder with usable free bytes: the largest
     * file the protocol carries, or less when the space minus the margin is
     * smaller (never below 0).
     */
    public static long cap(long usable) {
        return Math.max(0, Math.min(TransferProtocol.MAX_FILE_BYTES, usable - SPACE_MARGIN_BYTES));
    }

    /** Why a copy stopped at cap: « too_large » at the protocol's bound, « no_space » below it. */
    public static String overCap(long cap) {
        return cap >= TransferProtocol.MAX_FILE_BYTES ? "too_large" : "no_space";
    }

    /**
     * The refusal known before copying, from the size the provider gives
     * (negative when it gives none): « too_large » past MAX_FILE_BYTES,
     * « no_space » when usable is below the size plus the margin, else null.
     */
    public static String precheck(long knownSize, long usable) {
        if (knownSize < 0) return null;
        if (knownSize > TransferProtocol.MAX_FILE_BYTES) return "too_large";
        if (usable < knownSize + SPACE_MARGIN_BYTES) return "no_space";
        return null;
    }

    /**
     * The name the offer announces: the provider's display name, else the
     * last segment of path, each through SafeName.display; FALLBACK_NAME
     * when both are empty once cleaned.
     */
    public static String nameFrom(String displayName, String path) {
        String name = displayName == null ? "" : SafeName.display(displayName);
        if (name.isEmpty() && path != null) {
            int slash = path.lastIndexOf('/');
            name = SafeName.display(slash >= 0 ? path.substring(slash + 1) : path);
        }
        return name.isEmpty() ? FALLBACK_NAME : name;
    }

    private static MessageDigest sha256() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is part of every Java platform", e);
        }
    }
}
