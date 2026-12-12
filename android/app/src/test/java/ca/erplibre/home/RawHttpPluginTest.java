package ca.erplibre.home;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;

import java.net.CookieHandler;
import java.net.CookieManager;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.AbstractExecutorService;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;

import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.SocketPolicy;

import org.junit.Test;

/**
 * The methods of RawHttpPlugin run on Capacitor's one plugin thread: each
 * hands its exchange to the plugin's executor and returns, and a call the
 * executor refuses is rejected once, with UNSENT.
 */
public class RawHttpPluginTest {

    /** A PluginCall that records how it settles instead of answering a bridge. */
    static final class RecordingCall extends PluginCall {
        final CountDownLatch settled = new CountDownLatch(1);
        final List<String> outcomes = Collections.synchronizedList(new ArrayList<>());
        volatile JSObject resolved;
        volatile String code;
        volatile Thread thread;

        RecordingCall(String method, JSObject data) {
            super(null, "RawHttp", "1", method, data);
        }

        @Override
        public void resolve(JSObject data) {
            resolved = data;
            settle("resolve");
        }

        @Override
        public void resolve() {
            settle("resolve");
        }

        @Override
        public void reject(String msg, String code, Exception ex, JSObject data) {
            this.code = code;
            settle("reject");
        }

        private void settle(String outcome) {
            thread = Thread.currentThread();
            outcomes.add(outcome);
            settled.countDown();
        }
    }

    /** Keeps the tasks it is given without running them; refuses once shut down. */
    static final class HoldingExecutor extends AbstractExecutorService {
        final List<Runnable> tasks = new ArrayList<>();
        private boolean shutdown;

        @Override
        public void execute(Runnable task) {
            if (shutdown) throw new RejectedExecutionException("shut down");
            tasks.add(task);
        }

        @Override public void shutdown() { shutdown = true; }
        @Override public List<Runnable> shutdownNow() { shutdown = true; return tasks; }
        @Override public boolean isShutdown() { return shutdown; }
        @Override public boolean isTerminated() { return shutdown; }
        @Override public boolean awaitTermination(long t, TimeUnit u) { return true; }
    }

    private static JSObject data(String url) {
        JSObject data = new JSObject();
        data.put("url", url);
        return data;
    }

    private static JSObject get(String url) {
        JSObject data = data(url);
        data.put("method", "GET");
        return data;
    }

    @Test
    public void postHandsTheExchangeToTheExecutorAndReturns() {
        HoldingExecutor executor = new HoldingExecutor();
        RecordingCall call = new RecordingCall("post", data("http://127.0.0.1:1/"));

        new RawHttpPlugin(executor).post(call);

        assertEquals(1, executor.tasks.size());
        assertTrue("nothing ran on the calling thread", call.outcomes.isEmpty());
    }

    @Test
    public void requestHandsTheExchangeToTheExecutorAndReturns() {
        HoldingExecutor executor = new HoldingExecutor();
        RecordingCall call = new RecordingCall("request", get("http://127.0.0.1:1/"));

        new RawHttpPlugin(executor).request(call);

        assertEquals(1, executor.tasks.size());
        assertTrue("nothing ran on the calling thread", call.outcomes.isEmpty());
    }

    @Test
    public void getCertificatePinHandsTheLookupToTheExecutorAndReturns() {
        HoldingExecutor executor = new HoldingExecutor();
        RecordingCall call = new RecordingCall("getCertificatePin", data("https://127.0.0.1:1/"));

        new RawHttpPlugin(executor).getCertificatePin(call);

        assertEquals(1, executor.tasks.size());
        assertTrue("nothing ran on the calling thread", call.outcomes.isEmpty());
    }

    @Test
    public void requestWithAnUnknownMethodIsRejectedWithoutTheExecutor() {
        HoldingExecutor executor = new HoldingExecutor();
        JSObject data = data("http://127.0.0.1:1/");
        data.put("method", "PUT");
        RecordingCall call = new RecordingCall("request", data);

        new RawHttpPlugin(executor).request(call);

        assertTrue(executor.tasks.isEmpty());
        assertEquals(Collections.singletonList("reject"), call.outcomes);
    }

    @Test
    public void callsTheExecutorRefusesAreRejectedOnceAsUnsent() {
        HoldingExecutor executor = new HoldingExecutor();
        RawHttpPlugin plugin = new RawHttpPlugin(executor);
        executor.shutdown();

        RecordingCall post = new RecordingCall("post", data("http://127.0.0.1:1/"));
        RecordingCall request = new RecordingCall("request", get("http://127.0.0.1:1/"));
        RecordingCall pin = new RecordingCall("getCertificatePin", data("https://127.0.0.1:1/"));
        plugin.post(post);
        plugin.request(request);
        plugin.getCertificatePin(pin);

        for (RecordingCall call : new RecordingCall[] {post, request, pin}) {
            assertEquals(Collections.singletonList("reject"), call.outcomes);
            assertEquals(RawHttpPlugin.UNSENT, call.code);
        }
        assertTrue(executor.tasks.isEmpty());
    }

