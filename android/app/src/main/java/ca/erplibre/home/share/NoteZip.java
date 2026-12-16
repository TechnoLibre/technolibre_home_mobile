package ca.erplibre.home.share;

import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;
import java.util.zip.Deflater;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * The zip of a shared note, written in one pass: the texts first (UTF-8,
 * compressed), then each source (file or content URI) read as a stream through a 64 KiB buffer, so
 * a file of several hundred MB never sits in memory. The files go in
 * uncompressed (Deflater.NO_COMPRESSION): photos, audio and video are
 * compressed formats already. Pure Java, no Android type.
 */
public final class NoteZip {

    /** Bytes read from a source, and written to the zip, at a time. */
    static final int BUFFER_BYTES = 64 * 1024;

    /** Longest name safeFileName gives, in chars. */
    static final int MAX_NAME = 80;

    private static final Pattern FORBIDDEN = Pattern.compile("[/\\\\:*?\"<>|\\p{Cntrl}]");
    private static final Pattern SPACES = Pattern.compile("[\\s\\p{Z}]+");

    private NoteZip() {}

    /** Where an entry's bytes come from: a file, or a content URI read through a ContentResolver. */
    public interface Source {
        /** The size in bytes, or -1 when unknown (the progress total then leaves it out). */
        long length() throws IOException;

        /** A new stream over the bytes; the caller closes it. */
        InputStream open() throws IOException;
    }

    /** The source of a plain file; a missing file fails at open(). */
    public static Source fileSource(File file) {
        return new Source() {
            @Override
            public long length() {
                return file.length();
            }

            @Override
            public InputStream open() throws IOException {
                return new FileInputStream(file);
            }
        };
    }

    /** A file to put in the zip under name (a path inside the zip, such as « media/a.jpg »). */
    public static final class Entry {
        final Source source;
        final String name;

        public Entry(Source source, String name) {
            this.source = source;
            this.name = name;
        }

        public Entry(File file, String name) {
            this(fileSource(file), name);
        }
    }

    /** A text written to the zip as UTF-8 under name. */
    public static final class Text {
        final String name;
        final String text;

        public Text(String name, String text) {
            this.name = name;
            this.text = text;
        }
    }

    /** Bytes written so far over the total of the texts and files, after each buffer. */
    public interface Progress {
        void onProgress(long done, long total);
    }

    /** The write was stopped by the cancelled flag or a thread interrupt. */
    public static final class CancelledException extends IOException {
        CancelledException() {
            super("cancelled");
        }
    }

    /**
     * Writes texts then files, in their order, to out (its parent folder is
     * created) and returns the zip's size in bytes. cancelled is read before
     * each buffer; once set, or once the thread is interrupted, the write
     * stops with CancelledException. On any failure, a missing source
     * included, out is deleted before the exception goes up. Two entries of
     * the same name fail (ZipException).
     */
    public static long write(List<Entry> files, List<Text> texts, File out, Progress progress,
                             AtomicBoolean cancelled) throws IOException {
        long total = 0;
        byte[][] encoded = new byte[texts.size()][];
        for (int i = 0; i < texts.size(); i++) {
            encoded[i] = texts.get(i).text.getBytes(StandardCharsets.UTF_8);
            total += encoded[i].length;
        }
        for (Entry e : files) total += Math.max(0, e.source.length());
        File parent = out.getParentFile();
        if (parent != null && !parent.isDirectory() && !parent.mkdirs()) {
            throw new IOException("cannot create " + parent.getName());
        }
        try (ZipOutputStream zip = new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(out), BUFFER_BYTES))) {
            long done = 0;
            for (int i = 0; i < texts.size(); i++) {
                checkCancelled(cancelled);
                zip.putNextEntry(new ZipEntry(texts.get(i).name));
                zip.write(encoded[i]);
                zip.closeEntry();
                done += encoded[i].length;
                progress.onProgress(done, total);
            }
            zip.setLevel(Deflater.NO_COMPRESSION);
            byte[] buffer = new byte[BUFFER_BYTES];
            for (Entry e : files) {
                checkCancelled(cancelled);
                try (InputStream in = e.source.open()) {
                    zip.putNextEntry(new ZipEntry(e.name));
                    for (int n; (n = in.read(buffer)) > 0; ) {
                        checkCancelled(cancelled);
                        zip.write(buffer, 0, n);
                        done += n;
                        progress.onProgress(done, total);
                    }
                    zip.closeEntry();
                }
            }
        } catch (IOException | RuntimeException e) {
            //noinspection ResultOfMethodCallIgnored
            out.delete();
            throw e;
        }
        return out.length();
    }

    private static void checkCancelled(AtomicBoolean cancelled) throws CancelledException {
        if (cancelled.get() || Thread.currentThread().isInterrupted()) throw new CancelledException();
    }

    /**
     * The zip file out names, inside shareDir: out must start with shareDir's
     * absolute path and a slash; what follows, less a final « .zip », is the
     * wanted name, cleaned by safeFileName, so no « / » or « .. » in it can
     * leave shareDir. Throws IllegalArgumentException for an out elsewhere.
     */
    public static File outFile(File shareDir, String out) {
        String prefix = shareDir.getAbsolutePath() + "/";
        if (out == null || !out.startsWith(prefix)) {
            throw new IllegalArgumentException("out must lie in the share folder");
        }
        String name = out.substring(prefix.length());
        if (name.toLowerCase(Locale.ROOT).endsWith(".zip")) name = name.substring(0, name.length() - 4);
        return new File(shareDir, safeFileName(name) + ".zip");
    }

    /**
     * The file path names directly inside shareDir: path must be shareDir's
     * absolute path, a slash, then a name holding no « / » that is neither
     * empty, « . » nor « .. ». Unlike outFile the name is taken as is, never
     * cleaned, so the file is the one already written there. Throws
     * IllegalArgumentException for a path elsewhere, in a subfolder, or
     * naming the folder itself or its parent.
     */
    public static File inShareDir(File shareDir, String path) {
        String prefix = shareDir.getAbsolutePath() + "/";
        if (path == null || !path.startsWith(prefix)) {
            throw new IllegalArgumentException("path must lie in the share folder");
        }
        String name = path.substring(prefix.length());
        if (name.isEmpty() || name.contains("/") || name.equals(".") || name.equals("..")) {
            throw new IllegalArgumentException("path must name a file of the share folder");
        }
        return new File(shareDir, name);
    }

    /**
     * A file name made from a note title: / \ : * ? " < > | and control
     * characters become _, each run of spaces one space, the ends trimmed,
     * then cut to MAX_NAME chars without splitting a surrogate pair. An
     * empty or null title gives « note ».
     */
    public static String safeFileName(String title) {
        if (title == null) return "note";
        String name = FORBIDDEN.matcher(title).replaceAll("_");
        name = SPACES.matcher(name).replaceAll(" ").trim();
        if (name.length() > MAX_NAME) {
            int end = Character.isHighSurrogate(name.charAt(MAX_NAME - 1)) ? MAX_NAME - 1 : MAX_NAME;
            name = name.substring(0, end).trim();
        }
        return name.isEmpty() ? "note" : name;
    }
}
