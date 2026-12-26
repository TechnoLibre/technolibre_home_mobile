package ca.erplibre.home.nfctransfer;

/**
 * Constants of the ERPLibre file transfer protocol, shared by the sender
 * (card emulation), the receiver (reader mode) and the Wi-Fi Direct link.
 *
 * Version rule: byte 0 of every frame is the protocol version it is written
 * in. A frame whose version is outside [MIN_VERSION, MAX_VERSION] is answered
 * ERROR VERSION. A later version may add frame types; this version answers a
 * type it does not know ERROR BAD_FRAME and never guesses its layout.
 *
 * Every size is in bytes; a frame size counts the response data of one APDU,
 * status word excluded. No Android type: the JVM tests run this very code.
 */
public final class TransferProtocol {

    private TransferProtocol() {}

    // Versions.
    public static final int VERSION = 1;
    public static final int MIN_VERSION = 1;
    public static final int MAX_VERSION = 1;

    /** ISO 7816 application id: F0 (proprietary, unregistered), ASCII « ERPLIBRE », 01 (AID generation). */
    public static final String AID_HEX = "F04552504C4942524501";
    private static final byte[] AID = {
        (byte) 0xF0, 0x45, 0x52, 0x50, 0x4C, 0x49, 0x42, 0x52, 0x45, 0x01,
    };

    /** A copy of the AID bytes: the array is never shared, so no caller can change it. */
    public static byte[] aid() {
        return AID.clone();
    }

    // APDU.
    public static final int CLA_ISO = 0x00;
    public static final int INS_SELECT = 0xA4;
    public static final int P1_SELECT_BY_NAME = 0x04;
    public static final int CLA_PROPRIETARY = 0x80;
    public static final int INS_EXCHANGE = 0x10;
    public static final int SW_OK = 0x9000;
    public static final int SW_WRONG_LENGTH = 0x6700;
    public static final int SW_WRONG_P1P2 = 0x6B00;
    public static final int SW_FILE_NOT_FOUND = 0x6A82;
    public static final int SW_INS_NOT_SUPPORTED = 0x6D00;
    public static final int SW_CLA_NOT_SUPPORTED = 0x6E00;
    /** ISO 7816-4 « no precise diagnosis »: the card side failed to build an answer. */
    public static final int SW_UNKNOWN = 0x6F00;

    // Frame sizes.
    /** Response data of a short APDU (Le = 00). */
    public static final int SHORT_FRAME = 256;
    /** Response data of an extended APDU (Le = 00 00), used only after a successful PROBE. */
    public static final int LARGE_FRAME = 2048;
    /** ver, type, index u32: the header of a sealed frame, also the start of its AAD. */
    public static final int HEADER_BYTES = 6;
    public static final int GCM_TAG_BYTES = 16;
    public static final int CRC_BYTES = 4;
    /** Bytes of a DATA frame around its segment: header 6, GCM tag 16, CRC32 4. */
    public static final int DATA_OVERHEAD = HEADER_BYTES + GCM_TAG_BYTES + CRC_BYTES;
    /** ver, type, index u32, offset u16, total u16 of a DATA_PART. */
    public static final int PART_OVERHEAD = 10;
    public static final int MIN_SEGMENT = 64;
    public static final int MAX_SEGMENT = LARGE_FRAME - DATA_OVERHEAD;
    public static final int MAX_TCP_FRAME = LARGE_FRAME;

    // Fixed field sizes.
    public static final int SESSION_ID_BYTES = 16;
    /** An uncompressed P-256 point: 04 ‖ X[32] ‖ Y[32]. */
    public static final int PUB_BYTES = 65;
    public static final int COMMIT_BYTES = 32;
    public static final int NONCE_R_BYTES = 16;
    public static final int SHA256_BYTES = 32;

    // Field bounds.
    public static final int MAX_NAME_BYTES = 96;
    public static final int MAX_MIME_BYTES = 64;
    public static final int MAX_DEVICE_BYTES = 40;
    public static final long MAX_FILE_BYTES = 536_870_912L;
    public static final long MAX_SEGMENTS = MAX_FILE_BYTES / MIN_SEGMENT;
    public static final int MAX_SSID_BYTES = 32;
    public static final int MIN_PASS_BYTES = 8;
    public static final int MAX_PASS_BYTES = 63;

    // Timing, in milliseconds.
    /** A session without a valid frame for this long ends on both sides. */
    public static final long SESSION_IDLE_MS = 600_000L;
    /** Period at which idle sessions are checked, so expiry needs no frame. */
    public static final long EXPIRY_SWEEP_MS = 30_000L;
    /** An accepted sender session without a frame for this long may be taken over by a new HELLO_R. */
    public static final long TAKEOVER_AFTER_MS = 30_000L;
    /** An armed sender that opens no session for this long stops accepting one. */
    public static final long ARM_TIMEOUT_MS = 120_000L;
    /** Receiver's pause between two polls answered WAIT. */
    public static final long WAIT_POLL_MS = 300L;
    /** Receiver's keep-alive while its user decides. */
    public static final long PING_EVERY_MS = 500L;
    public static final int ISODEP_TIMEOUT_MS = 3_000;
    public static final int PRESENCE_CHECK_MS = 1_000;
    /** Consecutive failed checks of one segment that end the session « link ». */
    public static final int MAX_SEGMENT_RETRIES = 3;
    public static final long PROGRESS_EVERY_MS = 200L;

