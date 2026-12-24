package ca.erplibre.home.nfctransfer;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ComponentName;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.LocationManager;
import android.net.wifi.WifiManager;
import android.net.wifi.p2p.WifiP2pConfig;
import android.net.wifi.p2p.WifiP2pInfo;
import android.net.wifi.p2p.WifiP2pManager;
import android.nfc.NfcAdapter;
import android.nfc.cardemulation.CardEmulation;
import android.os.Build;
import android.os.Looper;
import android.os.SystemClock;

import androidx.annotation.RequiresApi;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.security.SecureRandom;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;

/**
 * The radios of the file transfer in the default build: card emulation
 * through TransferHceService, and the Wi-Fi Direct group that carries the
 * segments of a large file. A -PnoNfcTransfer build compiles
 * src/nonfctransfer's TransferRadio instead, with the same static methods
 * and none of these classes.
 *
 * Card emulation: every method answers « no » or does nothing on a phone
 * without HCE, and none throws.
 *
 * Wi-Fi Direct, Android 10 (API 29) and later only, where a group is
 * joined with its name and passphrase and no prompt on the owner's side:
 * the sender owns the group (startGroup), the receiver joins it (join).
 * Both block their calling thread, never the main thread, until the group
 * is formed (read from the connection info every INFO_POLL_MS) or the
 * timeout, and throw TransferFailure otherwise; stop removes the group and
 * a pending connect. WifiP2pManager answers on the main looper. The plugin
 * checks the permission (nearby devices from Android 13, precise location
 * before) before either is called; a SecurityException still becomes
 * wifi_denied.
 */
public final class TransferRadio {

    /** Pause between two reads of the connection info while a group forms. */
    private static final long INFO_POLL_MS = 250L;
    /** Longest wait for one WifiP2pManager answer that has no timeout of its own. */
    private static final long CALL_WAIT_MS = 5_000L;

    private static final Object LOCK = new Object();
    /** One channel for the process, made again once the framework drops it. */
    private static WifiP2pManager.Channel channel;

    private TransferRadio() {}

    // ------------------------------------------------------------------
    // Card emulation

    /** True when the phone can emulate a card (HCE). */
    public static boolean hceSupported(Context ctx) {
        return ctx.getPackageManager().hasSystemFeature(PackageManager.FEATURE_NFC_HOST_CARD_EMULATION);
    }

    /**
     * Makes TransferHceService the preferred service while activity is in
     * the foreground, so an app with a conflicting AID does not take the
     * receiver's SELECT. Android keeps no preference across a resume, so
     * the send screen calls it at each resume and unpreferHce at each pause.
     */
    public static void preferHce(Activity activity) {
        CardEmulation ce = cardEmulation(activity);
        if (ce == null) return;
        try {
            ce.setPreferredService(activity, component(activity));
        } catch (RuntimeException e) {
            // Not in the foreground, or the NFC service is gone: the default routing stays.
        }
    }

    /** Undoes preferHce; called from the send screen's pause. */
    public static void unpreferHce(Activity activity) {
        CardEmulation ce = cardEmulation(activity);
        if (ce == null) return;
        try {
            ce.unsetPreferredService(activity);
        } catch (RuntimeException e) {
            // The NFC service is gone, and with it the preference.
        }
    }

    /**
     * True when the NFC service routes the ERPLibre AID to
     * TransferHceService. False when another service owns the AID, the
     * routing table overflowed, the user turned the service off in the
     * system NFC settings, or the phone has no HCE.
     */
    public static boolean hceRouted(Context ctx) {
        CardEmulation ce = cardEmulation(ctx);
        if (ce == null) return false;
        try {
            return ce.isDefaultServiceForAid(component(ctx), TransferProtocol.AID_HEX);
        } catch (RuntimeException e) {
            return false;
        }
    }

    private static ComponentName component(Context ctx) {
        return new ComponentName(ctx, TransferHceService.class);
    }

    /** The card emulation of the default adapter, or null without NFC or HCE. */
    private static CardEmulation cardEmulation(Context ctx) {
        if (!hceSupported(ctx)) return null;
        NfcAdapter adapter = NfcAdapter.getDefaultAdapter(ctx);
        if (adapter == null) return null;
        try {
            return CardEmulation.getInstance(adapter);
        } catch (UnsupportedOperationException e) {
            return null;
        }
    }

    // ------------------------------------------------------------------
    // Wi-Fi Direct

