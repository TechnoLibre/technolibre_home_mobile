package ca.erplibre.home.nfctransfer;

import java.io.IOException;
import java.security.KeyPair;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.interfaces.ECPublicKey;
import java.util.Arrays;
import java.util.Locale;

/**
 * The sending side of one armed file: answers each frame the receiver sends
 * (one APDU, one frame back) and holds at most one session at a time.
 *
 * States of a session: HELLO (HELLO_S sent, waiting for the KEY_R that
 * reveals HELLO_R's commit) → KEYED → OFFERED → ACCEPTED, then DONE,
 * REFUSED, CANCELLED or EXPIRED. Rules the state machine keeps:
 * <ul>
 * <li>A fresh HELLO_R draws a new key pair and sessionId, after the commit
 * is received; the segment size is fixed from that HELLO_R's maxFrame and
 * never changes for the session, so DATA i is always the same sealed bytes.
 * A RESUME sets only the current contact's frame; a REQ whose DATA does not
 * fit it is answered FRAME_TOO_SMALL and REQ_PART serves slices of the same
 * cached DATA frame.</li>
 * <li>Between HELLO_S and a valid KEY_R, every other frame is BAD_FRAME. A
 * KEY_R that does not match the commit ends the session.</li>
 * <li>No DATA before ACCEPT (NOT_ACCEPTED); with verify on, neither DATA
 * nor the Wi-Fi Direct credentials before this phone's user confirms the
 * code of that very session (WAIT 1). One check, verified, gates REQ,
 * REQ_PART, GET_WIFI and dataFrame.</li>
 * <li>A SELECT or a lost field starts a new contact. The session frames of
 * a contact (all but PROBE and HELLO_R) are answered only once a HELLO_R of
 * that contact has opened or resumed the session; before that they are
 * UNKNOWN_SESSION and change neither the timers nor the screen.</li>
 * <li>A fresh HELLO_R during a live session takes it over unless that
 * session is ACCEPTED and had a frame less than TAKEOVER_AFTER_MS ago,
 * which is answered BUSY. With new sessions stopped, a fresh HELLO_R is
 * NOT_ARMED, while the live session goes on. New sessions stop when the
 * screen pauses, on cancel, ARM_TIMEOUT_MS after the user armed (frames
 * and handshakes never move that deadline), when a session ends in a way
 * the screen shows as over (done, refused, cancelled by the receiver,
 * failed), and at the HELLO_R that follows MAX_UNVERIFIED_HANDSHAKES
 * handshakes of one arming that got a HELLO_S without being accepted
 * (and, with verify on, confirmed): guessing the 4-digit code takes a new
 * arming by the user every few attempts. The bound holds with verify off
 * as well, since the receiver's own check compares its code with the one
 * this screen shows, and a party in the middle computes that code from
 * each HELLO_S without sending KEY_R. Only the pause's stop
 * is undone by resumeAfterPause; the others wait for the user's arming.</li>
 * <li>A session that ended stays as a stub until SESSION_IDLE_MS without a
 * frame: a RESUME of it gets the same HELLO_S, its receiver's last frame
 * sent again gets OK again (no listener call twice), any other frame its
 * terminal ERROR (REFUSED, or EXPIRED once expired). A session cancelled by
 * this side answers every frame of it CANCEL_S.</li>
 * <li>An ACCEPT of Wi-Fi Direct (link 1) makes GET_WIFI start a group
 * through the Hook, and WifiPump carries the segments over its socket. An
 * NFC REQ of that session gives Wi-Fi up for NFC (the group stops, link
 * event « nfc » fallback) unless the pump is CONNECTED, which answers WAIT
 * 2: a contact while Wi-Fi works never turns it back into NFC. A pump that
 * ends without the session's end gives Wi-Fi up the same way.</li>
 * </ul>
 * Every sealed answer is fixed once the session exists (the OFFER comes
 * from the immutable SendFile, CANCEL_S is empty, a WIFI_INFO is sealed
 * once per attempt index), so one nonce never carries two plaintexts.
 *
 * Every public method holds the sender's lock; nothing under it waits on a
 * link or a socket. onFrame never throws: a frame it cannot use becomes an
 * ERROR frame. The class is not final only so that tests in this package
 * may override the package-private seams openSource, offerBody and
 * segmentPlain.
 */
public class TransferSender {

    /** The Wi-Fi Direct part, set by the Wi-Fi code; null answers GET_WIFI with WIFI_UNAVAILABLE. */
    interface Hook {
        /**
         * The answer to GET_WIFI of an accepted, confirmed session whose
         * ACCEPT chose Wi-Fi Direct (WAIT 2, WIFI_INFO or an ERROR); called
         * under the sender's lock, never waits.
         */
        byte[] getWifi(TransferSender sender);

        /**
         * The session gives Wi-Fi Direct up: no new connection is taken and
         * the pump's connection closes. Under the lock, never waits.
         */
        default void stop(TransferSender sender) {}
    }

    enum State { HELLO, KEYED, OFFERED, ACCEPTED, DONE, REFUSED, CANCELLED, EXPIRED }

