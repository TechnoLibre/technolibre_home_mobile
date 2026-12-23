package ca.erplibre.home.nfctransfer;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CharsetEncoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.zip.CRC32;

/**
 * Byte-exact codec of the transfer frames. Every frame starts « ver u8,
 * type u8 »; integers are big-endian; a str8 is a u8 length then that many
 * UTF-8 bytes, decoded with malformed input reported, never replaced.
 *
 * A decoder reads exactly one frame: a field that runs past the end, a byte
 * left after the last field, a string or a number outside its bound, all
 * throw FrameException(E_BAD_FRAME); a version outside [MIN_VERSION,
 * MAX_VERSION] throws E_VERSION before anything else is read. An encoder
 * refuses (IllegalArgumentException) any value its decoder would refuse, so
 * this side never writes a frame the peer cannot read.
 *
 * Plain frames have one class each, with public final fields. Sealed frames
 * (OFFER, ACCEPT, REFUSE, DATA, WIFI_INFO, DONE_R, CANCEL_R, CANCEL_S,
 * STREAM) are « ver, type, index u32, ciphertext ‖ tag »: Sealed splits them,
 * header() builds their 6-byte header (the start of their AAD), and the
 * plaintexts of OFFER and WIFI_INFO have their own codecs. A DATA frame ends
 * with a CRC32 of every byte before it (dataTrailer, checkData).
 *
 * The byte arrays a frame holds are the caller's or the decoder's own
 * copies, never shared with another frame.
 */
public final class Frames {

    private Frames() {}

    // ------------------------------------------------------------------
    // Header and type

    /**
     * The type of a frame, after checking its version first (E_VERSION),
     * then that it has a type byte, is at most LARGE_FRAME long and names a
     * type of this version (E_BAD_FRAME otherwise).
     */
    public static int type(byte[] frame) throws FrameException {
        if (frame == null || frame.length == 0) throw FrameException.bad("empty frame");
        int ver = frame[0] & 0xFF;
        if (ver < TransferProtocol.MIN_VERSION || ver > TransferProtocol.MAX_VERSION) {
            throw new FrameException(TransferProtocol.E_VERSION, "version " + ver);
        }
        if (frame.length < 2) throw FrameException.bad("no type byte");
        if (frame.length > TransferProtocol.LARGE_FRAME) throw FrameException.bad("frame of " + frame.length + " bytes");
        int type = frame[1] & 0xFF;
        if (type < TransferProtocol.T_HELLO_R || type > TransferProtocol.T_LAST) {
            throw FrameException.bad("unknown type " + type);
        }
        return type;
    }

    /** Whether frames of this type are sealed (encrypted and authenticated). */
    public static boolean isSealed(int type) {
        switch (type) {
            case TransferProtocol.T_OFFER:
            case TransferProtocol.T_ACCEPT:
            case TransferProtocol.T_REFUSE:
            case TransferProtocol.T_DATA:
            case TransferProtocol.T_WIFI_INFO:
            case TransferProtocol.T_DONE_R:
            case TransferProtocol.T_CANCEL_R:
            case TransferProtocol.T_CANCEL_S:
            case TransferProtocol.T_STREAM:
                return true;
            default:
                return false;
        }
    }

    /** Whether a sealed type always carries index 0 (its nonce is then fixed by its type alone). */
    private static boolean indexIsZero(int type) {
        return type != TransferProtocol.T_DATA
            && type != TransferProtocol.T_WIFI_INFO
            && type != TransferProtocol.T_STREAM;
    }

    /** The 6-byte header « ver, type, index u32 » of a sealed frame; the AAD starts with it. */
    public static byte[] header(int type, long index) {
        if (!isSealed(type)) throw new IllegalArgumentException("type " + type + " is not sealed");
        checkU32(index, "index");
        if (indexIsZero(type) && index != 0) throw new IllegalArgumentException("type " + type + " has index 0");
        return new Writer(type).u32(index).bytes();
    }

    /** A sealed frame cut into its header and its body (ciphertext ‖ tag). */
    public static final class Sealed {
        public final int type;
        public final long index;
        /** The first HEADER_BYTES bytes of the frame. */
        public final byte[] header;
        /** Ciphertext then the GCM tag; at least GCM_TAG_BYTES long. */
        public final byte[] body;

