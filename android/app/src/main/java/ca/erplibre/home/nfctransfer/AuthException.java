package ca.erplibre.home.nfctransfer;

/**
 * A sealed frame whose AES-GCM tag does not verify: wrong key, wrong
 * direction, wrong session, or a byte of header, ciphertext or tag altered.
 * No part of the plaintext is ever returned with it.
 */
public final class AuthException extends Exception {

    private static final long serialVersionUID = 1L;

    public AuthException(String message, Throwable cause) {
        super(message, cause);
    }
}