    /** The Wi-Fi Direct pump of the session: CONNECTED from a valid STREAM until it ends; FAILED once it failed. */
    public enum PumpState { IDLE, CONNECTED, FAILED }

    /**
     * The HELLO_S one arming may issue for fresh HELLO_R whose sessions are
     * not accepted (and, with verify on, confirmed); the next fresh HELLO_R
     * is NOT_ARMED until the user arms again.
     */
    static final int MAX_UNVERIFIED_HANDSHAKES = 3;

    private static final String[] RESULT_REASONS = {
        null, "sha_mismatch", "type_mismatch", "not_media", "save_failed", "no_space", "storage_denied",
    };

    /** One receiver's session. Fields are only read and written under the sender's lock. */
    private static final class Session {
        final byte[] sessionId;
        final KeyPair keyPair;
        final byte[] commit;
        final byte[] helloR;
        final byte[] helloS;
        final String peerName;
        final int segmentSize;
        final long segmentCount;
        int contactMaxFrame;
        State state = State.HELLO;
        byte[] keyR;
        SessionKeys keys;
        byte[] offer;
        int link = TransferProtocol.LINK_NFC;
        boolean codeConfirmed;
        /** Counted in unverifiedHandshakes: got a HELLO_S, not yet accepted (and confirmed with verify on). */
        boolean unverified;
        /** CANCELLED by this side: every frame of the session is answered CANCEL_S. */
        boolean cancelledHere;
        boolean cancelAnswered;
        long lastFrameAt;
        long lastProgressAt = Long.MIN_VALUE;
        String lastWaiting;
        long cachedIndex = -1;
        byte[] cachedData;
        /** The ACCEPT chose Wi-Fi Direct and NFC has since taken over (or the session ended). */
        boolean wifiOver;
        PumpState pump = PumpState.IDLE;

        Session(byte[] sessionId, KeyPair keyPair, byte[] commit, byte[] helloR, byte[] helloS, String peerName,
            int maxFrame, long size, long now) {
            this.sessionId = sessionId;
            this.keyPair = keyPair;
            this.commit = commit;
            this.helloR = helloR;
            this.helloS = helloS;
            this.peerName = peerName;
            this.segmentSize = maxFrame - TransferProtocol.DATA_OVERHEAD;
            this.segmentCount = (size + segmentSize - 1) / segmentSize;
            this.contactMaxFrame = maxFrame;
            this.lastFrameAt = now;
        }

        boolean live() {
            return state == State.HELLO || state == State.KEYED || state == State.OFFERED
                || state == State.ACCEPTED;
        }
    }

    private final SendFile file;
    private final boolean verify;
    private final String deviceName;
    private final boolean wifiOffered;
    private final SecureRandom random;
    private final Clock clock;
    private final SenderListener listener;

    /** Set by the Wi-Fi Direct code; read under the lock. */
    Hook wifi;

    private Session session;
    /** The session a HELLO_R of the current contact opened or resumed; null at the start of a contact. */
    private Session contactSession;
    private boolean accepting = true;
    /** When the user armed (construction, resumeAccepting, abandonLive): ARM_TIMEOUT_MS counts from here. */
    private long armedAt;
    /** stopAcceptingNew found new sessions accepted: resumeAfterPause may let them in again. */
    private boolean pausedWhileAccepting;
    /** HELLO_S issued for fresh HELLO_R this arming, less those accepted (and confirmed with verify on). */
    private int unverifiedHandshakes;
    private boolean cancelRequested;
    private SegmentSource source;

    public TransferSender(SendFile f, boolean verify, String deviceName, boolean wifiOffered, SecureRandom rnd,
        Clock clock, SenderListener l) {
        this.file = f;
        this.verify = verify;
        this.deviceName = SafeName.device(deviceName);
        this.wifiOffered = wifiOffered;
        this.random = rnd;
        this.clock = clock;
        this.listener = l;
        this.armedAt = clock.now();
    }

    // ------------------------------------------------------------------
    // Seams (overridden by tests only)

    /** Opens the file being sent; called at the first DATA after a session ended or at the start. */
    SegmentSource openSource() throws IOException {
        return SegmentSource.of(file.file);
    }

    /** The OFFER plaintext of a session with this segment size and count. */
    Frames.OfferBody offerBody(int segmentSize, long segmentCount) {
        return new Frames.OfferBody(SafeName.display(file.name), file.mime, file.size, segmentSize, segmentCount,
            file.sha256());
    }

    /** The plaintext of DATA i: len bytes of the file from offset. */
    byte[] segmentPlain(SegmentSource src, long i, long offset, int len) throws IOException {
        return src.read(offset, len);
    }

    // ------------------------------------------------------------------
    // Contact and session frames

    /**
     * The answer to a SELECT, which starts a new contact. ARMED while new
     * sessions are accepted, and while the stored session is not expired
     * (live, or a DONE, REFUSED or CANCELLED stub), so its receiver comes
     * back to resume or to resend its last frame. A phone that is not that
     * receiver may therefore see ARMED and then get NOT_ARMED to its fresh
     * HELLO_R, which means « not sending ».
     */
    public final synchronized byte[] selectResponse() {
        tick();
        contactSession = null;
        return Frames.selectResponse(accepting || (session != null && session.state != State.EXPIRED));
    }

