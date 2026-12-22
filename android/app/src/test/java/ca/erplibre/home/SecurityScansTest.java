package ca.erplibre.home;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import com.getcapacitor.JSObject;

import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/**
 * The scan state machine: the first terminal status wins over a work that
 * returns later, and the lock stays held until the work has returned.
 * Each work blocks on a latch the test opens. The state files go to a
 * temporary folder; resetForTest stands for a new process.
 */
public class SecurityScansTest {

    @Rule
    public TemporaryFolder folder = new TemporaryFolder();

    private final CountDownLatch gate = new CountDownLatch(1);
    private File dir;

    @Before
    public void reset() throws IOException {
        SecurityScans.resetForTest();
        ScanLock.release("ssh");
        dir = folder.newFolder("scans");
        SecurityScans.init(dir);
    }

    /** A new process: memory and lock cleared, the same state folder. */
    private void restart() {
        SecurityScans.resetForTest();
        SecurityScans.init(dir);
    }

    /** The network a local network scan is begun on, as the user confirmed it. */
    private static ScanMath.Target lan() {
        return new ScanMath.Target("192.0.2.0/24", "192.0.2.1", "101");
    }

    private String file(String kind) throws IOException {
        return new String(Files.readAllBytes(new File(dir, "security_scan_" + kind + ".json").toPath()),
            StandardCharsets.UTF_8);
    }

    @After
    public void release() {
        gate.countDown();
        SecurityScans.setListener(null);
        SecurityScans.resetForTest();
        ScanLock.release("ssh");
    }

    /** A work that waits for the gate, then returns {@code {ports: 3}}. */
    private SecurityScans.ThrowingWork waiting() {
        return run -> {
            gate.await(5, TimeUnit.SECONDS);
            JSObject result = new JSObject();
            result.put("ports", 3);
            return result;
        };
    }

    private static void await(Future<?> future) throws Exception {
        future.get(5, TimeUnit.SECONDS);
    }

    @Test
    public void done_reads_done_with_its_result() throws Exception {
        assertTrue(SecurityScans.begin("phone", 10, null));
        Future<?> future = SecurityScans.runAsync(waiting());
        gate.countDown();
        await(future);
        JSObject state = SecurityScans.state("phone");
        assertEquals("done", state.getString("status"));
        assertTrue(state.isNull("failure"));
        assertFalse(state.isNull("endedAt"));
        assertEquals(3, state.getJSONObject("phone").getInt("ports"));
        assertTrue(state.isNull("lan"));
        assertNull(SecurityScans.runningKind());
        assertNull(ScanLock.owner());
    }

    @Test
    public void cancel_then_done_stays_cancelled() throws Exception {
        assertTrue(SecurityScans.begin("phone", 10, null));
        Future<?> future = SecurityScans.runAsync(waiting());
        SecurityScans.cancel();
        JSObject stopping = SecurityScans.state("phone");
        assertEquals("cancelled", stopping.getString("status"));
        assertTrue(stopping.isNull("endedAt"));
        gate.countDown();
        await(future);
        JSObject state = SecurityScans.state("phone");
        assertEquals("cancelled", state.getString("status"));
        assertFalse(state.isNull("endedAt"));
        assertEquals(3, state.getJSONObject("phone").getInt("ports"));
    }

    @Test
    public void interrupt_then_done_stays_interrupted() throws Exception {
        assertTrue(SecurityScans.begin("phone", 10, null));
        Future<?> future = SecurityScans.runAsync(waiting());
        SecurityScans.interrupt("network_changed");
        gate.countDown();
        await(future);
        JSObject state = SecurityScans.state("phone");
        assertEquals("interrupted", state.getString("status"));
        assertEquals("network_changed", state.getString("failure"));
        assertFalse(state.isNull("endedAt"));
        assertEquals(3, state.getJSONObject("phone").getInt("ports"));
    }

    @Test
    public void begin_refused_while_locked() throws Exception {
        assertTrue(ScanLock.tryAcquire("ssh"));
        assertFalse(SecurityScans.begin("phone", 10, null));
        assertNull(SecurityScans.state("phone"));
        ScanLock.release("ssh");
        assertTrue(SecurityScans.begin("phone", 10, null));
        assertFalse(SecurityScans.begin("phone", 10, null));
        assertFalse(SecurityScans.begin("lan_risky", 10, lan()));
        assertEquals("phone", SecurityScans.runningKind());
    }

