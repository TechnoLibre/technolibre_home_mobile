package ca.erplibre.home;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import org.junit.Test;

public class QrScanGateTest {

    @Test
    public void firstNonEmptyValueWins() {
        QrScanGate gate = new QrScanGate();
        assertFalse(gate.isDone());
        assertTrue(gate.offer("erplibre://pair?v=1"));
        assertTrue(gate.isDone());
    }

    @Test
    public void laterValuesAreRefused() {
        QrScanGate gate = new QrScanGate();
        assertTrue(gate.offer("first"));
        assertFalse(gate.offer("first"));
        assertFalse(gate.offer("second"));
    }

    @Test
    public void emptyAndNullNeverWinNorCloseTheGate() {
        QrScanGate gate = new QrScanGate();
        assertFalse(gate.offer(null));
        assertFalse(gate.offer(""));
        assertFalse(gate.isDone());
        assertTrue(gate.offer("text"));
    }

    @Test
    public void closedGateRefusesEveryValue() {
        QrScanGate gate = new QrScanGate();
        gate.close();
        assertTrue(gate.isDone());
        assertFalse(gate.offer("text"));
    }

    @Test
    public void concurrentOffersLetOneThrough() throws Exception {
        QrScanGate gate = new QrScanGate();
        int threads = 8;
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        CountDownLatch start = new CountDownLatch(1);
        AtomicInteger winners = new AtomicInteger();
        for (int i = 0; i < threads; i++) {
            final String value = "value-" + i;
            pool.execute(() -> {
                try {
                    start.await();
                } catch (InterruptedException e) {
                    return;
                }
                if (gate.offer(value)) winners.incrementAndGet();
            });
        }
        start.countDown();
        pool.shutdown();
        assertTrue(pool.awaitTermination(5, TimeUnit.SECONDS));
        assertEquals(1, winners.get());
    }
}