    /** The answer to one frame from the receiver; never throws, never null. */
    public final synchronized byte[] onFrame(byte[] frame) {
        try {
            tick();
            int type = Frames.type(frame);
            if (type == TransferProtocol.T_PROBE) {
                return new Frames.ProbeR(Frames.Probe.decode(frame).n).encode();
            }
            if (type == TransferProtocol.T_HELLO_R) return onHello(frame);
            return onSessionFrame(type, frame);
        } catch (FrameException e) {
            return error(e.code);
        } catch (RuntimeException e) {
            // A frame that trips an unexpected fault is still answered, never crashes the HCE thread.
            return error(TransferProtocol.E_BAD_FRAME);
        }
    }

    private byte[] onHello(byte[] frame) throws FrameException {
        Frames.HelloR h = Frames.HelloR.decode(frame);
        if (h.minVer > TransferProtocol.VERSION || h.maxVer < TransferProtocol.VERSION) {
            return error(TransferProtocol.E_VERSION);
        }
        if (h.maxFrame != TransferProtocol.SHORT_FRAME && h.maxFrame != TransferProtocol.LARGE_FRAME) {
            return error(TransferProtocol.E_BAD_FRAME);
        }
        long now = clock.now();
        if (h.resume()) {
            Session s = session;
            if (s == null || !Arrays.equals(s.sessionId, h.sessionId) || !MessageDigest.isEqual(s.commit, h.commit)) {
                return error(TransferProtocol.E_UNKNOWN_SESSION);
            }
            if (s.state == State.EXPIRED) return error(TransferProtocol.E_EXPIRED);
            touch(s, now);
            contactSession = s;
            if (s.cancelledHere) return cancelS(s);
            s.contactMaxFrame = h.maxFrame;
            if (s.live() && s.keys != null) listener.connected(hex(s.sessionId), s.peerName, s.keys.code, true);
            return s.helloS;
        }
        Session s = session;
        if (s != null && s.state == State.HELLO && Arrays.equals(s.helloR, frame)) {
            // The same HELLO_R again (its HELLO_S lost): the same answer, no new keys.
            touch(s, now);
            contactSession = s;
            return s.helloS;
        }
        if (!accepting) return error(TransferProtocol.E_NOT_ARMED);
        if (unverifiedHandshakes >= MAX_UNVERIFIED_HANDSHAKES) {
            accepting = false;
            listener.waiting("too_many_attempts");
            return error(TransferProtocol.E_NOT_ARMED);
        }
        if (s != null && s.live()) {
            if (s.state == State.ACCEPTED && now - s.lastFrameAt <= TransferProtocol.TAKEOVER_AFTER_MS) {
                listener.waiting("other_receiver");
                return error(TransferProtocol.E_BUSY);
            }
            end(s, State.CANCELLED);
            listener.takenOver();
        }
        return open(frame, h, now);
    }

    private byte[] open(byte[] helloR, Frames.HelloR h, long now) {
        byte[] sessionId = new byte[TransferProtocol.SESSION_ID_BYTES];
        random.nextBytes(sessionId);
        KeyPair kp = TransferCrypto.newKeyPair(random);
        int flags = (verify ? TransferProtocol.F_VERIFY : 0) | (wifiOffered ? TransferProtocol.F_WIFI_OFFERED : 0);
        byte[] helloS = new Frames.HelloS(TransferProtocol.VERSION, flags, sessionId,
            TransferCrypto.encodePublic((ECPublicKey) kp.getPublic()), deviceName).encode();
        session = new Session(sessionId, kp, h.commit.clone(), helloR.clone(), helloS, SafeName.device(h.name),
            h.maxFrame, file.size, now);
        // The receiver can compute the code from this HELLO_S and its own KEY_R, sent or not: the
        // attempt counts from here, and a takeover, an abandon or a failed commit gives it no refund.
        session.unverified = true;
        unverifiedHandshakes++;
        contactSession = session;
        return helloS;
    }

