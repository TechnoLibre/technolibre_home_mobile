package ca.erplibre.home.map;

import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Downloads map tiles and style assets into {@code filesDir/map_tiles},
 * with the User-Agent the app passes, so the WebView's own User-Agent is
 * left unchanged.
 *
 * A tile goes to {@code <root>/<dir>/<z>/<x>/<y>}. Every body is written to
 * a temporary file of the same directory and renamed into place, so a file
 * at a tile's path is always complete: {@code download} skips it, which is
 * how an interrupted download resumes. HTTP 204 and 404 write an empty
 * file (the source has no tile there); any other answer or a network error
 * counts as failed and leaves nothing behind, so a later run retries it.
 *
 * Every {@code dir} and {@code path} argument is checked by
 * {@link TileUrl#isSafeRelative} before it is resolved against the root.
 */
@CapacitorPlugin(name = "MapTiles")
public class MapTilesPlugin extends Plugin {

    private static final String TAG = "MapTiles";
    static final String ROOT_DIR = "map_tiles";
    /** Name prefix of the temporary file a body is written to before its rename. */
    static final String TMP_PREFIX = "tile";
    static final int TIMEOUT_MS = 30_000;
    static final int MAX_PARALLEL = 16;
    /** Minimum time between two {@code progress} events of one download. */
    static final long PROGRESS_INTERVAL_MS = 250;

    /** Runs the coordinators of downloads, single-file fetches and deletions. */
    private final ExecutorService io = Executors.newCachedThreadPool();
    private final Map<String, Job> jobs = new ConcurrentHashMap<>();

    /** One running {@code download}: its worker pool and its counters. */
    private static final class Job {
        final String downloadId;
        final ExecutorService pool;
        final AtomicBoolean cancelled = new AtomicBoolean(false);
        final AtomicInteger done = new AtomicInteger();
        final AtomicInteger failed = new AtomicInteger();
        final AtomicLong bytes = new AtomicLong();
        final AtomicLong lastProgressAt = new AtomicLong();
        /** Set by the first failed tile, the only one logged with its cause. */
        final AtomicBoolean failureLogged = new AtomicBoolean(false);

        Job(String downloadId, int parallel) {
            this.downloadId = downloadId;
            this.pool = Executors.newFixedThreadPool(parallel);
        }
    }

    private static final class Tile {
        final int z, x, y;

        Tile(int z, int x, int y) {
            this.z = z;
            this.x = x;
            this.y = y;
        }
    }

    private File root() {
        return new File(getContext().getFilesDir(), ROOT_DIR);
    }

    @Override
    protected void handleOnDestroy() {
        for (Job job : jobs.values()) cancelJob(job);
        io.shutdownNow();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void getRoot(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("path", root().getAbsolutePath());
        call.resolve(ret);
    }

    @PluginMethod
    public void download(PluginCall call) {
        String downloadId = call.getString("downloadId");
        String dir = call.getString("dir");
        String urlTemplate = call.getString("urlTemplate");
        String userAgent = call.getString("userAgent");
        Integer maxParallel = call.getInt("maxParallel");
        List<Tile> tiles = parseTiles(call.getArray("tiles"));
        if (downloadId == null || downloadId.isEmpty()
                || !TileUrl.isSafeRelative(dir)
                || urlTemplate == null || !urlTemplate.startsWith("https://")
                || userAgent == null || maxParallel == null || maxParallel < 1
                || tiles == null) {
            call.reject("invalid_arguments");
            return;
        }
        Job job = new Job(downloadId, Math.min(maxParallel, MAX_PARALLEL));
        if (jobs.putIfAbsent(downloadId, job) != null) {
            job.pool.shutdown();
            call.reject("already_running");
            return;
        }
        File base = new File(root(), dir);
        io.execute(() -> runJob(job, base, urlTemplate, userAgent, tiles));
        call.resolve();
    }

    @PluginMethod
    public void downloadFile(PluginCall call) {
        String url = call.getString("url");
        String path = call.getString("path");
        String userAgent = call.getString("userAgent");
        if (url == null || !url.startsWith("https://")
                || !TileUrl.isSafeRelative(path) || userAgent == null) {
            call.reject("invalid_arguments");
            return;
        }
        File target = new File(root(), path);
        io.execute(() -> {
            try {
                int status = fetch(url, userAgent, target, false, null);
                if (status < 200 || status >= 300) Log.w(TAG, "file not stored, HTTP " + status + ": " + url);
                JSObject ret = new JSObject();
                ret.put("status", status);
                call.resolve(ret);
            } catch (IOException | RuntimeException e) {
                Log.w(TAG, "file not stored: " + url, e);
                call.reject("network_error", e);
            }
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String downloadId = call.getString("downloadId");
        Job job = downloadId == null ? null : jobs.get(downloadId);
        if (job != null) cancelJob(job);
        call.resolve();
    }

    @PluginMethod
    public void deleteTiles(PluginCall call) {
        String dir = call.getString("dir");
        List<Tile> tiles = parseTiles(call.getArray("tiles"));
        if (!TileUrl.isSafeRelative(dir) || tiles == null) {
            call.reject("invalid_arguments");
            return;
        }
        File base = new File(root(), dir);
        io.execute(() -> {
            for (Tile t : tiles) {
                File file = tileFile(base, t);
                file.delete();
                // Directories are removed only once empty; delete() on a
                // directory that still holds files does nothing.
                File xDir = file.getParentFile();
                if (xDir != null && xDir.delete()) {
                    File zDir = xDir.getParentFile();
                    if (zDir != null) zDir.delete();
                }
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void deleteDir(PluginCall call) {
        String dir = call.getString("dir");
        if (!TileUrl.isSafeRelative(dir)) {
            call.reject("invalid_arguments");
            return;
        }
        File target = new File(root(), dir);
        io.execute(() -> {
            deleteRecursively(target);
            call.resolve();
        });
    }

    /**
     * Fetches every tile through the job's pool, then emits {@code finished}
     * with the final counters; a cancelled job also ends with
     * {@code finished}. A tile already on disk counts as done with no bytes.
     */
    private void runJob(Job job, File base, String urlTemplate, String userAgent, List<Tile> tiles) {
        try {
            for (Tile t : tiles) {
                if (job.cancelled.get()) break;
                job.pool.execute(() -> fetchTile(job, base, urlTemplate, userAgent, t));
            }
        } catch (RejectedExecutionException e) {
            // cancel() stopped the pool while tiles were still being queued.
        }
        job.pool.shutdown();
        try {
            while (!job.pool.awaitTermination(1, TimeUnit.SECONDS)) {
                // Waits for the last tiles, or for cancel() to stop the pool.
            }
        } catch (InterruptedException e) {
            job.pool.shutdownNow();
            Thread.currentThread().interrupt();
        } finally {
            jobs.remove(job.downloadId, job);
            if (job.failed.get() > 0) {
                Log.w(TAG, "download " + job.downloadId + ": " + job.failed.get() + " of "
                    + tiles.size() + " tiles failed");
            }
            notifyListeners("finished", counters(job));
        }
    }

    /** One worker step: skips a tile on disk, fetches a missing one, counts it. */
    private void fetchTile(Job job, File base, String urlTemplate, String userAgent, Tile t) {
        if (job.cancelled.get()) return;
        File file = tileFile(base, t);
        if (file.exists()) {
            job.done.incrementAndGet();
        } else {
            String url = TileUrl.fill(urlTemplate, t.z, t.x, t.y);
            try {
                int status = fetch(url, userAgent, file, true, job.cancelled);
                if (isStored(status)) {
                    job.bytes.addAndGet(file.length());
                    job.done.incrementAndGet();
                } else {
                    job.failed.incrementAndGet();
                    if (job.failureLogged.compareAndSet(false, true)) {
                        Log.w(TAG, "tile not stored, HTTP " + status + ": " + url);
                    }
                }
            } catch (IOException | RuntimeException e) {
                job.failed.incrementAndGet();
                if (!job.cancelled.get() && job.failureLogged.compareAndSet(false, true)) {
                    Log.w(TAG, "tile not stored: " + url, e);
                }
            }
        }
        maybeEmitProgress(job);
    }

    private void cancelJob(Job job) {
        job.cancelled.set(true);
        job.pool.shutdownNow();
    }

    private void maybeEmitProgress(Job job) {
        long now = System.currentTimeMillis();
        long last = job.lastProgressAt.get();
        if (now - last >= PROGRESS_INTERVAL_MS && job.lastProgressAt.compareAndSet(last, now)) {
            notifyListeners("progress", counters(job));
        }
    }

    private static JSObject counters(Job job) {
        JSObject data = new JSObject();
        data.put("downloadId", job.downloadId);
        data.put("done", job.done.get());
        data.put("failed", job.failed.get());
        data.put("bytes", job.bytes.get());
        return data;
    }

    /** True for a status after which {@code fetch} left a file in place. */
    private static boolean isStored(int status) {
        return (status >= 200 && status < 300) || status == 404;
    }

    /**
     * GETs {@code url} with the given User-Agent and returns the HTTP status.
     * A 2xx body is written to {@code target}; with {@code emptyOnMissing},
     * a 204 or 404 writes an empty file instead. Nothing is written for any
     * other status. A cancelled flag set during the transfer aborts it with
     * an IOException, leaving no file.
     */
    static int fetch(String url, String userAgent, File target,
                             boolean emptyOnMissing, AtomicBoolean cancelled) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        try {
            conn.setRequestMethod("GET");
            conn.setRequestProperty("User-Agent", userAgent);
            conn.setConnectTimeout(TIMEOUT_MS);
            conn.setReadTimeout(TIMEOUT_MS);
            int status = conn.getResponseCode();
            if (emptyOnMissing && (status == 204 || status == 404)) {
                writeAtomically(target, null, null);
            } else if (status >= 200 && status < 300) {
                try (InputStream in = conn.getInputStream()) {
                    writeAtomically(target, in, cancelled);
                }
            }
            return status;
        } finally {
            conn.disconnect();
        }
    }

    /**
     * Writes {@code in} (or nothing, when null) to a temporary file next to
     * {@code target}, then renames it over {@code target}. Concurrent writers
     * of the same path each use their own temporary file.
     */
    static void writeAtomically(File target, InputStream in, AtomicBoolean cancelled)
            throws IOException {
        File parent = target.getParentFile();
        if (parent == null || (!parent.isDirectory() && !parent.mkdirs() && !parent.isDirectory())) {
            throw new IOException("cannot create " + parent);
        }
        // createTempFile throws IllegalArgumentException for a prefix shorter
        // than three characters.
        File tmp = File.createTempFile(TMP_PREFIX, ".part", parent);
        boolean renamed = false;
        try {
            try (OutputStream out = new FileOutputStream(tmp)) {
                if (in != null) {
                    byte[] buf = new byte[16 * 1024];
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        if (cancelled != null && cancelled.get()) throw new IOException("cancelled");
                        out.write(buf, 0, n);
                    }
                }
            }
            if (!tmp.renameTo(target)) throw new IOException("cannot rename to " + target);
            renamed = true;
        } finally {
            if (!renamed) tmp.delete();
        }
    }

    private static File tileFile(File base, Tile t) {
        return new File(base, t.z + "/" + t.x + "/" + t.y);
    }

    /**
     * Reads {@code [{z, x, y}, ...]}; null when the array is missing or holds
     * a tile outside the XYZ grid (z in 0..30, x and y in 0..2^z - 1).
     */
    private static List<Tile> parseTiles(JSArray array) {
        if (array == null) return null;
        List<Tile> out = new ArrayList<>(array.length());
        try {
            for (int i = 0; i < array.length(); i++) {
                JSONObject o = array.getJSONObject(i);
                int z = o.getInt("z");
                int x = o.getInt("x");
                int y = o.getInt("y");
                if (z < 0 || z > 30) return null;
                long size = 1L << z;
                if (x < 0 || x >= size || y < 0 || y >= size) return null;
                out.add(new Tile(z, x, y));
            }
        } catch (JSONException e) {
            return null;
        }
        return out;
    }

    private static void deleteRecursively(File file) {
        File[] children = file.isDirectory() ? file.listFiles() : null;
        if (children != null) {
            for (File child : children) deleteRecursively(child);
        }
        file.delete();
    }
}
