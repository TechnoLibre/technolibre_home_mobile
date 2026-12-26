package ca.erplibre.home.nfctransfer;

import java.io.IOException;

/**
 * The type of a file read from its bytes, never from its name or from the
 * type a peer announces. Only pictures and sounds have a type here; anything
 * else answers null (« not_media »): a video, an SVG (it may hold a script),
 * Matroska / WebM (may be a video), an Ogg stream that is not Vorbis, Opus or
 * FLAC, an MP4 brand outside the lists below.
 *
 * {@link #sniff} looks at the head alone, at most {@link #SNIFF_BYTES} bytes.
 * The generic MP4 / 3GP brands (« isom », « mp42 », « 3gp4 »…) name audio and
 * video alike, so the head answers null for them; {@link #sniffFile} then
 * walks the boxes of the whole file ({@link Mp4Boxes#audioOnly}) and gives
 * the audio type only to a file with a sound track and no video track.
 * {@code sniffFile} is the entry the sender's preparation and the receiver's
 * verification use.
 */
public final class ContentSniff {

    private ContentSniff() {}

    public static final int SNIFF_BYTES = 64;

    /** A recognised type: MIME type, family (« image » or « audio ») and extension with its dot. */
    public static final class Type {
        public final String mime;
        public final String family;
        public final String ext;

        Type(String mime, String ext) {
            this.mime = mime;
            this.family = mime.substring(0, mime.indexOf('/'));
            this.ext = ext;
        }

        @Override
        public String toString() {
            return mime + " " + ext;
        }
    }

    static final Type JPEG = new Type("image/jpeg", ".jpg");
    static final Type PNG = new Type("image/png", ".png");
    static final Type GIF = new Type("image/gif", ".gif");
    static final Type WEBP = new Type("image/webp", ".webp");
    static final Type BMP = new Type("image/bmp", ".bmp");
    static final Type HEIC = new Type("image/heic", ".heic");
    static final Type AVIF = new Type("image/avif", ".avif");
    static final Type M4A = new Type("audio/mp4", ".m4a");
    static final Type GPP = new Type("audio/3gpp", ".3gp");
    static final Type MP3 = new Type("audio/mpeg", ".mp3");
    static final Type AAC = new Type("audio/aac", ".aac");
    static final Type FLAC = new Type("audio/flac", ".flac");
    static final Type WAV = new Type("audio/wav", ".wav");
    static final Type OGG = new Type("audio/ogg", ".ogg");
    static final Type OPUS = new Type("audio/ogg", ".opus");
    static final Type OGA = new Type("audio/ogg", ".oga");
    static final Type AMR = new Type("audio/amr", ".amr");
    static final Type AMR_WB = new Type("audio/amr-wb", ".awb");
    static final Type MIDI = new Type("audio/midi", ".mid");

    /** Head answers that only the box walk can confirm; never returned to a caller. */
    private static final Type MP4_BOXES = new Type("audio/mp4", ".m4a");
    private static final Type GPP_BOXES = new Type("audio/3gpp", ".3gp");

    private static final String[] HEIC_BRANDS = {"heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"};
    private static final String[] AVIF_BRANDS = {"avif", "avis"};
    private static final String[] M4A_BRANDS = {"M4A ", "M4B ", "M4P ", "F4A ", "F4B "};
    private static final String[] MP4_BRANDS = {"isom", "iso2", "iso4", "iso5", "iso6", "mp41", "mp42", "dash"};
    private static final String[] GPP_BRANDS = {"3gp4", "3gp5", "3gp6", "3g2a"};
    /** BITMAPCOREHEADER, BITMAPINFOHEADER, V2/V3, V4 and V5 header sizes. */
    private static final int[] BMP_HEADER_SIZES = {12, 40, 56, 108, 124};
    /** Offset of the first packet in an Ogg file's first page: a 27-byte header and a one-entry segment table. */
    private static final int OGG_PACKET = 28;

    /**
     * The type given by the first {@code len} bytes of {@code head} (at most
     * {@link #SNIFF_BYTES} of them are read), or null. Null as well for the
     * generic MP4 / 3GP brands, which the head cannot decide.
     */
    public static Type sniff(byte[] head, int len) {
        Type t = byHead(head, len);
        return t == MP4_BOXES || t == GPP_BOXES ? null : t;
    }

