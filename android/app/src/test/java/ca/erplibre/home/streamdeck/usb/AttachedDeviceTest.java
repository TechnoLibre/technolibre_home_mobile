package ca.erplibre.home.streamdeck.usb;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

/**
 * The device of a USB_DEVICE_ATTACHED intent is taken only when the extra
 * reads as the expected class; an extra that throws while read, or holds
 * another class, skips the intent instead of stopping the app.
 */
public class AttachedDeviceTest {

    /** Stands for UsbDevice, which JUnit cannot build. */
    private static final class Device {}

    private final List<RuntimeException> failures = new ArrayList<>();

    @Test
    public void a_device_extra_is_returned() {
        Device device = new Device();
        assertSame(device, AttachedDevice.of(() -> device, Device.class, failures::add));
        assertTrue(failures.isEmpty());
    }

    @Test
    public void an_absent_extra_is_null() {
        assertNull(AttachedDevice.of(() -> null, Device.class, failures::add));
        assertTrue(failures.isEmpty());
    }

    @Test
    public void an_extra_of_another_class_is_null() {
        assertNull(AttachedDevice.of(() -> "not a device", Device.class, failures::add));
        assertTrue(failures.isEmpty());
    }

    @Test
    public void an_extra_that_throws_is_skipped_and_reported() {
        RuntimeException thrown = new IllegalStateException("ClassNotFoundException when unmarshalling");
        assertNull(AttachedDevice.of(() -> { throw thrown; }, Device.class, failures::add));
        assertEquals(1, failures.size());
        assertSame(thrown, failures.get(0));
    }
}
