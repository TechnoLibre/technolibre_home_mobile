package ca.erplibre.home.nfc;

import android.Manifest;
import android.app.Activity;
import android.app.ActivityManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.nfc.FormatException;
import android.nfc.NdefMessage;
import android.nfc.NdefRecord;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import android.nfc.TagLostException;
import android.nfc.tech.Ndef;
import android.nfc.tech.NdefFormatable;
import android.nfc.tech.NfcA;
import android.os.Parcelable;
import android.provider.ContactsContract;
import android.provider.Settings;
import android.util.Base64;
import android.util.Log;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicReference;

/**
 * NFC bridge: reader-mode sessions, one armed action per tag, the system
 * contact pickers, the NDEF message that launched the app, the vCard
 * shared to it and the state of the alias that receives text, vCard and
 * {@code geo:} cards.
 *
 * <p>Records cross the bridge as WireRecord objects ({@code tnf}, and
 * {@code type}, {@code id}, {@code payload} in base64); encoding and
 * validation live in TypeScript.
 *
 * <p>While a session is active, reader mode routes every tag to
 * {@link #onTag}, on an NFC binder thread. With nothing armed the tag is
 * read and emitted as {@code tag}, or as {@code readError} when the read
 * fails. With an action armed (write, erase,
 * lock) the action is taken off the armed slot atomically, performed on
 * that one tag, and reported as {@code written} or {@code writeError};
 * the next tag is read again. A write or an erase also emits
 * {@code writeProgress} as it goes through its phases.
 *
 * <p>Reader mode belongs to the resumed activity: handleOnPause turns it
 * off and handleOnResume turns it back on when a session is active.
 */
@CapacitorPlugin(
    name = "NfcPlugin",
    permissions = {
        @Permission(alias = NfcPlugin.CONTACTS, strings = { Manifest.permission.READ_CONTACTS }),
    }
)
public class NfcPlugin extends Plugin {

    private static final String TAG = "NfcPlugin";

    /** Permission alias of READ_CONTACTS, for checkPermissions and requestPermissions. */
    static final String CONTACTS = "contacts";

    /**
     * Action a vCard ACTION_SEND intent is renamed to by
     * {@link #claimSharedContact}; only this plugin handles it.
     */
    public static final String ACTION_SHARED_CONTACT = "ca.erplibre.home.nfc.SHARED_CONTACT";
    /** Longest wait for a shared vCard's open and read; a local stream takes far less. */
    static final long SHARE_READ_TIMEOUT_MS = 5000;

    private static final int READER_FLAGS = NfcAdapter.FLAG_READER_NFC_A
        | NfcAdapter.FLAG_READER_NFC_B
        | NfcAdapter.FLAG_READER_NFC_F
        | NfcAdapter.FLAG_READER_NFC_V;

    /** NTAG21x GET_VERSION command, answered with 8 bytes. */
    private static final byte[] GET_VERSION = {(byte) 0x60};

    private static final String ACTION_WRITE = "write";
    private static final String ACTION_ERASE = "erase";
    private static final String ACTION_LOCK = "lock";

    private static final String PHASE_DETECTED = "detected";
    private static final String PHASE_WRITING = "writing";
    private static final String PHASE_VERIFYING = "verifying";

    /** One pending action: the message for write, the UID for lock. */
    private static final class Armed {
        final String action;
        final NdefMessage message;
        final String expectedUid;

        Armed(String action, NdefMessage message, String expectedUid) {
            this.action = action;
            this.message = message;
            this.expectedUid = expectedUid;
        }
    }

    /** A failed action, carrying its NfcFailure reason. */
    private static final class Failure extends Exception {
        final String reason;

        Failure(String reason) {
            super(reason);
            this.reason = reason;
        }
    }

    private final AtomicReference<Armed> armed = new AtomicReference<>();
    /** Reads the picked contact's vCard off the main thread, one at a time. */
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    /**
     * Takes shared vCards one at a time, so their events keep the order of
     * the shares; each waits at most {@link #SHARE_READ_TIMEOUT_MS} for
     * its read on {@link #shareReads}.
     */
    private final ExecutorService shares = Executors.newSingleThreadExecutor();
    /**
     * Opens and reads shared streams, a thread each: a stream its sender
     * never closes holds one thread and never the next share's read. At
     * most NfcVCardShare.MAX_SHARE_READERS threads; past them, a share is
     * {@code unreadable}.
     */
    private final ExecutorService shareReads = NfcVCardShare.shareReaders(NfcVCardShare.MAX_SHARE_READERS);
    private volatile boolean sessionActive = false;
    /** Records of the launching NDEF message, kept until getLaunchTag. */
    private JSArray pendingLaunch;
    /** The tool is off but the alias stays enabled: a task has it for root. */
    private volatile boolean aliasDisableWaiting = false;

