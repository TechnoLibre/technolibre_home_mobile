package ca.erplibre.home;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** The sounds of the speaker test, built without Android. */
public class SpeakerMathTest {

    /** Sign changes over pcm[from, from + n). */
    private static int crossings(short[] pcm, int from, int n) {
        int count = 0;
        for (int i = from + 1; i < from + n; i++) {
            if ((pcm[i - 1] < 0) != (pcm[i] < 0)) count++;
        }
        return count;
    }

    @Test
    public void tone_peak_stays_under_the_cap() {
        short[] pcm = SpeakerMath.tone(44100, 1000, 1500, 0.25);
        int peak = 0;
        for (short s : pcm) peak = Math.max(peak, Math.abs(s));
        assertTrue("peak " + peak, peak <= 8192);
        assertTrue("peak " + peak, peak > 8000);
    }

    @Test
    public void tone_has_the_asked_frequency() {
        short[] pcm = SpeakerMath.tone(44100, 1000, 1500, 0.25);
        int n = crossings(pcm, 11025, 44100);
        assertTrue("crossings " + n, n >= 1998 && n <= 2002);
    }

    @Test
    public void fade_starts_and_ends_at_zero() {
        short[] pcm = SpeakerMath.tone(44100, 1000, 1500, 0.25);
        short[] raw = pcm.clone();
        SpeakerMath.fade(pcm, 44100, 20);
        assertEquals(0, pcm[0]);
        assertEquals(0, pcm[pcm.length - 1]);
        assertEquals(raw[882], pcm[882]);
        assertTrue(Math.abs(pcm[441]) <= Math.abs(raw[441]));
    }

    @Test
    public void stereo_puts_the_sound_on_one_side() {
        short[] mono = {100, -100};
        assertArrayEquals(new short[] {100, 0, -100, 0}, SpeakerMath.stereo(mono, "left"));
        assertArrayEquals(new short[] {0, 100, 0, -100}, SpeakerMath.stereo(mono, "right"));
        assertArrayEquals(new short[] {100, 100, -100, -100}, SpeakerMath.stereo(mono, "both"));
        assertThrows(IllegalArgumentException.class, () -> SpeakerMath.stereo(mono, "up"));
    }

    @Test
    public void sweep_runs_from_100_hz_to_10_khz() {
        short[] pcm = SpeakerMath.sweep(44100, 100, 10000, 6000, 0.25);
        assertEquals(264600, SpeakerMath.samples(44100, 6000));
        assertEquals(264600, pcm.length);
        double low = crossings(pcm, 882, 8820) / 2.0 / 0.2;
        assertTrue("start " + low, low >= 95 && low <= 125);
        double high = crossings(pcm, pcm.length - 882 - 8820, 8820) / 2.0 / 0.2;
        assertTrue("end " + high, high >= 8000 && high <= 10500);
    }

    @Test
    public void cap_peak_scales_a_loud_recording_down() {
        short[] pcm = {32767, 16384, -32767};
        SpeakerMath.capPeak(pcm, 0.25);
        for (short s : pcm) assertTrue("sample " + s, Math.abs(s) <= 8192);
        assertTrue("pcm[1] " + pcm[1], pcm[1] >= 4095 && pcm[1] <= 4097);
    }

    @Test
    public void cap_peak_never_amplifies() {
        short[] pcm = {4000, -2000};
        SpeakerMath.capPeak(pcm, 0.25);
        assertArrayEquals(new short[] {4000, -2000}, pcm);
    }

    @Test
    public void loop_holds_three_seconds() {
        assertEquals(132300, SpeakerMath.samples(44100, 3000));
        assertEquals(132300, SpeakerMath.samples(SpeakerMath.RATE, SpeakerMath.LOOP_MS));
    }

    @Test
    public void route_busy_outside_normal_mode() {
        assertFalse(SpeakerMath.routeBusy(0));
        assertTrue(SpeakerMath.routeBusy(1));
        assertTrue(SpeakerMath.routeBusy(2));
        assertTrue(SpeakerMath.routeBusy(3));
    }

    @Test
    public void sounds_follow_the_bridge() {
        assertArrayEquals(new String[] {"left", "right", "both", "earpiece", "sweep"}, SpeakerMath.SOUNDS);
        for (String s : SpeakerMath.SOUNDS) assertTrue(s, SpeakerMath.isSound(s));
        assertFalse(SpeakerMath.isSound("loop"));
        assertFalse(SpeakerMath.isSound(null));
    }
}
