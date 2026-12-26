package ca.erplibre.home.nfctransfer;

import java.util.ArrayList;
import java.util.List;

/**
 * Records every ReceiverListener call as one line « name:arg:arg… », in
 * call order. onOffer, when set, runs inside the offer call (on the
 * contact's thread, the session's lock held, as a screen's answer would
 * arrive later).
 */
final class RecordingReceiverListener implements ReceiverListener {

    final List<String> calls = new ArrayList<>();
    Runnable onOffer;

    @Override
    public synchronized void connected(String sessionId, String peerName, String code, boolean resumed) {
        calls.add("connected:" + sessionId + ":" + peerName + ":" + code + ":" + resumed);
    }

    @Override
    public void offer(String sessionId, String name, String mime, String family, long size, String peerName,
        String code, boolean tooLarge, boolean wifiOffered, String suggestedLink, String wifiReason) {
        synchronized (this) {
            calls.add("offer:" + name + ":" + mime + ":" + family + ":" + size + ":" + peerName + ":" + tooLarge
                + ":" + wifiOffered + ":" + suggestedLink + ":" + wifiReason);
        }
        if (onOffer != null) onOffer.run();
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
    public synchronized void done(Saver.Saved s) {
        calls.add("done:" + s.name + ":" + s.mime);
    }

    @Override
    public synchronized void failed(String reason) {
        calls.add("failed:" + reason);
    }

    @Override
    public synchronized void cancelled(boolean byPeer) {
        calls.add("cancelled:" + byPeer);
    }

    synchronized int count(String prefix) {
        int n = 0;
        for (String c : calls) if (c.startsWith(prefix)) n++;
        return n;
    }

    synchronized String last(String prefix) {
        for (int i = calls.size() - 1; i >= 0; i--) {
            if (calls.get(i).startsWith(prefix)) return calls.get(i);
        }
        return null;
    }
}
