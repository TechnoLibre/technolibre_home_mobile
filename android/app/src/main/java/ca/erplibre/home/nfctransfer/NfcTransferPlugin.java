package ca.erplibre.home.nfctransfer;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import android.os.Build;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.util.Log;

import androidx.activity.result.ActivityResult;
import androidx.annotation.RequiresApi;
import androidx.core.content.ContextCompat;

import ca.erplibre.home.BuildConfig;
import ca.erplibre.home.nfc.NfcLaunchGuard;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.net.Socket;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Bridge of the file transfer by NFC: prepares a file and arms it for the
 * card emulation service (sender), runs reader mode and hands each contact
 * to the receive session (receiver), and reports both roles through one
 * event, « transfer ». No byte of a file crosses the bridge.
 *
 * Sender: prepareSend copies the file once into the work folder, on a
 * thread of its own, and reads its type from its bytes; a newer
 * prepareSend or cancelSend cuts a copy still running, and so does a
 * source that gives no byte for SendPrep.STALL_MS, so a provider that
 * never answers holds no later call. reduceImage shrinks a prepared
 * photo on the prep thread into a new copy that replaces it; armSend puts a
 * TransferSender in OutgoingSlot, which TransferHceService answers with.
 * Arming lasts while the activity is resumed: a pause stops new sessions
 * (a live one goes on) and keeps the sender in its slot; a resume lets new
 * sessions in again only when the pause stopped them, with the deadline
 * and attempt count of the user's arming (an arming that ran out, hit its
 * cap or whose session ended stays off until armSend). From Android 15,
 * this phone polls for no tag while the activity is resumed, it does not
 * receive and a sender of the slot can still give its file (syncPolling).
 * A cancelled sender,
 * by cancelSend or a « different » code, stays in the slot until its
 * receiver has been answered CANCEL_S or the session expired; then the
 * slot is cleared, and the copy deleted after cancelSend only. cancelSend
 * also deletes the copies no sender in the slot holds.
 *
 * Share: TransferShareActivity forwards a picture or a sound shared by
 * another app with ShareForward.ACTION; load and handleOnNewIntent keep its
 * URI as the pending share, once per intent and only under the checks of
 * ShareForward, and emit « shared », retained until a listener exists. The
 * web layer takes it with takePendingShare, once.
 *
 * Wi-Fi Direct (Android 10 and later): a sender armed with wifiDirect, on
 * a phone where TransferRadio.wifiReady holds and the permission is
 * granted, offers it in HELLO_S and gets a WifiHost; a receiver on such a
 * phone says it can join and gets a WifiClient. Their groups and pumps run
 * on the process's wifi threads. wifiPermission and requestWifiPermission
 * answer from the grant of each permission string (WifiAccess.state), so
 * « approximate » location alone is denied; a decision for « wifi »
 * without the grant goes out as NFC.
 *
 * Receiver: startReceive asks the storage grant of Android 7 to 9 first
 * (its dialog pauses the activity, which stops reader mode), then turns
 * reader mode on while the activity is resumed. Each tag opens an
 * IsoDepLink on the binder thread and runs one contact on the receive
 * thread; a tag that comes during a contact is ignored. A session that
 * waits for its user or for the next contact stays in ReceiveSlot.
 *
 * A scheduler runs every EXPIRY_SWEEP_MS, so an idle session expires with
 * no frame. Every method but getStatus rejects « removed » in a
 * -PnoNfcTransfer build; getStatus answers removed: true there. The slots
 * and the prepared files live in the process, not in the plugin: an
 * activity rebuilt finds them, and the events of a session go to the
 * plugin loaded last.
 */
@CapacitorPlugin(
    name = "NfcTransferPlugin",
    permissions = {
        @Permission(alias = NfcTransferPlugin.STORAGE, strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE }),
        @Permission(alias = WifiAccess.NEARBY, strings = { Manifest.permission.NEARBY_WIFI_DEVICES }),
        // From Android 12 a request for FINE without COARSE is ignored: both, and FINE decides.
        @Permission(alias = WifiAccess.LOCATION, strings = {
            Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION,
        }),
    }
)
public class NfcTransferPlugin extends Plugin {

    private static final String TAG = "NfcTransferPlugin";

    /** Permission alias of WRITE_EXTERNAL_STORAGE, asked below API 29 only. */
    static final String STORAGE = "storage";

    /** First API whose saving needs no storage permission (MediaStore rows of the app's own). */
    private static final int SCOPED_STORAGE_SDK = 29;

    /** First API with NfcAdapter.setDiscoveryTechnology: Android 15. */
    private static final int POLL_OFF_SDK = 35;

    private static final int READER_FLAGS = NfcAdapter.FLAG_READER_NFC_A
        | NfcAdapter.FLAG_READER_NFC_B
        | NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK;

    private static final String WORK_DIR = "nfctransfer";
    /** prepareSend's origin for a URI another app shared, which the web layer passes on. */
    private static final String SHARE_ORIGIN = "share";
    private static final int SEND_ID_BYTES = 16;

    private static final SecureRandom RANDOM = new SecureRandom();

    /**
     * Guards prepared, armedFile, armedEvents, sendCancelled, deleteOnRelease, armedVerify, armedName,
     * armedWifi, receiveParams and pendingShare. Taken before a sender's own lock, never inside it.
     */
    private static final Object FILES = new Object();
    /** The file the send screen prepared last, kept for armSend and a re-arm after a pause. */
    private static SendFile prepared;
    /** The file of OutgoingSlot's sender. */
    private static SendFile armedFile;
    /** The listener of OutgoingSlot's sender, muted when armSend replaces that sender. */
    private static SendEvents armedEvents;
    /** OutgoingSlot's sender was cancelled (cancelSend, or a « different » code): it stays until CANCEL_S is answered. */
    private static boolean sendCancelled;
    /** cancelSend was called for OutgoingSlot's sender: its copy goes when the slot is cleared. */
    private static boolean deleteOnRelease;
    /** The device check, the name and the Wi-Fi Direct offer OutgoingSlot's sender was armed with. */
    private static boolean armedVerify;
    private static String armedName;
    private static boolean armedWifi;
    /** maxBytes, threshold, name and device check of ReceiveSlot's receiver. */
    private static String receiveParams;
    /** The URI of the last share forwarded by TransferShareActivity, until takePendingShare takes it. */
    private static String pendingShare;
    /**
     * Counts prepareSend and cancelSend calls: a copy whose ticket is no
     * longer this one is dropped. Under FILES, as are copyStream and copyId.
     */
    private static long copyTicket;
    /** The source of the copy in progress, which newCopy cuts; null between copies. */
    private static SendPrep.Watched copyStream;
    /** The sendId of the copy in progress, whose file a sweep keeps. */
    private static String copyId;
    /** The receive session whose contact lost the tag at the PROBE: its next contacts send none. */
    private static volatile ReceiveSession shortFrameFor;

    private static final RoleState SEND = new RoleState("send");
    private static final RoleState RECEIVE = new RoleState("receive");

    /** The plugin loaded last: the events of both roles go to it. */
    private static volatile NfcTransferPlugin current;
    private static volatile Context appContext;

    /**
     * The Wi-Fi Direct groups, joins and pumps, of the process like the
     * slots, so a plugin rebuilt with its activity does not stop a transfer.
     */
    private static final ExecutorService WIFI = Executors.newCachedThreadPool(r -> {
        Thread t = new Thread(r, "nfc-transfer-wifi");
        t.setDaemon(true);
        return t;
    });