        private Sealed(int type, long index, byte[] header, byte[] body) {
            this.type = type;
            this.index = index;
            this.header = header;
            this.body = body;
        }

        /**
         * Splits a sealed frame (a DATA without its CRC32, see checkData).
         * A type that is not sealed, a frame shorter than header and tag, or
         * an index other than 0 on a type that always has 0 → E_BAD_FRAME.
         */
        public static Sealed split(byte[] frame) throws FrameException {
            int type = type(frame);
            if (!isSealed(type)) throw FrameException.bad("type " + type + " is not sealed");
            if (frame.length < TransferProtocol.HEADER_BYTES + TransferProtocol.GCM_TAG_BYTES) {
                throw FrameException.bad("sealed frame of " + frame.length + " bytes");
            }
            long index = u32At(frame, 2);
            if (indexIsZero(type) && index != 0) throw FrameException.bad("type " + type + " with index " + index);
            return new Sealed(type, index,
                Arrays.copyOfRange(frame, 0, TransferProtocol.HEADER_BYTES),
                Arrays.copyOfRange(frame, TransferProtocol.HEADER_BYTES, frame.length));
        }
    }

    // ------------------------------------------------------------------
    // DATA checksum

    /** The sealed DATA frame followed by the CRC32 (u32) of all its bytes. */
    public static byte[] dataTrailer(byte[] sealedFrame) {
        CRC32 crc = new CRC32();
        crc.update(sealedFrame, 0, sealedFrame.length);
        byte[] out = Arrays.copyOf(sealedFrame, sealedFrame.length + TransferProtocol.CRC_BYTES);
        long v = crc.getValue();
        int at = sealedFrame.length;
        out[at] = (byte) (v >>> 24);
        out[at + 1] = (byte) (v >>> 16);
        out[at + 2] = (byte) (v >>> 8);
        out[at + 3] = (byte) v;
        return out;
    }

    /**
     * The sealed DATA frame without its CRC32, once the CRC32 matches. The
     * CRC is checked before anything else, so any single flipped bit, the
     * version byte included, is E_BAD_FRAME; a matching CRC over a frame
     * that is not a DATA, or too short to hold a header, a tag and the CRC,
     * is E_BAD_FRAME too. The GCM tag, checked when the frame is opened,
     * still decides whether the content is genuine: the CRC only catches a
     * link error early.
     */
    public static byte[] checkData(byte[] frame) throws FrameException {
        int min = TransferProtocol.HEADER_BYTES + TransferProtocol.GCM_TAG_BYTES + TransferProtocol.CRC_BYTES;
        if (frame == null || frame.length < min) throw FrameException.bad("DATA too short");
        int n = frame.length - TransferProtocol.CRC_BYTES;
        CRC32 crc = new CRC32();
        crc.update(frame, 0, n);
        if (crc.getValue() != u32At(frame, n)) throw FrameException.bad("CRC32 mismatch");
        byte[] sealed = Arrays.copyOf(frame, n);
        if (type(sealed) != TransferProtocol.T_DATA) throw FrameException.bad("not a DATA frame");
        return sealed;
    }

    // ------------------------------------------------------------------
    // SELECT response

    /** The data of a SELECT response: 'E' 'L' minVer maxVer flags. */
    public static final class Select {
        public final int minVer;
        public final int maxVer;
        public final boolean armed;

        Select(int minVer, int maxVer, boolean armed) {
            this.minVer = minVer;
            this.maxVer = maxVer;
            this.armed = armed;
        }
    }

    /** The SELECT response data, armed or not (status word not included). */
    public static byte[] selectResponse(boolean armed) {
        return new byte[] {
            'E', 'L',
            (byte) TransferProtocol.MIN_VERSION, (byte) TransferProtocol.MAX_VERSION,
            (byte) (armed ? TransferProtocol.F_ARMED : 0),
        };
    }

    /** Reads SELECT response data; anything but 5 bytes « E L min max flags » with 1 ≤ min ≤ max → E_BAD_FRAME. */
    public static Select decodeSelect(byte[] data) throws FrameException {
        if (data == null || data.length != 5 || data[0] != 'E' || data[1] != 'L') {
            throw FrameException.bad("not an ERPLibre SELECT response");
        }
        int min = data[2] & 0xFF;
        int max = data[3] & 0xFF;
        if (min < 1 || min > max) throw FrameException.bad("versions " + min + ".." + max);
        return new Select(min, max, (data[4] & TransferProtocol.F_ARMED) != 0);
    }