    /**
     * True when this phone can own or join a group now: Android 10 or
     * later, Wi-Fi Direct hardware, Wi-Fi on, and on Android 10 to 12 the
     * location services on (several Wi-Fi P2P calls fail there without
     * them, and only after a long timeout). The permission is not checked.
     */
    public static boolean wifiReady(Context ctx) {
        return wifiBlock(ctx) == WifiReason.NONE;
    }

    /**
     * Why this phone cannot own or join a group now (WifiAccess.block over
     * the version, the hardware, the Wi-Fi and the location services), or
     * WifiReason.NONE; a system service that fails counts as no Wi-Fi
     * Direct. The permission is not checked.
     */
    public static int wifiBlock(Context ctx) {
        int sdk = Build.VERSION.SDK_INT;
        if (!WifiAccess.supported(sdk)) return WifiReason.RECEIVER_OLD;
        boolean feature;
        boolean wifiOn;
        try {
            feature = ctx.getPackageManager().hasSystemFeature(PackageManager.FEATURE_WIFI_DIRECT);
            WifiManager wm = (WifiManager) ctx.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            wifiOn = wm != null && wm.isWifiEnabled();
        } catch (RuntimeException e) {
            return WifiReason.NO_WIFI_DIRECT;
        }
        return WifiAccess.block(sdk, feature, wifiOn, !locationOff(ctx));
    }

