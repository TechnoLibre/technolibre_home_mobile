package ca.erplibre.home.nfctransfer;

/**
 * The pure part of shrinking a photo before it is sent: which photos may
 * be shrunk, the decoder's sample size, the size drawn, the rotation an
 * EXIF orientation asks for, and the type and name of the result.
 * ImageReducer does the decoding and the drawing.
 */
public final class ReduceMath {

    /** Long side of a shrunk photo, in pixels. */
    public static final int LONG_SIDE = 2048;
    /** Quality of the JPEG or lossy WebP written. */
    public static final int JPEG_QUALITY = 85;

    private static final String WEBP = "image/webp";
    private static final String JPEG = "image/jpeg";

    private ReduceMath() {}

    /**
     * The largest power of 2 that keeps the long side of w × h divided by
     * it at or above longSide, as BitmapFactory's inSampleSize: the decoder
     * then reads a quarter of the pixels per step, and the drawing scales
     * the rest. 1 when the long side is at or below longSide, or unknown.
     */
    public static int sampleSize(int w, int h, int longSide) {
        int side = Math.max(w, h);
        int s = 1;
        while (side / (s * 2) >= longSide) s *= 2;
        return s;
    }

    /**
     * { width, height } of w × h with its long side brought to longSide,
     * the aspect kept and the short side never below 1. A photo whose long
     * side is at or below longSide keeps its size: never enlarged.
     */
    public static int[] target(int w, int h, int longSide) {
        if (Math.max(w, h) <= longSide) return new int[] {w, h};
        if (w >= h) return new int[] {longSide, scaled(h, longSide, w)};
        return new int[] {scaled(w, longSide, h), longSide};
    }

    private static int scaled(int side, int longSide, int longest) {
        return (int) Math.max(1, Math.round((double) side * longSide / longest));
    }

    /** The type written: a WebP stays a WebP (its transparency kept), any other picture becomes a JPEG. */
    public static String outputMime(String inMime) {
        return WEBP.equals(inMime) ? WEBP : JPEG;
    }

    /**
     * A file the send screen may offer to shrink: a picture other than a
     * GIF (its frames would be lost), above a known threshold (at it, it
     * stays on NFC as is), whose long side is above LONG_SIDE. Bounds the
     * decoder could not read (negative) are not reducible.
     */
    public static boolean reducible(String family, String mime, long size, long threshold, int w, int h) {
        return "image".equals(family) && !"image/gif".equals(mime) && threshold >= 0 && size > threshold
            && Math.max(w, h) > LONG_SIDE;
    }

    /**
     * True for the head of an animated WebP: a « VP8X » first chunk whose
     * flags (byte 20) have the animation bit 0x02. The decoder reads only
     * its first frame, so shrinking it would lose the animation.
     */
    public static boolean animatedWebp(byte[] head) {
        if (head == null || head.length < 21) return false;
        return ascii(head, 0, "RIFF") && ascii(head, 8, "WEBP") && ascii(head, 12, "VP8X") && (head[20] & 0x02) != 0;
    }

    private static boolean ascii(byte[] b, int at, String s) {
        for (int i = 0; i < s.length(); i++) {
            if (b[at + i] != (byte) s.charAt(i)) return false;
        }
        return true;
    }

    /**
     * Clockwise rotation, in degrees, of an EXIF orientation (1 to 8):
     * 3 and 4 turn by 180, 5 and 6 by 90, 7 and 8 by 270; any other value
     * by 0. The mirror of {@link #mirrored} is applied after it.
     */
    public static int degrees(int orientation) {
        switch (orientation) {
            case 3:
            case 4:
                return 180;
            case 5:
            case 6:
                return 90;
            case 7:
            case 8:
                return 270;
            default:
                return 0;
        }
    }

    /** True when an EXIF orientation also flips the picture left to right (2, 4, 5 and 7), after the rotation. */
    public static boolean mirrored(int orientation) {
        return orientation == 2 || orientation == 4 || orientation == 5 || orientation == 7;
    }

    /** The name announced for a shrunk photo: its own name with the extension of outMime, through SafeName.forSave. */
    public static String reducedName(String name, String outMime) {
        return SafeName.forSave(name, WEBP.equals(outMime) ? ".webp" : ".jpg");
    }
}
