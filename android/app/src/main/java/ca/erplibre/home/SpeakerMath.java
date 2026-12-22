package ca.erplibre.home;

/**
 * The sounds of the speaker test as 16-bit PCM, built without Android: a
 * tone, an exponential sweep, the fade that keeps them from clicking, the
 * stereo layout that puts a sound on one side, and the cap that keeps a
 * loopback recording at the test's volume.
 *
 * Every generated sound peaks at {@link #AMPLITUDE_CAP} of full scale
 * (8 192 of 32 767) and fades in and out over {@link #FADE_MS}. A
 * recording is only scaled down to that cap, never amplified, so a quiet
 * room stays quiet.
 */
final class SpeakerMath {

    /** Sample rate of every sound, the one MicMeter records at. */
    static final int RATE = 44_100;
    static final int TONE_HZ = 1_000;
    static final int TONE_MS = 1_500;
    static final int SWEEP_FROM_HZ = 100;
    static final int SWEEP_TO_HZ = 10_000;
    static final int SWEEP_MS = 6_000;
    /** Length of the loopback recording. */
    static final int LOOP_MS = 3_000;
    static final int FADE_MS = 20;
    /** Highest amplitude of a sound, as a fraction of full scale. */
    static final double AMPLITUDE_CAP = 0.25;
    /** The sounds playTestSound takes, in the bridge's TEST_SOUNDS order. */
    static final String[] SOUNDS = {"left", "right", "both", "earpiece", "sweep"};

    private static final double FULL_SCALE = 32_767;

    private SpeakerMath() {}

    /** Number of samples (frames) in {@code ms} at {@code rate}. */
    static int samples(int rate, int ms) {
        return (int) ((long) rate * ms / 1000);
    }

    /** A sine of {@code hz}, {@code ms} long, peaking at {@code amplitude} of full scale. */
    static short[] tone(int rate, double hz, int ms, double amplitude) {
        short[] pcm = new short[samples(rate, ms)];
        double step = 2 * Math.PI * hz / rate;
        double peak = amplitude * FULL_SCALE;
        for (int i = 0; i < pcm.length; i++) {
            pcm[i] = (short) Math.round(peak * Math.sin(step * i));
        }
        return pcm;
    }

    /**
     * A sine whose frequency rises exponentially from {@code fromHz} to
     * {@code toHz} over {@code ms}: phase(t) = 2π·f0·T / k · (e^(k·t/T) − 1),
     * k = ln(f1 / f0), T the length in seconds, so each octave lasts as long.
     */
    static short[] sweep(int rate, double fromHz, double toHz, int ms, double amplitude) {
        short[] pcm = new short[samples(rate, ms)];
        double length = ms / 1000.0;
        double k = Math.log(toHz / fromHz);
        double scale = 2 * Math.PI * fromHz * length / k;
        double peak = amplitude * FULL_SCALE;
        for (int i = 0; i < pcm.length; i++) {
            double t = (double) i / rate;
            pcm[i] = (short) Math.round(peak * Math.sin(scale * (Math.exp(k * t / length) - 1)));
        }
        return pcm;
    }

    /**
     * Multiplies the first and last {@code fadeMs} of samples by a linear
     * ramp from 0: index 0 and the last index become 0, the samples between
     * the ramps stay as they are. A sound shorter than two ramps fades over
     * half its length each way.
     */
    static void fade(short[] pcm, int rate, int fadeMs) {
        int n = Math.min(samples(rate, fadeMs), pcm.length / 2);
        for (int i = 0; i < n; i++) {
            double gain = (double) i / n;
            pcm[i] = (short) Math.round(pcm[i] * gain);
            int j = pcm.length - 1 - i;
            pcm[j] = (short) Math.round(pcm[j] * gain);
        }
    }

    /**
     * Interleaved stereo frames of {@code mono}: the sound on the left
     * channel, the right one, or both; the other channel silent.
     *
     * @throws IllegalArgumentException for any other channel
     */
    static short[] stereo(short[] mono, String channel) {
        boolean left;
        boolean right;
        if ("left".equals(channel)) {
            left = true;
            right = false;
        } else if ("right".equals(channel)) {
            left = false;
            right = true;
        } else if ("both".equals(channel)) {
            left = true;
            right = true;
        } else {
            throw new IllegalArgumentException("channel is left, right or both: " + channel);
        }
        short[] out = new short[mono.length * 2];
        for (int i = 0; i < mono.length; i++) {
            if (left) out[2 * i] = mono[i];
            if (right) out[2 * i + 1] = mono[i];
        }
        return out;
    }

    /** Scales {@code pcm} down so its peak is {@code cap} of full scale; leaves a quieter one as it is. */
    static void capPeak(short[] pcm, double cap) {
        int peak = 0;
        for (short s : pcm) peak = Math.max(peak, Math.abs((int) s));
        double limit = cap * FULL_SCALE;
        if (peak <= limit) return;
        double gain = limit / peak;
        for (int i = 0; i < pcm.length; i++) {
            pcm[i] = (short) Math.round(pcm[i] * gain);
        }
    }

    /** True outside AudioManager.MODE_NORMAL (0): a call or a communication app holds the audio route. */
    static boolean routeBusy(int audioMode) {
        return audioMode != 0;
    }

    /** True for one of {@link #SOUNDS}. */
    static boolean isSound(String s) {
        if (s == null) return false;
        for (String sound : SOUNDS) {
            if (sound.equals(s)) return true;
        }
        return false;
    }
}
