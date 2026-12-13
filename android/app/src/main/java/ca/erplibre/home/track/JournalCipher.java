package ca.erplibre.home.track;

import java.security.GeneralSecurityException;

/**
 * Seals one journal line. A sealed value is the 12-byte IV followed by the
 * AES-GCM ciphertext and its 16-byte tag; {@link #decrypt} throws when the
 * value was modified or sealed under another key.
 */
public interface JournalCipher {
    byte[] encrypt(byte[] plain) throws GeneralSecurityException;

    byte[] decrypt(byte[] sealed) throws GeneralSecurityException;
}
