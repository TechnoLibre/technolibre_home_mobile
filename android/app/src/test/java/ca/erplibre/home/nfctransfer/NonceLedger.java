package ca.erplibre.home.nfctransfer;

import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Records every AES-GCM seal of the process as (key, nonce) → SHA-256 of
 * the plaintext, through TransferCrypto.sealObserver, and lists each
 * (key, nonce) that is sealed again with another plaintext. install sets it
 * as the observer; close removes it.
 */
final class NonceLedger implements TransferCrypto.SealObserver, AutoCloseable {

    private final Map<String, String> seen = new HashMap<>();
    private final List<String> conflicts = new ArrayList<>();
    private int seals;

    static NonceLedger install() {
        NonceLedger l = new NonceLedger();
        TransferCrypto.sealObserver = l;
        return l;
    }

    @Override
    public synchronized void sealed(byte[] key, byte[] nonce, byte[] plaintext) {
        seals++;
        String at = hex(key) + ":" + hex(nonce);
        String digest = hex(sha256(plaintext));
        String before = seen.putIfAbsent(at, digest);
        if (before != null && !before.equals(digest)) conflicts.add(at);
    }

    synchronized List<String> conflicts() {
        return new ArrayList<>(conflicts);
    }

    /** Number of seals seen, repeats included. */
    synchronized int seals() {
        return seals;
    }

    /** Number of distinct (key, nonce) pairs seen. */
    synchronized int pairs() {
        return seen.size();
    }

    @Override
    public void close() {
        TransferCrypto.sealObserver = null;
    }

    private static byte[] sha256(byte[] b) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(b);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private static String hex(byte[] b) {
        StringBuilder sb = new StringBuilder(b.length * 2);
        for (byte x : b) sb.append(String.format(Locale.ROOT, "%02x", x & 0xFF));
        return sb.toString();
    }
}