    // ------------------------------------------------------------------
    // Plain frames

    /** PROBE R→S: asks for a PROBE_R of n bytes, MIN_SEGMENT ≤ n ≤ LARGE_FRAME. */
    public static final class Probe {
        public final int n;

        public Probe(int n) {
            this.n = n;
        }

        public byte[] encode() {
            checkRange(n, TransferProtocol.MIN_SEGMENT, TransferProtocol.LARGE_FRAME, "n");
            return new Writer(TransferProtocol.T_PROBE).u16(n).bytes();
        }

        public static Probe decode(byte[] frame) throws FrameException {
            Reader r = Reader.of(frame, TransferProtocol.T_PROBE);
            int n = r.u16();
            r.end();
            if (n < TransferProtocol.MIN_SEGMENT || n > TransferProtocol.LARGE_FRAME) throw FrameException.bad("PROBE n " + n);
            return new Probe(n);
        }
    }

    /** PROBE_R S→R: a frame n bytes long whose bytes after « ver, type » are all zero. */
    public static final class ProbeR {
        /** The whole frame's length. */
        public final int n;

        public ProbeR(int n) {
            this.n = n;
        }

        public byte[] encode() {
            checkRange(n, TransferProtocol.MIN_SEGMENT, TransferProtocol.LARGE_FRAME, "n");
            byte[] out = new byte[n];
            out[0] = (byte) TransferProtocol.VERSION;
            out[1] = (byte) TransferProtocol.T_PROBE_R;
            return out;
        }

        public static ProbeR decode(byte[] frame) throws FrameException {
            Reader.of(frame, TransferProtocol.T_PROBE_R);
            if (frame.length < TransferProtocol.MIN_SEGMENT) throw FrameException.bad("PROBE_R of " + frame.length);
            for (int i = 2; i < frame.length; i++) {
                if (frame[i] != 0) throw FrameException.bad("PROBE_R byte " + i);
            }
            return new ProbeR(frame.length);
        }
    }

    /**
     * HELLO_R R→S: « minVer, maxVer, flags (RESUME, WIFI_CAPABLE), maxFrame
     * u16, commit[32], name str8 (≤ MAX_DEVICE_BYTES) », then sessionId[16]
     * exactly when RESUME is set. commit is SHA-256(pubR ‖ nonceR), the key
     * itself comes later in KEY_R. 1 ≤ minVer ≤ maxVer; SHORT_FRAME ≤
     * maxFrame ≤ LARGE_FRAME. Flag bits this version does not know are kept
     * as received and ignored by the logic.
     */
    public static final class HelloR {
        public final int minVer;
        public final int maxVer;
        public final int flags;
        public final int maxFrame;
        public final byte[] commit;
        public final String name;
        /** null unless RESUME. */
        public final byte[] sessionId;

        public HelloR(int minVer, int maxVer, int flags, int maxFrame, byte[] commit, String name, byte[] sessionId) {
            this.minVer = minVer;
            this.maxVer = maxVer;
            this.flags = flags;
            this.maxFrame = maxFrame;
            this.commit = commit;
            this.name = name;
            this.sessionId = sessionId;
        }

        public boolean resume() {
            return (flags & TransferProtocol.F_RESUME) != 0;
        }

        public byte[] encode() {
            checkRange(minVer, 1, 255, "minVer");
            checkRange(maxVer, minVer, 255, "maxVer");
            checkRange(flags, 0, 255, "flags");
            checkRange(maxFrame, TransferProtocol.SHORT_FRAME, TransferProtocol.LARGE_FRAME, "maxFrame");
            checkLength(commit, TransferProtocol.COMMIT_BYTES, "commit");
            if (resume()) {
                checkLength(sessionId, TransferProtocol.SESSION_ID_BYTES, "sessionId");
            } else if (sessionId != null) {
                throw new IllegalArgumentException("sessionId without RESUME");
            }
            Writer w = new Writer(TransferProtocol.T_HELLO_R)
                .u8(minVer).u8(maxVer).u8(flags).u16(maxFrame).raw(commit)
                .str8(name, 0, TransferProtocol.MAX_DEVICE_BYTES);
            if (resume()) w.raw(sessionId);
            return w.bytes();
        }

