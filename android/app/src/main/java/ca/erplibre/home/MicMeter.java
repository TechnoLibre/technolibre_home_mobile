package ca.erplibre.home;

import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.SystemClock;

/**
 * The live level of one microphone: an AudioRecord of 16-bit mono PCM at
 * {@link #RATE}, read by its own thread in chunks of {@link #CHUNK_MS},
 * each turned into an RMS and a peak level in dBFS
 * (HardwareMath.levels) and handed to the listener. Nothing is kept: each
 * chunk is overwritten by the next.
 *
 * open builds the recorder, its preferred device set when one is given
 * (Android may still route elsewhere: routedDeviceId says where it went);
 * it returns null when Android gives no recorder (RECORD_AUDIO missing,
 * the microphone held, a format refused). start starts the reading
 * thread and returns false, the recorder released, when recording does
 * not start. stop asks the thread to end: its read returns within one
 * chunk, then the thread stops and releases the recorder itself, so no
 * read ever runs on a released recorder; stopAndWait also waits for that,
 * at most the time given. The meter ends by itself after {@link #MAX_MS}
 * ({@code time_limit}) or when a read fails ({@code read_failed}), and
 * then calls {@code ended} with that reason; a meter stopped from outside
 * calls nothing. The listener runs on the reading thread.
 */
final class MicMeter {

    interface Listener {
        void level(double rmsDb, double peakDb);

        void ended(String reason);
    }

    /** Sample rate every Android device records at. */
    static final int RATE = 44100;
    /** Length of a chunk, hence the interval of the levels: ten per second. */
    static final int CHUNK_MS = 100;
    /** Longest test: the meter stops by itself after two minutes. */
    static final long MAX_MS = 120_000;

    private static final int CHUNK = RATE * CHUNK_MS / 1000;

    private final AudioRecord record;
    private volatile boolean running;
    private Thread thread;

    private MicMeter(AudioRecord record) {
        this.record = record;
    }

    /** A meter on {@code device}, or on the input Android chooses when null; null when no recorder opens. */
    static MicMeter open(AudioDeviceInfo device) {
        AudioRecord r;
        try {
            int min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
            if (min <= 0) return null;
            r = new AudioRecord(MediaRecorder.AudioSource.MIC, RATE, AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT, Math.max(min, CHUNK * 2 * 2));
        } catch (RuntimeException e) {
            return null;
        }
        if (r.getState() != AudioRecord.STATE_INITIALIZED) {
            r.release();
            return null;
        }
        if (device != null) {
            try {
                r.setPreferredDevice(device);
            } catch (RuntimeException ignored) {
                // Android keeps its own choice of input
            }
        }
        return new MicMeter(r);
    }

    /** Starts recording and the reading thread; false, the recorder released, when recording does not start. */
    boolean start(Listener listener) {
        try {
            record.startRecording();
        } catch (RuntimeException e) {
            record.release();
            return false;
        }
        if (record.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) {
            record.release();
            return false;
        }
        running = true;
        thread = new Thread(() -> loop(listener), "mic-meter");
        thread.start();
        return true;
    }

    /** The device Android records from, once routed; null before or when unknown. */
    Integer routedDeviceId() {
        try {
            AudioDeviceInfo d = record.getRoutedDevice();
            return d == null ? null : d.getId();
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** Asks the reading thread to end; it releases the recorder within one chunk. */
    void stop() {
        running = false;
    }

    /** stop, then waits up to {@code ms} for the recorder to be released. */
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

    private void loop(Listener listener) {
        short[] buf = new short[CHUNK];
        long end = SystemClock.elapsedRealtime() + MAX_MS;
        String reason = null;
        while (running) {
            int n = record.read(buf, 0, buf.length);
            if (!running) break;
            if (n < 0) {
                reason = "read_failed";
                break;
            }
            if (n > 0) {
                double[] lv = HardwareMath.levels(buf, n);
                listener.level(lv[0], lv[1]);
            }
            if (SystemClock.elapsedRealtime() >= end) {
                reason = "time_limit";
                break;
            }
        }
        running = false;
        try {
            record.stop();
        } catch (RuntimeException ignored) {
            // already stopped
        }
        record.release();
        if (reason != null) listener.ended(reason);
    }
}