    private byte[] onSessionFrame(int type, byte[] frame) throws FrameException {
        Session s = session;
        if (s == null) return error(accepting ? TransferProtocol.E_UNKNOWN_SESSION : TransferProtocol.E_NOT_ARMED);
        // No HELLO_R on this contact yet: the frame is not known to come from the session's receiver.
        if (contactSession != s) return error(TransferProtocol.E_UNKNOWN_SESSION);
        if (s.state == State.EXPIRED) return error(TransferProtocol.E_EXPIRED);
        if (s.state == State.HELLO) return onKeyR(s, type, frame);
        // Ended before its keys existed: nothing of it can be sealed, every frame is REFUSED.
        if (s.keys == null) return error(TransferProtocol.E_REFUSED);
        if (type == TransferProtocol.T_KEY_R) {
            if (!Arrays.equals(frame, s.keyR)) return error(TransferProtocol.E_BAD_FRAME);
            touch(s, clock.now());
            return s.cancelledHere ? cancelS(s) : new Frames.Ok().encode();
        }
        if (s.cancelledHere) {
            if (type == TransferProtocol.T_CANCEL_R) {
                openR(s, frame, type);
                touch(s, clock.now());
                s.cancelAnswered = true;
                return new Frames.Ok().encode();
            }
            touch(s, clock.now());
            return cancelS(s);
        }
        if (!s.live()) return onEnded(s, type, frame);
        switch (type) {
            case TransferProtocol.T_GET_OFFER:
                Frames.GetOffer.decode(frame);
                touch(s, clock.now());
                if (s.offer == null) {
                    s.offer = TransferCrypto.seal(s.keys.s2r, TransferCrypto.DIR_S2R, TransferProtocol.T_OFFER, 0,
                        s.sessionId, offerBody(s.segmentSize, s.segmentCount).encode());
                }
                if (s.state == State.KEYED) s.state = State.OFFERED;
                return s.offer;
            case TransferProtocol.T_PING:
                return onPing(s, Frames.Ping.decode(frame));
            case TransferProtocol.T_ACCEPT:
                return onAccept(s, openR(s, frame, type));
            case TransferProtocol.T_REFUSE:
                return onRefuse(s, openR(s, frame, type));
            case TransferProtocol.T_REQ: {
                Frames.Req r = Frames.Req.decode(frame);
                return onReq(s, r.index, -1);
            }
            case TransferProtocol.T_REQ_PART: {
                Frames.ReqPart r = Frames.ReqPart.decode(frame);
                return onReq(s, r.index, r.offset);
            }
            case TransferProtocol.T_GET_WIFI:
                Frames.GetWifi.decode(frame);
                if (s.state != State.ACCEPTED) return error(TransferProtocol.E_NOT_ACCEPTED);
                touch(s, clock.now());
                if (!verified(s)) return waitOwnCode(s);
                if (wifi == null || !wifiCarries(s)) return error(TransferProtocol.E_WIFI_UNAVAILABLE);
                byte[] answer = wifi.getWifi(this);
                if (answer.length > 1 && (answer[1] & 0xFF) == TransferProtocol.T_WAIT) waitingOnce(s, "wifi_starting");
                return answer;
            case TransferProtocol.T_DONE_R:
                return onDoneR(s, openR(s, frame, type));
            case TransferProtocol.T_CANCEL_R:
                openR(s, frame, type);
                touch(s, clock.now());
                end(s, State.CANCELLED);
                stopAfterEnd();
                listener.cancelled(true);
                return new Frames.Ok().encode();
            default:
                return error(TransferProtocol.E_BAD_FRAME);
        }
    }

    /** HELLO state: only the KEY_R that reveals the commit moves the session on. */
    private byte[] onKeyR(Session s, int type, byte[] frame) throws FrameException {
        if (type != TransferProtocol.T_KEY_R) return error(TransferProtocol.E_BAD_FRAME);
        Frames.KeyR k = Frames.KeyR.decode(frame);
        ECPublicKey peer = null;
        if (TransferCrypto.commitMatches(s.commit, k.pub, k.nonce)) {
            try {
                peer = TransferCrypto.decodePublic(k.pub, TransferCrypto.params(s.keyPair));
            } catch (FrameException e) {
                peer = null;
            }
        }
        if (peer == null) {
            // Not the key the receiver committed to, or not a point of the curve: the session ends.
            session = null;
            contactSession = null;
            stopAfterEnd();
            listener.failed("link");
            return error(TransferProtocol.E_BAD_FRAME);
        }
        byte[] secret = TransferCrypto.sharedSecret(s.keyPair.getPrivate(), peer);
        s.keyR = frame.clone();
        s.keys = TransferCrypto.derive(s.sessionId, TransferCrypto.transcript(s.helloR, s.helloS, s.keyR), secret);
        s.state = State.KEYED;
        touch(s, clock.now());
        listener.connected(hex(s.sessionId), s.peerName, s.keys.code, false);
        return new Frames.Ok().encode();
    }

    private byte[] onPing(Session s, Frames.Ping p) {
        touch(s, clock.now());
        if (p.phase == TransferProtocol.PING_JOINING_WIFI) {
            if (s.pump != PumpState.CONNECTED) waitingOnce(s, "wifi_starting");
        } else if (s.state != State.ACCEPTED) {
            waitingOnce(s, "peer_deciding");
        }
        return new Frames.Pong(verified(s) ? TransferProtocol.PONG_READY : TransferProtocol.PONG_SENDER_CHECKING).encode();
    }