        public static HelloR decode(byte[] frame) throws FrameException {
            Reader r = Reader.of(frame, TransferProtocol.T_HELLO_R);
            int minVer = r.u8();
            int maxVer = r.u8();
            int flags = r.u8();
            int maxFrame = r.u16();
            byte[] commit = r.raw(TransferProtocol.COMMIT_BYTES);
            String name = r.str8(0, TransferProtocol.MAX_DEVICE_BYTES);
            byte[] sessionId = (flags & TransferProtocol.F_RESUME) != 0 ? r.raw(TransferProtocol.SESSION_ID_BYTES) : null;
            r.end();
            if (minVer < 1 || minVer > maxVer) throw FrameException.bad("versions " + minVer + ".." + maxVer);
            if (maxFrame < TransferProtocol.SHORT_FRAME || maxFrame > TransferProtocol.LARGE_FRAME) {
                throw FrameException.bad("maxFrame " + maxFrame);
            }
            return new HelloR(minVer, maxVer, flags, maxFrame, commit, name, sessionId);
        }
    }

    /**
     * HELLO_S S→R: « version, flags (VERIFY, WIFI_OFFERED), sessionId[16],
     * pub[65], name str8 (≤ MAX_DEVICE_BYTES) ». version is the one the
     * sender chose: outside this side's range → E_VERSION. The key's point
     * is checked by TransferCrypto, not here.
     */
    public static final class HelloS {
        public final int version;
        public final int flags;
        public final byte[] sessionId;
        public final byte[] pub;
        public final String name;

        public HelloS(int version, int flags, byte[] sessionId, byte[] pub, String name) {
            this.version = version;
            this.flags = flags;
            this.sessionId = sessionId;
            this.pub = pub;
            this.name = name;
        }

        public byte[] encode() {
            checkRange(version, TransferProtocol.MIN_VERSION, TransferProtocol.MAX_VERSION, "version");
            checkRange(flags, 0, 255, "flags");
            checkLength(sessionId, TransferProtocol.SESSION_ID_BYTES, "sessionId");
            checkLength(pub, TransferProtocol.PUB_BYTES, "pub");
            return new Writer(TransferProtocol.T_HELLO_S)
                .u8(version).u8(flags).raw(sessionId).raw(pub)
                .str8(name, 0, TransferProtocol.MAX_DEVICE_BYTES).bytes();
        }

        public static HelloS decode(byte[] frame) throws FrameException {
            Reader r = Reader.of(frame, TransferProtocol.T_HELLO_S);
            int version = r.u8();
            int flags = r.u8();
            byte[] sessionId = r.raw(TransferProtocol.SESSION_ID_BYTES);
            byte[] pub = r.raw(TransferProtocol.PUB_BYTES);
            String name = r.str8(0, TransferProtocol.MAX_DEVICE_BYTES);
            r.end();
            if (version < TransferProtocol.MIN_VERSION || version > TransferProtocol.MAX_VERSION) {
                throw new FrameException(TransferProtocol.E_VERSION, "HELLO_S version " + version);
            }
            return new HelloS(version, flags, sessionId, pub, name);
        }
    }

    /** KEY_R R→S: « pub[65], nonceR[16] », the reveal of HELLO_R's commit. */
    public static final class KeyR {
        public final byte[] pub;
        public final byte[] nonce;

        public KeyR(byte[] pub, byte[] nonce) {
            this.pub = pub;
            this.nonce = nonce;
        }

        public byte[] encode() {
            checkLength(pub, TransferProtocol.PUB_BYTES, "pub");
            checkLength(nonce, TransferProtocol.NONCE_R_BYTES, "nonce");
            return new Writer(TransferProtocol.T_KEY_R).raw(pub).raw(nonce).bytes();
        }

        public static KeyR decode(byte[] frame) throws FrameException {
            Reader r = Reader.of(frame, TransferProtocol.T_KEY_R);
            byte[] pub = r.raw(TransferProtocol.PUB_BYTES);
            byte[] nonce = r.raw(TransferProtocol.NONCE_R_BYTES);
            r.end();
            return new KeyR(pub, nonce);
        }
    }

