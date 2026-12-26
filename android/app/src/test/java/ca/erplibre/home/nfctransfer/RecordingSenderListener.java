package ca.erplibre.home.nfctransfer;

import java.util.ArrayList;
import java.util.List;

/**
 * Records every SenderListener call as one line « name:arg:arg… », in call
 * order, for the tests to read back.
 */
final class RecordingSenderListener implements SenderListener {

    final List<String> calls = new ArrayList<>();
    /** The code of the last connected call. */
    String code;

    @Override
    public synchronized void connected(String sessionId, String peerName, String code, boolean resumed) {
        this.code = code;
        calls.add("connected:" + sessionId + ":" + peerName + ":" + code + ":" + resumed);
    }

    @Override
    public synchronized void waiting(String reason) {
        calls.add("waiting:" + reason);
    }

    @Override
    public synchronized void progress(long done, long total, String link) {
        calls.add("progress:" + done + ":" + total + ":" + link);
    }

    @Override
    public synchronized void link(String link, boolean fallback) {
        calls.add("link:" + link + ":" + fallback);
    }

    @Override
    public synchronized void nfcBecause(String reason) {
        calls.add("nfcBecause:" + reason);
    }

    @Override
    public synchronized void refused() {
        calls.add("refused");
    }

    @Override
    public synchronized void done() {
        calls.add("done");
    }

    @Override
    public synchronized void cancelled(boolean byPeer) {
        calls.add("cancelled:" + byPeer);
    }

    /** « takenOver », then the cancelled(false) of the default: the counts of cancelled hold for both. */
    @Override
    public synchronized void takenOver() {
        calls.add("takenOver");
        cancelled(false);
    }

    @Override
    public synchronized void failed(String reason) {
        calls.add("failed:" + reason);
    }

    /** How many calls start with prefix. */
    synchronized int count(String prefix) {
        int n = 0;
        for (String c : calls) if (c.startsWith(prefix)) n++;
        return n;
    }

    /** The last call that starts with prefix, or null. */
    synchronized String last(String prefix) {
        for (int i = calls.size() - 1; i >= 0; i--) {
            if (calls.get(i).startsWith(prefix)) return calls.get(i);
        }
        return null;
    }
}
