package ca.erplibre.home;

import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.media.MediaRecorder;
import android.os.SystemClock;

import java.util.Arrays;

/**
 * One run of the speaker test: a generated sound played once, or the
 * microphone loop, which records {@link SpeakerMath#LOOP_MS} and plays it
 * back. Same thread model as {@link MicMeter}: one thread plays (and
 * records), stop asks it to end, and the thread releases the track and
 * the recorder itself, so nothing runs on a released one; stopAndWait
 * also waits for that, at most the time given.
 *
 * forSound builds the PCM with SpeakerMath: the tone or the sweep, faded,
 * laid out in stereo for left, right, both and the sweep, mono for the
 * earpiece. The earpiece sound plays as USAGE_VOICE_COMMUNICATION on the
 * route SpeakerRoute takes before the first write and gives back in the
 * thread's finally; the others as USAGE_MEDIA. forLoop holds the
 * recording in one short[], mono 16-bit at {@link SpeakerMath#RATE}: it is
 * scaled down to the amplitude cap, never amplified, played as
 * USAGE_MEDIA, then zero-filled, as it is when the test stops early.
 * Nothing is written to a file or sent anywhere.
 *
 * start opens the track (and for the loop the recorder, already
 * recording) and returns false, everything released, when Android gives
 * none. The listener hears {@code phase("recording")} for the loop, then
 * {@code phase("playing")}, then {@code ended("done", null)} once the last
 * sample is played, or {@code ended("failed", reason)} with
 * {@code read_failed}, {@code write_failed} or {@code route_failed}. A test
 * stopped from outside calls nothing more. The listener runs on the test's
 * thread.
 */
final class SpeakerTest {

    interface Listener {
        void phase(String phase);

        void ended(String phase, String reason);
    }

    /** Length of a write or a read, in ms. */
    private static final int CHUNK_MS = 100;
    /**
     * Extra wait, beyond the length of the frames not yet played, before the
     * test ends even though the playback head stalls short of the last frame.
     */
    private static final long DRAIN_SLACK_MS = 1_000;

    /** The PCM to play, or the loop's recording buffer. */
    private final short[] pcm;
    private final int channels;
    private final boolean earpiece;
    private final boolean loop;

    private AudioTrack track;
    private AudioRecord record;
    private volatile boolean running;
    private volatile boolean recording;
    private Thread thread;

    private SpeakerTest(short[] pcm, int channels, boolean earpiece, boolean loop) {
        this.pcm = pcm;
        this.channels = channels;
        this.earpiece = earpiece;
        this.loop = loop;
    }

    /**
     * The test of one sound of {@link SpeakerMath#SOUNDS}.
     *
     * @throws IllegalArgumentException for another name
     */
    static SpeakerTest forSound(String sound) {
        if (!SpeakerMath.isSound(sound)) throw new IllegalArgumentException("unknown sound: " + sound);
        int rate = SpeakerMath.RATE;
        short[] mono = "sweep".equals(sound)
            ? SpeakerMath.sweep(rate, SpeakerMath.SWEEP_FROM_HZ, SpeakerMath.SWEEP_TO_HZ, SpeakerMath.SWEEP_MS,
                SpeakerMath.AMPLITUDE_CAP)
            : SpeakerMath.tone(rate, SpeakerMath.TONE_HZ, SpeakerMath.TONE_MS, SpeakerMath.AMPLITUDE_CAP);
        SpeakerMath.fade(mono, rate, SpeakerMath.FADE_MS);
        if ("earpiece".equals(sound)) return new SpeakerTest(mono, 1, true, false);
        String side = "sweep".equals(sound) ? "both" : sound;
        return new SpeakerTest(SpeakerMath.stereo(mono, side), 2, false, false);
    }

    /** The microphone loop: records LOOP_MS, then plays it back. */
    static SpeakerTest forLoop() {
        return new SpeakerTest(new short[SpeakerMath.samples(SpeakerMath.RATE, SpeakerMath.LOOP_MS)], 1, false, true);
    }

    /**
     * Opens the track, and for the loop the recorder, then starts the
     * thread; false, everything released and the buffer cleared, when
     * Android gives no track or no recording starts.
     */
    boolean start(AudioManager am, Listener listener) {
        track = openTrack();
        if (track == null) {
            clear();
            return false;
        }
        if (loop && !openRecord()) {
            track.release();
            clear();
            return false;
        }
        running = true;
        recording = loop;
        thread = new Thread(() -> run(am, listener), loop ? "speaker-loop" : "speaker-test");
        thread.start();
        return true;
    }

    /** True while the loop records: the microphone is held. */
    boolean recording() {
        return recording;
    }

    /** Asks the thread to end; it releases the track and the recorder within one chunk. */
    void stop() {
        running = false;
    }

