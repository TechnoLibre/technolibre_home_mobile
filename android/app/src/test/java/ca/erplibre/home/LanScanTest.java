package ca.erplibre.home;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/** The submission of the local network probes: a bounded number in flight, whatever the number of hosts. */
public class LanScanTest {

    @Test
    public void submission_waits_for_a_free_slot() throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(1);
        Semaphore slots = new Semaphore(2);
        CountDownLatch open = new CountDownLatch(1);
        AtomicInteger ran = new AtomicInteger();
        Runnable probe = () -> {
            try {
                open.await();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            ran.incrementAndGet();
        };
        assertTrue(LanScan.submit(pool, slots, probe));
        assertTrue(LanScan.submit(pool, slots, probe));
        assertEquals(0, slots.availablePermits());
        Thread third = new Thread(() -> LanScan.submit(pool, slots, probe));
        third.start();
        third.join(300);
        assertTrue("the third probe waits while two are in flight", third.isAlive());
        open.countDown();
        third.join(5000);
        assertFalse(third.isAlive());
        pool.shutdown();
        assertTrue(pool.awaitTermination(5, TimeUnit.SECONDS));
        assertEquals(3, ran.get());
        assertEquals(2, slots.availablePermits());
    }

    @Test
    public void interrupted_submission_stops_and_keeps_the_interrupt() throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(1);
        Semaphore slots = new Semaphore(0);
        Thread.currentThread().interrupt();
        try {
            assertFalse(LanScan.submit(pool, slots, () -> {}));
            assertTrue(Thread.interrupted());
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    public void a_thrown_probe_gives_its_slot_back() throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(1);
        Semaphore slots = new Semaphore(1);
        assertTrue(LanScan.submit(pool, slots, () -> {
            throw new IllegalStateException("probe");
        }));
        pool.shutdown();
        assertTrue(pool.awaitTermination(5, TimeUnit.SECONDS));
        assertEquals(1, slots.availablePermits());
    }

    @Test
    public void both_phases_submit_through_the_slots() throws IOException {
        String scan = new String(Files.readAllBytes(Paths.get("src/main/java/ca/erplibre/home/LanScan.java")),
            StandardCharsets.UTF_8);
        assertEquals(2, count(scan, "new Semaphore(IN_FLIGHT)"));
        assertEquals(2, count(scan, "if (!submit(pool, slots, () -> probe("));
        assertFalse(scan.contains("pool.execute(() -> probe("));
        assertEquals(ScanMath.LAN_THREADS * 2, LanScan.IN_FLIGHT);
    }

    private static int count(String text, String form) {
        int n = 0;
        for (int i = text.indexOf(form); i >= 0; i = text.indexOf(form, i + 1)) n++;
        return n;
    }
}
