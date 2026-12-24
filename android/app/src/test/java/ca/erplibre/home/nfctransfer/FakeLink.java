package ca.erplibre.home.nfctransfer;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Predicate;

/**
 * A reader-mode link to a real TransferSender: every frame goes through
 * Apdu.exchange, ApduRouter.handle and Apdu.dataOf, so the APDU encoding of
 * both sides runs. The sender may be null (a phone with nothing armed).
 *
 * Faults, each set before the contact: cutAfter(n) makes the n-th exchange
 * throw before the frame reaches the sender (cutNow, from a hook or another
 * thread, the next one), loseAnswerWhen delivers a
 * matching frame and then loses its answer; after either the link is dead.
 * flipBitIn, forgeTagIn, swapIndex and resizeData alter the DATA answers of
 * one index (flipBitIn as many times as asked, the others once). padAnswer
 * appends one byte to the next answers of a type. onFrame
 * runs an action on another thread when a matching frame is sent, onFrameNow
 * on the calling thread before the frame reaches the sender.
 */
final class FakeLink implements Link {

    private final TransferSender sender;
    private boolean extended;
    private boolean foreign;
    private int maxFrame = TransferProtocol.SHORT_FRAME;
    private int exchanges;
    private int cutAt = -1;
    private Predicate<byte[]> loseAnswer;
    private volatile boolean dead;
    private byte[] sessionId;

    private final Map<Long, Integer> flips = new HashMap<>();
    private final Map<Long, Integer> forges = new HashMap<>();
    private final Map<Long, Long> swaps = new HashMap<>();
    private final Map<Long, Integer> resizes = new HashMap<>();
    private final Map<Integer, Integer> pads = new HashMap<>();
    private final List<Predicate<byte[]>> hookWhen = new ArrayList<>();
    private final List<Runnable> hookDo = new ArrayList<>();
    private final List<Boolean> hookNow = new ArrayList<>();
    private final List<Thread> threads = new ArrayList<>();

    /** Every frame the receiver sent on this link, in order, as sent (before any swap). */
    final List<byte[]> sent = new ArrayList<>();

    FakeLink(TransferSender sender) {
        this.sender = sender;
    }

    FakeLink extended(boolean on) {
        extended = on;
        return this;
    }

    /** A card that is not an ERPLibre phone: SELECT is answered 6A82. */
    FakeLink foreignCard() {
        foreign = true;
        return this;
    }

    FakeLink cutAfter(int n) {
        cutAt = n;
        return this;
    }

    /** The phones part now: the next select or exchange throws. */
    void cutNow() {
        dead = true;
    }

    FakeLink loseAnswerWhen(Predicate<byte[]> frame) {
        loseAnswer = frame;
        return this;
    }

    FakeLink flipBitIn(long i) {
        return flipBitIn(i, 1);
    }

    FakeLink flipBitIn(long i, int times) {
        flips.put(i, times);
        return this;
    }

    FakeLink forgeTagIn(long i) {
        forges.put(i, 1);
        return this;
    }

    /** The first REQ i reaches the sender as REQ j, so DATA j answers it. */
    FakeLink swapIndex(long i, long j) {
        swaps.put(i, j);
        return this;
    }

    /** The first DATA i is sealed again, valid tag and CRC, with delta bytes more or fewer. */
    FakeLink resizeData(long i, int delta) {
        resizes.put(i, delta);
        return this;
    }

    /** The next `times` answers of this type reach the receiver with one zero byte appended. */
    FakeLink padAnswer(int type, int times) {
        pads.put(type, times);
        return this;
    }

    FakeLink onFrame(Predicate<byte[]> when, Runnable action) {
        hookWhen.add(when);
        hookDo.add(action);
        hookNow.add(false);
        return this;
    }

    FakeLink onFrameNow(Predicate<byte[]> when, Runnable action) {
        hookWhen.add(when);
        hookDo.add(action);
        hookNow.add(true);
        return this;
    }

    /** Waits for the actions started by onFrame. */
    void awaitHooks() throws InterruptedException {
        for (Thread t : threads) t.join(5_000);
    }

    // ------------------------------------------------------------------

    @Override
    public SelectInfo select() throws IOException {
        if (dead) throw new IOException("link dead");
        byte[] response = foreign
            ? Apdu.respond(null, TransferProtocol.SW_FILE_NOT_FOUND)
            : ApduRouter.handle(Apdu.select(), sender);
        SelectInfo info = SelectInfo.fromResponse(response);
        maxFrame = TransferProtocol.SHORT_FRAME;
        if (extended && info.erplibre) {
            byte[] probe = new Frames.Probe(TransferProtocol.LARGE_FRAME).encode();
            byte[] answer = Apdu.dataOf(ApduRouter.handle(Apdu.exchange(probe, true), sender));
            if (answer.length == TransferProtocol.LARGE_FRAME && answer[1] == TransferProtocol.T_PROBE_R) {
                maxFrame = TransferProtocol.LARGE_FRAME;
            }
        }
        return info;
    }