    /**
     * ACCEPT « link u8, reason u8 »: link NFC, or Wi-Fi Direct when this
     * sender offered it; reason a WifiReason code, NONE with Wi-Fi Direct.
     * Anything else is BAD_FRAME. The first ACCEPT of an NFC session with a
     * reason tells it to the screen (nfcBecause), before the first progress.
     */
    private byte[] onAccept(Session s, byte[] plain) {
        if (plain.length != 2) return error(TransferProtocol.E_BAD_FRAME);
        int link = plain[0] & 0xFF;
        int reason = plain[1] & 0xFF;
        if (link != TransferProtocol.LINK_NFC && !(link == TransferProtocol.LINK_WIFI && wifiOffered)) {
            return error(TransferProtocol.E_BAD_FRAME);
        }
        if (!WifiReason.valid(reason) || (link == TransferProtocol.LINK_WIFI && reason != WifiReason.NONE)) {
            return error(TransferProtocol.E_BAD_FRAME);
        }
        if (s.state == State.KEYED) return error(TransferProtocol.E_BAD_FRAME);
        touch(s, clock.now());
        if (s.state == State.OFFERED) {
            s.state = State.ACCEPTED;
            s.link = link;
            s.lastWaiting = null;
            settleHandshake(s);
            if (reason != WifiReason.NONE) listener.nfcBecause(WifiReason.name(reason));
            progress(s, 0, true);
        }
        return new Frames.Ok().encode();
    }

    private byte[] onRefuse(Session s, byte[] plain) {
        if (plain.length != 0 || s.state != State.OFFERED) return error(TransferProtocol.E_BAD_FRAME);
        touch(s, clock.now());
        end(s, State.REFUSED);
        stopAfterEnd();
        listener.refused();
        return new Frames.Ok().encode();
    }

    /** REQ (offset < 0) or REQ_PART of segment i. */
    private byte[] onReq(Session s, long i, int offset) {
        if (s.state != State.ACCEPTED) return error(TransferProtocol.E_NOT_ACCEPTED);
        touch(s, clock.now());
        if (!verified(s)) return waitOwnCode(s);
        if (wifiCarries(s)) {
            // A pump at work keeps the segments; else the NFC request means Wi-Fi Direct did not make it.
            if (s.pump == PumpState.CONNECTED) return new Frames.Wait(TransferProtocol.WAIT_WIFI_STARTING).encode();
            fallBack(s);
        }
        if (i < 0 || i >= s.segmentCount) return error(TransferProtocol.E_OUT_OF_RANGE);
        if (offset < 0 && s.contactMaxFrame < s.segmentSize + TransferProtocol.DATA_OVERHEAD) {
            return error(TransferProtocol.E_FRAME_TOO_SMALL);
        }
        byte[] data;
        try {
            data = sealData(s, i);
        } catch (IOException e) {
            // The copy cannot be read: the session ends here and the receiver learns it by CANCEL_S.
            s.cancelledHere = true;
            end(s, State.CANCELLED);
            stopAfterEnd();
            listener.failed("read_failed");
            return cancelS(s);
        }
        progress(s, i * (long) s.segmentSize, i == s.segmentCount - 1);
        if (offset < 0) return data;
        if (offset >= data.length) return error(TransferProtocol.E_OUT_OF_RANGE);
        int n = Math.min(data.length - offset, s.contactMaxFrame - TransferProtocol.PART_OVERHEAD);
        return new Frames.DataPart(i, offset, data.length, Arrays.copyOfRange(data, offset, offset + n)).encode();
    }

    private byte[] onDoneR(Session s, byte[] plain) {
        if (plain.length != 1 || (plain[0] & 0xFF) >= RESULT_REASONS.length) return error(TransferProtocol.E_BAD_FRAME);
        if (s.state != State.ACCEPTED) return error(TransferProtocol.E_NOT_ACCEPTED);
        touch(s, clock.now());
        int result = plain[0] & 0xFF;
        String via = linkName(s);
        end(s, State.DONE);
        stopAfterEnd();
        if (result == TransferProtocol.R_OK) {
            listener.progress(file.size, file.size, via);
            listener.done();
        } else {
            listener.failed(RESULT_REASONS[result]);
        }
        return new Frames.Ok().encode();
    }

    /** A session that ended: its receiver's last frame again is OK, anything else the terminal ERROR. */
    private byte[] onEnded(Session s, int type, byte[] frame) throws FrameException {
        boolean repeat = (s.state == State.DONE && type == TransferProtocol.T_DONE_R)
            || (s.state == State.REFUSED && type == TransferProtocol.T_REFUSE)
            || (s.state == State.CANCELLED && type == TransferProtocol.T_CANCEL_R);
        if (repeat) {
            openR(s, frame, type);
            touch(s, clock.now());
            return new Frames.Ok().encode();
        }
        return error(TransferProtocol.E_REFUSED);
    }

    // ------------------------------------------------------------------
    // Calls from the plugin and the screen

    /**
     * The user's answer to the code shown for sessionIdHex (the id of the
     * connected event that carried it): true lets DATA flow, false cancels
     * the session. Ignored unless that id is the current live session's,
     * so a tap on a code that a takeover has since replaced confirms
     * nothing. True when the answer applied to that session.
     */
    public final synchronized boolean confirmCode(String sessionIdHex, boolean same) {
        Session s = session;
        if (s == null || !s.live() || s.keys == null || !hex(s.sessionId).equals(sessionIdHex)) return false;
        if (same) {
            s.codeConfirmed = true;
            settleHandshake(s);
        } else {
            cancel();
        }
        return true;
    }

