package ca.erplibre.home.nfctransfer;

import static ca.erplibre.home.nfctransfer.Mp4Fixture.ascii;
import static ca.erplibre.home.nfctransfer.Mp4Fixture.box;
import static ca.erplibre.home.nfctransfer.Mp4Fixture.cat;
import static ca.erplibre.home.nfctransfer.Mp4Fixture.ftyp;
import static ca.erplibre.home.nfctransfer.Mp4Fixture.header;
import static ca.erplibre.home.nfctransfer.Mp4Fixture.largeBox;
import static ca.erplibre.home.nfctransfer.Mp4Fixture.mdat;
import static ca.erplibre.home.nfctransfer.Mp4Fixture.moov;
import static ca.erplibre.home.nfctransfer.Mp4Fixture.trak;
import static ca.erplibre.home.nfctransfer.Mp4Fixture.u32;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.IOException;

import org.junit.Test;

public class Mp4BoxesTest {

    private static boolean audioOnly(byte[] file) throws IOException {
        return Mp4Boxes.audioOnly(ByteSource.of(file));
    }

    @Test
    public void moov_at_the_start() throws IOException {
        assertTrue(audioOnly(cat(ftyp("isom"), moov(trak("soun")), mdat(1000))));
    }

    @Test
    public void moov_at_the_end() throws IOException {
        assertTrue(audioOnly(cat(ftyp("isom"), mdat(100_000), moov(trak("soun")))));
    }

    @Test
    public void large_size_box() throws IOException {
        assertTrue(audioOnly(cat(ftyp("isom"), largeBox("mdat", new byte[5000]), moov(trak("soun")))));
        // moov written as a large box itself.
        assertTrue(audioOnly(cat(ftyp("mp42"), largeBox("moov", box("mvhd", new byte[100]), trak("soun")))));
    }

    @Test
    public void size_zero_runs_to_the_end() throws IOException {
        byte[] moovToEnd = moov(trak("soun"));
        System.arraycopy(u32(0), 0, moovToEnd, 0, 4);
        assertTrue(audioOnly(cat(ftyp("isom"), mdat(64), moovToEnd)));
        // An mdat of size 0 hides any moov after it.
        assertFalse(audioOnly(cat(ftyp("isom"), header(0, "mdat"), new byte[64], moov(trak("soun")))));
    }

    @Test
    public void sound_and_other_tracks() throws IOException {
        assertTrue(audioOnly(cat(ftyp("isom"), moov(trak("soun"), trak("soun")))));
        assertTrue(audioOnly(cat(ftyp("isom"), moov(trak("soun"), trak("text")))));
        assertFalse(audioOnly(cat(ftyp("isom"), moov(trak("soun"), trak("vide")))));
        assertFalse(audioOnly(cat(ftyp("isom"), moov(trak("vide"), trak("soun")))));
        assertFalse(audioOnly(cat(ftyp("isom"), moov(trak("text")))));
        assertFalse(audioOnly(cat(ftyp("isom"), moov())));
        assertFalse(audioOnly(cat(ftyp("isom"), mdat(64))));
    }

    @Test
    public void track_without_handler_is_false() throws IOException {
        byte[] noHdlr = box("trak", box("mdia", box("mdhd", new byte[24])));
        assertFalse(audioOnly(cat(ftyp("isom"), moov(trak("soun"), noHdlr))));
        byte[] shortHdlr = box("trak", box("mdia", box("hdlr", new byte[8])));
        assertFalse(audioOnly(cat(ftyp("isom"), moov(trak("soun"), shortHdlr))));
    }

    @Test
    public void malformed_is_false() throws IOException {
        // A box size below the header.
        assertFalse(audioOnly(cat(ftyp("isom"), header(4, "free"), moov(trak("soun")))));
        // A box size past the end of the file.
        assertFalse(audioOnly(cat(ftyp("isom"), header(1_000_000, "mdat"), moov(trak("soun")))));
        // A large size below its 16-byte header, and one past the end.
        assertFalse(audioOnly(cat(ftyp("isom"), u32(1), ascii("mdat"), Mp4Fixture.u64(12), moov(trak("soun")))));
        assertFalse(audioOnly(cat(ftyp("isom"), u32(1), ascii("mdat"), Mp4Fixture.u64(Long.MAX_VALUE),
                                  moov(trak("soun")))));
        // A child of moov that runs past moov's end.
        byte[] inner = box("moov", box("mvhd", new byte[100]), trak("soun"), header(64, "udta"));
        assertFalse(audioOnly(cat(ftyp("isom"), inner)));
        // A truncated header at the end.
        assertFalse(audioOnly(cat(ftyp("isom"), new byte[] {0, 0, 0})));
        assertFalse(audioOnly(new byte[0]));
    }

    @Test
    public void moov_above_16_mib_is_false() throws IOException {
        int over = (17 << 20) - 8;
        byte[] big = cat(ftyp("isom"), box("moov", trak("soun"), box("free", new byte[over - 1000])));
        assertFalse(audioOnly(big));
        // Just under the bound passes.
        byte[] fits = cat(ftyp("isom"), box("moov", trak("soun"), box("free", new byte[(16 << 20) - 1000])));
        assertTrue(audioOnly(fits));
    }

    @Test(timeout = 5_000)
    public void nested_box_count_is_bounded() throws IOException {
        byte[][] many = new byte[5_000][];
        for (int i = 0; i < many.length; i++) many[i] = box("free");
        assertFalse(audioOnly(cat(ftyp("isom"), box("moov", cat(many), trak("soun")))));
        // The same count spread over traks is bounded as well.
        byte[][] traks = new byte[1_500][];
        for (int i = 0; i < traks.length; i++) traks[i] = trak("soun");
        assertFalse(audioOnly(cat(ftyp("isom"), box("moov", cat(traks)))));
    }

    @Test(timeout = 5_000)
    public void top_level_box_count_is_bounded() throws IOException {
        byte[][] frees = new byte[64][];
        for (int i = 0; i < frees.length; i++) frees[i] = box("free");
        assertFalse(audioOnly(cat(cat(frees), moov(trak("soun")))));
        assertTrue(audioOnly(cat(cat(java.util.Arrays.copyOf(frees, 63)), moov(trak("soun")))));
    }
}