    /** GET_OFFER R→S: no body. */
    public static final class GetOffer {
        public byte[] encode() {
            return new Writer(TransferProtocol.T_GET_OFFER).bytes();
        }

        public static GetOffer decode(byte[] frame) throws FrameException {
            Reader.of(frame, TransferProtocol.T_GET_OFFER).end();
            return new GetOffer();
        }
    }

    /** OK S→R: no body (KEY_R and the receiver's last frames are answered OK). */
    public static final class Ok {
        public byte[] encode() {
            return new Writer(TransferProtocol.T_OK).bytes();
        }

        public static Ok decode(byte[] frame) throws FrameException {
            Reader.of(frame, TransferProtocol.T_OK).end();
            return new Ok();
        }
    }

    /** GET_WIFI R→S: no body. */
    public static final class GetWifi {
        public byte[] encode() {
            return new Writer(TransferProtocol.T_GET_WIFI).bytes();
        }

        public static GetWifi decode(byte[] frame) throws FrameException {
            Reader.of(frame, TransferProtocol.T_GET_WIFI).end();
            return new GetWifi();
        }
    }

    /** REQ R→S: « index u32 », the segment wanted. */
    public static final class Req {
        public final long index;

        public Req(long index) {
            this.index = index;
        }

        public byte[] encode() {
            checkU32(index, "index");
            return new Writer(TransferProtocol.T_REQ).u32(index).bytes();
        }

        public static Req decode(byte[] frame) throws FrameException {
            Reader r = Reader.of(frame, TransferProtocol.T_REQ);
            long index = r.u32();
            r.end();
            return new Req(index);
        }
    }

    /** REQ_PART R→S: « index u32, offset u16 », a slice of DATA index from offset (< LARGE_FRAME). */
    public static final class ReqPart {
        public final long index;
        public final int offset;

        public ReqPart(long index, int offset) {
            this.index = index;
            this.offset = offset;
        }

        public byte[] encode() {
            checkU32(index, "index");
            checkRange(offset, 0, TransferProtocol.LARGE_FRAME - 1, "offset");
            return new Writer(TransferProtocol.T_REQ_PART).u32(index).u16(offset).bytes();
        }

        public static ReqPart decode(byte[] frame) throws FrameException {
            Reader r = Reader.of(frame, TransferProtocol.T_REQ_PART);
            long index = r.u32();
            int offset = r.u16();
            r.end();
            if (offset >= TransferProtocol.LARGE_FRAME) throw FrameException.bad("REQ_PART offset " + offset);
            return new ReqPart(index, offset);
        }
    }

    /**
     * DATA_PART S→R: « index u32, offset u16, total u16 », then the bytes of
     * DATA index (CRC32 included) from offset. total is the whole DATA
     * frame's length: DATA_OVERHEAD < total ≤ LARGE_FRAME; the chunk is not
     * empty and offset + chunk ≤ total.
     */
    public static final class DataPart {
        public final long index;
        public final int offset;
        public final int total;
        public final byte[] chunk;

        public DataPart(long index, int offset, int total, byte[] chunk) {
            this.index = index;
            this.offset = offset;
            this.total = total;
            this.chunk = chunk;
        }

        public byte[] encode() {
            checkU32(index, "index");
            checkRange(total, TransferProtocol.DATA_OVERHEAD + 1, TransferProtocol.LARGE_FRAME, "total");
            if (chunk == null || chunk.length == 0) throw new IllegalArgumentException("empty chunk");
            checkRange(offset, 0, total - chunk.length, "offset");
            return new Writer(TransferProtocol.T_DATA_PART).u32(index).u16(offset).u16(total).raw(chunk).bytes();
        }

        public static DataPart decode(byte[] frame) throws FrameException {
            Reader r = Reader.of(frame, TransferProtocol.T_DATA_PART);
            long index = r.u32();
            int offset = r.u16();
            int total = r.u16();
            byte[] chunk = r.rest();
            if (total <= TransferProtocol.DATA_OVERHEAD || total > TransferProtocol.LARGE_FRAME) {
                throw FrameException.bad("DATA_PART total " + total);
            }
            if (chunk.length == 0 || offset + chunk.length > total) {
                throw FrameException.bad("DATA_PART " + offset + "+" + chunk.length + " of " + total);
            }
            return new DataPart(index, offset, total, chunk);
        }
    }

