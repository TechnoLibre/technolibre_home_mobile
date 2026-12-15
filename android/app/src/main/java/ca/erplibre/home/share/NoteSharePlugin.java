package ca.erplibre.home.share;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.core.content.FileProvider;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Set;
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
 *
 * print({html, title}) renders a complete HTML document in an off-screen
 * WebView (file access on, so file:// pictures load) and, once the page
 * has finished loading, hands its print adapter to the PrintManager, which
 * opens Android's print dialog (print, or save as PDF). The job is named
 * NoteZip.safeFileName(title). The call resolves when the dialog is
 * launched; the WebView is held until the adapter's onFinish, then
 * destroyed.
 *
 * viewFile({path, mimeType}) opens a file of cache/share in the app the
 * user picks: path must name a file directly inside cache/share
 * (NoteZip.inShareDir), otherwise the call is rejected. Its content URI
 * comes from the app's FileProvider (<package>.fileprovider, whose
 * cache-path covers cache/share), and Intent.ACTION_VIEW carries it with
 * mimeType and a read grant. No app taking that type rejects with code
 * no_app; ACTION_VIEW on a content URI needs no <queries> entry, since
 * startActivity resolves it whatever the package visibility.
 */
@CapacitorPlugin(name = "NoteShare")
public class NoteSharePlugin extends Plugin {

    static final String CANCELLED = "CANCELLED";
    static final String NO_APP = "no_app";

    private static final long PROGRESS_EVERY_MS = 250;

    private final ExecutorService worker = Executors.newCachedThreadPool();
    /** The cancel flag of each zip running, by id. */
    private final Map<String, AtomicBoolean> running = new ConcurrentHashMap<>();

    private File shareDir() {
        return new File(getContext().getCacheDir(), "share");
    }

    /**
     * A zip source over a content URI: open() streams it through the
     * ContentResolver, length() reads OpenableColumns.SIZE (-1 when the
     * provider gives none or the query fails).
     */
    private NoteZip.Source contentSource(Uri uri) {
        ContentResolver resolver = getContext().getContentResolver();
        return new NoteZip.Source() {
            @Override
            public long length() {
                try (Cursor c = resolver.query(uri, new String[] {OpenableColumns.SIZE}, null, null, null)) {
                    if (c != null && c.moveToFirst() && !c.isNull(0)) return c.getLong(0);
                } catch (RuntimeException e) {
                    // an unreadable size only leaves the entry out of the progress total
                }
                return -1;
            }

            @Override
            public InputStream open() throws IOException {
                InputStream in = resolver.openInputStream(uri);
                if (in == null) throw new FileNotFoundException(uri.toString());
                return in;
            }
        };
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
                String path = f.getString("path");
                NoteZip.Source source = path.startsWith("content://")
                    ? contentSource(Uri.parse(path))
                    : NoteZip.fileSource(new File(path));
                files.add(new NoteZip.Entry(source, f.getString("name")));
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

    /** The off-screen WebViews whose print job is not finished: a WebView with no strong reference may be collected before it prints. */
    private final Set<WebView> printing = Collections.newSetFromMap(new ConcurrentHashMap<>());

    @PluginMethod
    public void print(PluginCall call) {
        final String html = call.getString("html");
        if (html == null) {
            call.reject("html is required");
            return;
        }
        final String jobName = NoteZip.safeFileName(call.getString("title"));
        final Activity activity = getActivity();
        if (activity == null) {
            call.reject("NoteShare print: no activity");
            return;
        }
        activity.runOnUiThread(() -> {
            WebView view = null;
            try {
                final WebView web = new WebView(activity);
                view = web;
                web.getSettings().setAllowFileAccess(true);
                printing.add(web);
                web.setWebViewClient(new WebViewClient() {
                    private boolean started;

                    @Override
                    public void onPageFinished(WebView page, String url) {
                        if (started) return;
                        started = true;
                        try {
                            PrintManager manager = (PrintManager) activity.getSystemService(Context.PRINT_SERVICE);
                            manager.print(jobName, new Releasing(page.createPrintDocumentAdapter(jobName), web), null);
                            call.resolve();
                        } catch (RuntimeException e) {
                            release(web);
                            call.reject("NoteShare print: " + e.getMessage(), e);
                        }
                    }
                });
                web.loadDataWithBaseURL("file:///", html, "text/html", "UTF-8", null);
            } catch (RuntimeException e) {
                if (view != null) release(view);
                call.reject("NoteShare print: " + e.getMessage(), e);
            }
        });
    }

    private void release(WebView web) {
        printing.remove(web);
        web.destroy();
    }

    /** A print adapter that lets go of its WebView when the job ends. */
    private final class Releasing extends PrintDocumentAdapter {
        private final PrintDocumentAdapter inner;
        private final WebView web;

        Releasing(PrintDocumentAdapter inner, WebView web) {
            this.inner = inner;
            this.web = web;
        }

        @Override
        public void onStart() {
            inner.onStart();
        }

        @Override
        public void onLayout(PrintAttributes oldAttributes, PrintAttributes newAttributes,
                             CancellationSignal signal, LayoutResultCallback callback, Bundle extras) {
            inner.onLayout(oldAttributes, newAttributes, signal, callback, extras);
        }

        @Override
        public void onWrite(PageRange[] pages, ParcelFileDescriptor destination,
                            CancellationSignal signal, WriteResultCallback callback) {
            inner.onWrite(pages, destination, signal, callback);
        }

        @Override
        public void onFinish() {
            inner.onFinish();
            release(web);
        }
    }

    @PluginMethod
    public void viewFile(PluginCall call) {
        String path = call.getString("path");
        String mimeType = call.getString("mimeType");
        if (mimeType == null) {
            call.reject("mimeType is required");
            return;
        }
        File file;
        Uri uri;
        try {
            file = NoteZip.inShareDir(shareDir(), path);
            if (!file.isFile()) {
                call.reject("NoteShare viewFile: no such file");
                return;
            }
            uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
        } catch (IllegalArgumentException e) {
            call.reject("NoteShare viewFile: " + e.getMessage());
            return;
        }
        Intent view = new Intent(Intent.ACTION_VIEW);
        view.setDataAndType(uri, mimeType);
        view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(view);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject(NO_APP, NO_APP);
        }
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
        for (WebView web : printing) release(web);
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