    @Test
    public void lock_held_until_work_returns() throws Exception {
        assertTrue(SecurityScans.begin("phone", 10, null));
        Future<?> future = SecurityScans.runAsync(waiting());
        SecurityScans.cancel();
        assertEquals("security", ScanLock.owner());
        assertFalse(SecurityScans.begin("phone", 10, null));
        assertEquals("phone", SecurityScans.runningKind());
        gate.countDown();
        await(future);
        assertNull(ScanLock.owner());
        assertNull(SecurityScans.runningKind());
        assertTrue(SecurityScans.begin("phone", 10, null));
    }

    @Test
    public void failed_work_reads_failed() throws Exception {
        assertTrue(SecurityScans.begin("phone", 10, null));
        Future<?> failing = SecurityScans.runAsync(run -> {
            throw new IllegalStateException("x");
        });
        await(failing);
        JSObject state = SecurityScans.state("phone");
        assertEquals("failed", state.getString("status"));
        assertEquals("failed", state.getString("failure"));
        assertFalse(state.isNull("endedAt"));
        assertNull(ScanLock.owner());

        assertTrue(SecurityScans.begin("phone", 10, null));
        Future<?> afterCancel = SecurityScans.runAsync(run -> {
            gate.await(5, TimeUnit.SECONDS);
            throw new SecurityScans.ScanFailure("bind_failed");
        });
        SecurityScans.cancel();
        gate.countDown();
        await(afterCancel);
        state = SecurityScans.state("phone");
        assertEquals("cancelled", state.getString("status"));
        assertTrue(state.isNull("failure"));
        assertNull(ScanLock.owner());
    }

    @Test
    public void scan_failure_keeps_its_code_and_the_partial_result() throws Exception {
        assertTrue(SecurityScans.begin("phone", 10, null));
        Future<?> future = SecurityScans.runAsync(run -> {
            JSObject partial = new JSObject();
            partial.put("ports", 1);
            run.partial(partial);
            throw new SecurityScans.ScanFailure("bind_failed");
        });
        await(future);
        JSObject state = SecurityScans.state("phone");
        assertEquals("failed", state.getString("status"));
        assertEquals("bind_failed", state.getString("failure"));
        assertEquals(1, state.getJSONObject("phone").getInt("ports"));
    }

    @Test
    public void phase_resets_the_count_and_advance_moves_it() throws Exception {
        assertTrue(SecurityScans.begin("phone", 10, null));
        CountDownLatch counted = new CountDownLatch(1);
        Future<?> future = SecurityScans.runAsync(run -> {
            run.advance(4);
            run.phase("ports", 50);
            run.advance(2);
            counted.countDown();
            gate.await(5, TimeUnit.SECONDS);
            return new JSObject();
        });
        assertTrue(counted.await(5, TimeUnit.SECONDS));
        JSObject state = SecurityScans.state("phone");
        assertEquals("ports", state.getString("phase"));
        assertEquals(2, state.getInt("done"));
        assertEquals(50, state.getInt("total"));
        gate.countDown();
        await(future);
    }

    @Test
    public void listener_hears_each_status_change() throws Exception {
        List<String> statuses = new ArrayList<>();
        SecurityScans.setListener(s -> statuses.add(s.optString("status") + "/" + !s.isNull("endedAt")));
        assertTrue(SecurityScans.begin("phone", 10, null));
        Future<?> future = SecurityScans.runAsync(waiting());
        SecurityScans.cancel();
        gate.countDown();
        await(future);
        assertEquals("running/false", statuses.get(0));
        assertTrue(statuses.contains("cancelled/false"));
        assertEquals("cancelled/true", statuses.get(statuses.size() - 1));
    }

    @Test
    public void state_is_null_before_any_scan_and_kept_per_kind() throws Exception {
        assertNull(SecurityScans.state("phone"));
        assertNull(SecurityScans.state("lan_all"));
        assertTrue(SecurityScans.begin("phone", 10, null));
        await(SecurityScans.runAsync(run -> new JSObject()));
        assertNotNull(SecurityScans.state("phone"));
        assertNull(SecurityScans.state("lan_all"));
        JSONObject phone = SecurityScans.state("phone");
        assertEquals("phone", phone.getString("kind"));
        assertTrue(phone.isNull("cidr"));
        assertTrue(phone.isNull("phase"));
    }

    // ── Persistence, per kind ────────────────────────────────────────────────