    /** WAIT S→R: « reason u8 » (WAIT_CHECKING_CODE, WAIT_WIFI_STARTING). */
    public static final class Wait {
        public final int reason;

        public Wait(int reason) {
            this.reason = reason;
        }

        public byte[] encode() {
            checkRange(reason, TransferProtocol.WAIT_CHECKING_CODE, TransferProtocol.WAIT_WIFI_STARTING, "reason");
            return new Writer(TransferProtocol.T_WAIT).u8(reason).bytes();
        }

        public static Wait decode(byte[] frame) throws FrameException {
            int v = oneByte(frame, TransferProtocol.T_WAIT,
                TransferProtocol.WAIT_CHECKING_CODE, TransferProtocol.WAIT_WIFI_STARTING);
            return new Wait(v);
        }
    }

    /** PING R→S: « phase u8 » (PING_DECIDING, PING_CHECKING_CODE, PING_JOINING_WIFI). */
    public static final class Ping {
        public final int phase;

        public Ping(int phase) {
            this.phase = phase;
        }

        public byte[] encode() {
            checkRange(phase, TransferProtocol.PING_DECIDING, TransferProtocol.PING_JOINING_WIFI, "phase");
            return new Writer(TransferProtocol.T_PING).u8(phase).bytes();
        }

        public static Ping decode(byte[] frame) throws FrameException {
            return new Ping(oneByte(frame, TransferProtocol.T_PING,
                TransferProtocol.PING_DECIDING, TransferProtocol.PING_JOINING_WIFI));
        }
    }

    /** PONG S→R: « phase u8 » (PONG_READY, PONG_SENDER_CHECKING, PONG_CANCELLED). */
    public static final class Pong {
        public final int phase;

        public Pong(int phase) {
            this.phase = phase;
        }

        public byte[] encode() {
            checkRange(phase, TransferProtocol.PONG_READY, TransferProtocol.PONG_CANCELLED, "phase");
            return new Writer(TransferProtocol.T_PONG).u8(phase).bytes();
        }

        public static Pong decode(byte[] frame) throws FrameException {
            return new Pong(oneByte(frame, TransferProtocol.T_PONG,
                TransferProtocol.PONG_READY, TransferProtocol.PONG_CANCELLED));
        }
    }

    /** ERROR S→R: « code u8 », one of E_NOT_ARMED … E_FRAME_TOO_SMALL. */
    public static final class Error {
        public final int code;

        public Error(int code) {
            this.code = code;
        }

        public byte[] encode() {
            checkRange(code, TransferProtocol.E_NOT_ARMED, TransferProtocol.E_FRAME_TOO_SMALL, "code");
            return new Writer(TransferProtocol.T_ERROR).u8(code).bytes();
        }

        public static Error decode(byte[] frame) throws FrameException {
            return new Error(oneByte(frame, TransferProtocol.T_ERROR,
                TransferProtocol.E_NOT_ARMED, TransferProtocol.E_FRAME_TOO_SMALL));
        }
    }

    /** ACK R→S over TCP: « next u32 », every segment below next is stored. */
    public static final class Ack {
        public final long next;

        public Ack(long next) {
            this.next = next;
        }

        public byte[] encode() {
            checkU32(next, "next");
            return new Writer(TransferProtocol.T_ACK).u32(next).bytes();
        }

        public static Ack decode(byte[] frame) throws FrameException {
            Reader r = Reader.of(frame, TransferProtocol.T_ACK);
            long next = r.u32();
            r.end();
            return new Ack(next);
        }
    }

    /** NAK R→S over TCP: « index u32 », the segment that failed its check. */
    public static final class Nak {
        public final long index;

        public Nak(long index) {
            this.index = index;
        }

        public byte[] encode() {
            checkU32(index, "index");
            return new Writer(TransferProtocol.T_NAK).u32(index).bytes();
        }

        public static Nak decode(byte[] frame) throws FrameException {
            Reader r = Reader.of(frame, TransferProtocol.T_NAK);
            long index = r.u32();
            r.end();
            return new Nak(index);
        }
    }

    // ------------------------------------------------------------------
    // Plaintexts of sealed frames (no « ver, type » prefix)