    private final ExecutorService prep = Executors.newSingleThreadExecutor(r -> new Thread(r, "nfc-transfer-prep"));
    /**
     * One thread per copy of prepareSend: a provider that never answers its
     * query or its stream keeps only its own thread, whose result is dropped.
     */
    private final ExecutorService copies = Executors.newCachedThreadPool(r -> new Thread(r, "nfc-transfer-copy"));
    private final ExecutorService receive =
        Executors.newSingleThreadExecutor(r -> new Thread(r, "nfc-transfer-receive"));
    private final ScheduledExecutorService scheduler =
        Executors.newSingleThreadScheduledExecutor(r -> new Thread(r, "nfc-transfer-expiry"));
    /** One contact at a time: set by the tag that starts one, cleared when it ends. */
    private final AtomicBoolean contactRunning = new AtomicBoolean();
    /** startReceive was called and stopReceive not since: reader mode is on while resumed. */
    private volatile boolean receiving;
    /** Between handleOnResume and handleOnPause. */
    private volatile boolean resumed;
    /** syncPolling turned polling off for this activity; read and written on the UI thread only. */
    private boolean pollingOff;

    @Override
    public void load() {
        current = this;
        appContext = getContext().getApplicationContext();
        File work = workDir();
        prep.execute(() -> {
            try {
                int n = TransferCache.sweep(work, liveIds());
                if (n > 0) Log.i(TAG, "swept " + n + " files of ended sessions");
            } catch (RuntimeException e) {
                Log.w(TAG, "sweep: " + e);
            }
        });
        scheduler.scheduleAtFixedRate(this::sweepIdle, TransferProtocol.EXPIRY_SWEEP_MS,
            TransferProtocol.EXPIRY_SWEEP_MS, TimeUnit.MILLISECONDS);
        Activity activity = getActivity();
        if (activity != null) takeShare(activity.getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        takeShare(intent);
    }

    @Override
    protected void handleOnDestroy() {
        prep.shutdown();
        copies.shutdown();
        receive.shutdown();
        scheduler.shutdownNow();
        if (current == this) current = null;
        super.handleOnDestroy();
    }

    /**
     * Reader mode off, polling back to Android's own; a sender stops taking
     * new sessions and gives up the AID preference. It stays in the slot,
     * so the resume undoes that stop with the user's deadline and attempt
     * count instead of a new arming.
     */
    @Override
    protected void handleOnPause() {
        resumed = false;
        disableReader();
        syncPolling();
        TransferSender s = OutgoingSlot.get();
        Activity activity = getActivity();
        if (s != null) {
            s.stopAcceptingNew();
            if (activity != null) TransferRadio.unpreferHce(activity);
        }
        super.handleOnPause();
    }

    /**
     * Reader mode back while receiving, else polling off again for a
     * sender in the slot; that sender takes the AID preference back (its
     * live session resumes through it) and undoes only the stop of the
     * pause: a resume is no arming.
     */
    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        resumed = true;
        if (receiving) enableReader();
        TransferSender s = OutgoingSlot.get();
        Activity activity = getActivity();
        if (s != null) {
            s.resumeAfterPause();
            if (activity != null) TransferRadio.preferHce(activity);
        }
        syncPolling();
    }

    // ------------------------------------------------------------------
    // Status

    /**
     * { removed, nfc, hce, hceRouted, wifiDirect, wifiLocationOff,
     * deviceName }. wifiDirect: this phone can use Wi-Fi Direct now, the
     * permission aside; wifiLocationOff: only the location services of
     * Android 10 to 12 keep it from it. The one method that resolves in a
     * -PnoNfcTransfer build, with removed true and no capability, so a
     * screen tells « removed » from « no NFC ».
     */
    @PluginMethod
    public void getStatus(PluginCall call) {
        boolean present = BuildConfig.NFC_TRANSFER;
        NfcAdapter adapter = adapter();
        JSObject ret = new JSObject();
        ret.put("removed", !present);
        ret.put("nfc", adapter == null ? "unsupported" : adapter.isEnabled() ? "on" : "off");
        ret.put("hce", present && TransferRadio.hceSupported(getContext()));
        ret.put("hceRouted", present && TransferRadio.hceRouted(getContext()));
        ret.put("wifiDirect", present && TransferRadio.wifiReady(getContext()));
        ret.put("wifiLocationOff", present && TransferRadio.locationOff(getContext()));
        ret.put("deviceName", phoneName(getContext()));
        call.resolve(ret);
    }

