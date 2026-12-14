package ca.erplibre.home;

import ca.erplibre.home.notefile.NoteFileCopy;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * A Whisper or MarianMT model imported from a file the user picked, for a
 * phone with no internet. Each import is written beside the model first
 * (« target.import », « dir.import »), checked there, and moved onto the
 * model only once complete and valid: a file that is not a model, or a zip
 * missing a file, leaves the model in place as it was, so the next
 * transcription or translation never loads a broken file in native code.
 * Pure Java, no Android type, so plain JUnit runs it.
 */
public final class ModelImport {

    /** whisper.cpp's file magic 0x67676d6c, as its first four bytes on disk (little-endian). */
    private static final byte[] WHISPER_MAGIC = {0x6c, 0x6d, 0x67, 0x67};

    private ModelImport() {}

    /**
     * Copies in to « target.import », requires whisper.cpp's file magic in
     * its first four bytes, then renames it onto target. A wrong magic
     * throws IOException("not a whisper.cpp model"); a failed copy throws
     * the copy's own exception. On any failure the staging file is deleted
     * and target is left as it was. in is not closed.
     */
    public static void importWhisper(InputStream in, File target) throws IOException {
        File staging = new File(target.getPath() + ".import");
        try {
            NoteFileCopy.copy(in, -1, staging, (d, t) -> {}, new AtomicBoolean());
            if (!hasWhisperMagic(staging)) throw new IOException("not a whisper.cpp model");
            if (!staging.renameTo(target)) throw new IOException("cannot rename to " + target.getName());
        } catch (IOException | RuntimeException e) {
            //noinspection ResultOfMethodCallIgnored
            staging.delete();
            throw e;
        }
    }

    private static boolean hasWhisperMagic(File f) throws IOException {
        byte[] head = new byte[WHISPER_MAGIC.length];
        int read = 0;
        try (InputStream in = new FileInputStream(f)) {
            while (read < head.length) {
                int n = in.read(head, read, head.length - read);
                if (n < 0) break;
                read += n;
            }
        }
        return read == head.length && Arrays.equals(head, WHISPER_MAGIC);
    }

    /**
     * Reads zip and keeps each entry whose base name (after the last « / »
     * or « \ ») is one of names, wherever it sits, so a zip of the model
     * folder works as well as a flat one. A kept entry is written to
     * « dir.import/<name> », never under the entry's own path, so no entry
     * can write outside it. A name missing, or found twice, throws
     * IOException("missing <name>") or ("duplicate <name>"), « dir.import »
     * is deleted and dir is left as it was. On success the old dir and its
     * files are deleted and « dir.import » is renamed onto dir. zip is
     * closed once read, which frees the zip reader's native inflater.
     */
    public static void importMarianZip(InputStream zip, File dir, String[] names) throws IOException {
        File staging = new File(dir.getPath() + ".import");
        deleteTree(staging);
        try {
            if (!staging.mkdirs()) throw new IOException("cannot create " + staging.getName());
            Set<String> wanted = new HashSet<>(Arrays.asList(names));
            Set<String> seen = new HashSet<>();
            try (ZipInputStream in = new ZipInputStream(zip)) {
                ZipEntry entry;
                while ((entry = in.getNextEntry()) != null) {
                    if (entry.isDirectory()) continue;
                    String name = baseName(entry.getName());
                    if (!wanted.contains(name)) continue;
                    if (!seen.add(name)) throw new IOException("duplicate " + name);
                    NoteFileCopy.copy(in, -1, new File(staging, name), (d, t) -> {}, new AtomicBoolean());
                }
            }
            for (String name : names) {
                if (!seen.contains(name)) throw new IOException("missing " + name);
            }
            deleteTree(dir);
            if (dir.exists()) throw new IOException("cannot delete " + dir.getName());
            if (!staging.renameTo(dir)) throw new IOException("cannot rename to " + dir.getName());
        } catch (IOException | RuntimeException e) {
            deleteTree(staging);
            throw e;
        }
    }

    /** The part of a zip entry's path after its last « / » or « \ ». */
    private static String baseName(String path) {
        int cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
        return path.substring(cut + 1);
    }

    /** Deletes f, and its files and folders first when it is a folder; no error when absent. */
    private static void deleteTree(File f) {
        File[] children = f.listFiles();
        if (children != null) for (File c : children) deleteTree(c);
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }
}
