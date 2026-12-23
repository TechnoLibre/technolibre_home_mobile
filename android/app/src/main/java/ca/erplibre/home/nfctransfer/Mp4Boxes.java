package ca.erplibre.home.nfctransfer;

import java.io.IOException;

/**
 * Tells an ISO base media file (MP4, 3GP) that carries sound only from one
 * that carries a video. The generic brands (« isom », « mp42 », « 3gp4 »…)
 * name both, so the head of the file cannot decide: the track handlers can.
 *
 * The walk reads top-level boxes by their sizes until it meets « moov »,
 * wherever it sits (a file written in one pass puts it after « mdat »). A box
 * is « size u32 ‖ type[4] »; size 1 means a 64-bit size follows the type,
 * size 0 that the box runs to the end of the file (top level only). Inside
 * « moov », each « trak » is read down to « mdia/hdlr », whose handler type
 * says what the track is. The answer is true only for at least one « soun »
 * track and no « vide » track.
 *
 * Every box is checked before it is used: a size below its header or past its
 * parent's end, a « moov » above {@link #MAX_MOOV_BYTES}, more than
 * {@link #MAX_TOP_BOXES} top-level or {@link #MAX_NESTED_BOXES} nested boxes,
 * a track without a readable handler: each answers false, never an exception
 * and never an unbounded walk. The boxes are read from the source header by
 * header, never loaded whole.
 */
public final class Mp4Boxes {

    private Mp4Boxes() {}

    public static final long MAX_MOOV_BYTES = 16L << 20;
    public static final int MAX_TOP_BOXES = 64;
    public static final int MAX_NESTED_BOXES = 4096;

    private static final int MOOV = fourCc("moov");
    private static final int TRAK = fourCc("trak");
    private static final int MDIA = fourCc("mdia");
    private static final int HDLR = fourCc("hdlr");
    private static final int SOUN = fourCc("soun");
    private static final int VIDE = fourCc("vide");
    /** Bytes of an « hdlr » body up to its handler type: version and flags 4, pre_defined 4, handler 4. */
    private static final int HDLR_HANDLER_END = 12;

    /** True when the file has a « soun » track and no « vide » track; false for anything else. */
    public static boolean audioOnly(ByteSource src) throws IOException {
        long end = src.length();
        long pos = 0;
        for (int n = 0; n < MAX_TOP_BOXES && pos < end; n++) {
            Box box = Box.read(src, pos, end, true);
            if (box == null) return false;
            if (box.type == MOOV) {
                if (box.end - box.start > MAX_MOOV_BYTES) return false;
                return tracksAudioOnly(src, box, new int[] {0});
            }
            pos = box.end;
        }
        return false;
    }

    private static boolean tracksAudioOnly(ByteSource src, Box moov, int[] visited) throws IOException {
        boolean sound = false;
        long pos = moov.body;
        while (pos < moov.end) {
            Box child = nested(src, pos, moov.end, visited);
            if (child == null) return false;
            if (child.type == TRAK) {
                int handler = handlerOf(src, child, visited);
                if (handler == 0 || handler == VIDE) return false;
                if (handler == SOUN) sound = true;
            }
            pos = child.end;
        }
        return sound;
    }

    /** The handler type of a « trak », or 0 when it has no readable « mdia/hdlr » or the walk is malformed. */
    private static int handlerOf(ByteSource src, Box trak, int[] visited) throws IOException {
        Box mdia = child(src, trak, MDIA, visited);
        if (mdia == null) return 0;
        Box hdlr = child(src, mdia, HDLR, visited);
        if (hdlr == null || hdlr.end - hdlr.body < HDLR_HANDLER_END) return 0;
        byte[] b = new byte[4];
        src.readFully(hdlr.body + HDLR_HANDLER_END - 4, b, 0, 4);
        return u32(b, 0);
    }

    /** The first child of {@code parent} of the given type; null when absent or when a child is malformed. */
    private static Box child(ByteSource src, Box parent, int type, int[] visited) throws IOException {
        long pos = parent.body;
        while (pos < parent.end) {
            Box b = nested(src, pos, parent.end, visited);
            if (b == null) return null;
            if (b.type == type) return b;
            pos = b.end;
        }
        return null;
    }

    private static Box nested(ByteSource src, long pos, long end, int[] visited) throws IOException {
        if (++visited[0] > MAX_NESTED_BOXES) return null;
        return Box.read(src, pos, end, false);
    }

    private static int fourCc(String s) {
        return (s.charAt(0) << 24) | (s.charAt(1) << 16) | (s.charAt(2) << 8) | s.charAt(3);
    }

    private static int u32(byte[] b, int at) {
        return ((b[at] & 0xFF) << 24) | ((b[at + 1] & 0xFF) << 16) | ((b[at + 2] & 0xFF) << 8) | (b[at + 3] & 0xFF);
    }

    /** One box: {@code start} of its header, {@code body} after the header, {@code end} exclusive. */
    private static final class Box {
        final int type;
        final long start;
        final long body;
        final long end;

        private Box(int type, long start, long body, long end) {
            this.type = type;
            this.start = start;
            this.body = body;
            this.end = end;
        }

        /**
         * The box whose header is at {@code pos}, inside a parent that ends at
         * {@code limit}; null when its header or its size does not fit there.
         * Size 0 (to the end) is accepted only for a top-level box.
         */
        static Box read(ByteSource src, long pos, long limit, boolean topLevel) throws IOException {
            if (limit - pos < 8) return null;
            byte[] h = new byte[16];
            src.readFully(pos, h, 0, 8);
            long size = u32(h, 0) & 0xFFFFFFFFL;
            int type = u32(h, 4);
            int headerBytes = 8;
            if (size == 1) {
                if (limit - pos < 16) return null;
                src.readFully(pos + 8, h, 8, 8);
                size = ((long) u32(h, 8) << 32) | (u32(h, 12) & 0xFFFFFFFFL);
                headerBytes = 16;
                // A size of 2^63 or more reads as negative: past any end.
                if (size < 0) return null;
            } else if (size == 0) {
                if (!topLevel) return null;
                size = limit - pos;
            }
            if (size < headerBytes || size > limit - pos) return null;
            return new Box(type, pos, pos + headerBytes, pos + size);
        }
    }
}