    @Test
    public void state_is_kept_per_kind() throws Exception {
        assertTrue(SecurityScans.begin("phone", 10, null));
        await(SecurityScans.runAsync(run -> {
            JSObject r = new JSObject();
            r.put("ports", 2);
            return r;
        }));
        assertTrue(SecurityScans.begin("lan_risky", 10, lan()));
        await(SecurityScans.runAsync(run -> {
            JSObject r = new JSObject();
            r.put("cidr", "192.0.2.0/24");
            return r;
        }));
        assertEquals(2, SecurityScans.state("phone").getJSONObject("phone").getInt("ports"));
        assertEquals("192.0.2.0/24", SecurityScans.state("lan_risky").getJSONObject("lan").getString("cidr"));
        assertTrue(SecurityScans.state("lan_risky").isNull("phone"));

        restart();
        JSObject phone = SecurityScans.state("phone");
        JSObject lan = SecurityScans.state("lan_risky");
        assertEquals("done", phone.getString("status"));
        assertEquals(2, phone.getJSONObject("phone").getInt("ports"));
        assertEquals("done", lan.getString("status"));
        assertEquals("192.0.2.0/24", lan.getString("cidr"));
        assertEquals("192.0.2.0/24", lan.getJSONObject("lan").getString("cidr"));
        assertNull(SecurityScans.state("lan_all"));
    }

    @Test
    public void the_confirmed_target_stays_in_memory_for_the_work() {
        assertTrue(SecurityScans.begin("lan_risky", 10, lan()));
        ScanMath.Target kept = SecurityScans.target("lan_risky");
        assertEquals("192.0.2.0/24", kept.cidr);
        assertEquals("192.0.2.1", kept.gateway);
        assertEquals("101", kept.network);
        assertNull(SecurityScans.target("lan_all"));
        // A state read back from its file has no confirmed network: its work never runs again
        restart();
        assertNull(SecurityScans.target("lan_risky"));
    }

    @Test
    public void running_is_written_at_begin() throws Exception {
        assertTrue(SecurityScans.begin("lan_risky", 10, lan()));
        JSObject written = new JSObject(file("lan_risky"));
        assertEquals("running", written.getString("status"));
        assertEquals("192.0.2.0/24", written.getString("cidr"));
        assertTrue(written.isNull("endedAt"));
        Future<?> future = SecurityScans.runAsync(waiting());
        gate.countDown();
        await(future);
        assertEquals("done", new JSObject(file("lan_risky")).getString("status"));
    }

    @Test
    public void orphan_running_reads_process_killed() throws Exception {
        assertTrue(SecurityScans.begin("phone", 10, null));
        assertEquals("running", new JSObject(file("phone")).getString("status"));
        long written = new File(dir, "security_scan_phone.json").lastModified();

        restart();
        assertNull(ScanLock.owner());
        assertNull(SecurityScans.runningKind());
        JSObject state = SecurityScans.state("phone");
        assertEquals("interrupted", state.getString("status"));
        assertEquals("process_killed", state.getString("failure"));
        assertFalse(state.isNull("endedAt"));
        assertEquals(written, state.getLong("endedAt"));
        JSObject rewritten = new JSObject(file("phone"));
        assertEquals("interrupted", rewritten.getString("status"));
        assertEquals("process_killed", rewritten.getString("failure"));
        assertTrue(SecurityScans.begin("phone", 10, null));
    }

    @Test
    public void running_of_this_process_is_not_an_orphan() throws Exception {
        assertTrue(SecurityScans.begin("lan_all", 10, lan()));
        Future<?> future = SecurityScans.runAsync(waiting());
        assertEquals("running", SecurityScans.state("lan_all").getString("status"));
        gate.countDown();
        await(future);
    }

    @Test
    public void phase_resets_progress() throws Exception {
        assertTrue(SecurityScans.begin("lan_all", 50, lan()));
        CountDownLatch counted = new CountDownLatch(1);
        Future<?> future = SecurityScans.runAsync(run -> {
            run.phase("discovery", 50);
            run.advance(50);
            run.phase("ports", 100);
            counted.countDown();
            gate.await(5, TimeUnit.SECONDS);
            return new JSObject();
        });
        assertTrue(counted.await(5, TimeUnit.SECONDS));
        JSObject state = SecurityScans.state("lan_all");
        assertEquals("ports", state.getString("phase"));
        assertEquals(0, state.getInt("done"));
        assertEquals(100, state.getInt("total"));
        gate.countDown();
        await(future);
    }

    @Test
    public void work_starts_once_and_runs_its_after_step_last() throws Exception {
        assertTrue(SecurityScans.begin("phone", 10, null));
        assertTrue(SecurityScans.awaitingWork("phone"));
        assertFalse(SecurityScans.awaitingWork("lan_risky"));
        CountDownLatch after = new CountDownLatch(1);
        List<String> seen = new ArrayList<>();
        Future<?> future = SecurityScans.runAsync(waiting(), () -> {
            seen.add(String.valueOf(ScanLock.owner()));
            after.countDown();
        });
        assertFalse(SecurityScans.awaitingWork("phone"));
        gate.countDown();
        await(future);
        assertTrue(after.await(5, TimeUnit.SECONDS));
        assertEquals(java.util.Collections.singletonList("null"), seen);
    }
}
