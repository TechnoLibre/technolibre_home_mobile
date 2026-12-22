package ca.erplibre.home.media;

import android.content.Intent;
import android.nfc.NdefMessage;
import android.nfc.NdefRecord;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import android.os.Parcelable;
import android.util.Log;

import ca.erplibre.home.nfc.NfcLaunchGuard;
import ca.erplibre.home.nfc.NfcPlugin;

/**
 * The NDEF_DISCOVERED intent of MediaTagActivity, as NfcLaunchGuard.take
 * reads it: the same extras, in the same order, as NfcPlugin's launch
 * reader, the first message returned as Android parcelled it. The extras
 * come from whoever started the activity, so each read may throw; take
 * catches it.
 */
final class MediaTagIntent implements NfcLaunchGuard.LaunchIntent<NdefMessage> {

    private static final String TAG = "MediaTagIntent";

    private final Intent intent;

    MediaTagIntent(Intent intent) {
        this.intent = intent;
    }

    @Override
    public int flags() {
        return intent.getFlags();
    }

    @Override
    public boolean handled() {
        return intent.getBooleanExtra(NfcLaunchGuard.EXTRA_HANDLED, false);
    }

    @Override
    public void markHandled() {
        NfcPlugin.markLaunchHandled(intent);
    }

    @Override
    @SuppressWarnings("deprecation")
    public boolean hasTag() {
        return intent.getParcelableExtra(NfcAdapter.EXTRA_TAG) instanceof Tag;
    }

    @Override
    @SuppressWarnings("deprecation")
    public NdefMessage firstMessage() {
        Parcelable[] raw = intent.getParcelableArrayExtra(NfcAdapter.EXTRA_NDEF_MESSAGES);
        if (raw == null || raw.length == 0 || !(raw[0] instanceof NdefMessage)) return null;
        return (NdefMessage) raw[0];
    }

    @Override
    public void unreadable(RuntimeException e) {
        Log.w(TAG, "media tag intent extras: " + e);
    }

    /** The first record of m, or null for no message and for a message without records. */
    static NdefRecord firstRecord(NdefMessage m) {
        return m == null ? null : first(m.getRecords());
    }

    /** records[0], or null for no array and for an empty one. */
    static NdefRecord first(NdefRecord[] records) {
        return records == null || records.length == 0 ? null : records[0];
    }
}
