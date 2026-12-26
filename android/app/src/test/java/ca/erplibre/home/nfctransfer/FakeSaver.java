package ca.erplibre.home.nfctransfer;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;

/**
 * A Saver that copies the verified file into a test folder and records
 * each call as « mime:name ». failWith makes the next calls throw a
 * SaveException with that reason.
 */
final class FakeSaver implements Saver {

    private final File outDir;
    final List<String> calls = new ArrayList<>();
    String failWith;
    byte[] lastBytes;

    FakeSaver(File outDir) {
        this.outDir = outDir;
    }

    @Override
    public synchronized Saved save(File plain, ContentSniff.Type type, String fileName) throws SaveException {
        calls.add(type.mime + ":" + fileName);
        if (failWith != null) throw new SaveException(failWith);
        try {
            lastBytes = Files.readAllBytes(plain.toPath());
            Files.write(new File(outDir, fileName).toPath(), lastBytes);
        } catch (IOException e) {
            throw new SaveException("save_failed");
        }
        return new Saved("content://test/" + calls.size(), fileName, type.mime);
    }
}