    @Override
    public void load() {
        Activity activity = getActivity();
        if (activity == null) return;
        takeLaunchIntent(activity.getIntent());
        takeSharedContact(activity.getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        takeLaunchIntent(intent);
        takeSharedContact(intent);
    }

    @Override
    protected void handleOnDestroy() {
        worker.shutdownNow();
        shares.shutdownNow();
        shareReads.shutdownNow();
        Activity activity = getActivity();
        if (aliasDisableWaiting && activity != null && activity.isFinishing()) {
            try {
                applyCardAlias(getContext(), false, false);
            } catch (IllegalArgumentException | SecurityException e) {
                Log.w(TAG, "card alias at destroy: " + e.getMessage());
            }
        }
        super.handleOnDestroy();
    }

    @Override
    protected void handleOnPause() {
        disableReader();
        super.handleOnPause();
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (sessionActive) enableReader();
    }

    // ------------------------------------------------------------------
    // Methods

    @PluginMethod
    public void getStatus(PluginCall call) {
        NfcAdapter adapter = adapter();
        JSObject ret = new JSObject();
        ret.put("supported", adapter != null);
        ret.put("enabled", adapter != null && adapter.isEnabled());
        call.resolve(ret);
    }

    /**
     * Opens the system NFC settings, or the wireless settings on a device
     * without that screen; rejects {@code no_settings} when neither exists.
     * An exception out of a plugin method would end the app.
     */
    @PluginMethod
    public void openSettings(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("no_activity");
            return;
        }
        for (String action : new String[] {Settings.ACTION_NFC_SETTINGS, Settings.ACTION_WIRELESS_SETTINGS}) {
            try {
                activity.startActivity(new Intent(action));
                call.resolve();
                return;
            } catch (ActivityNotFoundException e) {
                Log.w(TAG, "openSettings: no activity for " + action);
            }
        }
        call.reject("no_settings");
    }

