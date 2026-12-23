package ca.erplibre.home.nfctransfer;

import java.io.File;
import java.util.Set;

/**
 * The work folder of the transfer, getNoBackupFilesDir()/nfctransfer:
 * private to the app, outside backups, and never emptied by the system
 * under storage pressure. out/ holds the sender's copies
 * (« sendId.bin »), in/ the receiver's encrypted segments and decrypted
 * file (« sessionId.part », « sessionId.plain »). Keys live in memory
 * only, so a file whose id no live session holds can never be used again.
 */
public final class TransferCache {

    public static final String OUT = "out";
    public static final String IN = "in";

    private TransferCache() {}

    /** workDir/sub, created when missing. */
    public static File dir(File workDir, String sub) {
        File d = new File(workDir, sub);
        if (!d.isDirectory() && !d.mkdirs() && !d.isDirectory()) {
            throw new IllegalStateException("cannot create " + d);
        }
        return d;
    }

    /**
     * Deletes every file of root/out and root/in whose stem (the name up to
     * its first dot) is not in liveIds; other files of root stay. Answers
     * how many were deleted; a missing folder counts 0.
     */
    public static int sweep(File root, Set<String> liveIds) {
        int deleted = 0;
        for (String sub : new String[] {OUT, IN}) {
            File[] files = new File(root, sub).listFiles();
            if (files == null) continue;
            for (File f : files) {
                if (!f.isFile() || liveIds.contains(stem(f.getName()))) continue;
                if (f.delete()) deleted++;
            }
        }
        return deleted;
    }

    static String stem(String name) {
        int dot = name.indexOf('.');
        return dot < 0 ? name : name.substring(0, dot);
    }
}
