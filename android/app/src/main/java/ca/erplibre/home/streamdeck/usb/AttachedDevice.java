package ca.erplibre.home.streamdeck.usb;

import java.util.function.Consumer;

/**
 * Reads the device of a USB_DEVICE_ATTACHED intent delivered to the
 * activity, from a read passed in, so it runs under JUnit.
 *
 * <p>The activity is exported with a USB_DEVICE_ATTACHED filter, so any
 * app can start it with that action and an {@code EXTRA_DEVICE} of its
 * choosing. The extra is unparcelled by this app from bytes the sender
 * wrote: a Parcelable of a class this app lacks throws
 * BadParcelableException, a malformed parcel another RuntimeException, and
 * a Parcelable of another class this app knows is not a device. {@link #of}
 * makes the read inside one catch and checks the type, so such an intent
 * is skipped instead of stopping the process.
 */
public final class AttachedDevice {

    /** The read of the intent's {@code UsbManager.EXTRA_DEVICE}; it may throw. */
    public interface Extra {
        Object read();
    }

    private AttachedDevice() {}

    /**
     * The extra as a {@code type}, or null when it is absent, of another
     * class, or its read throws, that exception going to {@code unreadable}.
     */
    public static <D> D of(Extra extra, Class<D> type, Consumer<RuntimeException> unreadable) {
        Object value;
        try {
            value = extra.read();
        } catch (RuntimeException e) {
            unreadable.accept(e);
            return null;
        }
        return type.isInstance(value) ? type.cast(value) : null;
    }
}
