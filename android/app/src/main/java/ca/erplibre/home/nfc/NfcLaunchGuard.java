package ca.erplibre.home.nfc;

import android.content.Intent;

/**
 * Decides whether an NDEF_DISCOVERED intent is a card touched now, from
 * values read off the intent, so it runs under JUnit.
 *
 * <p>Android hands an activity its original intent again in three cases
 * where no card is touched: a task relaunched from Recents carries
 * {@link Intent#FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY}; an activity rebuilt
 * from saved state (configuration change, or process death then return)
 * gets the intent it started with; and Capacitor passes the launch intent
 * to {@code handleOnNewIntent} right after the plugin's {@code load()}
 * already read it. The last two are caught by {@link #EXTRA_HANDLED},
 * which {@code NfcPlugin} and {@code MainActivity} put on an intent whose
 * message has already reached the web layer.
 *
 * <p>{@code MainActivity} and its {@code .NfcCardAlias} are exported, so
 * any app can start either with an NDEF_DISCOVERED intent carrying a
 * message of its choosing. Only the action and the extras are read, never
 * the component, so a card reaches the app the same way through both.
 * The NFC service puts the discovered card's {@link android.nfc.Tag} in
 * {@code NfcAdapter.EXTRA_TAG} of every intent it dispatches, so an intent
 * without one is dropped. This is a cheap filter, not a proof of a card:
 * another app can put a crafted Tag parcel in that extra and pass it. The
 * message of an accepted intent is therefore untrusted; the web layer only
 * displays it as text and stores it only on a tap of the user.
 *
 * <p>The extras are unparcelled by this app from bytes the sender wrote: a
 * Parcelable of a class this app lacks throws BadParcelableException, a
 * hand-built NdefMessage parcel throws IllegalArgumentException or
 * NegativeArraySizeException. {@link #take} reads them inside one catch,
 * so such an intent is skipped instead of stopping the process.
 */
public final class NfcLaunchGuard {

    /** Boolean extra set on an intent whose NDEF message is already delivered. */
    public static final String EXTRA_HANDLED = "ca.erplibre.home.nfc.LAUNCH_HANDLED";

    private NfcLaunchGuard() {}

    /**
     * @param intentFlags {@code Intent.getFlags()} of the NDEF_DISCOVERED intent
     * @param handled the intent's {@link #EXTRA_HANDLED} value
     * @return true when the intent's message comes from a card touched now
     */
    public static boolean isFresh(int intentFlags, boolean handled) {
        return !handled && (intentFlags & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0;
    }

    /**
     * The reads {@link #take} makes on an NDEF_DISCOVERED intent, in its
     * order. Any of them may throw a RuntimeException.
     *
     * @param <T> the wire form of an NDEF message
     */
    public interface LaunchIntent<T> {
        /** {@code Intent.getFlags()}. */
        int flags();

        /** The intent's {@link #EXTRA_HANDLED} value. */
        boolean handled();

        /** Puts {@link #EXTRA_HANDLED} on the intent. */
        void markHandled();

        /** True when {@code NfcAdapter.EXTRA_TAG} holds a Tag. */
        boolean hasTag();

        /** The first message of {@code NfcAdapter.EXTRA_NDEF_MESSAGES} in wire form, or null. */
        T firstMessage();

        /** Receives the exception that made {@link #take} skip the intent. */
        void unreadable(RuntimeException e);
    }

    /**
     * The first message of an intent whose message comes from a card touched
     * now, or null. The intent is marked handled as soon as {@link #isFresh}
     * holds, before its Tag and message are read: a later pass over the same
     * intent skips it without reading them again. Null for a replay, an
     * intent without a Tag or message, and an intent whose reads throw, that
     * exception going to {@link LaunchIntent#unreadable}.
     */
    public static <T> T take(LaunchIntent<T> intent) {
        try {
            if (!isFresh(intent.flags(), intent.handled())) return null;
            intent.markHandled();
            if (!intent.hasTag()) return null;
            return intent.firstMessage();
        } catch (RuntimeException e) {
            intent.unreadable(e);
            return null;
        }
    }
}