    /**
     * OFFER plaintext: « name str8 (≤ MAX_NAME_BYTES), mime str8 (≤
     * MAX_MIME_BYTES), size u64, segmentSize u16, segmentCount u32,
     * sha256[32] ». Only the layout and the byte bounds are checked here (a
     * size with its top bit set is refused); OfferCheck decides whether the
     * values make sense.
     */
    public static final class OfferBody {
        public final String name;
        public final String mime;
        public final long size;
        public final int segmentSize;
        public final long segmentCount;
        public final byte[] sha256;

        public OfferBody(String name, String mime, long size, int segmentSize, long segmentCount, byte[] sha256) {
            this.name = name;
            this.mime = mime;
            this.size = size;
            this.segmentSize = segmentSize;
            this.segmentCount = segmentCount;
            this.sha256 = sha256;
        }

        public byte[] encode() {
            if (size < 0) throw new IllegalArgumentException("size " + size);
            checkRange(segmentSize, 0, 0xFFFF, "segmentSize");
            checkU32(segmentCount, "segmentCount");
            checkLength(sha256, TransferProtocol.SHA256_BYTES, "sha256");
            return new Writer()
                .str8(name, 0, TransferProtocol.MAX_NAME_BYTES)
                .str8(mime, 0, TransferProtocol.MAX_MIME_BYTES)
                .u64(size).u16(segmentSize).u32(segmentCount).raw(sha256).bytes();
        }

        public static OfferBody decode(byte[] body) throws FrameException {
            Reader r = new Reader(body, 0);
            String name = r.str8(0, TransferProtocol.MAX_NAME_BYTES);
            String mime = r.str8(0, TransferProtocol.MAX_MIME_BYTES);
            long size = r.u64();
            int segmentSize = r.u16();
            long segmentCount = r.u32();
            byte[] sha256 = r.raw(TransferProtocol.SHA256_BYTES);
            r.end();
            if (size < 0) throw FrameException.bad("OFFER size above 2^63");
            return new OfferBody(name, mime, size, segmentSize, segmentCount, sha256);
        }
    }

    /**
     * WIFI_INFO plaintext: « ssid str8 (1..MAX_SSID_BYTES), pass str8
     * (MIN_PASS_BYTES..MAX_PASS_BYTES), port u16 (1..65535) ».
     */
    public static final class WifiBody {
        public final String ssid;
        public final String pass;
        public final int port;

        public WifiBody(String ssid, String pass, int port) {
            this.ssid = ssid;
            this.pass = pass;
            this.port = port;
        }

        public byte[] encode() {
            checkRange(port, 1, 0xFFFF, "port");
            return new Writer()
                .str8(ssid, 1, TransferProtocol.MAX_SSID_BYTES)
                .str8(pass, TransferProtocol.MIN_PASS_BYTES, TransferProtocol.MAX_PASS_BYTES)
                .u16(port).bytes();
        }

        public static WifiBody decode(byte[] body) throws FrameException {
            Reader r = new Reader(body, 0);
            String ssid = r.str8(1, TransferProtocol.MAX_SSID_BYTES);
            String pass = r.str8(TransferProtocol.MIN_PASS_BYTES, TransferProtocol.MAX_PASS_BYTES);
            int port = r.u16();
            r.end();
            if (port == 0) throw FrameException.bad("WIFI_INFO port 0");
            return new WifiBody(ssid, pass, port);
        }
    }

    // ------------------------------------------------------------------
    // Helpers

    /** The single u8 body of a frame, within [min, max]. */
    private static int oneByte(byte[] frame, int type, int min, int max) throws FrameException {
        Reader r = Reader.of(frame, type);
        int v = r.u8();
        r.end();
        if (v < min || v > max) throw FrameException.bad("type " + type + " value " + v);
        return v;
    }

    private static long u32At(byte[] b, int at) {
        return ((long) (b[at] & 0xFF) << 24)
            | ((b[at + 1] & 0xFF) << 16)
            | ((b[at + 2] & 0xFF) << 8)
            | (b[at + 3] & 0xFF);
    }

    private static void checkRange(int v, int min, int max, String what) {
        if (v < min || v > max) throw new IllegalArgumentException(what + " " + v + " outside " + min + ".." + max);
    }

    private static void checkU32(long v, String what) {
        if (v < 0 || v > 0xFFFFFFFFL) throw new IllegalArgumentException(what + " " + v + " is not a u32");
    }