    /**
     * Cancels the live session and stops new ones. A session with keys
     * answers its next frames CANCEL_S, and cancelAcknowledged turns true
     * once one is answered; a session without keys answers its frames
     * ERROR REFUSED and, like no session at all, counts as acknowledged at
     * once (its receiver has seen no offer).
     */
    public final synchronized void cancel() {
        accepting = false;
        cancelRequested = true;
        Session s = session;
        if (s == null || !s.live()) return;
        s.cancelledHere = s.keys != null;
        end(s, State.CANCELLED);
        listener.cancelled(false);
    }

    /**
     * After cancel: true once the receiver has been answered CANCEL_S (or
     * sent CANCEL_R), or when there is no one left to tell (no session, no
     * keys yet, or the session expired). The plugin keeps the sender in its
     * slot until then.
     */
    public final synchronized boolean cancelAcknowledged() {
        tick();
        if (!cancelRequested) return false;
        Session s = session;
        return s == null || !s.cancelledHere || s.cancelAnswered || s.state == State.EXPIRED;
    }

    /**
     * The NFC field went away: the contact ends, and a live session waits
     * for the next one; link_lost is told unless Wi-Fi Direct carries it.
     */
    public final synchronized void linkLost() {
        contactSession = null;
        Session s = session;
        // Wi-Fi Direct carries the segments with the phones apart: the end of a contact is no loss then.
        if (s != null && s.live() && !wifiCarries(s)) {
            s.lastWaiting = null;
            listener.waiting("link_lost");
        }
    }

    /**
     * New sessions refused (the send screen left the foreground); a live
     * session goes on. Remembers whether new sessions were accepted, for
     * resumeAfterPause.
     */
    public final synchronized void stopAcceptingNew() {
        tick();
        pausedWhileAccepting |= accepting;
        accepting = false;
    }

    /**
     * The send screen is back in the foreground, which is no arming:
     * undoes stopAcceptingNew only. The deadline and the handshake count
     * stay those of the user's arming, so a reached cap still refuses the
     * next HELLO_R and a deadline passed during the pause reports
     * arm_expired now. Does nothing after a cancel, when new sessions
     * were already refused at the pause (deadline, attempt cap), or once a
     * session has ended since.
     */
    public final synchronized void resumeAfterPause() {
        boolean was = pausedWhileAccepting;
        pausedWhileAccepting = false;
        if (!was || cancelRequested) return;
        accepting = true;
        tick();
    }

    /** The user arms again (armSend): new sessions for another ARM_TIMEOUT_MS, with a fresh handshake count. */
    public final synchronized void resumeAccepting() {
        rearm();
    }

    public final synchronized boolean acceptsNew() {
        tick();
        return accepting;
    }

    /**
     * New sessions are stopped by a pause only, so resumeAfterPause will
     * let them in again: the plugin keeps such a sender in its slot.
     */
    public final synchronized boolean waitsForResume() {
        return pausedWhileAccepting && !cancelRequested;
    }

    public final synchronized boolean hasLiveSession() {
        return session != null && session.live();
    }

    /**
     * « Recommencer »: the live session ends without a word to its
     * receiver, and the user's tap arms again, so the next HELLO_R opens a
     * new session.
     */
    public final synchronized void abandonLive() {
        Session s = session;
        if (s != null && s.live()) {
            stopWifi(s);
            session = null;
            contactSession = null;
            closeSource();
        }
        rearm();
    }

    /** Expiry and arming timeout, run by the plugin's scheduler so they need no frame. */
    public final synchronized void checkIdle() {
        tick();
    }

    public final synchronized boolean accepted() {
        return session != null && session.state == State.ACCEPTED;
    }

    /** Hex of the current session's id, or null. */
    public final synchronized String sessionIdHex() {
        return session == null ? null : hex(session.sessionId);
    }

    /** The current session's keys, or null before KEY_R. */
    public final synchronized SessionKeys keys() {
        return session == null ? null : session.keys;
    }

    /**
     * DATA i of the accepted session, CRC32 included: read and sealed under
     * the lock, written to the link by the caller outside it. The last frame
     * is cached, so a series of REQ_PART reads one seal. Throws
     * IllegalStateException with no accepted session, or with verify on
     * before this phone's user confirmed the code.
     */
    public final synchronized byte[] dataFrame(long i) throws IOException {
        Session s = session;
        if (s == null || s.state != State.ACCEPTED) throw new IllegalStateException("no accepted session");
        if (i < 0 || i >= s.segmentCount) throw new IllegalArgumentException("segment " + i);
        return sealData(s, i);
    }

    // ------------------------------------------------------------------
    // Wi-Fi Direct (WifiHost and WifiPump; every call names the session it serves)

    /** The pump state of the current session, IDLE with none. */
    public final synchronized PumpState pumpState() {
        return session == null ? PumpState.IDLE : session.pump;
    }

    /**
     * WIFI_INFO of session id, sealed under index attempt: null unless that
     * session is accepted over Wi-Fi Direct and NFC has not taken over. The
     * caller seals one body per attempt index, never two.
     */
    final synchronized byte[] sealWifiInfo(String id, long attempt, Frames.WifiBody body) {
        Session s = wifiSession(id);
        if (s == null) return null;
        return TransferCrypto.seal(s.keys.s2r, TransferCrypto.DIR_S2R, TransferProtocol.T_WIFI_INFO, attempt,
            s.sessionId, body.encode());
    }