    /** The type of the whole file: the head rules, then the box walk for the generic MP4 / 3GP brands. */
    public static Type sniffFile(ByteSource src) throws IOException {
        int n = (int) Math.min(SNIFF_BYTES, src.length());
        byte[] head = new byte[n];
        src.readFully(0, head, 0, n);
        Type t = byHead(head, n);
        if (t == MP4_BOXES) return Mp4Boxes.audioOnly(src) ? M4A : null;
        if (t == GPP_BOXES) return Mp4Boxes.audioOnly(src) ? GPP : null;
        return t;
    }

    private static Type byHead(byte[] head, int len) {
        if (head == null) return null;
        int n = Math.max(0, Math.min(Math.min(len, head.length), SNIFF_BYTES));
        Head h = new Head(head, n);
        if (h.is(0, 0xFF, 0xD8, 0xFF)) return JPEG;
        if (h.is(0, 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)) return PNG;
        if (h.ascii(0, "GIF87a") || h.ascii(0, "GIF89a")) return GIF;
        if (h.ascii(0, "RIFF") && h.ascii(8, "WEBP")) return WEBP;
        if (h.ascii(0, "RIFF") && h.ascii(8, "WAVE")) return WAV;
        if (h.ascii(0, "BM") && n >= 18 && contains(BMP_HEADER_SIZES, h.u32le(14))) return BMP;
        if (h.ascii(4, "ftyp") && n >= 12) return byBrand(h.text(8, 4));
        if (h.ascii(0, "ID3")) return MP3;
        if (n >= 2 && h.at(0) == 0xFF) {
            // ADTS shares the 0xFFF sync of MPEG audio and has layer bits 00: it is tested first.
            if ((h.at(1) & 0xF6) == 0xF0) return AAC;
            if ((h.at(1) & 0xE6) == 0xE2) return MP3;
            return null;
        }
        if (h.ascii(0, "fLaC")) return FLAC;
        if (h.ascii(0, "OggS")) {
            if (h.is(OGG_PACKET, 0x01) && h.ascii(OGG_PACKET + 1, "vorbis")) return OGG;
            if (h.ascii(OGG_PACKET, "OpusHead")) return OPUS;
            if (h.is(OGG_PACKET, 0x7F) && h.ascii(OGG_PACKET + 1, "FLAC")) return OGA;
            return null;
        }
        if (h.ascii(0, "#!AMR\n")) return AMR;
        if (h.ascii(0, "#!AMR-WB\n")) return AMR_WB;
        if (h.ascii(0, "MThd")) return MIDI;
        return null;
    }

    private static Type byBrand(String brand) {
        if (contains(HEIC_BRANDS, brand)) return HEIC;
        if (contains(AVIF_BRANDS, brand)) return AVIF;
        if (contains(M4A_BRANDS, brand)) return M4A;
        if (contains(MP4_BRANDS, brand)) return MP4_BOXES;
        if (contains(GPP_BRANDS, brand)) return GPP_BOXES;
        return null;
    }

    private static boolean contains(String[] list, String s) {
        for (String x : list) if (x.equals(s)) return true;
        return false;
    }

    private static boolean contains(int[] list, long v) {
        for (int x : list) if (x == v) return true;
        return false;
    }

    /** The first {@code n} bytes of a head; every read past them answers « no match ». */
    private static final class Head {
        private final byte[] b;
        private final int n;

        Head(byte[] b, int n) {
            this.b = b;
            this.n = n;
        }

        int at(int i) {
            return b[i] & 0xFF;
        }

        boolean is(int off, int... v) {
            if (off + v.length > n) return false;
            for (int i = 0; i < v.length; i++) if (at(off + i) != v[i]) return false;
            return true;
        }

        boolean ascii(int off, String s) {
            if (off + s.length() > n) return false;
            for (int i = 0; i < s.length(); i++) if (at(off + i) != s.charAt(i)) return false;
            return true;
        }

        String text(int off, int len) {
            char[] c = new char[len];
            for (int i = 0; i < len; i++) c[i] = (char) at(off + i);
            return new String(c);
        }

        long u32le(int off) {
            return (at(off) | (at(off + 1) << 8) | (at(off + 2) << 16) | ((long) at(off + 3) << 24));
        }
    }
}
