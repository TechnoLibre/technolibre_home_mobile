package ca.erplibre.home.nfctransfer;

import static ca.erplibre.home.nfctransfer.Mp4Fixture.ascii;
import static ca.erplibre.home.nfctransfer.Mp4Fixture.cat;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.file.Files;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class ContentSniffTest {

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private static byte[] bytes(int... v) {
        byte[] b = new byte[v.length];
        for (int i = 0; i < v.length; i++) b[i] = (byte) v[i];
        return b;
    }

    /** {@code head} followed by zeros up to {@code n} bytes. */
    private static byte[] pad(byte[] head, int n) {
        byte[] b = new byte[Math.max(n, head.length)];
        System.arraycopy(head, 0, b, 0, head.length);
        return b;
    }

    private static byte[] at(int offset, byte[] prefix, byte[] tail) {
        byte[] b = pad(prefix, offset + tail.length);
        System.arraycopy(tail, 0, b, offset, tail.length);
        return b;
    }

    private static byte[] ftypHead(String brand) {
        return cat(Mp4Fixture.u32(24), ascii("ftyp"), ascii(brand), new byte[12]);
    }

    private static byte[] ogg(byte[] codec) {
        return at(28, ascii("OggS"), codec);
    }

    private static byte[] bmp(int headerSize) {
        byte[] b = pad(ascii("BM"), 18);
        b[14] = (byte) headerSize;
        b[15] = (byte) (headerSize >>> 8);
        return b;
    }

    private static void expect(byte[] head, String mime, String family, String ext) throws IOException {
        ContentSniff.Type t = ContentSniff.sniff(head, head.length);
        assertNotNull("no type for " + mime, t);
        assertEquals(mime, t.mime);
        assertEquals(family, t.family);
        assertEquals(ext, t.ext);
        ContentSniff.Type f = ContentSniff.sniffFile(ByteSource.of(head));
        assertNotNull("sniffFile gives no type for " + mime, f);
        assertEquals(mime, f.mime);
        assertEquals(ext, f.ext);
    }

    private static void none(byte[] head) throws IOException {
        assertNull(ContentSniff.sniff(head, head.length));
        assertNull(ContentSniff.sniffFile(ByteSource.of(head)));
    }

    @Test
    public void each_signature() throws IOException {
        expect(bytes(0xFF, 0xD8, 0xFF, 0xE0), "image/jpeg", "image", ".jpg");
        expect(bytes(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A), "image/png", "image", ".png");
        expect(ascii("GIF87a"), "image/gif", "image", ".gif");
        expect(ascii("GIF89a"), "image/gif", "image", ".gif");
        expect(at(8, ascii("RIFF"), ascii("WEBPVP8 ")), "image/webp", "image", ".webp");
        expect(bmp(40), "image/bmp", "image", ".bmp");
        for (int size : new int[] {12, 56, 108, 124}) expect(bmp(size), "image/bmp", "image", ".bmp");
        for (String b : new String[] {"heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"}) {
            expect(ftypHead(b), "image/heic", "image", ".heic");
        }
        expect(ftypHead("avif"), "image/avif", "image", ".avif");
        expect(ftypHead("avis"), "image/avif", "image", ".avif");
        for (String b : new String[] {"M4A ", "M4B ", "M4P ", "F4A ", "F4B "}) {
            expect(ftypHead(b), "audio/mp4", "audio", ".m4a");
        }
        expect(cat(ascii("ID3"), bytes(4, 0, 0)), "audio/mpeg", "audio", ".mp3");
        expect(bytes(0xFF, 0xF1, 0x50, 0x80), "audio/aac", "audio", ".aac");
        expect(bytes(0xFF, 0xFB, 0x90, 0x64), "audio/mpeg", "audio", ".mp3");
        expect(ascii("fLaC"), "audio/flac", "audio", ".flac");
        expect(at(8, ascii("RIFF"), ascii("WAVEfmt ")), "audio/wav", "audio", ".wav");
        expect(ascii("#!AMR\n"), "audio/amr", "audio", ".amr");
        expect(ascii("#!AMR-WB\n"), "audio/amr-wb", "audio", ".awb");
        expect(ascii("MThd"), "audio/midi", "audio", ".mid");
    }

    @Test
    public void adts_before_mp3_sync() throws IOException {
        expect(bytes(0xFF, 0xF1), "audio/aac", "audio", ".aac");
        expect(bytes(0xFF, 0xF9), "audio/aac", "audio", ".aac");
        expect(bytes(0xFF, 0xFB), "audio/mpeg", "audio", ".mp3");
        expect(bytes(0xFF, 0xF3), "audio/mpeg", "audio", ".mp3");
        // Layer I and layer II sync words are neither.
        none(bytes(0xFF, 0xFF));
        none(bytes(0xFF, 0xFD));
    }

    @Test
    public void ogg_by_codec() throws IOException {
        expect(ogg(cat(bytes(0x01), ascii("vorbis"))), "audio/ogg", "audio", ".ogg");
        expect(ogg(ascii("OpusHead")), "audio/ogg", "audio", ".opus");
        expect(ogg(cat(bytes(0x7F), ascii("FLAC"))), "audio/ogg", "audio", ".oga");
        none(ogg(cat(bytes(0x80), ascii("theora"))));
        none(ascii("OggS"));
    }

    @Test
    public void ftyp_brands() throws IOException {
        expect(ftypHead("M4A "), "audio/mp4", "audio", ".m4a");
        expect(ftypHead("heic"), "image/heic", "image", ".heic");
        // The head alone cannot tell audio from video for these brands.
        for (String b : new String[] {"isom", "iso2", "iso4", "iso5", "iso6", "mp41", "mp42", "dash",
                                      "3gp4", "3gp5", "3gp6", "3g2a"}) {
            byte[] h = ftypHead(b);
            assertNull(b, ContentSniff.sniff(h, h.length));
        }
    }

    @Test
    public void isom_audio_only_is_m4a() throws IOException {
        for (String b : new String[] {"isom", "mp42", "dash"}) {
            ContentSniff.Type t = ContentSniff.sniffFile(ByteSource.of(Mp4Fixture.file(b, "soun")));
            assertNotNull(b, t);
            assertEquals("audio/mp4", t.mime);
            assertEquals(".m4a", t.ext);
        }
        ContentSniff.Type g = ContentSniff.sniffFile(ByteSource.of(Mp4Fixture.file("3gp4", "soun")));
        assertNotNull(g);
        assertEquals("audio/3gpp", g.mime);
        assertEquals("audio", g.family);
        assertEquals(".3gp", g.ext);
    }

    @Test
    public void isom_with_video_is_null() throws IOException {
        assertNull(ContentSniff.sniffFile(ByteSource.of(Mp4Fixture.file("isom", "soun", "vide"))));
        assertNull(ContentSniff.sniffFile(ByteSource.of(Mp4Fixture.file("mp42", "vide"))));
        assertNull(ContentSniff.sniffFile(ByteSource.of(Mp4Fixture.file("3gp5", "vide", "soun"))));
        // No moov at all: nothing says it is audio.
        assertNull(ContentSniff.sniffFile(ByteSource.of(cat(Mp4Fixture.ftyp("isom"), Mp4Fixture.mdat(64)))));
    }

    @Test
    public void svg_and_video_are_not_media() throws IOException {
        none(ascii("<svg xmlns=\"http://www.w3.org/2000/svg\"><script>x()</script></svg>"));
        none(ascii("<?xml version=\"1.0\"?><svg/>"));
        none(bytes(0x1A, 0x45, 0xDF, 0xA3, 0x9F, 0x42, 0x86, 0x81));
        none(ftypHead("qt  "));
        none(Mp4Fixture.file("qt  ", "soun"));
        none(new byte[0]);
        none(ascii("GIF"));
        // len bounds what is read: a JPEG head counted as 2 bytes is not a JPEG.
        assertNull(ContentSniff.sniff(bytes(0xFF, 0xD8, 0xFF, 0xE0), 2));
    }

    @Test
    public void bmp_needs_a_header_size() throws IOException {
        expect(bmp(40), "image/bmp", "image", ".bmp");
        none(bmp(7));
        none(ascii("BM"));
    }

    @Test
    public void reads_at_most_the_head() {
        byte[] big = pad(bytes(0xFF, 0xD8, 0xFF), 10_000);
        assertEquals(64, ContentSniff.SNIFF_BYTES);
        assertEquals("image/jpeg", ContentSniff.sniff(big, big.length).mime);
    }

    @Test
    public void sniff_file_reads_a_random_access_file() throws IOException {
        File f = tmp.newFile("song.bin");
        Files.write(f.toPath(), Mp4Fixture.cat(Mp4Fixture.ftyp("isom"), Mp4Fixture.mdat(100_000),
                                               Mp4Fixture.moov(Mp4Fixture.trak("soun"))));
        try (RandomAccessFile raf = new RandomAccessFile(f, "r")) {
            ContentSniff.Type t = ContentSniff.sniffFile(ByteSource.of(raf));
            assertNotNull(t);
            assertEquals("audio/mp4", t.mime);
        }
    }
}