    private static void checkLength(byte[] b, int n, String what) {
        if (b == null || b.length != n) {
            throw new IllegalArgumentException(what + " of " + (b == null ? "null" : b.length) + " bytes, not " + n);
        }
    }

    /** Sequential reader over one frame; every read past the end is E_BAD_FRAME. */
    private static final class Reader {
        private final byte[] b;
        private int at;

        Reader(byte[] b, int at) throws FrameException {
            if (b == null) throw FrameException.bad("null");
            this.b = b;
            this.at = at;
        }

        /** A reader after « ver, type », once type(frame) is the expected one. */
        static Reader of(byte[] frame, int expectedType) throws FrameException {
            int type = type(frame);
            if (type != expectedType) throw FrameException.bad("type " + type + ", expected " + expectedType);
            return new Reader(frame, 2);
        }

        private void need(int n) throws FrameException {
            if (b.length - at < n) throw FrameException.bad("field past the end at " + at);
        }

        int u8() throws FrameException {
            need(1);
            return b[at++] & 0xFF;
        }

        int u16() throws FrameException {
            need(2);
            int v = ((b[at] & 0xFF) << 8) | (b[at + 1] & 0xFF);
            at += 2;
            return v;
        }

        long u32() throws FrameException {
            need(4);
            long v = u32At(b, at);
            at += 4;
            return v;
        }

        long u64() throws FrameException {
            need(8);
            long v = ByteBuffer.wrap(b, at, 8).getLong();
            at += 8;
            return v;
        }

        byte[] raw(int n) throws FrameException {
            need(n);
            byte[] out = Arrays.copyOfRange(b, at, at + n);
            at += n;
            return out;
        }

        byte[] rest() {
            byte[] out = Arrays.copyOfRange(b, at, b.length);
            at = b.length;
            return out;
        }

        /** A str8 of min..max UTF-8 bytes; the length is checked before the bytes are decoded. */
        String str8(int min, int max) throws FrameException {
            int n = u8();
            if (n < min || n > max) throw FrameException.bad("string of " + n + " bytes outside " + min + ".." + max);
            need(n);
            CharsetDecoder d = StandardCharsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT);
            String s;
            try {
                s = d.decode(ByteBuffer.wrap(b, at, n)).toString();
            } catch (CharacterCodingException e) {
                throw FrameException.bad("invalid UTF-8 at " + at);
            }
            at += n;
            return s;
        }

        void end() throws FrameException {
            if (at != b.length) throw FrameException.bad((b.length - at) + " trailing bytes");
        }
    }

    /** Builder of one frame (or of a plaintext body when no type is given). */
    private static final class Writer {
        private final ByteArrayOutputStream out = new ByteArrayOutputStream();

        Writer() {}

        Writer(int type) {
            out.write(TransferProtocol.VERSION);
            out.write(type);
        }

        Writer u8(int v) {
            out.write(v);
            return this;
        }

        Writer u16(int v) {
            out.write(v >>> 8);
            out.write(v);
            return this;
        }

        Writer u32(long v) {
            out.write((int) (v >>> 24));
            out.write((int) (v >>> 16));
            out.write((int) (v >>> 8));
            out.write((int) v);
            return this;
        }

        Writer u64(long v) {
            u32(v >>> 32);
            return u32(v & 0xFFFFFFFFL);
        }

        Writer raw(byte[] b) {
            out.write(b, 0, b.length);
            return this;
        }

        /** UTF-8 of s, min..max bytes; an unpaired surrogate or a bound overrun is refused. */
        Writer str8(String s, int min, int max) {
            if (s == null) throw new IllegalArgumentException("null string");
            CharsetEncoder e = StandardCharsets.UTF_8.newEncoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT);
            byte[] bytes;
            try {
                ByteBuffer bb = e.encode(CharBuffer.wrap(s));
                bytes = Arrays.copyOfRange(bb.array(), bb.arrayOffset() + bb.position(), bb.arrayOffset() + bb.limit());
            } catch (CharacterCodingException ex) {
                throw new IllegalArgumentException("string is not valid Unicode");
            }
            checkRange(bytes.length, min, max, "string bytes");
            out.write(bytes.length);
            return raw(bytes);
        }

        byte[] bytes() {
            return out.toByteArray();
        }
    }
}
