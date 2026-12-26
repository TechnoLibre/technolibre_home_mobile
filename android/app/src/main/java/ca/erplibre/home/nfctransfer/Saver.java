package ca.erplibre.home.nfctransfer;

import java.io.File;

/**
 * Puts a verified file where the user finds it (the pictures or the music
 * of the phone). Called only once the SHA-256 and the type read from the
 * bytes agree with the offer; the caller deletes its own copy afterwards,
 * whatever the outcome.
 */
public interface Saver {

    /** Copies plain as fileName with the sniffed type; SaveException with « save_failed » or « storage_denied ». */
    Saved save(File plain, ContentSniff.Type type, String fileName) throws SaveException;

    /** Where the file went: its content URI (null while not known yet), its final name (renamed when the name was taken) and its type. */
    final class Saved {
        public final String uri;
        public final String name;
        public final String mime;

        public Saved(String uri, String name, String mime) {
            this.uri = uri;
            this.name = name;
            this.mime = mime;
        }
    }

    /** The file could not be saved; reason is « save_failed » or « storage_denied ». */
    final class SaveException extends Exception {

        private static final long serialVersionUID = 1L;

        public final String reason;

        public SaveException(String reason) {
            super(reason);
            this.reason = reason;
        }
    }
}