    /** The system NFC settings, else the wireless settings; rejects no_settings when neither opens. */
    @PluginMethod
    public void openNfcSettings(PluginCall call) {
        if (removed(call)) return;
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("no_activity", "no_activity");
            return;
        }
        for (String action : new String[] {Settings.ACTION_NFC_SETTINGS, Settings.ACTION_WIRELESS_SETTINGS}) {
            try {
                activity.startActivity(new Intent(action));
                call.resolve();
                return;
            } catch (ActivityNotFoundException e) {
                Log.w(TAG, "openNfcSettings: no activity for " + action);
            }
        }
        call.reject("no_settings", "no_settings");
    }

    /**
     * { send, receive }: { sessionId, state, reason, done, total, peerName,
     * code, wifiReason } for the sender whose slot holds a session object,
     * and for the receiver's live session only, adding offer and accepted
     * (the user accepted that offer); else null. A refused, replaced, ended or absent
     * receive session is null, so a screen never shows it again. state is
     * the type of the role's last event, or « armed » / « waiting » before
     * the first; a screen that mounts or resumes reads it, as the events are
     * not retained.
     */
    @PluginMethod
    public void getState(PluginCall call) {
        if (removed(call)) return;
        TransferSender s = OutgoingSlot.get();
        ReceiveSession r = ReceiveSlot.get();
        JSObject ret = new JSObject();
        ret.put("send", s == null ? JSONObject.NULL : SEND.snapshot(s.sessionIdHex()));
        Object receive = JSONObject.NULL;
        if (r != null) {
            // The session's own lock: its events, recorded under it, cannot slip between the reads.
            synchronized (r) {
                if (r.live()) receive = RECEIVE.snapshotOf(r.sessionIdHex(), r.accepted());
            }
        }
        ret.put("receive", receive);
        call.resolve(ret);
    }

    // ------------------------------------------------------------------
    // Sender

    /**
     * Copies the file of { uri, threshold?, origin? } into out/ on a thread of its own
     * and resolves { sendId, name, mime, kind, size, reducible }. uri is a
     * content:// URI, or a file:// URI or absolute path under the app's own
     * folders. reducible tells that reduceImage may shrink the copy: a
     * photo above threshold (the sender's NFC threshold, in bytes) whose
     * long side is above ReduceMath.LONG_SIDE; false without a threshold.
     * With origin « share » (a URI another app shared), uri is
     * uri_not_allowed unless ShareForward.foreign accepts it: a provider of
     * this app is never read for another app, whatever path led here.
     * Rejects uri_not_allowed, read_failed, not_media (the type read from
     * the copy is no picture or sound), too_large, no_space. A copy still
     * running is cut first and rejects read_failed, as does one whose
     * source gives no byte for SendPrep.STALL_MS.
     */
    @PluginMethod
    public void prepareSend(PluginCall call) {
        if (removed(call)) return;
        String uri = call.getString("uri");
        if (uri == null || uri.isEmpty()) {
            call.reject("invalid_arguments", "invalid_arguments");
            return;
        }
        if (SHARE_ORIGIN.equals(call.getString("origin"))) {
            Uri parsed = Uri.parse(uri);
            if (!ShareForward.foreign(parsed.getScheme(), parsed.getAuthority(), getContext().getPackageName())) {
                call.reject("uri_not_allowed", "uri_not_allowed");
                return;
            }
        }
        long threshold = call.getData().optLong("threshold", -1);
        long ticket;
        synchronized (FILES) {
            ticket = newCopy();
        }
        try {
            copies.execute(() -> prepare(call, uri, threshold, ticket));
        } catch (RejectedExecutionException e) {
            call.reject("read_failed", "read_failed");
        }
    }

    /**
     * Shrinks the prepared photo { sendId } on the prep thread and resolves
     * the shrunk copy as prepareSend does, reducible false; it replaces the
     * original as the prepared file, whose copy is deleted unless a sender
     * still holds it. Rejects unknown_send when sendId is not the file
     * prepared last (replaced or cancelled, before or while it is shrunk),
     * no_space, and read_failed when Android cannot decode or write it.
     */
    @PluginMethod
    public void reduceImage(PluginCall call) {
        if (removed(call)) return;
        String sendId = call.getString("sendId");
        if (sendId == null || sendId.isEmpty()) {
            call.reject("invalid_arguments", "invalid_arguments");
            return;
        }
        try {
            prep.execute(() -> shrink(call, sendId));
        } catch (RejectedExecutionException e) {
            call.reject("read_failed", "read_failed");
        }
    }

    /**
     * Arms { sendId } for the card emulation service: a new TransferSender
     * in OutgoingSlot, or the same one taking new sessions again when it
     * already holds that file's live session and was armed with the same
     * device check and name; a change of either cancels that session and
     * arms a new sender, so a check turned on is enforced by the sender
     * that answers. Rejects no_hce on a phone without card emulation and
     * unknown_send for a file not prepared. wifiDirect true offers Wi-Fi
     * Direct to the receiver when this phone can use it and the permission
     * is granted (the screen asks it first); a change of that offer also
     * arms a new sender.
     */
    @PluginMethod
    public void armSend(PluginCall call) {
        if (removed(call)) return;
        String sendId = call.getString("sendId");
        boolean verify = Boolean.TRUE.equals(call.getBoolean("verifyDevice", false));
        String name = deviceNameOr(call.getString("deviceName"));
        boolean wifiDirect = Boolean.TRUE.equals(call.getBoolean("wifiDirect", false))
            && TransferRadio.wifiReady(getContext()) && WifiAccess.GRANTED.equals(wifiState());
        if (!TransferRadio.hceSupported(getContext())) {
            call.reject("no_hce", "no_hce");
            return;
        }
        synchronized (FILES) {
            SendFile f = prepared != null && prepared.sendId.equals(sendId) ? prepared
                : armedFile != null && armedFile.sendId.equals(sendId) ? armedFile : null;
            if (f == null) {
                call.reject("unknown_send", "unknown_send");
                return;
            }
            TransferSender cur = OutgoingSlot.get();
            if (cur != null && armedFile == f && !sendCancelled && cur.hasLiveSession() && armedVerify == verify
                && name.equals(armedName) && armedWifi == wifiDirect) {
                cur.resumeAccepting();
            } else {
                // The replaced sender ends unheard: its cancel is no event of the file armed now.
                if (armedEvents != null) armedEvents.mute();
                if (cur != null) cur.cancel();
                if (armedFile != null && armedFile != f && armedFile != prepared) deleteQuietly(armedFile.file);
                armedFile = f;
                armedVerify = verify;
                armedName = name;
                armedWifi = wifiDirect;
                sendCancelled = false;
                deleteOnRelease = false;
                SEND.reset("armed", f.size);
                armedEvents = new SendEvents(f);
                TransferSender sender =
                    new TransferSender(f, verify, name, wifiDirect, RANDOM, Clock.SYSTEM, armedEvents);
                if (wifiDirect) sender.wifi = new WifiHost(new GroupRadio(applicationContext()), WIFI, Clock.SYSTEM);
                OutgoingSlot.set(sender);
            }
        }
        Activity activity = getActivity();
        if (activity != null) activity.runOnUiThread(() -> TransferRadio.preferHce(activity));
        syncPolling();
        call.resolve();
    }

    /**
     * { sessionId, same }: the answer to the code shown for that session;
     * another session's id changes nothing. « Different » cancels that
     * session: the sender stays in the slot until its receiver is told,
     * and the copy stays, so the same file can be armed again.
     */
    @PluginMethod
    public void confirmCode(PluginCall call) {
        if (removed(call)) return;
        String sessionId = call.getString("sessionId");
        Boolean same = call.getBoolean("same");
        TransferSender s = OutgoingSlot.get();
        if (s != null && sessionId != null && same != null) {
            synchronized (FILES) {
                // Under FILES: the sweep cannot release the sender between its cancel and the flag.
                if (s.confirmCode(sessionId, same) && !same && OutgoingSlot.get() == s) sendCancelled = true;
            }
            // « Different » cancelled the sender: polling as Android sets it again.
            if (!same) syncPolling();
        }
        call.resolve();
    }

    /**
     * Cancels the live session and stops new ones. The sender stays in the
     * slot until its receiver is told (CANCEL_S) or the session expires,
     * then its copy is deleted; with no session to tell, at once. A copy no
     * sender in the slot holds (prepared and never armed, or armed by a
     * sender the slot no longer has) is deleted now.
     */
    @PluginMethod
    public void cancelSend(PluginCall call) {
        if (removed(call)) return;
        TransferSender s;
        synchronized (FILES) {
            newCopy();
            s = OutgoingSlot.get();
            if (s != null) {
                sendCancelled = true;
                deleteOnRelease = true;
            }
            dropUnheldCopies(s == null ? null : armedFile);
        }
        if (s != null) {
            s.cancel();
            // A cancelled sender gives no file: polling comes back while it waits to tell its receiver.
            syncPolling();
            releaseSendIfOver(s);
        }
        call.resolve();
    }

    /** « Recommencer avec ce téléphone »: the live session ends unannounced and the next HELLO_R opens a new one. */
    @PluginMethod
    public void restartSend(PluginCall call) {
        if (removed(call)) return;
        TransferSender s = OutgoingSlot.get();
        if (s != null) s.abandonLive();
        call.resolve();
    }

    /**
     * Opens Android's document picker for one picture or sound and
     * resolves { uri } with a read grant, or { cancelled: true }.
     */
    @PluginMethod
    public void pickFile(PluginCall call) {
        if (removed(call)) return;
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[] {"image/*", "audio/*"});
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            startActivityForResult(call, intent, "filePicked");
        } catch (ActivityNotFoundException e) {
            getBridge().releaseCall(call);
            call.reject("no_picker", "no_picker");
        }
    }

    @ActivityCallback
    private void filePicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        Uri uri = data == null ? null : data.getData();
        JSObject ret = new JSObject();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) {
            ret.put("cancelled", true);
        } else {
            ret.put("uri", uri.toString());
        }
        call.resolve(ret);
    }

    // ------------------------------------------------------------------
    // Share

    /** { uri }: the share forwarded last, or null; taken once, so a second call answers null. */
    @PluginMethod
    public void takePendingShare(PluginCall call) {
        if (removed(call)) return;
        String uri;
        synchronized (FILES) {
            uri = pendingShare;
            pendingShare = null;
        }
        JSObject ret = new JSObject();
        ret.put("uri", uri == null ? JSONObject.NULL : uri);
        call.resolve(ret);
    }

    /**
     * Keeps the data URI of an intent of TransferShareActivity as the
     * pending share and emits it. An intent relaunched from Recents, or
     * already taken (marked in place, or by MainActivity for an activity
     * rebuilt from saved state), is skipped, as is a URI ShareForward
     * refuses, checked on the URI parsed again from its string: MainActivity
     * is exported, so any app may send this action. Extras that throw while
     * unparcelled drop the intent.
     */
    private void takeShare(Intent intent) {
        if (!BuildConfig.NFC_TRANSFER || intent == null || !ShareForward.ACTION.equals(intent.getAction())) return;
        String uri;
        try {
            boolean handled = intent.getBooleanExtra(NfcLaunchGuard.EXTRA_HANDLED, false);
            if (!NfcLaunchGuard.isFresh(intent.getFlags(), handled)) return;
            intent.putExtra(NfcLaunchGuard.EXTRA_HANDLED, true);
            Uri received = intent.getData();
            if (received == null) return;
            // Parsed again from its string, the form kept and later opened (see ShareForward).
            Uri data = Uri.parse(received.toString());
            boolean covered = ShareForward.covered(data.toString(), clipUris(intent));
            if (!ShareForward.readable(data.getScheme(), data.getAuthority(), intent.getFlags(), covered,
                getContext().getPackageName())) {
                Log.w(TAG, "shared uri refused");
                return;
            }
            uri = data.toString();
        } catch (RuntimeException e) {
            Log.w(TAG, "shared intent: " + e);
            return;
        }
        synchronized (FILES) {
            pendingShare = uri;
        }
        emitShared(uri);
    }

    /** « shared », retained until a listener exists: a share made while the app was closed waits for the web layer. */
    private void emitShared(String uri) {
        JSObject ev = new JSObject();
        ev.put("type", "shared");
        ev.put("uri", uri);
        notifyListeners("transfer", ev, true);
    }

    /** The ClipData items' URIs as strings, null for an item without one. */
    private static List<String> clipUris(Intent intent) {
        List<String> out = new ArrayList<>();
        ClipData clip = intent.getClipData();
        for (int i = 0; clip != null && i < clip.getItemCount(); i++) {
            Uri uri = clip.getItemAt(i).getUri();
            out.add(uri == null ? null : uri.toString());
        }
        return out;
    }

    // ------------------------------------------------------------------
    // Receiver

    /**
     * { maxBytes, thresholdBytes, deviceName, verifyDevice }: starts
     * receiving. Rejects nfc_unsupported, nfc_off, and storage_denied when
     * Android 7 to 9 refuses the storage grant, which is asked here, before
     * reader mode is on, so its dialog never cuts a contact.
     */
    @PluginMethod
    public void startReceive(PluginCall call) {
        if (removed(call)) return;
        NfcAdapter adapter = adapter();
        if (adapter == null) {
            call.reject("nfc_unsupported", "nfc_unsupported");
            return;
        }
        if (!adapter.isEnabled()) {
            call.reject("nfc_off", "nfc_off");
            return;
        }
        if (Build.VERSION.SDK_INT < SCOPED_STORAGE_SDK && getPermissionState(STORAGE) != PermissionState.GRANTED) {
            requestPermissionForAlias(STORAGE, call, "storageAnswered");
            return;
        }
        beginReceive(call);
    }

    @PermissionCallback
    private void storageAnswered(PluginCall call) {
        if (getPermissionState(STORAGE) != PermissionState.GRANTED) {
            call.reject("storage_denied", "storage_denied");
            return;
        }
        beginReceive(call);
    }

    /**
     * Keeps ReceiveSlot's receiver when it holds a live session (a screen
     * left and mounted again picks it up), or an ended one whose last frame
     * still waits for its sender with the same settings; else a new one.
     * Whether Wi-Fi Direct is ready is no setting: it follows the radio and
     * location switches, so it never replaces a kept receiver. The device
     * check and Wi-Fi readiness read here apply to what is still to come,
     * on a kept receiver as well. Then reader mode on.
     */
    private void beginReceive(PluginCall call) {
        JSObject data = call.getData();
        long max = data.optLong("maxBytes", -1);
        long threshold = data.optLong("thresholdBytes", -1);
        if (max < 1 || threshold < 0) {
            call.reject("invalid_arguments", "invalid_arguments");
            return;
        }
        max = Math.min(max, TransferProtocol.MAX_FILE_BYTES);
        String name = deviceNameOr(call.getString("deviceName"));
        boolean verify = Boolean.TRUE.equals(call.getBoolean("verifyDevice", false));
        Context app = getContext().getApplicationContext();
        int wifiBlock = TransferRadio.wifiBlock(app);
        String params = max + "|" + threshold + "|" + name + "|" + verify;
        File in;
        try {
            in = TransferCache.dir(workDir(), TransferCache.IN);
        } catch (IllegalStateException e) {
            Log.w(TAG, "startReceive: " + e.getMessage());
            call.reject("save_failed", "save_failed");
            return;
        }
        synchronized (FILES) {
            ReceiveSession cur = ReceiveSlot.get();
            boolean keep = cur != null && (cur.live() || (cur.terminal() && params.equals(receiveParams)));
            if (keep) {
                cur.setVerifyDevice(verify);
                cur.setWifiBlock(wifiBlock);
            } else {
                Saver saver = new MediaStoreSaver(app, Build.VERSION.SDK_INT, () -> storageGranted(app));
                ReceiveSession r = new ReceiveSession(max, threshold, name, wifiBlock, verify, in, RANDOM,
                    Clock.SYSTEM, new ReceiveEvents(), saver);
                // Always attached: setWifiBlock may turn Wi-Fi Direct on for a kept receiver.
                r.wifi = new WifiClient(new JoinRadio(app), WIFI);
                ReceiveSlot.set(r);
                receiveParams = params;
                RECEIVE.reset("waiting", 0);
            }
        }
        receiving = true;
        syncPolling();
        enableReader();
        call.resolve();
    }

    /** Reader mode off; a live session stays for its next contact. */
    @PluginMethod
    public void stopReceive(PluginCall call) {
        if (removed(call)) return;
        receiving = false;
        disableReader();
        syncPolling();
        call.resolve();
    }

    /**
     * { sessionId, accept, link, codeSame }: the user's answer to the offer
     * of that session; another id changes nothing. codeSame true confirms
     * that session's code first; with the device check on, an acceptance
     * without it is ignored. link « wifi » without the Wi-Fi Direct grant
     * goes out as « nfc ».
     */
    @PluginMethod
    public void decide(PluginCall call) {
        if (removed(call)) return;
        String sessionId = call.getString("sessionId");
        Boolean accept = call.getBoolean("accept");
        String link = call.getString("link", "nfc");
        if (LinkChoice.WIFI.equals(link) && !WifiAccess.GRANTED.equals(wifiState())) link = LinkChoice.NFC;
        boolean codeSame = Boolean.TRUE.equals(call.getBoolean("codeSame", false));
        if (sessionId == null || accept == null) {
            call.reject("invalid_arguments", "invalid_arguments");
            return;
        }
        ReceiveSession r = ReceiveSlot.get();
        if (r != null) {
            // The session's own lock: no takeover between the id check and the decision.
            synchronized (r) {
                if (sessionId.equals(r.sessionIdHex())) {
                    if (codeSame) r.confirmCode(sessionId, true);
                    r.decide(sessionId, accept, link);
                }
            }
        }
        call.resolve();
    }

    /** { sessionId }: cancels that session (files deleted, the sender told now or at the next contact). */
    @PluginMethod
    public void cancelReceive(PluginCall call) {
        if (removed(call)) return;
        String sessionId = call.getString("sessionId");
        ReceiveSession r = ReceiveSlot.get();
        if (r != null && sessionId != null) {
            synchronized (r) {
                if (sessionId.equals(r.sessionIdHex())) r.cancel();
            }
        }
        call.resolve();
    }

    /** { sessionId }: after waiting other_sender, drops that session and its files; the next contact opens a new one. */
    @PluginMethod
    public void replaceReceive(PluginCall call) {
        if (removed(call)) return;
        String sessionId = call.getString("sessionId");
        ReceiveSession r = ReceiveSlot.get();
        if (r != null && sessionId != null) {
            synchronized (r) {
                if (sessionId.equals(r.sessionIdHex())) r.replace();
            }
        }
        call.resolve();
    }

    // ------------------------------------------------------------------
    // Wi-Fi Direct permission

    /** { state }: « granted » or « denied » for Wi-Fi Direct on this Android version, nothing asked. */
    @PluginMethod
    public void wifiPermission(PluginCall call) {
        if (removed(call)) return;
        resolveWifi(call);
    }

    /**
     * { state }: asks the Wi-Fi Direct permission of this Android version
     * (nearby devices from Android 13, precise and approximate location from
     * Android 10) unless granted; below Android 10, « denied » with nothing
     * asked. The dialog pauses the activity.
     */
    @PluginMethod
    public void requestWifiPermission(PluginCall call) {
        if (removed(call)) return;
        String alias = WifiAccess.alias(Build.VERSION.SDK_INT);
        if (alias == null || WifiAccess.GRANTED.equals(wifiState())) {
            resolveWifi(call);
            return;
        }
        requestPermissionForAlias(alias, call, "wifiAnswered");
    }

    @PermissionCallback
    private void wifiAnswered(PluginCall call) {
        resolveWifi(call);
    }

    private void resolveWifi(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("state", wifiState());
        call.resolve(ret);
    }

    /** WifiAccess.state from the grant of each permission string, never from an alias's aggregate. */
    private String wifiState() {
        Context ctx = getContext();
        boolean fine = ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION)
            == PackageManager.PERMISSION_GRANTED;
        boolean nearby = Build.VERSION.SDK_INT >= WifiAccess.NEARBY_SDK
            && ContextCompat.checkSelfPermission(ctx, Manifest.permission.NEARBY_WIFI_DEVICES)
            == PackageManager.PERMISSION_GRANTED;
        return WifiAccess.state(Build.VERSION.SDK_INT, fine, nearby);
    }

    /** The application context, kept by the radios beyond an activity. */
    private Context applicationContext() {
        return getContext().getApplicationContext();
    }

    /** The sender's group through TransferRadio. */
    private static final class GroupRadio implements WifiHost.Radio {
        private final Context app;

        GroupRadio(Context app) {
            this.app = app;
        }

        @Override
        public WifiGroup start() throws TransferFailure {
            return TransferRadio.startGroup(app, RANDOM, TransferProtocol.WIFI_GROUP_TIMEOUT_MS);
        }

        @Override
        public void stop() {
            TransferRadio.stop(app);
        }
    }

    /** The receiver's join through TransferRadio. */
    private static final class JoinRadio implements WifiClient.Radio {
        private final Context app;

        JoinRadio(Context app) {
            this.app = app;
        }

        @Override
        public Socket join(Frames.WifiBody info) throws TransferFailure {
            return TransferRadio.join(app, info.ssid, info.pass, info.port, TransferProtocol.WIFI_JOIN_TIMEOUT_MS);
        }

        @Override
        public void stop() {
            TransferRadio.stop(app);
        }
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
        Bundle extras = new Bundle();
        extras.putInt(NfcAdapter.EXTRA_READER_PRESENCE_CHECK_DELAY, TransferProtocol.PRESENCE_CHECK_MS);
        activity.runOnUiThread(() -> {
            try {
                adapter.enableReaderMode(activity, this::onTag, READER_FLAGS, extras);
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

    /**
     * Polling off while the activity is resumed, this phone does not
     * receive and senderOffering holds; Android's own polling otherwise.
     * Card emulation keeps listening either way. A phone that
     * polls reads as a tag a receiver whose reader mode went off (its
     * screen locked, the app in the background), since that phone then
     * listens as a card, and Android shows its dialog for an unknown tag
     * over the send screen, which pauses it.
     *
     * The state is read on the UI thread, where enableReader and
     * disableReader post their calls too, so the reset comes before reader
     * mode and polling goes off only after it: Android refuses
     * setDiscoveryTechnology (IllegalStateException) while reader mode is
     * on, and polling stays then as it is. Android keeps the setting with
     * the activity and applies it only while resumed; the pause resets it
     * and the resume sets it again.
     *
     * Android 15 (API 35) and later only. Below, no call turns polling off
     * but reader mode, which also stops card emulation and with it the
     * sender: polling stays as Android sets it.
     */
    private void syncPolling() {
        if (Build.VERSION.SDK_INT < POLL_OFF_SDK) return;
        Activity activity = getActivity();
        NfcAdapter adapter = adapter();
        if (activity == null || adapter == null) return;
        activity.runOnUiThread(() -> {
            boolean off = resumed && !receiving && senderOffering();
            if (off == pollingOff) return;
            try {
                if (off) Api35.pollingOff(adapter, activity);
                else Api35.pollingDefault(adapter, activity);
                pollingOff = off;
            } catch (IllegalStateException | UnsupportedOperationException e) {
                Log.w(TAG, "setDiscoveryTechnology: " + e.getMessage());
            }
        });
    }

    /**
     * OutgoingSlot holds a sender that can still give its file to the phone
     * touched: not cancelled (cancelSend, a « different » code), and taking
     * new sessions or holding a live one. A cancelled sender only waits to
     * tell its receiver (until CANCEL_S is answered or the session
     * expires), and an ended one waits for the sweep: neither keeps the
     * polling off. Takes FILES, then the sender's lock.
     */
    private static boolean senderOffering() {
        synchronized (FILES) {
            TransferSender s = OutgoingSlot.get();
            return s != null && !sendCancelled && (s.acceptsNew() || s.hasLiveSession());
        }
    }

    /** The NfcAdapter calls of Android 15 (API 35), in a class of their own so no older phone resolves them. */
    @RequiresApi(POLL_OFF_SDK)
    private static final class Api35 {

        private Api35() {}

        static void pollingOff(NfcAdapter adapter, Activity activity) {
            adapter.setDiscoveryTechnology(activity, NfcAdapter.FLAG_READER_DISABLE, NfcAdapter.FLAG_LISTEN_KEEP);
        }

        static void pollingDefault(NfcAdapter adapter, Activity activity) {
            adapter.resetDiscoveryTechnology(activity);
        }
    }

    /**
     * Reader-mode callback, on an NFC binder thread: connects to the tag
     * and runs the contact on the receive thread. A tag that comes while a
     * contact runs is ignored; the contact ends when the phones part. Once
     * a contact of a session lost the tag at the PROBE of LARGE_FRAME, the
     * next contacts of that session stay in SHORT_FRAME, so a pair of
     * phones whose link drops on extended APDUs still transfers.
     */
    private void onTag(Tag tag) {
        ReceiveSession r = ReceiveSlot.get();
        if (r == null || !receiving) return;
        if (!contactRunning.compareAndSet(false, true)) return;
        IsoDepLink link;
        try {
            link = IsoDepLink.open(tag, shortFrameFor == r);
        } catch (IOException e) {
            contactRunning.set(false);
            return;
        }
        try {
            receive.execute(() -> {
                try {
                    r.runOn(link);
                } finally {
                    if (link.probeLost()) shortFrameFor = r;
                    link.close();
                    contactRunning.set(false);
                }
            });
        } catch (RejectedExecutionException e) {
            link.close();
            contactRunning.set(false);
        }
    }

    // ------------------------------------------------------------------
    // Slots and files

    /**
     * Runs every EXPIRY_SWEEP_MS: expires an idle sender or receiver
     * session and releases a sender whose work is over. Catches
     * everything, since a scheduled task that throws never runs again.
     */
    private void sweepIdle() {
        try {
            TransferSender s = OutgoingSlot.get();
            if (s != null) {
                s.checkIdle();
                releaseSendIfOver(s);
            }
            ReceiveSession r = ReceiveSlot.get();
            if (r != null) {
                r.expired();
                if (!receiving && r.sessionIdHex() == null) {
                    synchronized (FILES) {
                        if (ReceiveSlot.get() == r) ReceiveSlot.clear();
                    }
                }
            }
        } catch (RuntimeException e) {
            Log.w(TAG, "expiry sweep: " + e);
        }
    }

    /**
     * Clears the slot of s once its work is over: after a cancel, when its
     * receiver has been told (the copy is deleted then if cancelSend asked
     * for it); otherwise when it has no live session, takes no new one and
     * does not wait for the resume of a pause (the copy stays, so the
     * screen may arm it again).
     */
    private void releaseSendIfOver(TransferSender s) {
        boolean cleared = false;
        synchronized (FILES) {
            if (OutgoingSlot.get() != s) return;
            if (sendCancelled) {
                if (!s.cancelAcknowledged()) return;
                OutgoingSlot.clear();
                cleared = true;
                sendCancelled = false;
                if (deleteOnRelease) {
                    // The copy of this sender only: a file prepared since belongs to the screen now.
                    deleteOnRelease = false;
                    SendFile f = armedFile;
                    armedFile = null;
                    if (f != null) {
                        if (prepared == f) prepared = null;
                        deleteQuietly(f.file);
                    }
                }
            } else if (!s.hasLiveSession() && !s.acceptsNew() && !s.waitsForResume()) {
                OutgoingSlot.clear();
                cleared = true;
            }
        }
        if (cleared) syncPolling();
    }

    /** Deletes the prepared and armed copies but held, the one a sender in the slot still reads; under FILES. */
    private static void dropUnheldCopies(SendFile held) {
        if (prepared != null && prepared != held) {
            deleteQuietly(prepared.file);
            if (armedFile == prepared) armedFile = null;
            prepared = null;
        }
        if (armedFile != null && armedFile != held) {
            deleteQuietly(armedFile.file);
            armedFile = null;
        }
    }

    /**
     * Cuts the copy in progress, if any, and returns the ticket of the next
     * one; under FILES. The cut closes the provider's stream, which takes no
     * lock and does not wait on it.
     */
    private static long newCopy() {
        if (copyStream != null) copyStream.cut();
        copyStream = null;
        copyId = null;
        return ++copyTicket;
    }

    private void prepare(PluginCall call, String text, long threshold, long ticket) {
        File out = null;
        try {
            Source src = source(text);
            File outDir = TransferCache.dir(workDir(), TransferCache.OUT);
            long usable = outDir.getUsableSpace();
            String early = SendPrep.precheck(src.size, usable);
            if (early != null) throw new Refusal(early);
            byte[] id = new byte[SEND_ID_BYTES];
            RANDOM.nextBytes(id);
            String sendId = TransferSender.hex(id);
            out = new File(outDir, sendId + ".bin");
            SendPrep.Copied copied;
            try (InputStream in = src.open()) {
                SendPrep.Watched watched = new SendPrep.Watched(in, Clock.SYSTEM);
                synchronized (FILES) {
                    // Replaced or cancelled while the provider answered its query or opened its stream.
                    if (ticket != copyTicket) throw new Refusal("read_failed");
                    copyStream = watched;
                    copyId = sendId;
                }
                ScheduledFuture<?> watch = scheduler.scheduleWithFixedDelay(watched::cutIfStalled, 1, 1,
                    TimeUnit.SECONDS);
                try {
                    copied = SendPrep.copy(watched, out, SendPrep.cap(usable));
                } finally {
                    watch.cancel(false);
                    synchronized (FILES) {
                        if (copyStream == watched) {
                            copyStream = null;
                            copyId = null;
                        }
                    }
                }
            } catch (SendPrep.TooLarge e) {
                throw new Refusal(SendPrep.overCap(e.cap));
            }
            if (copied.size < 1) throw new Refusal("not_media");
            ContentSniff.Type type;
            try (RandomAccessFile raf = new RandomAccessFile(out, "r")) {
                type = ContentSniff.sniffFile(ByteSource.of(raf));
            }
            if (type == null) throw new Refusal("not_media");
            SendFile f = new SendFile(sendId, out, SendPrep.nameFrom(src.displayName, src.path), type.mime,
                copied.size, copied.sha256());
            boolean reducible = reducible(f, type.family, threshold, copied.head());
            synchronized (FILES) {
                if (ticket != copyTicket) throw new Refusal("read_failed");
                keepPrepared(f);
            }
            out = null;
            call.resolve(preparedJson(f, type.family, reducible));
        } catch (Refusal r) {
            call.reject(r.code, r.code);
        } catch (IOException | RuntimeException e) {
            // Any fault of a provider's cursor or stream still answers the call.
            Log.w(TAG, "prepareSend: " + e);
            call.reject("read_failed", "read_failed");
        } finally {
            if (out != null) deleteQuietly(out);
        }
    }

    /**
     * The rules of ReduceMath.reducible, the decoder's bounds read only for
     * a picture above the threshold; an animated WebP is never reducible.
     */
    private static boolean reducible(SendFile f, String family, long threshold, byte[] head) {
        if (!"image".equals(family) || threshold < 0 || f.size <= threshold) return false;
        if (ReduceMath.animatedWebp(head)) return false;
        int[] wh = ImageReducer.bounds(f.file);
        return ReduceMath.reducible(family, f.mime, f.size, threshold, wh[0], wh[1]);
    }

    /**
     * Writes the shrunk copy of the file prepared as sendId, then makes it
     * the prepared file only if that file is still the one prepared: a
     * cancel or another file during the work drops the result.
     */
    private void shrink(PluginCall call, String sendId) {
        SendFile in;
        synchronized (FILES) {
            in = prepared != null && prepared.sendId.equals(sendId) ? prepared : null;
        }
        if (in == null) {
            call.reject("unknown_send", "unknown_send");
            return;
        }
        SendFile reduced = null;
        try {
            File outDir = TransferCache.dir(workDir(), TransferCache.OUT);
            String early = SendPrep.precheck(in.size, outDir.getUsableSpace());
            if (early != null) throw new Refusal(early);
            byte[] id = new byte[SEND_ID_BYTES];
            RANDOM.nextBytes(id);
            reduced = ImageReducer.reduce(in, TransferSender.hex(id), outDir);
            synchronized (FILES) {
                if (prepared != in) throw new Refusal("unknown_send");
                keepPrepared(reduced);
            }
            SendFile kept = reduced;
            reduced = null;
            call.resolve(preparedJson(kept, "image", false));
        } catch (Refusal r) {
            call.reject(r.code, r.code);
        } catch (IOException | RuntimeException | OutOfMemoryError e) {
            // A photo too large to decode in memory ends like an unreadable one; the original stays prepared.
            Log.w(TAG, "reduceImage: " + e);
            call.reject("read_failed", "read_failed");
        } finally {
            if (reduced != null) deleteQuietly(reduced.file);
        }
    }

    /** What prepareSend and reduceImage resolve for f. */
    private static JSObject preparedJson(SendFile f, String family, boolean reducible) {
        JSObject ret = new JSObject();
        ret.put("sendId", f.sendId);
        ret.put("name", f.name);
        ret.put("mime", f.mime);
        ret.put("kind", family);
        ret.put("size", f.size);
        ret.put("reducible", reducible);
        return ret;
    }

    /** The newest prepared file replaces the previous one, whose copy is deleted unless it is armed. */
    private static void keepPrepared(SendFile f) {
        synchronized (FILES) {
            SendFile old = prepared;
            prepared = f;
            if (old != null && old != armedFile) deleteQuietly(old.file);
        }
    }

    /** Where the bytes of a file to send come from, with what the provider tells about it. */
    private static final class Source {
        final Opener opener;
        final String displayName;
        final String path;
        /** The provider's size, or -1 when it gives none. */
        final long size;

        Source(Opener opener, String displayName, String path, long size) {
            this.opener = opener;
            this.displayName = displayName;
            this.path = path;
            this.size = size;
        }

        InputStream open() throws IOException {
            InputStream in = opener.open();
            if (in == null) throw new IOException("no stream");
            return in;
        }
    }

    private interface Opener {
        InputStream open() throws IOException;
    }

    /** A refusal of prepareSend named by its reject code. */
    private static final class Refusal extends Exception {
        private static final long serialVersionUID = 1L;
        final String code;

        Refusal(String code) {
            super(code, null, false, false);
            this.code = code;
        }
    }

    /**
     * A content:// URI through the ContentResolver (its display name and
     * size read from OpenableColumns), or a local file under the app's own
     * folders (files, cache and their external twins); anything else is
     * uri_not_allowed.
     */
    private Source source(String text) throws Refusal {
        Uri uri = Uri.parse(text);
        String scheme = uri.getScheme();
        if (ContentResolver.SCHEME_CONTENT.equals(scheme)) {
            ContentResolver resolver = getContext().getContentResolver();
            String name = null;
            long size = -1;
            try (Cursor c = resolver.query(uri,
                new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, null, null, null)) {
                if (c != null && c.moveToFirst()) {
                    int n = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    int s = c.getColumnIndex(OpenableColumns.SIZE);
                    if (n >= 0 && !c.isNull(n)) name = c.getString(n);
                    if (s >= 0 && !c.isNull(s)) size = c.getLong(s);
                }
            } catch (RuntimeException e) {
                Log.w(TAG, "columns of " + scheme + ": " + e);
            }
            return new Source(() -> resolver.openInputStream(uri), name, uri.getLastPathSegment(), size);
        }
        File f = null;
        if (ContentResolver.SCHEME_FILE.equals(scheme) && uri.getPath() != null) {
            f = new File(uri.getPath());
        } else if (scheme == null && text.startsWith("/")) {
            f = new File(text);
        }
        if (f == null || !SendPrep.allowedFile(f, localRoots())) throw new Refusal("uri_not_allowed");
        File file = f;
        return new Source(() -> new FileInputStream(file), null, file.getPath(), file.isFile() ? file.length() : -1);
    }

    private List<File> localRoots() {
        Context ctx = getContext();
        return new ArrayList<>(Arrays.asList(ctx.getFilesDir(), ctx.getCacheDir(), ctx.getExternalFilesDir(null),
            ctx.getExternalCacheDir()));
    }

    private File workDir() {
        return new File(getContext().getNoBackupFilesDir(), WORK_DIR);
    }

    /** The ids whose files a sweep keeps: the prepared and armed copies, the receiver's session. */
    private static Set<String> liveIds() {
        Set<String> ids = new HashSet<>(ReceiveSlot.liveIds());
        synchronized (FILES) {
            if (prepared != null) ids.add(prepared.sendId);
            if (armedFile != null) ids.add(armedFile.sendId);
            if (copyId != null) ids.add(copyId);
        }
        return ids;
    }

    /** Reads, never asks, the storage grant the saver needs below API 29. */
    private static boolean storageGranted(Context app) {
        return ContextCompat.checkSelfPermission(app, Manifest.permission.WRITE_EXTERNAL_STORAGE)
            == PackageManager.PERMISSION_GRANTED;
    }

    /** Rejects « removed » in a -PnoNfcTransfer build; true when it did. */
    private boolean removed(PluginCall call) {
        if (!BuildConfig.NFC_TRANSFER) {
            call.reject("removed", "removed");
            return true;
        }
        return false;
    }

    /** The name the settings give, or the phone's own when they give none. */
    private String deviceNameOr(String fromSettings) {
        String s = fromSettings == null ? "" : fromSettings.trim();
        return s.isEmpty() ? phoneName(getContext()) : s;
    }

    /** Android's device name (Settings.Global « device_name »), else the model. */
    private static String phoneName(Context ctx) {
        String name = null;
        try {
            name = Settings.Global.getString(ctx.getContentResolver(), "device_name");
        } catch (RuntimeException e) {
            // A settings provider that refuses leaves the model.
        }
        if (name == null || name.trim().isEmpty()) name = Build.MODEL;
        return name == null ? "" : name.trim();
    }

    private static void deleteQuietly(File f) {
        if (f != null && !f.delete() && f.exists()) Log.w(TAG, "cannot delete " + f.getName());
    }

    // ------------------------------------------------------------------
    // Events

    private static JSObject event(String type, String role) {
        JSObject ev = new JSObject();
        ev.put("type", type);
        ev.put("role", role);
        return ev;
    }

    /** Records ev in its role's state and sends it to the plugin loaded last, not retained. */
    private static void emit(RoleState role, String type, JSObject ev) {
        role.on(type, ev);
        NfcTransferPlugin p = current;
        if (p != null) p.notifyListeners("transfer", ev);
    }

    /** The « link » event of a file above the threshold that goes over NFC: link nfc, no fallback, its reason. */
    private static JSObject nfcLink(String role, String reason) {
        JSObject ev = event("link", role);
        ev.put("link", LinkChoice.NFC);
        ev.put("fallback", false);
        ev.put("reason", reason);
        return ev;
    }

    private static void buzz() {
        Context ctx = appContext;
        if (ctx != null) TransferBuzz.done(ctx);
    }

    /**
     * The sender's events, as the TypeScript TransferEvent union names
     * them. Once muted (its sender replaced by armSend), it reports nothing
     * more, so the send screen sees only the events of the file armed now.
     */
    private static final class SendEvents implements SenderListener {
        private final SendFile file;
        private volatile boolean muted;

        SendEvents(SendFile file) {
            this.file = file;
        }

        void mute() {
            muted = true;
        }

        /** Sends ev unless muted; true when it was sent. */
        private boolean send(String type, JSObject ev) {
            if (muted) return false;
            emit(SEND, type, ev);
            return true;
        }

        @Override
        public void connected(String sessionId, String peerName, String code, boolean resumed) {
            JSObject ev = event("connected", "send");
            ev.put("sessionId", sessionId);
            ev.put("peerName", peerName);
            ev.put("code", code);
            ev.put("resumed", resumed);
            send("connected", ev);
        }

        @Override
        public void waiting(String reason) {
            JSObject ev = event("waiting", "send");
            ev.put("reason", reason);
            send("waiting", ev);
        }

        @Override
        public void progress(long done, long total, String link) {
            JSObject ev = event("progress", "send");
            ev.put("done", done);
            ev.put("total", total);
            ev.put("link", link);
            send("progress", ev);
        }

        @Override
        public void link(String link, boolean fallback) {
            JSObject ev = event("link", "send");
            ev.put("link", link);
            ev.put("fallback", fallback);
            send("link", ev);
        }

        @Override
        public void nfcBecause(String reason) {
            send("link", nfcLink("send", reason));
        }

        @Override
        public void refused() {
            send("refused", event("refused", "send"));
        }

        @Override
        public void done() {
            JSObject ev = event("done", "send");
            ev.put("name", file.name);
            ev.put("mime", file.mime);
            ev.put("uri", JSONObject.NULL);
            if (send("done", ev)) buzz();
        }

        @Override
        public void cancelled(boolean byPeer) {
            JSObject ev = event("cancelled", "send");
            ev.put("byPeer", byPeer);
            ev.put("takeover", false);
            send("cancelled", ev);
        }

        /** A cancelled event the history tells apart: no user ended this session. */
        @Override
        public void takenOver() {
            JSObject ev = event("cancelled", "send");
            ev.put("byPeer", false);
            ev.put("takeover", true);
            send("cancelled", ev);
        }

        @Override
        public void failed(String reason) {
            JSObject ev = event("failed", "send");
            ev.put("reason", reason);
            send("failed", ev);
        }
    }

    /** The receiver's events, as the TypeScript TransferEvent union names them. */
    private static final class ReceiveEvents implements ReceiverListener {

        @Override
        public void connected(String sessionId, String peerName, String code, boolean resumed) {
            JSObject ev = event("connected", "receive");
            ev.put("sessionId", sessionId);
            ev.put("peerName", peerName);
            ev.put("code", code);
            ev.put("resumed", resumed);
            emit(RECEIVE, "connected", ev);
        }

        @Override
        public void offer(String sessionId, String name, String mime, String family, long size, String peerName,
            String code, boolean tooLarge, boolean wifiOffered, String suggestedLink, String wifiReason) {
            JSObject ev = event("offer", "receive");
            ev.put("sessionId", sessionId);
            ev.put("name", name);
            ev.put("mime", mime);
            ev.put("family", family);
            ev.put("size", size);
            ev.put("peerName", peerName);
            ev.put("code", code);
            ev.put("tooLarge", tooLarge);
            ev.put("wifiOffered", wifiOffered);
            ev.put("suggestedLink", suggestedLink);
            ev.put("wifiReason", wifiReason == null ? JSONObject.NULL : wifiReason);
            emit(RECEIVE, "offer", ev);
        }

        @Override
        public void waiting(String reason) {
            JSObject ev = event("waiting", "receive");
            ev.put("reason", reason);
            emit(RECEIVE, "waiting", ev);
        }

        @Override
        public void progress(long done, long total, String link) {
            JSObject ev = event("progress", "receive");
            ev.put("done", done);
            ev.put("total", total);
            ev.put("link", link);
            emit(RECEIVE, "progress", ev);
        }

        @Override
        public void link(String link, boolean fallback) {
            JSObject ev = event("link", "receive");
            ev.put("link", link);
            ev.put("fallback", fallback);
            emit(RECEIVE, "link", ev);
        }

        @Override
        public void nfcBecause(String reason) {
            emit(RECEIVE, "link", nfcLink("receive", reason));
        }

        @Override
        public void done(Saver.Saved s) {
            JSObject ev = event("done", "receive");
            ev.put("name", s.name);
            ev.put("mime", s.mime);
            ev.put("uri", s.uri == null ? JSONObject.NULL : s.uri);
            emit(RECEIVE, "done", ev);
            buzz();
        }

        @Override
        public void failed(String reason) {
            JSObject ev = event("failed", "receive");
            ev.put("reason", reason);
            emit(RECEIVE, "failed", ev);
        }

        @Override
        public void cancelled(boolean byPeer) {
            JSObject ev = event("cancelled", "receive");
            ev.put("byPeer", byPeer);
            emit(RECEIVE, "cancelled", ev);
        }
    }

    /**
     * What getState answers for one role: the type of its last event (a
     * « link » event changes only wifiReason, the reason of the last one
     * that carries one), the reason of the last waiting or failed, the last
     * progress, the peer and code of the last connected, and the last
     * offer. A connected event of another session starts the figures over.
     */
    static final class RoleState {
        private final String role;
        private String sessionId;
        private String state;
        private String reason;
        private long done;
        private long total;
        private String peerName;
        private String code;
        private JSObject offer;
        private String wifiReason;

        RoleState(String role) {
            this.role = role;
            reset(role.equals("send") ? "armed" : "waiting", 0);
        }

        synchronized void reset(String initial, long totalBytes) {
            sessionId = null;
            state = initial;
            reason = null;
            done = 0;
            total = totalBytes;
            peerName = null;
            code = null;
            offer = null;
            wifiReason = null;
        }

        synchronized void on(String type, JSObject ev) {
            switch (type) {
                case "connected": {
                    String id = ev.getString("sessionId");
                    if (id != null && !id.equals(sessionId)) {
                        done = 0;
                        offer = null;
                        wifiReason = null;
                    }
                    sessionId = id;
                    peerName = ev.getString("peerName");
                    code = ev.getString("code");
                    break;
                }
                case "offer":
                    offer = ev;
                    sessionId = ev.getString("sessionId");
                    total = ev.optLong("size", total);
                    break;
                case "progress":
                    done = ev.optLong("done", done);
                    total = ev.optLong("total", total);
                    break;
                case "waiting":
                case "failed":
                    reason = ev.getString("reason");
                    break;
                case "link":
                    if (ev.has("reason")) wifiReason = ev.getString("reason");
                    return;
                default:
                    break;
            }
            state = type;
        }

        synchronized JSObject snapshot(String currentId) {
            JSObject o = new JSObject();
            o.put("sessionId", currentId != null ? currentId : sessionId == null ? JSONObject.NULL : sessionId);
            o.put("state", state);
            o.put("reason", reason == null ? JSONObject.NULL : reason);
            o.put("done", done);
            o.put("total", total);
            o.put("peerName", peerName == null ? JSONObject.NULL : peerName);
            o.put("code", code == null ? JSONObject.NULL : code);
            o.put("wifiReason", wifiReason == null ? JSONObject.NULL : wifiReason);
            if (role.equals("receive")) o.put("offer", offer == null ? JSONObject.NULL : offer);
            return o;
        }

        /**
         * The snapshot of session currentId with accepted added: the figures
         * recorded when they are that session's, else the role's start
         * (« waiting », nothing known yet), so another session's offer or
         * progress never shows under its id.
         */
        synchronized JSObject snapshotOf(String currentId, boolean accepted) {
            JSObject o;
            if (currentId != null && currentId.equals(sessionId)) {
                o = snapshot(currentId);
            } else {
                o = new JSObject();
                o.put("sessionId", currentId == null ? JSONObject.NULL : currentId);
                o.put("state", "waiting");
                o.put("reason", JSONObject.NULL);
                o.put("done", 0);
                o.put("total", 0);
                o.put("peerName", JSONObject.NULL);
                o.put("code", JSONObject.NULL);
                o.put("wifiReason", JSONObject.NULL);
                o.put("offer", JSONObject.NULL);
            }
            o.put("accepted", accepted);
            return o;
        }
    }
}
