package ca.erplibre.home.track;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.ArrayList;
import java.util.List;
import java.util.logging.Level;
import java.util.logging.Logger;
import java.util.regex.Pattern;

/**
 * Per-entry journal of track points, encrypted at rest.
 *
 * <p>File {@code <dir>/<entryId>.journal} holds one line per point:
 * {@code <seq> <base64>}, the point's {@code seq} in clear, a space, then
 * the point's JSON sealed by the {@link JournalCipher}. The clear
 * {@code seq} lets {@link #ackUpTo} and {@link #lastSeq} work without
 * decrypting anything; it tells how many points there are, never where.
 * Appending never rewrites earlier lines, so a process killed
 * mid-recording loses at most the line being written. {@link #ackUpTo}
 * rewrites the file through a temporary file and a rename, keeping the
 * lines whose {@code seq} is above the acknowledged one, and deletes the
 * file once nothing is left.
 *
 * <p>{@link #read} skips, and logs at WARNING, a line that does not
 * decrypt (modified, or sealed under a lost key) or whose sealed
 * {@code seq} differs from its clear one; {@link #ackUpTo} drops a line
 * without a readable {@code seq} prefix. Logging goes through
 * java.util.logging, which Android forwards to logcat and JUnit can run.
 *
 * <p>The file is touched under the journal's monitor: the service appends
 * from the main thread while the plugin reads and acknowledges. {@link
 * #read} copies the lines under it and decrypts them after releasing it,
 * so an append never waits on a decryption.
 */
public final class TrackJournal {

    private static final Logger LOG = Logger.getLogger(TrackJournal.class.getName());
    private static final Pattern ENTRY_ID = Pattern.compile("[A-Za-z0-9_-]{1,128}");
    private static final String SUFFIX = ".journal";

    private final File dir;
    private final JournalCipher cipher;

    public TrackJournal(File dir, JournalCipher cipher) {
        this.dir = dir;
        this.cipher = cipher;
    }

    /** Appends {@code point}, which must carry a {@code seq}. */
    public synchronized void append(String entryId, JSONObject point)
            throws IOException, GeneralSecurityException, JSONException {
        File file = fileOf(entryId);
        if (!dir.isDirectory() && !dir.mkdirs()) {
            throw new IOException("cannot create " + dir);
        }
        String line = point.getLong("seq") + " " + JournalBase64.encode(
                cipher.encrypt(point.toString().getBytes(StandardCharsets.UTF_8)));
        try (OutputStream out = new FileOutputStream(file, true)) {
            out.write((line + "\n").getBytes(StandardCharsets.US_ASCII));
        }
    }

    /**
     * Points in file order; empty when the entry has no journal. The lines
     * are copied under the monitor and decrypted outside it.
     */
    public List<JSONObject> read(String entryId) throws IOException {
        File file = fileOf(entryId);
        List<String> snapshot;
        synchronized (this) {
            snapshot = lines(file);
        }
        List<JSONObject> points = new ArrayList<>();
        for (String line : snapshot) {
            JSONObject point = open(line);
            if (point != null) {
                points.add(point);
            }
        }
        return points;
    }

    /**
     * The clear {@code seq} of the last line that has one, or 0. Points are
     * appended in {@code seq} order.
     */
    public synchronized long lastSeq(String entryId) throws IOException {
        List<String> lines = lines(fileOf(entryId));
        for (int i = lines.size() - 1; i >= 0; i--) {
            Long seq = seqOf(lines.get(i));
            if (seq != null) {
                return seq;
            }
        }
        return 0L;
    }

    public synchronized void ackUpTo(String entryId, long seq) throws IOException {
        File file = fileOf(entryId);
        List<String> kept = new ArrayList<>();
        for (String line : lines(file)) {
            Long lineSeq = seqOf(line);
            if (lineSeq != null && lineSeq > seq) {
                kept.add(line);
            }
        }
        if (kept.isEmpty()) {
            if (file.exists() && !file.delete()) {
                throw new IOException("cannot delete " + file);
            }
            return;
        }
        File tmp = new File(dir, entryId + SUFFIX + ".tmp");
        try (Writer out = new OutputStreamWriter(new FileOutputStream(tmp), StandardCharsets.US_ASCII)) {
            for (String line : kept) {
                out.write(line);
                out.write('\n');
            }
        }
        if (!tmp.renameTo(file)) {
            tmp.delete();
            throw new IOException("cannot replace " + file);
        }
    }

    public synchronized void delete(String entryId) {
        fileOf(entryId).delete();
    }

    /** Letters, digits, '-' and '_', 1 to 128 of them: a plain file name. */
    public static boolean isValidEntryId(String entryId) {
        return entryId != null && ENTRY_ID.matcher(entryId).matches();
    }

    private File fileOf(String entryId) {
        if (!isValidEntryId(entryId)) {
            throw new IllegalArgumentException("invalid entry id");
        }
        return new File(dir, entryId + SUFFIX);
    }

    private static List<String> lines(File file) throws IOException {
        List<String> lines = new ArrayList<>();
        if (!file.exists()) {
            return lines;
        }
        try (BufferedReader in = new BufferedReader(
                new InputStreamReader(new FileInputStream(file), StandardCharsets.US_ASCII))) {
            String line;
            while ((line = in.readLine()) != null) {
                if (!line.isEmpty()) {
                    lines.add(line);
                }
            }
        }
        return lines;
    }

    /** The clear {@code seq} prefix of {@code line}, or null when it has none. */
    private static Long seqOf(String line) {
        int space = line.indexOf(' ');
        if (space <= 0) {
            return null;
        }
        try {
            return Long.parseLong(line.substring(0, space));
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /**
     * The point sealed in {@code line}, or null (logged) when it cannot be
     * opened or its sealed {@code seq} is not its clear one.
     */
    private JSONObject open(String line) {
        Long seq = seqOf(line);
        if (seq == null) {
            LOG.log(Level.WARNING, "journal line skipped: no seq prefix");
            return null;
        }
        try {
            byte[] plain = cipher.decrypt(JournalBase64.decode(line.substring(line.indexOf(' ') + 1)));
            JSONObject point = new JSONObject(new String(plain, StandardCharsets.UTF_8));
            if (point.optLong("seq", Long.MIN_VALUE) != seq) {
                LOG.log(Level.WARNING, "journal line skipped: seq mismatch");
                return null;
            }
            return point;
        } catch (GeneralSecurityException | IllegalArgumentException | JSONException e) {
            LOG.log(Level.WARNING, "journal line skipped: " + e.getClass().getSimpleName());
            return null;
        }
    }
}