    /**
     * The first frame of a connection to the group: a STREAM sealed with the
     * session's kR2S, empty, whose index is the first segment wanted. Answers
     * that index and turns the pump CONNECTED (link event « wifi »), or -1
     * for anything else: a stranger on the group cannot produce it.
     */
    final synchronized long openStream(String id, byte[] frame) {
        Session s = wifiSession(id);
        if (s == null || !verified(s)) return -1;
        try {
            Frames.Sealed split = Frames.Sealed.split(frame);
            if (split.type != TransferProtocol.T_STREAM || split.index >= s.segmentCount) return -1;
            byte[] plain = TransferCrypto.open(s.keys.r2s, TransferCrypto.DIR_R2S, s.sessionId, frame,
                TransferProtocol.T_STREAM, split.index);
            if (plain.length != 0) return -1;
            touch(s, clock.now());
            s.pump = PumpState.CONNECTED;
            listener.link("wifi", false);
            return split.index;
        } catch (FrameException | AuthException e) {
            return -1;
        }
    }

    /** The segment count of session id, or -1 when it is not the current session. */
    final synchronized long segmentCount(String id) {
        Session s = session;
        return s != null && hex(s.sessionId).equals(id) ? s.segmentCount : -1;
    }

    /** dataFrame(i) of session id; IllegalStateException once that session is no longer the accepted one. */
    final synchronized byte[] dataFrame(String id, long i) throws IOException {
        Session s = session;
        if (s == null || !hex(s.sessionId).equals(id)) throw new IllegalStateException("another session");
        return dataFrame(i);
    }

    /**
     * A cumulative ACK of the pump: every segment below next is stored; the
     * session is alive. False when session id is no longer the accepted
     * one, which ends the pump.
     */
    final synchronized boolean streamAck(String id, long next) {
        Session s = session;
        if (s == null || !hex(s.sessionId).equals(id) || s.state != State.ACCEPTED) return false;
        touch(s, clock.now());
        progress(s, next * (long) s.segmentSize, next >= s.segmentCount);
        return true;
    }

    /**
     * DONE_R or CANCEL_R read on the pump's socket, whose valid STREAM bound
     * it to session id: handled as over NFC and answered (OK, or an ERROR);
     * null for any other frame or another session.
     */
    final synchronized byte[] onStreamFrame(String id, byte[] frame) {
        Session s = session;
        if (s == null || !hex(s.sessionId).equals(id) || s.keys == null) return null;
        try {
            int type = Frames.type(frame);
            if (type != TransferProtocol.T_DONE_R && type != TransferProtocol.T_CANCEL_R) return null;
            if (s.cancelledHere) {
                openR(s, frame, type);
                touch(s, clock.now());
                if (type == TransferProtocol.T_DONE_R) return cancelS(s);
                s.cancelAnswered = true;
                return new Frames.Ok().encode();
            }
            if (!s.live()) return onEnded(s, type, frame);
            if (type == TransferProtocol.T_DONE_R) return onDoneR(s, openR(s, frame, type));
            openR(s, frame, type);
            touch(s, clock.now());
            end(s, State.CANCELLED);
            stopAfterEnd();
            listener.cancelled(true);
            return new Frames.Ok().encode();
        } catch (FrameException e) {
            return null;
        }
    }

    /**
     * CANCEL_S of session id when this side cancelled it, for the pump to
     * tell its receiver; else null. It does not count as answered: bytes
     * written to a socket may never be read, so cancelAcknowledged waits
     * for the receiver's CANCEL_R, on the socket (onStreamFrame) or at the
     * next NFC contact.
     */
    final synchronized byte[] streamCancel(String id) {
        Session s = session;
        if (s == null || !hex(s.sessionId).equals(id) || !s.cancelledHere) return null;
        return sealCancelS(s);
    }

    /** The pump of session id ended before the session did: NFC takes over the segments still missing. */
    final synchronized void pumpEnded(String id) {
        Session s = wifiSession(id);
        if (s == null) return;
        s.pump = PumpState.FAILED;
        fallBack(s);
    }

    /** The current session when it is id, live, accepted and carried by Wi-Fi Direct; else null. */
    private Session wifiSession(String id) {
        Session s = session;
        if (s == null || !hex(s.sessionId).equals(id) || s.state != State.ACCEPTED || !wifiCarries(s)) return null;
        return s;
    }

    // ------------------------------------------------------------------
    // Helpers

    private byte[] sealData(Session s, long i) throws IOException {
        if (!verified(s)) throw new IllegalStateException("code not confirmed");
        if (s.cachedIndex == i) return s.cachedData;
        if (source == null) source = openSource();
        long offset = i * (long) s.segmentSize;
        int len = (int) Math.min(s.segmentSize, file.size - offset);
        byte[] plain = segmentPlain(source, i, offset, len);
        byte[] sealed = TransferCrypto.seal(s.keys.s2r, TransferCrypto.DIR_S2R, TransferProtocol.T_DATA, i,
            s.sessionId, plain);
        s.cachedData = Frames.dataTrailer(sealed);
        s.cachedIndex = i;
        return s.cachedData;
    }

