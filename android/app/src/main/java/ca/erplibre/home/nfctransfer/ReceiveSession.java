package ca.erplibre.home.nfctransfer;

import java.io.File;
import java.io.IOException;
import java.security.KeyPair;
import java.security.SecureRandom;
import java.security.interfaces.ECPublicKey;
import java.util.Arrays;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * The receiving side: drives each contact with a sending phone (runOn) and
 * holds at most one session, across as many contacts as it takes.
 *
 * Order of one contact: SELECT → HELLO_R (a commitment) → HELLO_S → KEY_R
 * → OK → GET_OFFER → OFFER → the user decides (PING every pingEveryMs while
 * the contact lasts) → ACCEPT or REFUSE → REQ i → DATA i, one at a time →
 * DONE_R. A later contact resumes: HELLO_R with RESUME, the KEY_R again if
 * its OK never came, GET_OFFER if the OFFER never came, ACCEPT if the
 * decision was not acknowledged, then the first missing segment.
 *
 * Checks: an OFFER is bounded by OfferCheck and by the free space before
 * the user sees it. Each DATA passes its CRC32, the plaintext length of its
 * index and its AES-GCM tag under its own index before it is stored, still
 * encrypted, in a PartialStore; a failed check asks for the same segment
 * again, and MAX_SEGMENT_RETRIES failures in a row end the session « link
 * ». A contact whose frame is smaller than the session's DATA fetches each
 * segment in REQ_PART slices of the same sealed frame. Once complete,
 * Verifier decrypts and checks the whole file; only a verified file reaches
 * the Saver, and every other end deletes the part and plain files. Nothing
 * of the session is in memory only but its keys and its list of segments.
 *
 * Ends: every end sends the sender one last frame (DONE_R, CANCEL_R or
 * REFUSE), sealed once and kept with the session's ids and keys as a stub
 * until the sender answers it, so a frame lost while the phones are apart
 * reaches the sender, byte-identical, at the next contact. A phone that is
 * not this session's sender (UNKNOWN_SESSION, not armed, not ERPLibre)
 * never ends a live session, nor does any plaintext ERROR, which any phone
 * may send, even after the session's own HELLO_S, which is plaintext and
 * may be replayed: the contact stops not_sending and the session is kept
 * until replace, cancel or SESSION_IDLE_MS without a frame. Only a sealed
 * CANCEL_S of the session ends it from the sender's side. A stub is no
 * reception in progress:
 * another sender that answers its RESUME UNKNOWN_SESSION drops it, and the
 * same contact opens a new session (the stub's sender ends by its own
 * expiry or takeover); a phone that is not sending or not ERPLibre is told
 * as with no session at all. A fault inside a contact (a RuntimeException)
 * ends the session failed("link") with its files deleted.
 *
 * Wi-Fi Direct: an ACCEPT of link 1 makes the contact ask GET_WIFI (WAIT 2
 * while the sender's group forms), then hand the WIFI_INFO to WifiJoin and
 * keep the session alive with PING 3 only: while the link state is not
 * NFC, no contact sends REQ, REQ_PART or GET_WIFI, and the end of a contact
 * is no loss (the phones may part). WifiPump stores the segments through
 * the *Wifi methods, each bound to the session id it was started for,
 * under the same lock as the contacts. WIFI_UNAVAILABLE, a WIFI_INFO that
 * does not open, or any failure of the join or the pump gives Wi-Fi Direct
 * up for the session: link event « nfc » fallback, and REQ of the first
 * missing segment over NFC.
 *
 * Consent: decide and confirmCode name the session they answer, and a
 * call for another session changes nothing. With the device check on, an
 * acceptance counts only once that session's 4-digit code is confirmed.
 *
 * Locking: decide, cancel, replace and expired may come from other threads.
 * State is read and written under this object's lock; no link I/O happens
 * while holding it, and the waits between PINGs and polls are wait() on it,
 * which releases it. Listener calls are made under it. One contact at a
 * time: runOn is called by one thread.
 *
 * The class is not final only so that tests in this package may override
 * the package-private seams store, newStore and usableSpace.
 */
public class ReceiveSession {

    public enum Outcome { DONE, FAILED, CANCELLED, REFUSED, LINK_LOST, EXPIRED, WAITING_USER, NOT_SENDING, OTHER_SENDER }

    /** Which link carries the segments; only NFC sends REQ, REQ_PART and GET_WIFI over a contact. */
    enum LinkState { NFC, WIFI_JOINING, WIFI_ACTIVE }

    /** The Wi-Fi Direct part, set by the Wi-Fi code; while null no GET_WIFI is sent and every link is NFC. */
    interface WifiJoin {
        /** Starts joining the group of an accepted session; called under the session's lock, must not wait. */
        void join(ReceiveSession session, Frames.WifiBody info);

        /**
         * The current session ends or is dropped on this side (cancel,
         * replace, expiry): its socket is taken from the pump; called under
         * the session's lock, must not wait.
         */
        default void stop(ReceiveSession session) {}
    }

    /** takeWifi results: the segment is stored, failed its checks, or the session is no longer there. */
    static final int WIFI_STORED = 0;
    static final int WIFI_BAD = 1;
    static final int WIFI_GONE = 2;

    /** Free space kept besides the part and plain files of the session. */
    static final long SPACE_MARGIN_BYTES = 8L * 1024 * 1024;

    private static final Logger LOG = Logger.getLogger(ReceiveSession.class.getName());

    private static final String[] RESULT_REASONS = {
        null, "sha_mismatch", "type_mismatch", "not_media", "save_failed", "no_space", "storage_denied",
    };

    /** An answer sentinel: the sender wants this segment in REQ_PART slices. */
    private static final byte[] TOO_SMALL = new byte[0];

    /** The end of a contact, with its outcome; the listener has been told already. */
    private static final class Stop extends Exception {
        private static final long serialVersionUID = 1L;
        final Outcome outcome;

        Stop(Outcome outcome) {
            super(null, null, false, false);
            this.outcome = outcome;
        }
    }

    /** One sending phone's session. Fields are only read and written under the lock. */
    private static final class Session {
        final byte[] commit;
        /** maxFrame of the session's first HELLO_R: it bounds the OFFER's segment size. */
        final int sessionMaxFrame;
        final byte[] helloS;
        final byte[] sessionId;
        final String hex;
        final String peerName;
        final boolean wifiOffered;
        final byte[] keyR;
        final SessionKeys keys;
        boolean keyAcked;
        Frames.OfferBody offer;
        boolean tooLarge;
        String suggestedLink;
        int offerFailures;
        boolean decided;
        /** The user said the code shown for this session is the one on the other phone. */
        boolean codeConfirmed;
        int link = TransferProtocol.LINK_NFC;
        byte[] acceptFrame;
        boolean acceptAcked;
        PartialStore store;
        long failIndex = -1;
        int failCount;
        long lastFrameAt;
        long lastProgressAt = Long.MIN_VALUE;
        String lastWaiting;
        boolean ended;
        Outcome outcome;
        /** The sealed frame the sender must still answer, or null. */
        byte[] lastFrame;
        /** The ACCEPT chose Wi-Fi Direct and NFC has since taken over. */
        boolean wifiOver;

        Session(byte[] commit, int sessionMaxFrame, byte[] helloS, byte[] sessionId, String peerName,
            boolean wifiOffered, byte[] keyR, SessionKeys keys, long now) {
            this.commit = commit;
            this.sessionMaxFrame = sessionMaxFrame;
            this.helloS = helloS;
            this.sessionId = sessionId;
            this.hex = TransferSender.hex(sessionId);
            this.peerName = peerName;
            this.wifiOffered = wifiOffered;
            this.keyR = keyR;
            this.keys = keys;
            this.lastFrameAt = now;
        }
    }

    private final long maxReceive;
    private final long threshold;
    private final String deviceName;
    /**
     * Why Wi-Fi Direct cannot carry a session of this phone, a WifiReason
     * code, NONE when it can (the latest startReceive's reading): the
     * HELLO_R flag, the suggested link, the link an acceptance asks and the
     * reason an offer above the threshold goes over NFC. Volatile: runOn
     * reads it outside the lock.
     */
    private volatile int wifiBlock;
    /** The device check: an acceptance waits for the code to be confirmed. */
    private boolean verifyDevice;
    private final File inDir;
    private final SecureRandom random;
    private final Clock clock;
    private final ReceiverListener listener;
    private final Saver saver;

    /** Set by the Wi-Fi Direct code; read under the lock. */
    WifiJoin wifi;
    /** Pause between two PINGs while the user decides; tests shorten it. */
    long pingEveryMs = TransferProtocol.PING_EVERY_MS;
    /** Pause before a request answered WAIT is sent again; tests shorten it. */
    long waitPollMs = TransferProtocol.WAIT_POLL_MS;

    private LinkState linkState = LinkState.NFC;
    private Session cur;
    /** A contact is running (runOn has not returned). */
    private boolean contactRunning;

    public ReceiveSession(long maxReceive, long threshold, String deviceName, int wifiBlock,
        boolean verifyDevice, File inDir, SecureRandom rnd, Clock clock, ReceiverListener l, Saver saver) {
        this.maxReceive = maxReceive;
        this.threshold = threshold;
        this.deviceName = SafeName.device(deviceName);
        this.wifiBlock = wifiBlock;
        this.verifyDevice = verifyDevice;
        this.inDir = inDir;
        this.random = rnd;
        this.clock = clock;
        this.listener = l;
        this.saver = saver;
    }

    // ------------------------------------------------------------------
    // Seams (overridden by tests only)

    /** Writes one checked segment; called under the lock. */
    void store(PartialStore p, long i, byte[] sealedBody) throws IOException {
        p.put(i, sealedBody);
    }

    PartialStore newStore(File part, int segmentSize, long segmentCount, long size) throws IOException {
        return new PartialStore(part, segmentSize, segmentCount, size);
    }

    /** Free bytes of the work directory. */
    long usableSpace() {
        return inDir.getUsableSpace();
    }

    // ------------------------------------------------------------------
    // One contact

    /**
     * Runs one contact to its end and answers how it ended. WAITING_USER:
     * the phones parted while the user had not decided; the decision is
     * kept and sent at the next contact. The listener has been told every
     * event of the contact before it returns.
     */
    public final Outcome runOn(Link link) {
        synchronized (this) {
            contactRunning = true;
        }
        try {
            contact(link);
        } catch (Stop stop) {
            return stop.outcome;
        } catch (RuntimeException e) {
            return fault(link, e);
        } finally {
            synchronized (this) {
                contactRunning = false;
            }
        }
        throw new IllegalStateException("a contact ends with an outcome");
    }

    /**
     * A RuntimeException inside a contact: the current session ends
     * failed("link"), its files deleted and CANCEL_R kept as its stub;
     * with no session, failed("link") alone. A second fault while telling
     * the sender only leaves the stub for the next contact.
     */
    private Outcome fault(Link link, RuntimeException e) {
        LOG.log(Level.WARNING, "fault inside a receive contact", e);
        Session s;
        synchronized (this) {
            s = cur;
        }
        try {
            return s == null ? failed("link").outcome : failAndCancel(link, s, "link").outcome;
        } catch (RuntimeException again) {
            LOG.log(Level.WARNING, "fault while ending a receive contact", again);
            return Outcome.FAILED;
        }
    }

    private void contact(Link link) throws Stop {
        Session s;
        synchronized (this) {
            expireIdle();
            s = cur;
        }
        SelectInfo info;
        try {
            info = link.select();
        } catch (IOException e) {
            throw lost(s);
        }
        boolean speaks = info.erplibre && info.minVer <= TransferProtocol.VERSION
            && info.maxVer >= TransferProtocol.VERSION;
        if (!speaks) {
            // A phone that is not this session's sender never ends a live session.
            if (s != null && !s.ended) throw notSending();
            throw failed(info.erplibre ? "version" : "not_erplibre");
        }
        if (!info.armed) throw notSending();
        int frame = link.maxFrame();
        if (s == null || !resume(link, s, frame)) s = open(link, frame);
        boolean needOffer;
        synchronized (this) {
            needOffer = s.offer == null;
        }
        if (needOffer) fetchOffer(link, s);
        awaitDecision(link, s);
        transfer(link, s, frame);
        finish(link, s);
    }

    /** A fresh handshake: HELLO_R with a commitment, HELLO_S, KEY_R with the reveal. */
    private Session open(Link link, int frame) throws Stop {
        KeyPair kp = TransferCrypto.newKeyPair(random);
        byte[] pub = TransferCrypto.encodePublic((ECPublicKey) kp.getPublic());
        byte[] nonce = new byte[TransferProtocol.NONCE_R_BYTES];
        random.nextBytes(nonce);
        byte[] commit = TransferCrypto.commit(pub, nonce);
        int flags = wifiCapable() ? TransferProtocol.F_WIFI_CAPABLE : 0;
        byte[] helloR = new Frames.HelloR(TransferProtocol.MIN_VERSION, TransferProtocol.MAX_VERSION, flags, frame,
            commit, deviceName, null).encode();
        byte[] a = send(link, null, helloR);
        Frames.HelloS h;
        ECPublicKey peer;
        try {
            if (Frames.type(a) == TransferProtocol.T_ERROR) {
                int code = Frames.Error.decode(a).code;
                if (code == TransferProtocol.E_NOT_ARMED || code == TransferProtocol.E_BUSY) throw notSending();
                throw failed(code == TransferProtocol.E_VERSION ? "version" : "link");
            }
            h = Frames.HelloS.decode(a);
            peer = TransferCrypto.decodePublic(h.pub, TransferCrypto.params(kp));
        } catch (FrameException e) {
            throw failed(e.code == TransferProtocol.E_VERSION ? "version" : "link");
        }
        byte[] keyR = new Frames.KeyR(pub, nonce).encode();
        byte[] secret = TransferCrypto.sharedSecret(kp.getPrivate(), peer);
        SessionKeys keys = TransferCrypto.derive(h.sessionId, TransferCrypto.transcript(helloR, a, keyR), secret);
        Session s = new Session(commit, frame, a.clone(), h.sessionId, SafeName.device(h.name),
            (h.flags & TransferProtocol.F_WIFI_OFFERED) != 0, keyR, keys, clock.now());
        synchronized (this) {
            cur = s;
        }
        sendKeyR(link, s, false);
        return s;
    }

    /**
     * RESUME of the stored session: the same HELLO_S is expected back, then
     * whatever was not acknowledged. False when s is a stub that this phone
     * does not know (UNKNOWN_SESSION, or another HELLO_S): the stub is
     * dropped and the caller opens a new session on the same contact. For a
     * live session the same answers keep it and stop the contact
     * other_sender. Any other ERROR goes to onError.
     */
    private boolean resume(Link link, Session s, int frame) throws Stop {
        int flags = TransferProtocol.F_RESUME | (wifiCapable() ? TransferProtocol.F_WIFI_CAPABLE : 0);
        byte[] helloR = new Frames.HelloR(TransferProtocol.MIN_VERSION, TransferProtocol.MAX_VERSION, flags, frame,
            s.commit, deviceName, s.sessionId).encode();
        byte[] a = send(link, s, helloR);
        int t = typeOf(a);
        if (t == TransferProtocol.T_HELLO_S) {
            if (!Arrays.equals(a, s.helloS)) {
                if (dropStub(s)) return false;
                throw otherSender();
            }
            synchronized (this) {
                touch(s);
            }
        } else if (t == TransferProtocol.T_CANCEL_S && opens(s, a, TransferProtocol.T_CANCEL_S)) {
            throw peerCancelled(s);
        } else if (t == TransferProtocol.T_ERROR) {
            int code = errorCode(a);
            if (code == TransferProtocol.E_UNKNOWN_SESSION) {
                if (dropStub(s)) return false;
                throw otherSender();
            }
            throw onError(link, s, code);
        } else {
            throw lost(s);
        }
        checkEnded(link, s);
        if (!s.keyAcked) {
            sendKeyR(link, s, true);
            return true;
        }
        synchronized (this) {
            listener.connected(s.hex, s.peerName, s.keys.code, true);
        }
        return true;
    }

    /** True when s has ended: it is no longer the current session, so a new one may open. */
    private synchronized boolean dropStub(Session s) {
        if (!s.ended) return false;
        if (cur == s) cur = null;
        return true;
    }

    private void sendKeyR(Link link, Session s, boolean resumed) throws Stop {
        byte[] a = send(link, s, s.keyR);
        int t = typeOf(a);
        if (t == TransferProtocol.T_OK && isOk(a)) {
            synchronized (this) {
                s.keyAcked = true;
                touch(s);
                if (!s.ended) listener.connected(s.hex, s.peerName, s.keys.code, resumed);
            }
            return;
        }
        if (t == TransferProtocol.T_CANCEL_S && opens(s, a, TransferProtocol.T_CANCEL_S)) throw peerCancelled(s);
        if (t == TransferProtocol.T_ERROR) throw onError(link, s, errorCode(a));
        throw lost(s);
    }

    /** GET_OFFER until an OFFER opens (MAX_SEGMENT_RETRIES failures end the session « link »), then its checks. */
    private void fetchOffer(Link link, Session s) throws Stop {
        byte[] get = new Frames.GetOffer().encode();
        while (true) {
            checkEnded(link, s);
            byte[] a = send(link, s, get);
            int t = typeOf(a);
            if (t == TransferProtocol.T_OFFER) {
                byte[] plain = null;
                try {
                    plain = TransferCrypto.open(s.keys.s2r, TransferCrypto.DIR_S2R, s.sessionId, a,
                        TransferProtocol.T_OFFER, 0);
                } catch (AuthException | FrameException e) {
                    plain = null;
                }
                if (plain != null) {
                    takeOffer(link, s, plain);
                    return;
                }
            } else if (t == TransferProtocol.T_CANCEL_S && opens(s, a, TransferProtocol.T_CANCEL_S)) {
                throw peerCancelled(s);
            } else if (t == TransferProtocol.T_ERROR) {
                throw onError(link, s, errorCode(a));
            }
            boolean end;
            synchronized (this) {
                end = ++s.offerFailures >= TransferProtocol.MAX_SEGMENT_RETRIES;
            }
            if (end) throw failAndCancel(link, s, "link");
        }
    }

    /** The OFFER's bounds and the free space, checked before the user sees anything. */
    private void takeOffer(Link link, Session s, byte[] plain) throws Stop {
        Frames.OfferBody o;
        try {
            o = Frames.OfferBody.decode(plain);
        } catch (FrameException e) {
            throw failAndCancel(link, s, "bad_offer");
        }
        String reason = OfferCheck.check(o, maxReceive, s.sessionMaxFrame);
        boolean tooLarge = OfferCheck.TOO_LARGE.equals(reason);
        if (reason != null && !tooLarge) throw failAndCancel(link, s, "bad_offer");
        if (!tooLarge) {
            long need = 2 * o.size + (long) TransferProtocol.GCM_TAG_BYTES * o.segmentCount + SPACE_MARGIN_BYTES;
            if (!inDir.isDirectory() && !inDir.mkdirs()) throw failAndCancel(link, s, "no_space");
            if (usableSpace() < need) throw failAndCancel(link, s, "no_space");
        }
        synchronized (this) {
            touch(s);
            if (s.ended) return;
            s.offer = o;
            s.tooLarge = tooLarge;
            s.suggestedLink = LinkChoice.choose(o.size, threshold, s.wifiOffered, wifi != null && wifiCapable());
            String why = tooLarge ? null : WifiReason.name(LinkChoice.reason(o.size, threshold, s.wifiOffered, block()));
            listener.offer(s.hex, SafeName.display(o.name), o.mime, OfferCheck.family(o.mime), o.size, s.peerName,
                s.keys.code, tooLarge, s.wifiOffered, s.suggestedLink, why);
        }
    }

    /** PING while the user decides, then ACCEPT; a refusal or a cancel sends its stub instead. */
    private void awaitDecision(Link link, Session s) throws Stop {
        byte[] ping = new Frames.Ping(TransferProtocol.PING_DECIDING).encode();
        while (true) {
            synchronized (this) {
                if (!s.ended && !s.decided) pause(pingEveryMs);
                if (s.ended || s.decided) break;
            }
            byte[] a;
            try {
                a = link.exchange(ping);
            } catch (IOException e) {
                lost(s);
                throw new Stop(Outcome.WAITING_USER);
            }
            answerToPing(link, s, a);
        }
        checkEnded(link, s);
        boolean acked;
        synchronized (this) {
            acked = s.acceptAcked;
        }
        if (acked) return;
        byte[] a = send(link, s, s.acceptFrame);
        int t = typeOf(a);
        if (t == TransferProtocol.T_OK && isOk(a)) {
            synchronized (this) {
                s.acceptAcked = true;
                touch(s);
                if (s.store == null) progress(s, true);
            }
            return;
        }
        if (t == TransferProtocol.T_CANCEL_S && opens(s, a, TransferProtocol.T_CANCEL_S)) throw peerCancelled(s);
        if (t == TransferProtocol.T_ERROR) throw onError(link, s, errorCode(a));
        throw lost(s);
    }

    /**
     * A PONG that decodes refreshes the session; CANCEL_S and ERROR end the
     * contact; anything else, an undecodable PONG included, waits for the
     * next PING.
     */
    private void answerToPing(Link link, Session s, byte[] a) throws Stop {
        int t = typeOf(a);
        if (t == TransferProtocol.T_PONG && isPong(a)) {
            synchronized (this) {
                touch(s);
            }
        } else if (t == TransferProtocol.T_CANCEL_S && opens(s, a, TransferProtocol.T_CANCEL_S)) {
            throw peerCancelled(s);
        } else if (t == TransferProtocol.T_ERROR) {
            throw onError(link, s, errorCode(a));
        }
    }

    /** REQ (or REQ_PART slices) of the first missing segment until every segment is stored. */
    private void transfer(Link link, Session s, int frame) throws Stop {
        boolean failedOpen = false;
        synchronized (this) {
            if (!s.ended && s.store == null) {
                try {
                    s.store = newStore(partFile(s), s.offer.segmentSize, s.offer.segmentCount, s.offer.size);
                } catch (IOException e) {
                    failedOpen = true;
                }
            }
        }
        if (failedOpen) throw failAndCancel(link, s, "save_failed");
        boolean parts = frame < s.offer.segmentSize + TransferProtocol.DATA_OVERHEAD;
        while (true) {
            checkEnded(link, s);
            if (wifiToAsk(s)) {
                askWifi(link, s);
                continue;
            }
            keepAliveWhileWifi(link, s);
            long i;
            synchronized (this) {
                if (s.ended) continue;
                i = s.store.firstMissing();
            }
            if (i < 0) return;
            byte[] data = parts ? fetchParts(link, s, i) : fetchWhole(link, s, i);
            if (data == TOO_SMALL) {
                parts = true;
                continue;
            }
            if (!take(link, s, i, data)) failedCheck(link, s, i);
        }
    }

    /** The session was accepted over Wi-Fi Direct and no WIFI_INFO has been handed to WifiJoin yet. */
    private synchronized boolean wifiToAsk(Session s) {
        return s.link == TransferProtocol.LINK_WIFI && !s.wifiOver && !s.ended && wifi != null
            && linkState == LinkState.NFC;
    }

    /**
     * GET_WIFI until WIFI_INFO (WAIT 2 polled while the group forms), which
     * goes to WifiJoin with the link state WIFI_JOINING; WIFI_UNAVAILABLE,
     * a WIFI_INFO that does not open or any other answer gives Wi-Fi up.
     */
    private void askWifi(Link link, Session s) throws Stop {
        byte[] get = new Frames.GetWifi().encode();
        while (true) {
            byte[] a = send(link, s, get);
            int t = typeOf(a);
            if (t == TransferProtocol.T_WAIT) {
                Frames.Wait w = waitOf(a);
                if (w != null) {
                    onWait(s, w);
                    checkEnded(link, s);
                    continue;
                }
            } else if (t == TransferProtocol.T_WIFI_INFO) {
                Frames.WifiBody body = wifiBody(s, a);
                synchronized (this) {
                    if (s.ended || cur != s) return;
                    if (body != null) {
                        linkState = LinkState.WIFI_JOINING;
                        notifyAll();
                        wifi.join(this, body);
                        return;
                    }
                }
            } else if (t == TransferProtocol.T_CANCEL_S && opens(s, a, TransferProtocol.T_CANCEL_S)) {
                throw peerCancelled(s);
            } else if (t == TransferProtocol.T_ERROR) {
                int code = errorCode(a);
                if (code != TransferProtocol.E_WIFI_UNAVAILABLE) throw onError(link, s, code);
            }
            synchronized (this) {
                fallBack(s);
            }
            return;
        }
    }

    /** The body of a WIFI_INFO sealed for s under its own index, or null. */
    private static Frames.WifiBody wifiBody(Session s, byte[] frame) {
        try {
            long index = Frames.Sealed.split(frame).index;
            return Frames.WifiBody.decode(TransferCrypto.open(s.keys.s2r, TransferCrypto.DIR_S2R, s.sessionId, frame,
                TransferProtocol.T_WIFI_INFO, index));
        } catch (AuthException | FrameException e) {
            return null;
        }
    }

    /** While Wi-Fi Direct carries the segments, a contact only keeps the session alive with PING 3. */
    private void keepAliveWhileWifi(Link link, Session s) throws Stop {
        byte[] ping = new Frames.Ping(TransferProtocol.PING_JOINING_WIFI).encode();
        while (true) {
            synchronized (this) {
                if (linkState == LinkState.NFC || s.ended) return;
                pause(pingEveryMs);
                if (linkState == LinkState.NFC || s.ended) return;
            }
            byte[] a;
            try {
                a = link.exchange(ping);
            } catch (IOException e) {
                throw lost(s);
            }
            answerToPing(link, s, a);
        }
    }

    /** The answer to REQ i: a DATA frame, TOO_SMALL, or null for an answer that fails its check (an undecodable WAIT included). */
    private byte[] fetchWhole(Link link, Session s, long i) throws Stop {
        byte[] req = new Frames.Req(i).encode();
        while (true) {
            byte[] a = send(link, s, req);
            int t = typeOf(a);
            if (t == TransferProtocol.T_DATA) return a;
            if (t == TransferProtocol.T_WAIT) {
                Frames.Wait w = waitOf(a);
                if (w == null) return null;
                onWait(s, w);
                checkEnded(link, s);
                continue;
            }
            if (t == TransferProtocol.T_CANCEL_S && opens(s, a, TransferProtocol.T_CANCEL_S)) throw peerCancelled(s);
            if (t == TransferProtocol.T_ERROR) {
                int code = errorCode(a);
                if (code == TransferProtocol.E_FRAME_TOO_SMALL) return TOO_SMALL;
                throw onError(link, s, code);
            }
            return null;
        }
    }

    /**
     * DATA i rebuilt from REQ_PART slices, or null when a slice names
     * another index, offset or total than the slices before it (the
     * segment then starts over as a failed check).
     */
    private byte[] fetchParts(Link link, Session s, long i) throws Stop {
        Frames.OfferBody o = s.offer;
        int total = PartialStore.plainLen(o.segmentSize, o.segmentCount, o.size, i) + TransferProtocol.DATA_OVERHEAD;
        byte[] buf = new byte[total];
        int offset = 0;
        while (offset < total) {
            byte[] a = send(link, s, new Frames.ReqPart(i, offset).encode());
            int t = typeOf(a);
            if (t == TransferProtocol.T_DATA_PART) {
                Frames.DataPart p;
                try {
                    p = Frames.DataPart.decode(a);
                } catch (FrameException e) {
                    return null;
                }
                if (p.index != i || p.offset != offset || p.total != total) return null;
                System.arraycopy(p.chunk, 0, buf, offset, p.chunk.length);
                offset += p.chunk.length;
                continue;
            }
            if (t == TransferProtocol.T_WAIT) {
                Frames.Wait w = waitOf(a);
                if (w == null) return null;
                onWait(s, w);
                checkEnded(link, s);
                continue;
            }
            if (t == TransferProtocol.T_CANCEL_S && opens(s, a, TransferProtocol.T_CANCEL_S)) throw peerCancelled(s);
            if (t == TransferProtocol.T_ERROR) throw onError(link, s, errorCode(a));
            return null;
        }
        return buf;
    }

    /** CRC32, plaintext length of index i, then the tag under index i: the sealed body to store, or null. */
    private static byte[] checkedBody(Session s, long i, byte[] frame) {
        if (frame == null) return null;
        byte[] sealed;
        Frames.Sealed split;
        try {
            sealed = Frames.checkData(frame);
            split = Frames.Sealed.split(sealed);
        } catch (FrameException e) {
            return null;
        }
        if (split.type != TransferProtocol.T_DATA || split.index != i) return null;
        Frames.OfferBody o = s.offer;
        int expected = PartialStore.plainLen(o.segmentSize, o.segmentCount, o.size, i);
        if (split.body.length != expected + TransferProtocol.GCM_TAG_BYTES) return null;
        try {
            TransferCrypto.open(s.keys.s2r, TransferCrypto.DIR_S2R, s.sessionId, sealed, TransferProtocol.T_DATA, i);
        } catch (AuthException | FrameException e) {
            return null;
        }
        return split.body;
    }

    /** checkedBody, then the body stored. False: a failed check. */
    private boolean take(Link link, Session s, long i, byte[] frame) throws Stop {
        byte[] body = checkedBody(s, i, frame);
        if (body == null) return false;
        boolean writeFailed = false;
        synchronized (this) {
            if (s.ended) return true;
            try {
                store(s.store, i, body);
                s.failIndex = -1;
                s.failCount = 0;
                touch(s);
                progress(s, s.store.firstMissing() < 0);
            } catch (IOException e) {
                writeFailed = true;
            }
        }
        if (writeFailed) throw failAndCancel(link, s, "save_failed");
        return true;
    }

    private void failedCheck(Link link, Session s, long i) throws Stop {
        boolean end;
        synchronized (this) {
            if (s.failIndex == i) {
                s.failCount++;
            } else {
                s.failIndex = i;
                s.failCount = 1;
            }
            end = s.failCount >= TransferProtocol.MAX_SEGMENT_RETRIES;
        }
        if (end) throw failAndCancel(link, s, "link");
    }

    /** Every segment stored: verify, save, then DONE_R with the result. */
    private void finish(Link link, Session s) throws Stop {
        synchronized (this) {
            verifyAndSave(s);
        }
        throw deliverStub(link, s);
    }

    /**
     * Under the lock, once every segment of a live s is stored: Verifier,
     * then the Saver for a verified file only; s ends with its DONE_R as
     * the stub, and the listener hears done or failed.
     */
    private void verifyAndSave(Session s) {
        if (!s.ended) {
            File plain = plainFile(s);
            Verifier.Result r = Verifier.verify(s.store, s.keys, s.sessionId, s.offer, plain);
            if (r.code == TransferProtocol.R_OK) {
                // The ciphertext goes first: the free-space check counted it gone before the save.
                s.store.delete();
                s.store = null;
                Saver.Saved saved = null;
                int code = TransferProtocol.R_SAVE_FAILED;
                try {
                    saved = saver.save(plain, r.type, SafeName.forSave(s.offer.name, r.type.ext));
                    code = TransferProtocol.R_OK;
                } catch (Saver.SaveException e) {
                    code = "storage_denied".equals(e.reason)
                        ? TransferProtocol.R_STORAGE_DENIED : TransferProtocol.R_SAVE_FAILED;
                } catch (RuntimeException e) {
                    code = TransferProtocol.R_SAVE_FAILED;
                }
                endWith(s, code == TransferProtocol.R_OK ? Outcome.DONE : Outcome.FAILED, doneR(s, code));
                if (saved != null) {
                    listener.done(saved);
                } else {
                    listener.failed(RESULT_REASONS[code]);
                }
            } else {
                endWith(s, Outcome.FAILED, doneR(s, r.code));
                listener.failed(RESULT_REASONS[r.code]);
            }
        }
    }

    // ------------------------------------------------------------------
    // Ends of a contact

    /** Sends the session's last frame; any answer delivers it. The stub stays when the link drops. */
    private Stop deliverStub(Link link, Session s) {
        byte[] f;
        Outcome o;
        synchronized (this) {
            f = s.lastFrame;
            o = s.outcome;
            if (f == null) {
                if (cur == s) cur = null;
                return new Stop(o);
            }
        }
        try {
            link.exchange(f);
        } catch (IOException e) {
            return new Stop(o);
        }
        synchronized (this) {
            if (cur == s) cur = null;
        }
        return new Stop(o);
    }

    /** When the session has ended (here, by the user or by expiry), its last frame goes out and the contact stops. */
    private void checkEnded(Link link, Session s) throws Stop {
        boolean ended;
        synchronized (this) {
            ended = s.ended;
        }
        if (ended) throw deliverStub(link, s);
    }

    /** Ends the session failed(reason) and tells the sender with CANCEL_R. */
    private Stop failAndCancel(Link link, Session s, String reason) {
        synchronized (this) {
            if (!s.ended) {
                endWith(s, Outcome.FAILED, sealR(s, TransferProtocol.T_CANCEL_R, new byte[0]));
                listener.failed(reason);
            }
        }
        return deliverStub(link, s);
    }

    /**
     * An ERROR answer to a frame of session s. An ERROR is plaintext: any
     * phone can send it, after a HELLO_S it replays as well, so it never
     * ends a live session nor deletes its partial file. UNKNOWN_SESSION
     * after a matching HELLO_S stops the contact as lost (the sender has
     * started a new contact, a SELECT or a field loss in between, and the
     * next contact resumes); every other code stops it not_sending, the
     * session kept until replace, cancel or SESSION_IDLE_MS. A stub, which
     * has ended already, is dropped. resume handles the UNKNOWN_SESSION
     * that answers a RESUME.
     */
    private Stop onError(Link link, Session s, int code) {
        synchronized (this) {
            if (s.ended) {
                if (cur == s) cur = null;
                return new Stop(s.outcome);
            }
        }
        return code == TransferProtocol.E_UNKNOWN_SESSION ? lost(s) : notSending();
    }

    /**
     * A sealed CANCEL_S of the session that opened: the sender has ended it
     * and there is no one left to tell. A stub is simply dropped; a live
     * session ends cancelled(true).
     */
    private Stop peerCancelled(Session s) {
        synchronized (this) {
            if (s.ended) {
                if (cur == s) cur = null;
                return new Stop(s.outcome);
            }
            endWith(s, Outcome.CANCELLED, null);
            listener.cancelled(true);
        }
        return new Stop(Outcome.CANCELLED);
    }

    /** The contact ended; link_lost is told unless Wi-Fi Direct carries the session (the phones may part). */
    private Stop lost(Session s) {
        synchronized (this) {
            if (s != null && cur == s && !s.ended && linkState == LinkState.NFC) {
                s.lastWaiting = null;
                listener.waiting("link_lost");
            }
        }
        return new Stop(Outcome.LINK_LOST);
    }

    private Stop notSending() {
        synchronized (this) {
            listener.waiting("not_sending");
        }
        return new Stop(Outcome.NOT_SENDING);
    }

    private Stop otherSender() {
        synchronized (this) {
            listener.waiting("other_sender");
        }
        return new Stop(Outcome.OTHER_SENDER);
    }

    /** A contact that opens no session: failed(reason). */
    private Stop failed(String reason) {
        synchronized (this) {
            listener.failed(reason);
        }
        return new Stop(Outcome.FAILED);
    }

    // ------------------------------------------------------------------
    // Calls from the plugin and the screen

    /**
     * The user's answer to the offer of session sessionIdHex, the id the
     * offer event carried; another id changes nothing. Refused: REFUSE
     * goes out at once if the phones are together, else at the next
     * contact; no event follows, the screen that called knows. Accepted:
     * ACCEPT carries link (« wifi » only when the Wi-Fi Direct code is
     * present, this phone can join and the sender offered it, else NFC)
     * and the WifiReason of LinkChoice.acceptReason; a reason other than
     * NONE is told at once (nfcBecause).
     * An acceptance is
     * ignored for an offer above this phone's maximum, and with the device
     * check on until confirmCode confirmed that session's code. Ignored as
     * well with no offer shown or once decided.
     */
    public final synchronized void decide(String sessionIdHex, boolean accept, String link) {
        Session s = cur;
        if (s == null || !s.hex.equals(sessionIdHex) || s.ended || s.offer == null || s.decided) return;
        if (!accept) {
            s.decided = true;
            endWith(s, Outcome.REFUSED, sealR(s, TransferProtocol.T_REFUSE, new byte[0]));
            notifyAll();
            return;
        }
        if (s.tooLarge) {
            LOG.warning("accept of an offer above the maximum ignored");
            return;
        }
        if (verifyDevice && !s.codeConfirmed) {
            LOG.warning("accept before the code is confirmed ignored");
            return;
        }
        s.decided = true;
        s.link = "wifi".equals(link) && wifi != null && wifiCapable() && s.wifiOffered
            ? TransferProtocol.LINK_WIFI : TransferProtocol.LINK_NFC;
        int why = LinkChoice.acceptReason(s.link == TransferProtocol.LINK_WIFI, s.offer.size, threshold, s.wifiOffered,
            block());
        s.acceptFrame = sealR(s, TransferProtocol.T_ACCEPT, new byte[] {(byte) s.link, (byte) why});
        if (why != WifiReason.NONE) listener.nfcBecause(WifiReason.name(why));
        notifyAll();
    }

    /**
     * Cancels the session: its files are deleted, cancelled(false) is
     * told, and CANCEL_R goes to the sender now or at the next contact.
     * It goes even when the OK of KEY_R never came: the sender derives its
     * keys and shows the peer before that OK leaves, and a sender still
     * waiting for KEY_R answers it with an ERROR, which delivers it too.
     */
    public final synchronized void cancel() {
        Session s = cur;
        if (s == null || s.ended) return;
        stopWifi();
        endWith(s, Outcome.CANCELLED, sealR(s, TransferProtocol.T_CANCEL_R, new byte[0]));
        listener.cancelled(false);
        notifyAll();
    }

    /**
     * The user's answer to « the code is the same » for session
     * sessionIdHex, before deciding; another id, an ended session or one
     * already decided changes nothing.
     */
    public final synchronized void confirmCode(String sessionIdHex, boolean same) {
        Session s = cur;
        if (s == null || !s.hex.equals(sessionIdHex) || s.ended || s.decided) return;
        s.codeConfirmed = same;
    }

    /** Turns the device check on or off for the decisions still to come (the latest startReceive's setting). */
    public final synchronized void setVerifyDevice(boolean on) {
        verifyDevice = on;
    }

    /**
     * Why Wi-Fi Direct cannot carry what is still to come, NONE when it can
     * (the latest startReceive's reading): the next HELLO_R, offer and
     * decision. A link already chosen stays; a Wi-Fi failure falls back to
     * NFC as ever.
     */
    public final synchronized void setWifiBlock(int reason) {
        wifiBlock = reason;
    }

    private boolean wifiCapable() {
        return wifiBlock == WifiReason.NONE;
    }

    /** This phone's own WifiReason: no Wi-Fi Direct code attached counts as no Wi-Fi Direct. */
    private int block() {
        int b = wifiBlock;
        return b == WifiReason.NONE && wifi == null ? WifiReason.NO_WIFI_DIRECT : b;
    }

    /** After other_sender: the session, its keys and its files are dropped; the next contact starts a new one. */
    public final synchronized void replace() {
        Session s = cur;
        if (s == null) return;
        stopWifi();
        deleteFiles(s);
        if (!s.ended) {
            s.ended = true;
            s.outcome = Outcome.CANCELLED;
        }
        s.lastFrame = null;
        cur = null;
        linkState = LinkState.NFC;
        notifyAll();
    }

    /**
     * Ends the session after SESSION_IDLE_MS without a frame from its
     * sender, files deleted; a live one is told failed("expired"), a stub
     * is dropped silently. True when this call ended one. The plugin's
     * scheduler calls it every EXPIRY_SWEEP_MS, so expiry needs no contact.
     */
    public final synchronized boolean expired() {
        return expireIdle();
    }

    /** Hex of the current session's id (live or stub), or null. */
    public final synchronized String sessionIdHex() {
        return cur == null ? null : cur.hex;
    }

    /** The session has ended and its last frame still waits for the sender's answer. */
    public final synchronized boolean terminal() {
        return cur != null && cur.ended;
    }

    /** A session exists and has not ended. */
    public final synchronized boolean live() {
        return cur != null && !cur.ended;
    }

    /** The live session's offer was accepted by the user (a refusal ends the session). */
    public final synchronized boolean accepted() {
        return cur != null && !cur.ended && cur.decided;
    }

    /** Set by the Wi-Fi Direct code; anything but NFC stops REQ over the contacts. */
    final synchronized void setLinkState(LinkState state) {
        linkState = state;
        notifyAll();
    }

    // ------------------------------------------------------------------
    // Wi-Fi Direct (WifiPump and WifiClient; every call names its session)

    /** The current session when it is id and has not ended, else null; under the lock. */
    private Session wifiSession(String id) {
        Session s = cur;
        return s != null && !s.ended && s.hex.equals(id) && wifiCarries(s) && s.store != null ? s : null;
    }

    /** The segment count of session id while Wi-Fi carries it, or -1. */
    final synchronized long wifiSegmentCount(String id) {
        Session s = wifiSession(id);
        return s == null ? -1 : s.offer.segmentCount;
    }

    /** STREAM of session id from its first missing segment (sealed, empty), or null: gone, or nothing missing. */
    final synchronized byte[] streamFrame(String id) {
        Session s = wifiSession(id);
        if (s == null) return null;
        long first = s.store.firstMissing();
        if (first < 0) return null;
        return TransferCrypto.seal(s.keys.r2s, TransferCrypto.DIR_R2S, TransferProtocol.T_STREAM, first, s.sessionId,
            new byte[0]);
    }

    /** The sender answered STREAM: the link state is WIFI_ACTIVE and the screen hears « wifi ». False: gone. */
    final synchronized boolean wifiActive(String id) {
        Session s = wifiSession(id);
        if (s == null) return false;
        touch(s);
        if (linkState != LinkState.WIFI_ACTIVE) {
            linkState = LinkState.WIFI_ACTIVE;
            listener.link("wifi", false);
            notifyAll();
        }
        return true;
    }

    /**
     * DATA i read on the socket: checked as over NFC (outside the lock),
     * then stored under it unless already stored. WIFI_GONE once session id
     * ended or Wi-Fi no longer carries it.
     */
    final int takeWifi(String id, long i, byte[] frame) {
        Session s;
        synchronized (this) {
            s = wifiSession(id);
        }
        if (s == null) return WIFI_GONE;
        byte[] body = checkedBody(s, i, frame);
        if (body == null) return WIFI_BAD;
        boolean writeFailed = false;
        synchronized (this) {
            if (wifiSession(id) != s) return WIFI_GONE;
            try {
                if (!s.store.has(i)) store(s.store, i, body);
                s.failIndex = -1;
                s.failCount = 0;
                touch(s);
                progress(s, s.store.firstMissing() < 0);
            } catch (IOException e) {
                writeFailed = true;
            }
            if (writeFailed) {
                endWith(s, Outcome.FAILED, sealR(s, TransferProtocol.T_CANCEL_R, new byte[0]));
                listener.failed("save_failed");
                notifyAll();
                return WIFI_GONE;
            }
        }
        return WIFI_STORED;
    }

    /**
     * Every segment of session id stored over Wi-Fi: verify and save as
     * over NFC; answers the DONE_R to send, or null when the session is
     * gone or a segment is still missing.
     */
    final synchronized byte[] finishWifi(String id) {
        Session s = wifiSession(id);
        if (s == null || s.store.firstMissing() >= 0) return null;
        verifyAndSave(s);
        notifyAll();
        return s.lastFrame;
    }

    /** The last frame of session id once it ended (DONE_R, CANCEL_R), or null. */
    final synchronized byte[] stubFrame(String id) {
        Session s = cur;
        return s != null && s.ended && s.hex.equals(id) ? s.lastFrame : null;
    }

    /**
     * A frame read on the socket after the last frame of session id: the
     * stub goes when it is the sender's answer (OK, an ERROR, or a CANCEL_S
     * that opens with the session's key), as any answer of an NFC contact
     * delivers it. False, the stub kept, for any other frame.
     */
    final boolean stubAnswered(String id, byte[] frame) {
        Session s;
        synchronized (this) {
            s = cur;
            if (s == null || !s.ended || !s.hex.equals(id) || s.lastFrame == null) return false;
        }
        int t = typeOf(frame);
        boolean answer = t == TransferProtocol.T_OK || t == TransferProtocol.T_ERROR
            || (t == TransferProtocol.T_CANCEL_S && opens(s, frame, TransferProtocol.T_CANCEL_S));
        if (!answer) return false;
        synchronized (this) {
            if (cur == s) cur = null;
        }
        return true;
    }

    /** How session id ended, or otherwise when it is no longer known. */
    final synchronized Outcome outcomeOf(String id, Outcome otherwise) {
        Session s = cur;
        return s != null && s.ended && s.hex.equals(id) && s.outcome != null ? s.outcome : otherwise;
    }

    /**
     * A CANCEL_S of session id read on the socket: the session ends
     * cancelled(true), and the answer is its sealed CANCEL_R (empty, index
     * 0, the same bytes as any CANCEL_R of the session), which tells the
     * sender its cancel was read. Null: not authentic, nothing changed.
     */
    final byte[] cancelledOverWifi(String id, byte[] frame) {
        Session s;
        synchronized (this) {
            s = cur;
            if (s == null || !s.hex.equals(id)) return null;
        }
        if (!opens(s, frame, TransferProtocol.T_CANCEL_S)) return null;
        peerCancelled(s);
        return sealR(s, TransferProtocol.T_CANCEL_R, new byte[0]);
    }

    /**
     * Wi-Fi Direct of session id failed (join, connect, socket, checks):
     * NFC carries the rest. The screen hears link « nfc » fallback, and
     * link_lost too when no contact runs; a contact running goes on with REQ.
     */
    final synchronized void wifiFailed(String id) {
        Session s = cur;
        if (s == null || s.ended || !s.hex.equals(id)) return;
        fallBack(s);
        if (!contactRunning) {
            s.lastWaiting = null;
            listener.waiting("link_lost");
        }
    }

    /** Under the lock: Wi-Fi Direct given up for s, once; the link state back to NFC. */
    private void fallBack(Session s) {
        if (!wifiCarries(s)) return;
        s.wifiOver = true;
        linkState = LinkState.NFC;
        listener.link("nfc", true);
        notifyAll();
    }

    private static boolean wifiCarries(Session s) {
        return s.link == TransferProtocol.LINK_WIFI && !s.wifiOver;
    }

    // ------------------------------------------------------------------
    // Helpers (under the lock unless said)

    private boolean expireIdle() {
        Session s = cur;
        if (s == null || clock.now() - s.lastFrameAt <= TransferProtocol.SESSION_IDLE_MS) return false;
        stopWifi();
        boolean live = !s.ended;
        deleteFiles(s);
        s.ended = true;
        if (live) s.outcome = Outcome.EXPIRED;
        s.lastFrame = null;
        cur = null;
        linkState = LinkState.NFC;
        if (live) listener.failed("expired");
        notifyAll();
        return true;
    }

    /** The Wi-Fi Direct socket of the current session, if any, taken from its pump; before cur changes. */
    private void stopWifi() {
        if (wifi != null) wifi.stop(this);
    }

    /** Ends s with outcome o; lastFrame (null: nothing to tell) becomes its stub. */
    private void endWith(Session s, Outcome o, byte[] lastFrame) {
        s.ended = true;
        s.outcome = o;
        s.lastFrame = lastFrame;
        deleteFiles(s);
        if (lastFrame == null && cur == s) cur = null;
        linkState = LinkState.NFC;
    }

    private void deleteFiles(Session s) {
        if (s.store != null) {
            s.store.delete();
            s.store = null;
        }
        File plain = plainFile(s);
        if (plain.exists() && !plain.delete()) plain.deleteOnExit();
        File part = partFile(s);
        if (part.exists() && !part.delete()) part.deleteOnExit();
    }

    private File partFile(Session s) {
        return new File(inDir, s.hex + ".part");
    }

    private File plainFile(Session s) {
        return new File(inDir, s.hex + ".plain");
    }

    private void touch(Session s) {
        s.lastFrameAt = clock.now();
    }

    /** Waits on the lock, which releases it; an interrupt ends the contact. */
    private void pause(long ms) throws Stop {
        try {
            wait(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new Stop(Outcome.LINK_LOST);
        }
    }

    /** A decoded WAIT: the screen told once per reason, then a pause before the same request. */
    private void onWait(Session s, Frames.Wait w) throws Stop {
        synchronized (this) {
            touch(s);
            String why = w.reason == TransferProtocol.WAIT_WIFI_STARTING ? "wifi_starting" : "peer_code";
            if (!why.equals(s.lastWaiting) && !s.ended) {
                s.lastWaiting = why;
                listener.waiting(why);
            }
            pause(waitPollMs);
        }
    }

    private void progress(Session s, boolean force) {
        long now = clock.now();
        if (!force && s.lastProgressAt != Long.MIN_VALUE && now - s.lastProgressAt < TransferProtocol.PROGRESS_EVERY_MS) {
            return;
        }
        s.lastProgressAt = now;
        long done = s.store == null ? 0 : s.store.storedBytes();
        listener.progress(done, s.offer.size, wifiCarries(s) ? "wifi" : "nfc");
    }

    private static byte[] sealR(Session s, int type, byte[] plain) {
        return TransferCrypto.seal(s.keys.r2s, TransferCrypto.DIR_R2S, type, 0, s.sessionId, plain);
    }

    private static byte[] doneR(Session s, int result) {
        return sealR(s, TransferProtocol.T_DONE_R, new byte[] {(byte) result});
    }

    /** Whether a frame is an authentic sealed frame of this type for s (index 0). */
    private static boolean opens(Session s, byte[] frame, int type) {
        try {
            TransferCrypto.open(s.keys.s2r, TransferCrypto.DIR_S2R, s.sessionId, frame, type, 0);
            return true;
        } catch (AuthException | FrameException e) {
            return false;
        }
    }

    /** No link I/O under the lock: the only place a frame goes out besides deliverStub and the PING loops. */
    private byte[] send(Link link, Session s, byte[] frame) throws Stop {
        try {
            return link.exchange(frame);
        } catch (IOException e) {
            throw lost(s);
        }
    }

    private static int typeOf(byte[] frame) {
        try {
            return Frames.type(frame);
        } catch (FrameException e) {
            return -1;
        }
    }

    /** Whether a frame is exactly an OK, with no byte after its type. */
    private static boolean isOk(byte[] frame) {
        try {
            Frames.Ok.decode(frame);
            return true;
        } catch (FrameException e) {
            return false;
        }
    }

    /** Whether a frame is a PONG with one known phase and nothing after it. */
    private static boolean isPong(byte[] frame) {
        try {
            Frames.Pong.decode(frame);
            return true;
        } catch (FrameException e) {
            return false;
        }
    }

    /** The WAIT a frame carries, or null when it has trailing bytes or a reason other than WAIT_CHECKING_CODE and WAIT_WIFI_STARTING. */
    private static Frames.Wait waitOf(byte[] frame) {
        try {
            return Frames.Wait.decode(frame);
        } catch (FrameException e) {
            return null;
        }
    }

    private static int errorCode(byte[] frame) {
        try {
            return Frames.Error.decode(frame).code;
        } catch (FrameException e) {
            return TransferProtocol.E_BAD_FRAME;
        }
    }
}