    // Wi-Fi Direct.
    public static final int WIFI_MIN_SDK = 29;
    public static final long WIFI_GROUP_TIMEOUT_MS = 15_000L;
    public static final long WIFI_JOIN_TIMEOUT_MS = 20_000L;
    public static final int WIFI_CONNECT_TIMEOUT_MS = 5_000;
    public static final int WIFI_ACCEPT_TIMEOUT_MS = 30_000;
    public static final int WIFI_READ_TIMEOUT_MS = 10_000;
    /** Segments in flight. */
    public static final int WIFI_WINDOW = 64;
    public static final int WIFI_ACK_EVERY = 32;
    public static final String WIFI_SSID_PREFIX = "DIRECT-EL-";
    public static final int WIFI_SSID_RANDOM_CHARS = 4;
    public static final int WIFI_PASS_CHARS = 16;

    // Frame types.
    public static final int T_HELLO_R = 0x01;
    public static final int T_HELLO_S = 0x02;
    public static final int T_GET_OFFER = 0x03;
    public static final int T_OFFER = 0x04;
    public static final int T_ACCEPT = 0x05;
    public static final int T_REFUSE = 0x06;
    public static final int T_REQ = 0x07;
    public static final int T_DATA = 0x08;
    public static final int T_WAIT = 0x09;
    public static final int T_DONE_R = 0x0A;
    public static final int T_CANCEL_R = 0x0B;
    public static final int T_CANCEL_S = 0x0C;
    public static final int T_ERROR = 0x0D;
    public static final int T_PING = 0x0E;
    public static final int T_PONG = 0x0F;
    public static final int T_OK = 0x10;
    public static final int T_GET_WIFI = 0x11;
    public static final int T_WIFI_INFO = 0x12;
    public static final int T_STREAM = 0x13;
    public static final int T_ACK = 0x14;
    public static final int T_NAK = 0x15;
    public static final int T_PROBE = 0x16;
    public static final int T_PROBE_R = 0x17;
    public static final int T_KEY_R = 0x18;
    public static final int T_REQ_PART = 0x19;
    public static final int T_DATA_PART = 0x1A;
    /** The highest type of this version: types run without gap from T_HELLO_R. */
    public static final int T_LAST = T_DATA_PART;

    // HELLO_R flags.
    public static final int F_RESUME = 1;
    public static final int F_WIFI_CAPABLE = 2;
    // HELLO_S flags.
    public static final int F_VERIFY = 1;
    public static final int F_WIFI_OFFERED = 2;
    // SELECT response flags.
    public static final int F_ARMED = 1;

    // ERROR codes.
    public static final int E_NOT_ARMED = 1;
    public static final int E_BUSY = 2;
    public static final int E_BAD_FRAME = 3;
    public static final int E_VERSION = 4;
    public static final int E_UNKNOWN_SESSION = 5;
    public static final int E_NOT_ACCEPTED = 6;
    public static final int E_OUT_OF_RANGE = 7;
    public static final int E_WIFI_UNAVAILABLE = 8;
    public static final int E_REFUSED = 9;
    public static final int E_EXPIRED = 10;
    /** A REQ whose DATA does not fit this contact's frame: the receiver uses REQ_PART. */
    public static final int E_FRAME_TOO_SMALL = 11;

    // DONE_R results.
    public static final int R_OK = 0;
    public static final int R_SHA_MISMATCH = 1;
    public static final int R_TYPE_MISMATCH = 2;
    public static final int R_NOT_MEDIA = 3;
    public static final int R_SAVE_FAILED = 4;
    public static final int R_NO_SPACE = 5;
    public static final int R_STORAGE_DENIED = 6;

    // ACCEPT link.
    public static final int LINK_NFC = 0;
    public static final int LINK_WIFI = 1;

    // PING phases (receiver).
    public static final int PING_DECIDING = 1;
    public static final int PING_CHECKING_CODE = 2;
    public static final int PING_JOINING_WIFI = 3;
    // PONG phases (sender).
    public static final int PONG_READY = 0;
    public static final int PONG_SENDER_CHECKING = 1;
    public static final int PONG_CANCELLED = 2;
    // WAIT reasons.
    public static final int WAIT_CHECKING_CODE = 1;
    public static final int WAIT_WIFI_STARTING = 2;

    // Directions, the first byte of a sealed frame's nonce.
    public static final int DIR_S2R = 0x53;
    public static final int DIR_R2S = 0x52;
}