    /**
     * Expires an idle session, then stops new sessions ARM_TIMEOUT_MS after
     * the user armed, whatever session is live: that session goes on, and
     * only a new arming lets another phone in.
     */
    private void tick() {
        long now = clock.now();
        Session s = session;
        if (s != null && s.state != State.EXPIRED && now - s.lastFrameAt > TransferProtocol.SESSION_IDLE_MS) {
            boolean wasLive = s.live();
            end(s, State.EXPIRED);
            if (wasLive) {
                stopAfterEnd();
                listener.failed("expired");
            }
        }
        if (accepting && now - armedAt > TransferProtocol.ARM_TIMEOUT_MS) {
            accepting = false;
            listener.waiting("arm_expired");
        }
    }

    private void touch(Session s, long now) {
        s.lastFrameAt = now;
    }

    private void end(Session s, State state) {
        stopWifi(s);
        s.state = state;
        s.cachedData = null;
        s.cachedIndex = -1;
        closeSource();
    }

    /**
     * A session ended in a way the screen shows as over: no other phone
     * gets the file until the user arms again, and a resume after a pause
     * does not undo it.
     */
    private void stopAfterEnd() {
        accepting = false;
        pausedWhileAccepting = false;
    }

    /** New sessions accepted for ARM_TIMEOUT_MS from now, with a fresh handshake count; nothing after cancel. */
    private void rearm() {
        if (cancelRequested) return;
        pausedWhileAccepting = false;
        accepting = true;
        armedAt = clock.now();
        unverifiedHandshakes = 0;
        Session s = session;
        if (s != null) s.unverified = false;
    }

    /** With verify off, or once this phone's user has confirmed the code of s. */
    private boolean verified(Session s) {
        return !verify || s.codeConfirmed;
    }

    /** The answer while this phone's user checks the code: WAIT 1, the screen told once. */
    private byte[] waitOwnCode(Session s) {
        waitingOnce(s, "own_code");
        return new Frames.Wait(TransferProtocol.WAIT_CHECKING_CODE).encode();
    }

    /** A session accepted, and confirmed with verify on, no longer counts toward MAX_UNVERIFIED_HANDSHAKES. */
    private void settleHandshake(Session s) {
        if (s.unverified && s.state == State.ACCEPTED && verified(s)) {
            s.unverified = false;
            unverifiedHandshakes--;
        }
    }

    private void closeSource() {
        if (source != null) {
            source.close();
            source = null;
        }
    }

    /** CANCEL_S as the answer to a frame of the receiver, which reads it with that answer: s counts as told. */
    private byte[] cancelS(Session s) {
        s.cancelAnswered = true;
        return sealCancelS(s);
    }

    private static byte[] sealCancelS(Session s) {
        return TransferCrypto.seal(s.keys.s2r, TransferCrypto.DIR_S2R, TransferProtocol.T_CANCEL_S, 0, s.sessionId,
            new byte[0]);
    }

    /** The plaintext of a sealed receiver frame of this type, index 0; a forged one is BAD_FRAME. */
    private static byte[] openR(Session s, byte[] frame, int type) throws FrameException {
        try {
            return TransferCrypto.open(s.keys.r2s, TransferCrypto.DIR_R2S, s.sessionId, frame, type, 0);
        } catch (AuthException e) {
            throw new FrameException(TransferProtocol.E_BAD_FRAME, "tag of type " + type);
        }
    }

    private void progress(Session s, long done, boolean force) {
        long now = clock.now();
        if (!force && s.lastProgressAt != Long.MIN_VALUE && now - s.lastProgressAt < TransferProtocol.PROGRESS_EVERY_MS) {
            return;
        }
        s.lastProgressAt = now;
        listener.progress(Math.min(done, file.size), file.size, linkName(s));
    }

    private void waitingOnce(Session s, String reason) {
        if (reason.equals(s.lastWaiting)) return;
        s.lastWaiting = reason;
        listener.waiting(reason);
    }

    private static String linkName(Session s) {
        return wifiCarries(s) ? "wifi" : "nfc";
    }

    /** The session's ACCEPT chose Wi-Fi Direct and NFC has not taken over. */
    private static boolean wifiCarries(Session s) {
        return s.link == TransferProtocol.LINK_WIFI && !s.wifiOver;
    }

    /** NFC takes over from Wi-Fi Direct: the group stops and the screen is told. */
    private void fallBack(Session s) {
        stopWifi(s);
        listener.link("nfc", true);
    }

    /** Wi-Fi Direct of s is over: the Hook stops taking connections; once only. */
    private void stopWifi(Session s) {
        if (!wifiCarries(s)) return;
        s.wifiOver = true;
        if (wifi != null) wifi.stop(this);
    }

    private static byte[] error(int code) {
        return new Frames.Error(code).encode();
    }

    static String hex(byte[] b) {
        StringBuilder sb = new StringBuilder(b.length * 2);
        for (byte x : b) sb.append(String.format(Locale.ROOT, "%02x", x & 0xFF));
        return sb.toString();
    }
}
