package ca.erplibre.home.nfctransfer;

import java.io.File;

/**
 * A file ready to send: the sender's own copy (never written again once
 * this object exists), its display name, the MIME type read from its bytes,
 * its size and its SHA-256. The OFFER is built from these values only, so
 * every OFFER of the file carries the same plaintext.
 */
public final class SendFile {

    public final String sendId;
    public final File file;
    public final String name;
    public final String mime;
    public final long size;
    private final byte[] sha256;

    /** size within 1..MAX_FILE_BYTES and a 32-byte sha256, else IllegalArgumentException. */
    public SendFile(String sendId, File file, String name, String mime, long size, byte[] sha256) {
        if (size < 1 || size > TransferProtocol.MAX_FILE_BYTES) throw new IllegalArgumentException("size " + size);
        if (sha256 == null || sha256.length != TransferProtocol.SHA256_BYTES) {
            throw new IllegalArgumentException("sha256 is not 32 bytes");
        }
        this.sendId = sendId;
        this.file = file;
        this.name = name;
        this.mime = mime;
        this.size = size;
        this.sha256 = sha256.clone();
    }

    /** A copy of the file's SHA-256. */
    public byte[] sha256() {
        return sha256.clone();
    }
}
