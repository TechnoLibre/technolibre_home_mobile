package ca.erplibre.home.track;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.util.logging.Level;
import java.util.logging.Logger;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * AES-GCM journal cipher over a 256-bit data key held in memory, so sealing
 * or opening a line is an in-process operation, not a Keystore call.
 *
 * <p>The data key is stored in a file, sealed under a key that never leaves
 * the Android Keystore (alias {@value #KEY_ALIAS}); {@link #open} unseals
 * it once per process, which is the only Keystore operation the journal
 * needs. A Keystore entry that exists but cannot be loaded or used is
 * deleted and generated again, and a data key file that no longer unseals
 * is replaced: lines sealed under the old data key then no longer open,
 * which is what a lost key means either way.
 *
 * <p>Each seal draws a fresh random 12-byte IV and prefixes it to the
 * ciphertext and its 16-byte tag.
 */
public final class KeystoreJournalCipher implements JournalCipher {

    private static final Logger LOG = Logger.getLogger(KeystoreJournalCipher.class.getName());

    static final String KEY_ALIAS = "erplibre_track_journal";
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int IV_BYTES = 12;
    private static final int TAG_BITS = 128;
    private static final int DATA_KEY_BYTES = 32;
    private static final SecureRandom RANDOM = new SecureRandom();

    private final SecretKey key;

    /** A cipher over the AES data key {@code key}. */
    KeystoreJournalCipher(SecretKey key) {
        this.key = key;
    }

    /**
     * The cipher over the data key stored in {@code keyFile}, created when
     * absent. Throws when the Keystore refuses even a newly generated key,
     * or when the key file cannot be read or written.
     */
    public static KeystoreJournalCipher open(File keyFile) throws GeneralSecurityException {
        try {
            try {
                return new KeystoreJournalCipher(dataKey(keyFile, keystoreKey()));
            } catch (GeneralSecurityException | RuntimeException e) {
                // ProviderException, among others, is a RuntimeException.
                LOG.log(Level.WARNING, "keystore key unusable, generated again: " + e.getClass().getSimpleName());
                deleteKeystoreKey();
                return new KeystoreJournalCipher(dataKey(keyFile, keystoreKey()));
            }
        } catch (IOException e) {
            throw new GeneralSecurityException("journal key file unreadable", e);
        } catch (RuntimeException e) {
            throw new GeneralSecurityException("keystore unusable", e);
        }
    }

    /**
     * The data key sealed in {@code keyFile} under {@code wrappingKey}. A file
     * that is absent, or whose content does not unseal, gets a new random
     * key sealed under {@code wrappingKey}, written through a temporary
     * file and a rename. Throws when sealing fails, which means the
     * wrapping key cannot be used.
     */
    static SecretKey dataKey(File keyFile, SecretKey wrappingKey)
            throws GeneralSecurityException, IOException {
        if (keyFile.exists()) {
            try {
                byte[] raw = decrypt(wrappingKey, readAll(keyFile));
                if (raw.length == DATA_KEY_BYTES) {
                    return new SecretKeySpec(raw, "AES");
                }
                LOG.log(Level.WARNING, "journal key of the wrong length, replaced");
            } catch (GeneralSecurityException e) {
                LOG.log(Level.WARNING, "journal key does not unseal, replaced: " + e.getClass().getSimpleName());
            }
        }
        byte[] raw = new byte[DATA_KEY_BYTES];
        RANDOM.nextBytes(raw);
        byte[] sealed = sealWithProviderIv(wrappingKey, raw);
        File dir = keyFile.getAbsoluteFile().getParentFile();
        if (dir != null && !dir.isDirectory() && !dir.mkdirs()) {
            throw new IOException("cannot create " + dir);
        }
        File tmp = new File(keyFile.getPath() + ".tmp");
        try (OutputStream out = new FileOutputStream(tmp)) {
            out.write(sealed);
        }
        if (!tmp.renameTo(keyFile)) {
            tmp.delete();
            throw new IOException("cannot replace " + keyFile);
        }
        return new SecretKeySpec(raw, "AES");
    }

    /** The Keystore key, generated when the alias is absent. */
    private static SecretKey keystoreKey() throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance(KEYSTORE);
        store.load(null);
        KeyStore.Entry entry = store.getEntry(KEY_ALIAS, null);
        if (entry instanceof KeyStore.SecretKeyEntry) {
            return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
        }
        if (entry != null) {
            throw new GeneralSecurityException("keystore entry is not a secret key");
        }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(new KeyGenParameterSpec.Builder(
                KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return generator.generateKey();
    }

    private static void deleteKeystoreKey() throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance(KEYSTORE);
        store.load(null);
        store.deleteEntry(KEY_ALIAS);
    }

    @Override
    public byte[] encrypt(byte[] plain) throws GeneralSecurityException {
        byte[] iv = new byte[IV_BYTES];
        RANDOM.nextBytes(iv);
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.ENCRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, iv));
        return join(iv, cipher.doFinal(plain));
    }

    @Override
    public byte[] decrypt(byte[] sealed) throws GeneralSecurityException {
        return decrypt(key, sealed);
    }

    private static byte[] decrypt(SecretKey key, byte[] sealed) throws GeneralSecurityException {
        if (sealed.length < IV_BYTES + TAG_BITS / 8) {
            throw new GeneralSecurityException("sealed value too short");
        }
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, sealed, 0, IV_BYTES));
        return cipher.doFinal(sealed, IV_BYTES, sealed.length - IV_BYTES);
    }

    /**
     * Seals with an IV the provider draws: a Keystore key refuses an IV
     * chosen by the caller.
     */
    private static byte[] sealWithProviderIv(SecretKey key, byte[] plain) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.ENCRYPT_MODE, key);
        byte[] iv = cipher.getIV();
        if (iv == null || iv.length != IV_BYTES) {
            throw new GeneralSecurityException("unexpected GCM IV length");
        }
        return join(iv, cipher.doFinal(plain));
    }

    /** java.nio.file.Files needs API 26; minSdk is 24. */
    private static byte[] readAll(File file) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (InputStream in = new FileInputStream(file)) {
            byte[] buffer = new byte[256];
            int n;
            while ((n = in.read(buffer)) > 0) {
                out.write(buffer, 0, n);
            }
        }
        return out.toByteArray();
    }

    private static byte[] join(byte[] iv, byte[] body) {
        byte[] sealed = new byte[IV_BYTES + body.length];
        System.arraycopy(iv, 0, sealed, 0, IV_BYTES);
        System.arraycopy(body, 0, sealed, IV_BYTES, body.length);
        return sealed;
    }
}