    @Test
    public void callsAfterDestroyAreRejectedAsUnsent() {
        RawHttpPlugin plugin = new RawHttpPlugin();
        plugin.handleOnDestroy();

        RecordingCall call = new RecordingCall("post", data("http://127.0.0.1:1/"));
        plugin.post(call);

        assertEquals(Collections.singletonList("reject"), call.outcomes);
        assertEquals(RawHttpPlugin.UNSENT, call.code);
    }

    @Test
    public void theExchangeRunsAndSettlesOnTheExecutorThread() throws Exception {
        CookieHandler original = CookieHandler.getDefault();
        CookieHandler installed = new CookieManager();
        CookieHandler.setDefault(installed);
        ExecutorService executor = Executors.newSingleThreadExecutor(r -> new Thread(r, "rawhttp-test"));
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(new MockResponse().setResponseCode(200).setBody("ok"));
            server.start();
            RecordingCall call = new RecordingCall("post", data(server.url("/rpc").toString()));

            new RawHttpPlugin(executor).post(call);

            assertTrue(call.settled.await(10, TimeUnit.SECONDS));
            assertEquals(Collections.singletonList("resolve"), call.outcomes);
            assertEquals(200, call.resolved.getInteger("status").intValue());
            assertEquals("ok", call.resolved.getString("data"));
            assertEquals("rawhttp-test", call.thread.getName());
            assertNotSame(Thread.currentThread(), call.thread);

            executor.shutdown();
            assertTrue(executor.awaitTermination(10, TimeUnit.SECONDS));
            assertSame("the exchange puts the handler back", installed, CookieHandler.getDefault());
        } finally {
            executor.shutdownNow();
            CookieHandler.setDefault(original);
        }
    }

    @Test
    public void aRequestWaitingOnItsServerDelaysNoOther() throws Exception {
        RawHttpPlugin plugin = new RawHttpPlugin();
        MockWebServer silent = new MockWebServer();
        MockWebServer answering = new MockWebServer();
        silent.enqueue(new MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE));
        silent.start();
        answering.enqueue(new MockResponse().setResponseCode(200).setBody("ok"));
        answering.start();
        RecordingCall first = new RecordingCall("post", data(silent.url("/rpc").toString()));
        RecordingCall second = new RecordingCall("post", data(answering.url("/rpc").toString()));
        try {
            plugin.post(first);
            assertNotNull("the first reached its server", silent.takeRequest(10, TimeUnit.SECONDS));
            plugin.post(second);

            assertTrue(second.settled.await(10, TimeUnit.SECONDS));
            assertEquals(Collections.singletonList("resolve"), second.outcomes);
            assertTrue("the first is still waiting", first.outcomes.isEmpty());
        } finally {
            answering.shutdown();
            silent.shutdown();
            // The first settles once its socket closes, so no exchange is
            // left holding the CookieHandler for the next test.
            assertTrue(first.settled.await(40, TimeUnit.SECONDS));
            plugin.handleOnDestroy();
        }
    }

    @Test
    public void theCookieHandlerComesBackAfterTheLastOfOverlappingExchanges() {
        CookieHandler original = CookieHandler.getDefault();
        CookieHandler installed = new CookieManager();
        CookieHandler.setDefault(installed);
        try {
            CookieHandlerSuspension cookies = new CookieHandlerSuspension();
            cookies.enter();
            cookies.enter();
            assertNull(CookieHandler.getDefault());
            cookies.leave();
            assertNull("still unset while one exchange runs", CookieHandler.getDefault());
            cookies.leave();
            assertSame(installed, CookieHandler.getDefault());
        } finally {
            CookieHandler.setDefault(original);
        }
    }

    @Test
    public void aHandlerInstalledDuringAnExchangeStaysInstalled() {
        CookieHandler original = CookieHandler.getDefault();
        CookieHandler.setDefault(new CookieManager());
        try {
            CookieHandlerSuspension cookies = new CookieHandlerSuspension();
            cookies.enter();
            CookieHandler newest = new CookieManager();
            CookieHandler.setDefault(newest);
            cookies.enter();
            assertNull(CookieHandler.getDefault());
            cookies.leave();
            cookies.leave();
            assertSame(newest, CookieHandler.getDefault());

            cookies.enter();
            CookieHandler later = new CookieManager();
            CookieHandler.setDefault(later);
            cookies.leave();
            assertSame("the last leave restores nothing over it", later, CookieHandler.getDefault());
        } finally {
            CookieHandler.setDefault(original);
        }
    }

    @Test
    public void leaveWithoutEnterFails() {
        try {
            new CookieHandlerSuspension().leave();
            fail("leave without enter must throw");
        } catch (IllegalStateException expected) {
            // an unbalanced leave is reported, not absorbed
        }
    }
}