    /**
     * Opens a {@code geo:} URI in the map app the system picks, with no
     * chooser; rejects {@code bad_uri} for anything {@link NfcGeo#isGeoUri}
     * refuses and {@code no_map_app} when no app handles it or the app the
     * system picks refuses to be started (not exported, or guarded by a
     * permission): an exception left uncaught here would kill the process
     * through the Capacitor bridge. The intent is started directly: no
     * {@code resolveActivity} query, so the manifest needs no
     * {@code <queries>} entry.
     */
    @PluginMethod
    public void openGeo(PluginCall call) {
        String uri = call.getString("uri");
        if (!NfcGeo.isGeoUri(uri)) {
            call.reject("bad_uri");
            return;
        }
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("no_activity");
            return;
        }
        Intent view = new Intent(Intent.ACTION_VIEW, Uri.parse(uri));
        view.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            activity.startActivity(view);
            call.resolve();
        } catch (ActivityNotFoundException | SecurityException e) {
            call.reject("no_map_app");
        }
    }

    /**
     * Opens the Contacts app's editor for a new contact, prefilled from
     * {@code fields}, the vCard view's fields by key (string values only;
     * {@link NfcContactInsert} says which extra each one fills). Nothing is
     * saved until the user saves it there, so no permission is needed.
     * Rejects {@code missing:fields}, {@code no_activity}, or
     * {@code no_contacts_app} when no app takes the intent or the one the
     * system picks refuses to be started. Started directly, as openGeo is:
     * no {@code resolveActivity} query, so no {@code <queries>} entry.
     */
    @PluginMethod
    public void addToContacts(PluginCall call) {
        JSObject fields = call.getObject("fields");
        if (fields == null) {
            call.reject("missing:fields");
            return;
        }
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("no_activity");
            return;
        }
        Map<String, String> values = new HashMap<>();
        Iterator<String> keys = fields.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            Object value = fields.opt(key);
            if (value instanceof String) values.put(key, (String) value);
        }
        NfcContactInsert.Extras extras = NfcContactInsert.extras(values);
        Intent insert = new Intent(Intent.ACTION_INSERT, ContactsContract.Contacts.CONTENT_URI);
        for (Map.Entry<String, String> e : extras.text.entrySet()) insert.putExtra(e.getKey(), e.getValue());
        for (Map.Entry<String, Integer> e : extras.types.entrySet()) insert.putExtra(e.getKey(), e.getValue().intValue());
        try {
            activity.startActivity(insert);
            call.resolve();
        } catch (ActivityNotFoundException | SecurityException e) {
            call.reject("no_contacts_app");
        }
    }

    /**
     * Enables the {@code .NfcCardAlias} activity-alias when {@code enabled}
     * is true and disables it otherwise (see {@link NfcCardAlias}); the
     * web layer passes the NFC tool setting, at startup and on each
     * change. Writes the state only when it differs, with
     * {@code DONT_KILL_APP}. A disable waits while a task of the app has
     * the alias for root, since it would close that task: it is applied
     * when the activity finishes, or by the next call from a task started
     * otherwise. Rejects {@code missing:enabled}, or {@code no_alias} when
     * the package manager does not know the alias.
     */
    @PluginMethod
    public void setCardAlias(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        if (enabled == null) {
            call.reject("missing:enabled");
            return;
        }
        try {
            applyCardAlias(getContext(), enabled, true);
            call.resolve();
        } catch (IllegalArgumentException | SecurityException e) {
            Log.w(TAG, "setCardAlias: " + e.getMessage());
            call.reject("no_alias");
        }
    }

    /**
     * Brings the alias to the state of {@code enabled}. With
     * {@code waitForTask}, a disable that {@link NfcCardAlias#mustWait}
     * holds back is recorded in {@link #aliasDisableWaiting} instead; the
     * finishing activity passes false, its task ending anyway. Throws what
     * the package manager throws for an unknown component.
     */
    private void applyCardAlias(Context context, boolean enabled, boolean waitForTask) {
        PackageManager pm = context.getPackageManager();
        ComponentName alias = new ComponentName(context, NfcCardAlias.CLASS_NAME);
        aliasDisableWaiting = false;
        if (!NfcCardAlias.needsChange(pm.getComponentEnabledSetting(alias), enabled)) return;
        if (waitForTask && NfcCardAlias.mustWait(enabled, taskRootClasses(context))) {
            aliasDisableWaiting = true;
            return;
        }
        pm.setComponentEnabledSetting(alias, NfcCardAlias.stateFor(enabled),
            PackageManager.DONT_KILL_APP);
    }

    /**
     * Class names of the components the app's tasks were started through,
     * from each task's base intent; a task that ends while being read is
     * skipped.
     */
    private static List<String> taskRootClasses(Context context) {
        List<String> roots = new ArrayList<>();
        ActivityManager am = (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
        if (am == null) return roots;
        for (ActivityManager.AppTask task : am.getAppTasks()) {
            try {
                Intent base = task.getTaskInfo().baseIntent;
                ComponentName root = base == null ? null : base.getComponent();
                if (root != null) roots.add(root.getClassName());
            } catch (IllegalArgumentException e) {
                // The task ended between getAppTasks and getTaskInfo.
            }
        }
        return roots;
    }

    @PluginMethod
    public void startSession(PluginCall call) {
        if (adapter() == null) {
            call.reject("nfc_unsupported");
            return;
        }
        sessionActive = true;
        enableReader();
        call.resolve();
    }

    @PluginMethod
    public void stopSession(PluginCall call) {
        sessionActive = false;
        armed.set(null);
        disableReader();
        call.resolve();
    }

    @PluginMethod
    public void armWrite(PluginCall call) {
        JSArray records = call.getArray("records");
        if (records == null || records.length() == 0) {
            call.reject("missing:records");
            return;
        }
        NdefMessage message;
        try {
            message = toMessage(records);
        } catch (JSONException | IllegalArgumentException e) {
            call.reject("bad_record: " + e.getMessage());
            return;
        }
        armed.set(new Armed(ACTION_WRITE, message, null));
        call.resolve();
    }

    @PluginMethod
    public void armErase(PluginCall call) {
        armed.set(new Armed(ACTION_ERASE, emptyMessage(), null));
        call.resolve();
    }

    @PluginMethod
    public void armLock(PluginCall call) {
        String expectedUid = call.getString("expectedUid");
        if (expectedUid == null || expectedUid.isEmpty()) {
            call.reject("missing:expectedUid");
            return;
        }
        armed.set(new Armed(ACTION_LOCK, null, expectedUid));
        call.resolve();
    }

    @PluginMethod
    public void disarm(PluginCall call) {
        armed.set(null);
        call.resolve();
    }

    /**
     * Opens the system picker of a contact's phone number. The picker
     * grants read access to the chosen data row only, so this works
     * without READ_CONTACTS; the contact's other rows (email, address,
     * organisation) and its vCard export stay unreadable then. Rejects
     * {@code no_picker} on a device or profile without one; the call saved
     * for the result is released then.
     */
    @PluginMethod
    public void pickContact(PluginCall call) {
        Intent pick = new Intent(Intent.ACTION_PICK, ContactsContract.CommonDataKinds.Phone.CONTENT_URI);
        try {
            startActivityForResult(call, pick, "contactPicked");
        } catch (ActivityNotFoundException e) {
            getBridge().releaseCall(call);
            call.reject("no_picker");
        }
    }

    /**
     * Resolves {@code { cancelled, name?, number?, mobile? }} from the
     * granted row: the contact's display name, the number, and whether its
     * type is a mobile one. Runs on the main thread, so any provider
     * failure, runtime ones included, rejects
     * {@code contact_unreadable: <reason>} instead of ending the app.
     */
    @ActivityCallback
    private void contactPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        Uri phoneUri = data == null ? null : data.getData();
        if (result.getResultCode() != Activity.RESULT_OK || phoneUri == null) {
            JSObject ret = new JSObject();
            ret.put("cancelled", true);
            call.resolve(ret);
            return;
        }
        String[] projection = {
            ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
            ContactsContract.CommonDataKinds.Phone.NUMBER,
            ContactsContract.CommonDataKinds.Phone.TYPE,
        };
        try (Cursor c = getContext().getContentResolver()
                .query(phoneUri, projection, null, null, null)) {
            if (c == null || !c.moveToFirst()) {
                call.reject("contact_not_found");
                return;
            }
            int type = c.isNull(2) ? 0 : c.getInt(2);
            JSObject ret = new JSObject();
            ret.put("cancelled", false);
            ret.put("name", c.getString(0));
            ret.put("number", c.getString(1));
            ret.put("mobile", type == ContactsContract.CommonDataKinds.Phone.TYPE_MOBILE
                || type == ContactsContract.CommonDataKinds.Phone.TYPE_WORK_MOBILE);
            call.resolve(ret);
        } catch (RuntimeException e) {
            call.reject("contact_unreadable: " + e.getMessage());
        }
    }

    /**
     * Opens the system picker of a whole contact; needs READ_CONTACTS
     * (alias {@code contacts}), rejects {@code no_permission} without it.
     * Rejects {@code no_picker} like {@link #pickContact}.
     */
    @PluginMethod
    public void pickFullContact(PluginCall call) {
        if (getPermissionState(CONTACTS) != PermissionState.GRANTED) {
            call.reject("no_permission");
            return;
        }
        Intent pick = new Intent(Intent.ACTION_PICK, ContactsContract.Contacts.CONTENT_URI);
        try {
            startActivityForResult(call, pick, "fullContactPicked");
        } catch (ActivityNotFoundException e) {
            getBridge().releaseCall(call);
            call.reject("no_picker");
        }
    }

    /**
     * Resolves {@code { cancelled, vcard?, truncated? }}: the picked
     * contact's vCard export ({@code Contacts.CONTENT_VCARD_URI} with its
     * lookup key), read on the worker thread up to
     * {@link NfcVCardShare#MAX_BYTES}; {@code truncated} says bytes were
     * left. Rejects {@code contact_not_found} without a lookup key and
     * {@code contact_unreadable: <reason>} on any provider failure, a
     * permission withdrawn meanwhile included.
     */
    @ActivityCallback
    private void fullContactPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        Uri contactUri = data == null ? null : data.getData();
        if (result.getResultCode() != Activity.RESULT_OK || contactUri == null) {
            JSObject ret = new JSObject();
            ret.put("cancelled", true);
            call.resolve(ret);
            return;
        }
        ContentResolver resolver = getContext().getContentResolver();
        worker.execute(() -> {
            try {
                String lookup = null;
                String[] projection = {ContactsContract.Contacts.LOOKUP_KEY};
                try (Cursor c = resolver.query(contactUri, projection, null, null, null)) {
                    if (c != null && c.moveToFirst()) lookup = c.getString(0);
                }
                if (lookup == null || lookup.isEmpty()) {
                    call.reject("contact_not_found");
                    return;
                }
                Uri vcard = Uri.withAppendedPath(ContactsContract.Contacts.CONTENT_VCARD_URI, lookup);
                NfcVCardShare.Read read;
                try (InputStream in = resolver.openInputStream(vcard)) {
                    if (in == null) {
                        call.reject("contact_unreadable: no stream");
                        return;
                    }
                    read = NfcVCardShare.readCapped(in, NfcVCardShare.MAX_BYTES);
                }
                JSObject ret = new JSObject();
                ret.put("cancelled", false);
                ret.put("vcard", read.text);
                ret.put("truncated", read.truncated);
                call.resolve(ret);
            } catch (IOException | RuntimeException e) {
                call.reject("contact_unreadable: " + e.getMessage());
            }
        });
    }

    /**
     * Opens this app's page of the system settings, where a permission
     * refused for good is granted again; rejects {@code no_settings}
     * without that screen.
     */
    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("no_activity");
            return;
        }
        Intent details = new Intent(
            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.fromParts("package", activity.getPackageName(), null));
        try {
            activity.startActivity(details);
            call.resolve();
        } catch (ActivityNotFoundException | SecurityException e) {
            call.reject("no_settings");
        }
    }

    /** Resolves {@code { records }} of the launching message, or null, and clears it. */
    @PluginMethod
    public void getLaunchTag(PluginCall call) {
        JSObject ret = new JSObject();
        synchronized (this) {
            ret.put("records", pendingLaunch == null ? JSObject.NULL : pendingLaunch);
            pendingLaunch = null;
        }
        call.resolve(ret);
    }

    // ------------------------------------------------------------------
    // Reader mode

    private NfcAdapter adapter() {
        return NfcAdapter.getDefaultAdapter(getContext());
    }

    /** Reader mode needs the resumed activity; a call while paused waits for handleOnResume. */
    private void enableReader() {
        Activity activity = getActivity();
        NfcAdapter adapter = adapter();
        if (activity == null || adapter == null) return;
        activity.runOnUiThread(() -> {
            try {
                adapter.enableReaderMode(activity, this::onTag, READER_FLAGS, null);
            } catch (IllegalStateException e) {
                Log.w(TAG, "enableReaderMode: " + e.getMessage());
            }
        });
    }

    private void disableReader() {
        Activity activity = getActivity();
        NfcAdapter adapter = adapter();
        if (activity == null || adapter == null) return;
        activity.runOnUiThread(() -> {
            try {
                adapter.disableReaderMode(activity);
            } catch (IllegalStateException e) {
                Log.w(TAG, "disableReaderMode: " + e.getMessage());
            }
        });
    }

    /** Reader-mode callback, on an NFC binder thread. */
    private void onTag(Tag tag) {
        Armed action = armed.getAndSet(null);
        if (action == null) {
            readAndEmit(tag);
            return;
        }
        String uid = uidOf(tag);
        try {
            JSObject ev = new JSObject();
            switch (action.action) {
                case ACTION_WRITE:
                    ev.put("verified", write(tag, uid, action.action, action.message, true));
                    break;
                case ACTION_ERASE:
                    ev.put("verified", write(tag, uid, action.action, action.message, false));
                    break;
                case ACTION_LOCK:
                    lock(tag, uid, action.expectedUid);
                    break;
                default:
                    return;
            }
            ev.put("action", action.action);
            ev.put("uid", uid);
            notifyListeners("written", ev);
        } catch (Failure f) {
            emitError(action.action, f.reason, uid);
        } catch (TagLostException e) {
            emitError(action.action, "lost", uid);
        } catch (IOException | FormatException | RuntimeException e) {
            Log.w(TAG, action.action + ": " + e);
            emitError(action.action, "io", uid);
        }
    }

    /** Emits {@code writeProgress}; maxSize is 0 when the card is not Ndef yet. */
    private void emitProgress(String action, String phase, String uid, String chip, int maxSize) {
        JSObject ev = new JSObject();
        ev.put("action", action);
        ev.put("phase", phase);
        ev.put("uid", uid == null ? JSObject.NULL : uid);
        ev.put("chip", chip);
        ev.put("maxSize", maxSize);
        notifyListeners("writeProgress", ev);
    }

    private void emitError(String action, String reason, String uid) {
        JSObject ev = new JSObject();
        ev.put("action", action);
        ev.put("reason", reason);
        ev.put("uid", uid == null ? JSObject.NULL : uid);
        notifyListeners("writeError", ev);
    }

    // ------------------------------------------------------------------
    // Actions

    /**
     * Writes {@code message} through Ndef, or formats an NdefFormatable
     * card with it; a card with neither is not_ndef. {@code checkSize}
     * refuses a message longer than getMaxSize(), which already excludes
     * the TLV header. Through Ndef the card is re-read and compared byte
     * for byte. A card formatted here cannot be re-read: its tech list is
     * fixed at discovery and holds no Ndef.
     *
     * <p>Emits {@code writeProgress} for {@code action}: {@code detected}
     * once connected, with getMaxSize() through Ndef and 0 through
     * NdefFormatable; {@code writing} before the write or the format;
     * {@code verifying} before the read-back, through Ndef only.
     *
     * @return true when the card was re-read and matched (Ndef), false when
     *     it was formatted and left unverified
     */
    private boolean write(Tag tag, String uid, String action, NdefMessage message, boolean checkSize)
            throws Failure, IOException, FormatException {
        String chip = chipOf(tag);
        Ndef ndef = Ndef.get(tag);
        if (ndef != null) {
            try {
                ndef.connect();
                emitProgress(action, PHASE_DETECTED, uid, chip, ndef.getMaxSize());
                if (!ndef.isWritable()) throw new Failure("read_only");
                if (checkSize && message.getByteArrayLength() > ndef.getMaxSize()) {
                    throw new Failure("too_large");
                }
                emitProgress(action, PHASE_WRITING, uid, chip, ndef.getMaxSize());
                ndef.writeNdefMessage(message);
                emitProgress(action, PHASE_VERIFYING, uid, chip, ndef.getMaxSize());
                NdefMessage back = ndef.getNdefMessage();
                if (back == null || !Arrays.equals(back.toByteArray(), message.toByteArray())) {
                    throw new Failure("verify_failed");
                }
            } finally {
                NfcTagRead.closeQuietly(ndef);
            }
            return true;
        }
        NdefFormatable formatable = NdefFormatable.get(tag);
        if (formatable == null) throw new Failure("not_ndef");
        try {
            formatable.connect();
            emitProgress(action, PHASE_DETECTED, uid, chip, 0);
            emitProgress(action, PHASE_WRITING, uid, chip, 0);
            formatable.format(message);
        } finally {
            NfcTagRead.closeQuietly(formatable);
        }
        return false;
    }

    /** Makes the card read-only, only when its UID is {@code expectedUid}. */
    private void lock(Tag tag, String uid, String expectedUid) throws Failure, IOException {
        if (uid == null || !uid.equalsIgnoreCase(expectedUid)) throw new Failure("wrong_card");
        Ndef ndef = Ndef.get(tag);
        if (ndef == null) throw new Failure("not_ndef");
        try {
            ndef.connect();
            if (!ndef.canMakeReadOnly() || !ndef.makeReadOnly()) throw new Failure("cannot_lock");
        } finally {
            NfcTagRead.closeQuietly(ndef);
        }
    }

    // ------------------------------------------------------------------
    // Read

    /**
     * Names the card's chip (see {@link NfcChipGuess}). GET_VERSION is sent
     * through NfcA only to a MifareUltralight tag, and NfcA is closed
     * before returning: a tag holds one tech connection at a time, so the
     * caller connects Ndef or NdefFormatable afterwards.
     */
    private String chipOf(Tag tag) {
        String[] techs = simpleTechs(tag);
        byte[] version = null;
        short sak = 0;
        NfcA nfcA = NfcA.get(tag);
        if (nfcA != null) {
            sak = nfcA.getSak();
            if (contains(techs, "MifareUltralight")) {
                try {
                    nfcA.connect();
                    version = nfcA.transceive(GET_VERSION);
                } catch (IOException | RuntimeException e) {
                    // Not an NTAG21x: the chip is named from its techs.
                } finally {
                    NfcTagRead.closeQuietly(nfcA);
                }
            }
        }
        return NfcChipGuess.guess(techs, version, sak);
    }

    /**
     * Emits exactly one event for a card read with nothing armed:
     * {@code tag} with its facts and records (see {@link #readTag}), or
     * {@code readError} with reason {@code lost} (the card left the field),
     * {@code format} (its NDEF message is malformed) or {@code io} (any
     * other failure, a stale Tag included). A half-read card is never
     * emitted, so it never shows as empty.
     */
    private void readAndEmit(Tag tag) {
        NfcTagRead.once(() -> readTag(tag), new NfcTagRead.Outcome<JSObject>() {
            @Override
            public void tag(JSObject ev) {
                notifyListeners("tag", ev);
            }

            @Override
            public void readError(String reason, Exception cause) {
                if (NfcTagRead.IO.equals(reason)) Log.w(TAG, "read: " + cause);
                emitReadError(reason, tag);
            }
        });
    }

    /**
     * Builds the {@code tag} event of a card; the chip comes from
     * {@link #chipOf}, before Ndef connects, and Ndef is released before
     * returning. Throws whatever a tag call throws.
     */
    private JSObject readTag(Tag tag) throws IOException, FormatException {
        String[] techs = simpleTechs(tag);
        JSObject ev = new JSObject();
        ev.put("uid", uidOf(tag));
        ev.put("techs", JSArray.from(techs));
        ev.put("chip", chipOf(tag));
        ev.put("ndefFormatable", contains(techs, "NdefFormatable"));

        Ndef ndef = Ndef.get(tag);
        JSArray records = new JSArray();
        if (ndef == null) {
            ev.put("ndef", false);
            ev.put("maxSize", 0);
            ev.put("usedSize", 0);
            ev.put("writable", false);
            ev.put("canMakeReadOnly", false);
        } else {
            try {
                ndef.connect();
                NdefMessage message = ndef.getNdefMessage();
                ev.put("ndef", true);
                ev.put("maxSize", ndef.getMaxSize());
                ev.put("usedSize", message == null ? 0 : message.getByteArrayLength());
                ev.put("writable", ndef.isWritable());
                ev.put("canMakeReadOnly", ndef.canMakeReadOnly());
                if (message != null) records = toWire(message);
            } finally {
                NfcTagRead.closeQuietly(ndef);
            }
        }
        ev.put("records", records);
        return ev;
    }

    private void emitReadError(String reason, Tag tag) {
        String uid = uidOf(tag);
        JSObject ev = new JSObject();
        ev.put("reason", reason);
        ev.put("uid", uid == null ? JSObject.NULL : uid);
        notifyListeners("readError", ev);
    }

    // ------------------------------------------------------------------
    // Launch intent

    /**
     * Marks the intent's NDEF message as delivered, in place; a later pass
     * over the same intent object, or over the intent of an activity
     * rebuilt from saved state, emits nothing. Putting the extra unparcels
     * the sender's extras, which may throw: such an intent stays unmarked.
     */
    public static void markLaunchHandled(Intent intent) {
        if (intent == null) return;
        try {
            intent.putExtra(NfcLaunchGuard.EXTRA_HANDLED, true);
        } catch (RuntimeException e) {
            Log.w(TAG, "launch intent not marked: " + e);
        }
    }

    /**
     * Keeps the first message of an NDEF_DISCOVERED intent as the pending
     * launch tag and emits it as {@code launchTag}, retained until a
     * listener exists. An intent without the card's Tag, relaunched from
     * Recents, already delivered, or whose extras throw while unparcelled
     * is skipped (see {@link NfcLaunchGuard#take}); a taken intent is
     * marked delivered.
     */
    private void takeLaunchIntent(Intent intent) {
        if (intent == null || !NfcAdapter.ACTION_NDEF_DISCOVERED.equals(intent.getAction())) return;
        JSArray records = NfcLaunchGuard.take(new LaunchExtras(intent));
        if (records == null) return;
        synchronized (this) {
            pendingLaunch = records;
        }
        JSObject ev = new JSObject();
        ev.put("records", records);
        notifyListeners("launchTag", ev, true);
    }

    /** The extras of an NDEF_DISCOVERED intent, as {@link NfcLaunchGuard#take} reads them. */
    private static final class LaunchExtras implements NfcLaunchGuard.LaunchIntent<JSArray> {
        private final Intent intent;

        LaunchExtras(Intent intent) {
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
            markLaunchHandled(intent);
        }

        @Override
        @SuppressWarnings("deprecation")
        public boolean hasTag() {
            return intent.getParcelableExtra(NfcAdapter.EXTRA_TAG) instanceof Tag;
        }

        @Override
        @SuppressWarnings("deprecation")
        public JSArray firstMessage() {
            Parcelable[] raw = intent.getParcelableArrayExtra(NfcAdapter.EXTRA_NDEF_MESSAGES);
            if (raw == null || raw.length == 0 || !(raw[0] instanceof NdefMessage)) return null;
            return toWire((NdefMessage) raw[0]);
        }

        @Override
        public void unreadable(RuntimeException e) {
            Log.w(TAG, "launch intent extras: " + e);
        }
    }

    // ------------------------------------------------------------------
    // Shared contact

    /**
     * Renames the action of a vCard ACTION_SEND intent to
     * {@link #ACTION_SHARED_CONTACT}, in place. MainActivity calls it before
     * the bridge sees the intent: the send-intent plugin answers every
     * ACTION_SEND of the activity's intent by copying its stream into the
     * app's files, and this one is read by {@link #takeSharedContact}
     * instead.
     */
    public static void claimSharedContact(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        if (NfcVCardShare.isVCardMime(intent.getType())) intent.setAction(ACTION_SHARED_CONTACT);
    }

    /**
     * Reads the vCard of a claimed share on the {@link #shares} thread and emits it
     * as {@code sharedContact}, retained until a listener exists; the web
     * layer adds that listener once the app is unlocked. Skips an intent
     * relaunched from Recents or already delivered, like
     * {@link #takeLaunchIntent}, and marks a taken one delivered.
     *
     * <p>The event is {@code { vcard, truncated }}, or {@code { error }}
     * with {@code refused} (a stream outside the sender's read grant or that
     * this app will not read, see {@link #readShare}), {@code empty} (no stream nor
     * text) or {@code unreadable}, a stream not read within
     * {@link #SHARE_READ_TIMEOUT_MS} included. The extras come from the sending app,
     * so unparcelling them may throw; that is {@code unreadable} too.
     */
    private void takeSharedContact(Intent intent) {
        if (intent == null || !ACTION_SHARED_CONTACT.equals(intent.getAction())) return;
        Uri stream;
        int grantFlags;
        CharSequence text;
        try {
            boolean handled = intent.getBooleanExtra(NfcLaunchGuard.EXTRA_HANDLED, false);
            if (!NfcLaunchGuard.isFresh(intent.getFlags(), handled)) return;
            markLaunchHandled(intent);
            stream = streamOf(intent);
            grantFlags = grantFlagsOf(intent, stream);
            text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        } catch (RuntimeException e) {
            Log.w(TAG, "shared contact extras: " + e);
            JSObject ev = new JSObject();
            ev.put("error", "unreadable");
            notifyListeners("sharedContact", ev, true);
            return;
        }
        ContentResolver resolver = getContext().getContentResolver();
        String ownPackage = getContext().getPackageName();
        shares.execute(() -> {
            JSObject ev = readShare(resolver, stream, grantFlags, text, ownPackage, shareReads);
            getBridge().executeOnMainThread(() -> notifyListeners("sharedContact", ev, true));
        });
    }

    /** EXTRA_STREAM, else the first ClipData item's URI, else null. */
    @SuppressWarnings("deprecation")
    private static Uri streamOf(Intent intent) {
        Parcelable extra = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        if (extra instanceof Uri) return (Uri) extra;
        ClipData clip = intent.getClipData();
        if (clip != null && clip.getItemCount() > 0) return clip.getItemAt(0).getUri();
        return null;
    }

    /**
     * The intent's flags when its read grant covers {@code stream}, else 0:
     * the grant covers the ClipData URIs, so an EXTRA_STREAM the ClipData
     * does not carry counts as shared without the flag.
     */
    private static int grantFlagsOf(Intent intent, Uri stream) {
        if (stream == null) return 0;
        List<String> clipUris = new ArrayList<>();
        ClipData clip = intent.getClipData();
        for (int i = 0; clip != null && i < clip.getItemCount(); i++) {
            Uri uri = clip.getItemAt(i).getUri();
            clipUris.add(uri == null ? null : uri.toString());
        }
        return NfcVCardShare.isCoveredByGrant(stream.toString(), clipUris) ? intent.getFlags() : 0;
    }

    /**
     * The {@code sharedContact} event of a stream, else of a text; see
     * {@link #takeSharedContact}. A stream is read only when
     * {@link NfcVCardShare#isReadableStream} accepts it under
     * {@code grantFlags}: through the sender's own read grant, never from a
     * provider this app reads through its own permissions, and from the
     * Contacts provider only by the Contacts app's vCard export path.
     *
     * <p>Residual risk: on Android releases whose grant check skips the
     * sender when the receiver already holds the provider's permission, an
     * app that knows a contact's lookup key can make this app display that
     * one contact. It is shown in this app's own form only and never
     * returned to the sender.
     *
     * <p>The open and the read run on {@code readers}, bounded by
     * {@link NfcVCardShare#readCappedWithin}: a sender whose stream never
     * ends gets {@code unreadable} after {@link #SHARE_READ_TIMEOUT_MS}, and
     * a share that finds every reader thread held gets it at once.
     */
    private static JSObject readShare(
        ContentResolver resolver, Uri stream, int grantFlags, CharSequence text, String ownPackage,
        ExecutorService readers) {
        JSObject ev = new JSObject();
        try {
            NfcVCardShare.Read read;
            if (stream != null) {
                if (!NfcVCardShare.isReadableStream(
                        stream.getScheme(), stream.getAuthority(), stream.getPathSegments(), grantFlags, ownPackage)) {
                    ev.put("error", "refused");
                    return ev;
                }
                read = NfcVCardShare.readCappedWithin(
                    () -> resolver.openInputStream(stream), NfcVCardShare.MAX_BYTES, readers,
                    SHARE_READ_TIMEOUT_MS);
            } else if (text != null) {
                read = NfcVCardShare.capText(text.toString(), NfcVCardShare.MAX_BYTES);
            } else {
                ev.put("error", "empty");
                return ev;
            }
            ev.put("vcard", read.text);
            ev.put("truncated", read.truncated);
        } catch (IOException | TimeoutException | RuntimeException e) {
            Log.w(TAG, "shared contact: " + e);
            ev.put("error", "unreadable");
        }
        return ev;
    }

    // ------------------------------------------------------------------
    // Conversions

    private static NdefMessage emptyMessage() {
        return new NdefMessage(new NdefRecord(NdefRecord.TNF_EMPTY, null, null, null));
    }

    /** WireRecord objects to a message; a record Android refuses throws IllegalArgumentException. */
    private static NdefMessage toMessage(JSArray wire) throws JSONException {
        NdefRecord[] records = new NdefRecord[wire.length()];
        for (int i = 0; i < wire.length(); i++) {
            JSONObject r = wire.getJSONObject(i);
            records[i] = new NdefRecord(
                (short) r.getInt("tnf"),
                decode(r.optString("type", "")),
                decode(r.optString("id", "")),
                decode(r.optString("payload", "")));
        }
        return new NdefMessage(records);
    }

    private static JSArray toWire(NdefMessage message) {
        JSArray out = new JSArray();
        for (NdefRecord r : message.getRecords()) {
            JSObject w = new JSObject();
            w.put("tnf", r.getTnf());
            w.put("type", encode(r.getType()));
            w.put("id", encode(r.getId()));
            w.put("payload", encode(r.getPayload()));
            out.put(w);
        }
        return out;
    }

    private static byte[] decode(String b64) {
        return Base64.decode(b64, Base64.DEFAULT);
    }

    private static String encode(byte[] bytes) {
        return bytes == null ? "" : Base64.encodeToString(bytes, Base64.NO_WRAP);
    }

    /** "04:A2:…" in upper-case hex, or null for a tag without an id. */
    private static String uidOf(Tag tag) {
        byte[] id = tag.getId();
        if (id == null || id.length == 0) return null;
        StringBuilder sb = new StringBuilder(id.length * 3);
        for (int i = 0; i < id.length; i++) {
            if (i > 0) sb.append(':');
            sb.append(String.format("%02X", id[i] & 0xFF));
        }
        return sb.toString();
    }

    /** "android.nfc.tech.NfcA" → "NfcA". */
    private static String[] simpleTechs(Tag tag) {
        String[] full = tag.getTechList();
        String[] out = new String[full.length];
        for (int i = 0; i < full.length; i++) {
            out[i] = full[i].substring(full[i].lastIndexOf('.') + 1);
        }
        return out;
    }

    private static boolean contains(String[] values, String value) {
        for (String v : values) {
            if (value.equals(v)) return true;
        }
        return false;
    }
}