    /** Android 10 to 12 with the location services off: Wi-Fi Direct cannot be used, the screen says why. */
    public static boolean locationOff(Context ctx) {
        int sdk = Build.VERSION.SDK_INT;
        if (!WifiAccess.supported(sdk) || sdk >= WifiAccess.NEARBY_SDK) return false;
        try {
            LocationManager lm = (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
            return lm != null && !lm.isLocationEnabled();
        } catch (RuntimeException e) {
            return false;
        }
    }

    /**
     * Removes any group of ours, creates one with a random name and
     * passphrase (not persistent), waits until it is formed with this phone
     * as owner, and binds a server socket to the owner's address only.
     */
    public static WifiGroup startGroup(Context ctx, SecureRandom rnd, long timeoutMs) throws TransferFailure {
        if (!WifiAccess.supported(Build.VERSION.SDK_INT)) throw new TransferFailure("wifi_failed");
        try {
            return Api29.startGroup(ctx.getApplicationContext(), rnd, timeoutMs);
        } catch (TransferFailure e) {
            stop(ctx);
            throw e;
        }
    }

    /** Joins the group named ssid with pass, waits until it is formed, then connects to port of its owner. */
    public static Socket join(Context ctx, String ssid, String pass, int port, long timeoutMs) throws TransferFailure {
        if (!WifiAccess.supported(Build.VERSION.SDK_INT)) throw new TransferFailure("wifi_failed");
        try {
            return Api29.join(ctx.getApplicationContext(), ssid, pass, port, timeoutMs);
        } catch (TransferFailure e) {
            stop(ctx);
            throw e;
        }
    }

    /** Removes our group and cancels a pending connect; answers at once, never throws. */
    public static void stop(Context ctx) {
        WifiP2pManager m = manager(ctx);
        if (m == null) return;
        try {
            WifiP2pManager.Channel ch = channel(ctx, m);
            m.removeGroup(ch, null);
            m.cancelConnect(ch, null);
        } catch (RuntimeException e) {
            // The framework dropped the channel: there is no group of ours left.
        }
    }

    private static WifiP2pManager manager(Context ctx) {
        try {
            return (WifiP2pManager) ctx.getApplicationContext().getSystemService(Context.WIFI_P2P_SERVICE);
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static WifiP2pManager.Channel channel(Context ctx, WifiP2pManager m) {
        synchronized (LOCK) {
            if (channel == null) {
                channel = m.initialize(ctx.getApplicationContext(), Looper.getMainLooper(), () -> {
                    synchronized (LOCK) {
                        channel = null;
                    }
                });
            }
            return channel;
        }
    }

    /** The calls that need API 29: WifiP2pConfig.Builder, and a join without the owner's prompt. */
    @RequiresApi(29)
    private static final class Api29 {

        private Api29() {}

        @SuppressLint("MissingPermission")
        private static WifiGroup startGroup(Context ctx, SecureRandom rnd, long timeoutMs) throws TransferFailure {
            long deadline = SystemClock.elapsedRealtime() + timeoutMs;
            WifiP2pManager m = manager(ctx);
            if (m == null) throw new TransferFailure("wifi_failed");
            WifiP2pManager.Channel ch = channel(ctx, m);
            // A group left by an earlier session makes createGroup answer BUSY.
            answer(l -> m.removeGroup(ch, l), CALL_WAIT_MS, false);
            String ssid = WifiAccess.newSsid(rnd);
            String pass = WifiAccess.newPassphrase(rnd);
            WifiP2pConfig config = config(ssid, pass);
            answer(l -> m.createGroup(ch, config, l), timeoutMs, true);
            WifiP2pInfo info = formed(m, ch, true, deadline);
            try {
                return new WifiGroup(ssid, pass, new ServerSocket(0, 1, info.groupOwnerAddress));
            } catch (IOException e) {
                throw new TransferFailure("wifi_failed", e);
            }
        }

        @SuppressLint("MissingPermission")
        private static Socket join(Context ctx, String ssid, String pass, int port, long timeoutMs)
            throws TransferFailure {
            long deadline = SystemClock.elapsedRealtime() + timeoutMs;
            WifiP2pManager m = manager(ctx);
            if (m == null) throw new TransferFailure("wifi_failed");
            WifiP2pManager.Channel ch = channel(ctx, m);
            WifiP2pConfig config = config(ssid, pass);
            answer(l -> m.connect(ch, config, l), timeoutMs, true);
            WifiP2pInfo info = formed(m, ch, false, deadline);
            Socket s = new Socket();
            try {
                s.connect(new InetSocketAddress(info.groupOwnerAddress, port), TransferProtocol.WIFI_CONNECT_TIMEOUT_MS);
                return s;
            } catch (IOException e) {
                try {
                    s.close();
                } catch (IOException ignored) {
                    // Nothing more to release.
                }
                throw new TransferFailure("wifi_failed", e);
            }
        }

        private static WifiP2pConfig config(String ssid, String pass) throws TransferFailure {
            try {
                return new WifiP2pConfig.Builder().setNetworkName(ssid).setPassphrase(pass)
                    .enablePersistentMode(false).build();
            } catch (IllegalArgumentException e) {
                throw new TransferFailure("wifi_failed", e);
            }
        }

        /**
         * Runs one WifiP2pManager call and waits for its listener. required:
         * a failure, or no answer within timeoutMs, is a TransferFailure;
         * otherwise the outcome is ignored. A SecurityException is wifi_denied.
         */
        private static void answer(Consumer<WifiP2pManager.ActionListener> call, long timeoutMs, boolean required)
            throws TransferFailure {
            CountDownLatch done = new CountDownLatch(1);
            boolean[] ok = {false};
            try {
                call.accept(new WifiP2pManager.ActionListener() {
                    @Override
                    public void onSuccess() {
                        ok[0] = true;
                        done.countDown();
                    }

                    @Override
                    public void onFailure(int reason) {
                        done.countDown();
                    }
                });
            } catch (SecurityException e) {
                throw new TransferFailure("wifi_denied", e);
            } catch (RuntimeException e) {
                if (required) throw new TransferFailure("wifi_failed", e);
                return;
            }
            boolean answered = await(done, timeoutMs);
            if (required && (!answered || !ok[0])) throw new TransferFailure("wifi_failed");
        }

        /** Reads the connection info until a group is formed with this phone as owner (or as client), or deadline. */
        private static WifiP2pInfo formed(WifiP2pManager m, WifiP2pManager.Channel ch, boolean owner, long deadline)
            throws TransferFailure {
            while (SystemClock.elapsedRealtime() < deadline) {
                CountDownLatch got = new CountDownLatch(1);
                WifiP2pInfo[] info = {null};
                try {
                    m.requestConnectionInfo(ch, i -> {
                        info[0] = i;
                        got.countDown();
                    });
                } catch (RuntimeException e) {
                    throw new TransferFailure("wifi_failed", e);
                }
                await(got, CALL_WAIT_MS);
                WifiP2pInfo i = info[0];
                if (i != null && i.groupFormed && i.isGroupOwner == owner && i.groupOwnerAddress != null) return i;
                try {
                    Thread.sleep(INFO_POLL_MS);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new TransferFailure("wifi_failed", e);
                }
            }
            throw new TransferFailure("wifi_failed");
        }

        private static boolean await(CountDownLatch latch, long ms) throws TransferFailure {
            try {
                return latch.await(ms, TimeUnit.MILLISECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new TransferFailure("wifi_failed", e);
            }
        }
    }
}