    /** stop, then waits up to {@code ms} for the thread to release everything. */
    void stopAndWait(long ms) {
        stop();
        Thread t = thread;
        if (t == null || t == Thread.currentThread()) return;
        try {
            t.join(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private AudioTrack openTrack() {
        int rate = SpeakerMath.RATE;
        int mask = channels == 2 ? AudioFormat.CHANNEL_OUT_STEREO : AudioFormat.CHANNEL_OUT_MONO;
        AudioAttributes attributes = new AudioAttributes.Builder()
            .setUsage(earpiece ? AudioAttributes.USAGE_VOICE_COMMUNICATION : AudioAttributes.USAGE_MEDIA)
            .setContentType(earpiece ? AudioAttributes.CONTENT_TYPE_SPEECH : AudioAttributes.CONTENT_TYPE_MUSIC)
            .build();
        AudioFormat format = new AudioFormat.Builder()
            .setSampleRate(rate)
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setChannelMask(mask)
            .build();
        AudioTrack t;
        try {
            int min = AudioTrack.getMinBufferSize(rate, mask, AudioFormat.ENCODING_PCM_16BIT);
            if (min <= 0) return null;
            int chunkBytes = SpeakerMath.samples(rate, CHUNK_MS) * channels * 2;
            t = new AudioTrack.Builder()
                .setAudioAttributes(attributes)
                .setAudioFormat(format)
                .setBufferSizeInBytes(Math.max(min, chunkBytes * 2))
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build();
        } catch (RuntimeException e) {
            return null;
        }
        if (t.getState() != AudioTrack.STATE_INITIALIZED) {
            t.release();
            return null;
        }
        return t;
    }

    /** Opens the recorder and starts recording; false, the recorder released, when it does not start. */
    private boolean openRecord() {
        int rate = SpeakerMath.RATE;
        AudioRecord r;
        try {
            int min = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
            if (min <= 0) return false;
            r = new AudioRecord(MediaRecorder.AudioSource.MIC, rate, AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT, Math.max(min, SpeakerMath.samples(rate, CHUNK_MS) * 2 * 2));
        } catch (SecurityException e) {
            // RECORD_AUDIO withdrawn between the plugin's check and this call
            return false;
        } catch (RuntimeException e) {
            return false;
        }
        if (r.getState() != AudioRecord.STATE_INITIALIZED) {
            r.release();
            return false;
        }
        try {
            r.startRecording();
        } catch (RuntimeException e) {
            r.release();
            return false;
        }
        if (r.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) {
            r.release();
            return false;
        }
        record = r;
        return true;
    }

    /** The thread: records (loop), plays, gives everything back, then tells how it ended. */
    private void run(AudioManager am, Listener listener) {
        String reason = null;
        Object route = null;
        try {
            if (loop) {
                listener.phase("recording");
                reason = recordAll();
                if (reason != null || !running) return;
                SpeakerMath.capPeak(pcm, SpeakerMath.AMPLITUDE_CAP);
            }
            if (earpiece) {
                route = SpeakerRoute.toEarpiece(am);
                if (route == null) {
                    reason = "route_failed";
                    return;
                }
            }
            reason = play(listener);
        } catch (RuntimeException e) {
            reason = "write_failed";
        } finally {
            stopRecord();
            try {
                track.stop();
            } catch (RuntimeException ignored) {
                // never started, or already stopped
            }
            track.release();
            SpeakerRoute.restore(am, route);
            clear();
            boolean report = running;
            running = false;
            if (report) {
                if (reason == null) {
                    listener.ended("done", null);
                } else {
                    listener.ended("failed", reason);
                }
            }
        }
    }

    /** Fills the buffer from the recorder; read_failed, or null once full or stopped. */
    private String recordAll() {
        int chunk = SpeakerMath.samples(SpeakerMath.RATE, CHUNK_MS);
        int at = 0;
        try {
            while (running && at < pcm.length) {
                int n = record.read(pcm, at, Math.min(chunk, pcm.length - at));
                if (n < 0) return "read_failed";
                at += n;
            }
        } finally {
            stopRecord();
        }
        return null;
    }

    /** Releases the recorder once; the microphone is free afterwards. */
    private void stopRecord() {
        recording = false;
        AudioRecord r = record;
        record = null;
        if (r == null) return;
        try {
            r.stop();
        } catch (RuntimeException ignored) {
            // already stopped
        }
        r.release();
    }

    /**
     * Writes the PCM in chunks, then one chunk of silence, then waits for
     * the last sample of the PCM to play; write_failed, or null.
     *
     * The wait polls the playback head while the track still plays: stop()
     * resets the head to 0, so it comes after the wait, in run's finally.
     * The silence lets the mixer take the PCM's last frames, which it holds
     * back while fewer than one mixing period of frames is ready.
     */
    private String play(Listener listener) {
        track.play();
        listener.phase("playing");
        int chunk = SpeakerMath.samples(SpeakerMath.RATE, CHUNK_MS) * channels;
        int at = 0;
        while (running && at < pcm.length) {
            int n = track.write(pcm, at, Math.min(chunk, pcm.length - at));
            if (n < 0) return "write_failed";
            at += n;
        }
        if (!running) return null;
        if (track.write(new short[chunk], 0, chunk) < 0) return "write_failed";
        int frames = pcm.length / channels;
        int left = frames - track.getPlaybackHeadPosition();
        long end = SystemClock.elapsedRealtime() + (long) Math.max(0, left) * 1000 / SpeakerMath.RATE
            + DRAIN_SLACK_MS;
        while (running && track.getPlaybackHeadPosition() < frames && SystemClock.elapsedRealtime() < end) {
            SystemClock.sleep(20);
        }
        return null;
    }

    /** Zero-fills the PCM: a recording is kept no longer than its playback. */
    private void clear() {
        Arrays.fill(pcm, (short) 0);
    }
}
