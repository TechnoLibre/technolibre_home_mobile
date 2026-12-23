package ca.erplibre.home.nfctransfer;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Builds ISO base media (MP4 / 3GP) byte layouts for the tests: a box is
 * « size u32 ‖ type[4] ‖ payload », a large box « 1 ‖ type ‖ size u64 ‖
 * payload ». Only the boxes the walk reads are filled in.
 */
final class Mp4Fixture {

    private Mp4Fixture() {}

    static byte[] cat(byte[]... parts) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (byte[] p : parts) out.write(p, 0, p.length);
        return out.toByteArray();
    }

    static byte[] ascii(String s) {
        return s.getBytes(StandardCharsets.ISO_8859_1);
    }

    static byte[] u32(long v) {
        return new byte[] {(byte) (v >>> 24), (byte) (v >>> 16), (byte) (v >>> 8), (byte) v};
    }

    static byte[] u64(long v) {
        return cat(u32(v >>> 32), u32(v & 0xFFFFFFFFL));
    }

    static byte[] box(String type, byte[]... payload) {
        byte[] body = cat(payload);
        return cat(u32(8L + body.length), ascii(type), body);
    }

    /** A box written with size 1 and its real size in the 64-bit field. */
    static byte[] largeBox(String type, byte[]... payload) {
        byte[] body = cat(payload);
        return cat(u32(1), ascii(type), u64(16L + body.length), body);
    }

    /** A box header announcing {@code size} bytes, with no payload behind it. */
    static byte[] header(long size, String type) {
        return cat(u32(size), ascii(type));
    }

    static byte[] ftyp(String brand) {
        return box("ftyp", ascii(brand), u32(0), ascii(brand), ascii("isom"));
    }

    /** hdlr full box: version and flags, pre_defined, handler type, 12 reserved bytes, empty name. */
    static byte[] hdlr(String handler) {
        return box("hdlr", u32(0), u32(0), ascii(handler), new byte[12], new byte[] {0});
    }

    static byte[] trak(String handler) {
        return box("trak", box("tkhd", new byte[84]), box("mdia", box("mdhd", new byte[24]), hdlr(handler)));
    }

    static byte[] moov(byte[]... traks) {
        return box("moov", cat(box("mvhd", new byte[100]), cat(traks)));
    }

    static byte[] mdat(int n) {
        return box("mdat", new byte[n]);
    }

    /** A file of the given major brand whose moov holds one track per handler. */
    static byte[] file(String brand, String... handlers) {
        byte[][] traks = new byte[handlers.length][];
        for (int i = 0; i < handlers.length; i++) traks[i] = trak(handlers[i]);
        return cat(ftyp(brand), moov(traks), mdat(32));
    }
}