    @Override
    public int maxFrame() {
        return maxFrame;
    }

    @Override
    public byte[] exchange(byte[] frame) throws IOException {
        if (dead) throw new IOException("link dead");
        exchanges++;
        if (exchanges == cutAt) {
            dead = true;
            throw new IOException("cut");
        }
        sent.add(frame.clone());
        runHooks(frame);
        byte[] toSender = swapped(frame);
        byte[] answer = Apdu.dataOf(ApduRouter.handle(
            Apdu.exchange(toSender, maxFrame == TransferProtocol.LARGE_FRAME), sender));
        if (loseAnswer != null && loseAnswer.test(frame)) {
            dead = true;
            throw new IOException("answer lost");
        }
        if (answer.length > 1 && answer[1] == TransferProtocol.T_HELLO_S) {
            sessionId = Arrays.copyOfRange(answer, 4, 4 + TransferProtocol.SESSION_ID_BYTES);
        }
        return padded(faulty(answer));
    }

    // ------------------------------------------------------------------

    private void runHooks(byte[] frame) {
        for (int k = 0; k < hookWhen.size(); k++) {
            if (!hookWhen.get(k).test(frame)) continue;
            Runnable action = hookDo.get(k);
            if (hookNow.get(k)) {
                action.run();
            } else {
                Thread t = new Thread(action, "fake-link-hook");
                threads.add(t);
                t.start();
            }
        }
    }

    private byte[] swapped(byte[] frame) {
        if (frame.length < 2 || frame[1] != TransferProtocol.T_REQ) return frame;
        long i = index(frame);
        Long j = swaps.remove(i);
        return j == null ? frame : new Frames.Req(j).encode();
    }

    private byte[] faulty(byte[] answer) throws IOException {
        if (answer.length < TransferProtocol.DATA_OVERHEAD || answer[1] != TransferProtocol.T_DATA) return answer;
        long i = index(answer);
        if (take(flips, i)) {
            byte[] out = answer.clone();
            out[TransferProtocol.HEADER_BYTES] ^= 0x01;
            return out;
        }
        byte[] sealed = Arrays.copyOf(answer, answer.length - TransferProtocol.CRC_BYTES);
        if (take(forges, i)) {
            sealed[TransferProtocol.HEADER_BYTES] ^= 0x01;
            return Frames.dataTrailer(sealed);
        }
        Integer delta = resizes.remove(i);
        if (delta != null) {
            SessionKeys k = sender.keys();
            try {
                byte[] plain = TransferCrypto.open(k.s2r, TransferCrypto.DIR_S2R, sessionId, sealed,
                    TransferProtocol.T_DATA, i);
                byte[] other = Arrays.copyOf(plain, plain.length + delta);
                return Frames.dataTrailer(TransferCrypto.seal(k.s2r, TransferCrypto.DIR_S2R,
                    TransferProtocol.T_DATA, i, sessionId, other));
            } catch (AuthException | FrameException e) {
                throw new IOException("cannot resize DATA " + i, e);
            }
        }
        return answer;
    }

    private byte[] padded(byte[] answer) {
        if (answer.length < 2) return answer;
        Integer n = pads.get(answer[1] & 0xFF);
        if (n == null || n <= 0) return answer;
        pads.put(answer[1] & 0xFF, n - 1);
        return Arrays.copyOf(answer, answer.length + 1);
    }

    private static boolean take(Map<Long, Integer> faults, long i) {
        Integer n = faults.get(i);
        if (n == null || n <= 0) return false;
        faults.put(i, n - 1);
        return true;
    }

    /** The u32 at bytes 2..5: the index of a REQ or of a sealed DATA. */
    static long index(byte[] frame) {
        return ((frame[2] & 0xFFL) << 24) | ((frame[3] & 0xFFL) << 16) | ((frame[4] & 0xFFL) << 8) | (frame[5] & 0xFFL);
    }

    /** How many sent frames have this type. */
    int count(int type) {
        int n = 0;
        for (byte[] f : sent) if ((f[1] & 0xFF) == type) n++;
        return n;
    }

    /** How many REQ i were sent. */
    int countReq(long i) {
        int n = 0;
        for (byte[] f : sent) if (f[1] == TransferProtocol.T_REQ && index(f) == i) n++;
        return n;
    }

    /** Position of the first sent frame of this type, or -1. */
    int firstOf(int type) {
        for (int k = 0; k < sent.size(); k++) if ((sent.get(k)[1] & 0xFF) == type) return k;
        return -1;
    }

    /** The last sent frame of this type, or null. */
    byte[] lastOf(int type) {
        for (int k = sent.size() - 1; k >= 0; k--) if ((sent.get(k)[1] & 0xFF) == type) return sent.get(k);
        return null;
    }

    static boolean isType(byte[] frame, int type) {
        return frame.length > 1 && (frame[1] & 0xFF) == type;
    }

    static boolean isReq(byte[] frame, long i) {
        return isType(frame, TransferProtocol.T_REQ) && index(frame) == i;
    }
}
