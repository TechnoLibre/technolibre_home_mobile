package ca.erplibre.home;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Before;
import org.junit.Test;

/** One scan at a time across the plugins: the lock has one owner, and only that owner releases it. */
public class ScanLockTest {

    @Before
    public void releaseBoth() {
        ScanLock.release("security");
        ScanLock.release("ssh");
    }

    @Test
    public void second_acquire_is_refused() {
        assertTrue(ScanLock.tryAcquire("security"));
        assertFalse(ScanLock.tryAcquire("ssh"));
        assertFalse(ScanLock.tryAcquire("security"));
        assertEquals("security", ScanLock.owner());
    }

    @Test
    public void release_by_another_owner_does_nothing() {
        assertTrue(ScanLock.tryAcquire("security"));
        ScanLock.release("ssh");
        assertEquals("security", ScanLock.owner());
        ScanLock.release("security");
        assertNull(ScanLock.owner());
        assertTrue(ScanLock.tryAcquire("ssh"));
        assertEquals("ssh", ScanLock.owner());
    }
}
