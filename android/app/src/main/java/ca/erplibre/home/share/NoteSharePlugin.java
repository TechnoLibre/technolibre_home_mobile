package ca.erplibre.home.share;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * The zip of a shared note, written by NoteZip on a worker thread, never
 * the bridge thread. zip({id, out, files, texts}) writes texts then files
 * to the file NoteZip.outFile names inside cache/share, and resolves
 * {path, bytes} with the file actually written; files are read in place,
 * from absolute paths. Its id is reserved on the bridge thread first, so a
 * cancel() that comes before the worker starts still stops it; an id held
 * by a zip still running is rejected (« id in use »).
 *
 * cancel({id}) sets the zip's flag: the zip stops at its next buffer,
 * deletes the partial file and rejects with code CANCELLED. Any other
 * failure (a missing source, a full disk) also deletes it. Event
 * noteShareProgress {id, done, total}, in bytes over the texts and files,
 * is emitted at most every 250 ms per zip.
 */
@CapacitorPlugin(name = "NoteShare")
public class NoteSharePlugin extends Plugin {

    static final String CANCELLED = "CANCELLED";

    private static final long PROGRESS_EVERY_MS = 250;

    private final ExecutorService worker = Executors.newCachedThreadPool();
    /** The cancel flag of each zip running, by id. */
    private final Map<String, AtomicBoolean> running = new ConcurrentHashMap<>();

    private File shareDir() {
        return new File(getContext().getCacheDir(), "share");
    }

    @PluginMethod
    public void zip(PluginCall call) {
        String id = call.getString("id");
        String out = call.getString("out");
        JSArray filesArg = call.getArray("files", new JSArray());
        JSArray textsArg = call.getArray("texts", new JSArray());
        if (id == null || out == null) {
            call.reject("id and out are required");
            return;
        }
        File target;
        List<NoteZip.Entry> files = new ArrayList<>();
        List<NoteZip.Text> texts = new ArrayList<>();
        try {
            target = NoteZip.outFile(shareDir(), out);
            for (int i = 0; i < filesArg.length(); i++) {
                JSONObject f = filesArg.getJSONObject(i);
                files.add(new NoteZip.Entry(new File(f.getString("path")), f.getString("name")));
            }
            for (int i = 0; i < textsArg.length(); i++) {
                JSONObject t = textsArg.getJSONObject(i);
                texts.add(new NoteZip.Text(t.getString("name"), t.getString("text")));
            }
        } catch (JSONException | IllegalArgumentException e) {
            call.reject("NoteShare zip: " + e.getMessage());
            return;
        }
        AtomicBoolean cancelled = new AtomicBoolean();
        if (running.putIfAbsent(id, cancelled) != null) {
            call.reject("id in use");
            return;
        }
        worker.execute(() -> {
            try {
                long bytes = NoteZip.write(files, texts, target, throttled(id), cancelled);
                JSObject result = new JSObject();
                result.put("path", target.getAbsolutePath());
                result.put("bytes", bytes);
                call.resolve(result);
            } catch (NoteZip.CancelledException e) {
                call.reject("NoteShare zip cancelled", CANCELLED, e);
            } catch (Exception e) {
                call.reject("NoteShare zip: " + e.getMessage(), e);
            } finally {
                running.remove(id, cancelled);
            }
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String id = call.getString("id");
        AtomicBoolean cancelled = id == null ? null : running.get(id);
        if (cancelled != null) cancelled.set(true);
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        worker.shutdownNow();
    }

    /** Emits noteShareProgress for id, skipping updates that come within 250 ms of the last one sent. */
    private NoteZip.Progress throttled(String id) {
        final long[] last = {0};
        return (done, total) -> {
            long now = System.currentTimeMillis();
            if (now - last[0] < PROGRESS_EVERY_MS) return;
            last[0] = now;
            JSObject data = new JSObject();
            data.put("id", id);
            data.put("done", done);
            data.put("total", total);
            notifyListeners("noteShareProgress", data);
        };
    }
}
