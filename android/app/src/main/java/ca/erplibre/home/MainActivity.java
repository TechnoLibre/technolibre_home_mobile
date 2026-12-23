package ca.erplibre.home;

import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.res.Configuration;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginHandle;

import android.util.Log;

import ca.erplibre.home.call.CallPlugin;
import ca.erplibre.home.card.CardActionsPlugin;
import ca.erplibre.home.map.CompassPlugin;
import ca.erplibre.home.map.MapTilesPlugin;
import ca.erplibre.home.media.MediaLibraryPlugin;
import ca.erplibre.home.media.MediaPlayerPlugin;
import ca.erplibre.home.nfc.NfcPlugin;
import ca.erplibre.home.nfctransfer.NfcTransferPlugin;
import ca.erplibre.home.notefile.NoteFilePlugin;
import ca.erplibre.home.share.NoteSharePlugin;
import ca.erplibre.home.streamdeck.DeckPowerOptions;
import ca.erplibre.home.streamdeck.StreamDeckPlugin;
import ca.erplibre.home.track.TrackRecorderPlugin;

public class MainActivity extends BridgeActivity {
    /** The phase 0 call probe of a -PcallSpike build; null in any other (CallProbeHook). */
    private final CallProbeHook callProbe = CallProbeHook.load();

    @Override
    public void onCreate(Bundle savedInstanceState) {
        Intent launch = getIntent();
        applyLockScreenPolicy(launch == null ? null : launch.getAction(), isDeckWake(launch));
        // The Answer of a call notification; read after isDeckWake, the guarded first read of the extras.
        CallPlugin.takeAnswer(this, launch);
        if (callProbe != null) {
            callProbe.onIntent(this, launch, true);
            registerPlugin(callProbe.plugin());
        }
        registerPlugin(CallPlugin.class);
        registerPlugin(RawHttpPlugin.class);
        registerPlugin(SshPlugin.class);
        registerPlugin(ChatSocketPlugin.class);
        registerPlugin(ChatFilePlugin.class);
        // Whisper plugin pulls in libwhisper_jni.so / libggml.so. When the
        // dev fast-path BUNDLE_SKIP_WHISPER=1 build was used, those libs
        // are absent — registering the plugin would crash on the static
        // System.loadLibrary inside WhisperLib. Gate it on the build flag.
        if (!BuildConfig.SKIP_WHISPER) {
            try {
                @SuppressWarnings("unchecked")
                Class<? extends Plugin> cls =
                    (Class<? extends Plugin>) Class.forName("ca.erplibre.home.WhisperPlugin");
                registerPlugin(cls);
            } catch (Throwable t) {
                Log.w("MainActivity",
                    "WhisperPlugin not available: " + t.getMessage());
            }
        }
        registerPlugin(MarianPlugin.class);
        registerPlugin(OcrPlugin.class);
        registerPlugin(NetworkScanPlugin.class);
        registerPlugin(DeviceStatsPlugin.class);
        registerPlugin(StreamDeckPlugin.class);
        registerPlugin(FaceDetectionPlugin.class);
        registerPlugin(KeepAwakePlugin.class);
        registerPlugin(SmsGatewayPlugin.class);
        registerPlugin(NoteSyncPlugin.class);
        registerPlugin(ChatPushPlugin.class);
        registerPlugin(NfcPlugin.class);
        registerPlugin(NoteSharePlugin.class);
        registerPlugin(QrScanPlugin.class);
        registerPlugin(CardActionsPlugin.class);
        registerPlugin(NoteFilePlugin.class);
        registerPlugin(TrackRecorderPlugin.class);
        registerPlugin(MapTilesPlugin.class);
        registerPlugin(CompassPlugin.class);
        registerPlugin(HardwarePlugin.class);
        registerPlugin(SecurityPlugin.class);
        registerPlugin(MediaLibraryPlugin.class);
        registerPlugin(MediaPlayerPlugin.class);
        registerPlugin(NfcTransferPlugin.class);
        // A shared vCard goes to the NFC plugin only; see claimSharedContact.
        NfcPlugin.claimSharedContact(getIntent());
        // An activity rebuilt from saved state gets its original intent
        // back; its NDEF message or shared vCard already reached the web
        // layer, so the NFC plugin must not emit it again.
        if (savedInstanceState != null) NfcPlugin.markLaunchHandled(getIntent());
        super.onCreate(savedInstanceState);
        // android.loggingBehavior is "none", which also stops Capacitor
        // forwarding the web console to logcat; on a debuggable build this
        // client forwards it again, and nothing else. See ConsoleLogChromeClient.
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            getBridge().getWebView().setWebChromeClient(new ConsoleLogChromeClient(getBridge()));
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        boolean deckWake = isDeckWake(intent);
        CallPlugin.takeAnswer(this, intent);
        NfcPlugin.claimSharedContact(intent);
        super.onNewIntent(intent);
        // singleTask: a USB attach or a wake-on-key-press relaunch reaches
        // the running activity here, before it resumes.
        applyLockScreenPolicy(intent.getAction(), deckWake);
        if (callProbe != null) callProbe.onIntent(this, intent, false);
    }

    /**
     * Tells each user of picture-in-picture its entry and exit: the media
     * player, whose video then fills the PiP window, and, in a -PcallSpike
     * build, the call probe, whose page then shows the remote video alone.
     * Called by the system from API 26 only.
     */
    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        MediaPlayerPlugin player = mediaPlayer();
        if (player != null) player.onPipModeChanged(isInPictureInPictureMode);
        if (callProbe != null) callProbe.onPipModeChanged(isInPictureInPictureMode);
    }

    /**
     * The person leaves the app (Home, another app): the media player
     * enters picture-in-picture there on API 26 to 30 while a video plays;
     * from API 31 its PiP params let Android enter it alone.
     */
    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        MediaPlayerPlugin player = mediaPlayer();
        if (player != null) player.onUserLeaveHint();
    }

    /** The loaded media player plugin; null before the bridge exists or without it. */
    private MediaPlayerPlugin mediaPlayer() {
        if (getBridge() == null) return null;
        PluginHandle handle = getBridge().getPlugin("MediaPlayer");
        if (handle == null) return null;
        Plugin plugin = handle.getInstance();
        return plugin instanceof MediaPlayerPlugin ? (MediaPlayerPlugin) plugin : null;
    }

    /**
     * Hands each key event to the running button test (KeyTest), then
     * dispatches it as usual: the result is the dispatch's own, so the test
     * never consumes a key and the volume keys still change the volume.
     * Without a test, nothing is read from the event.
     */
    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (KeyTest.active()) {
            KeyTest.offer(event.getKeyCode(), event.getAction(), event.getRepeatCount(), event.isPrintingKey());
        }
        return super.dispatchKeyEvent(event);
    }

    @Override
    public void onPause() {
        super.onPause();
        if (callProbe != null) callProbe.onPause(getBridge().getWebView());
    }

    @Override
    public void onStop() {
        super.onStop();
        // Showing over the keyguard lasts for one deck launch: once the
        // screen goes off or the user leaves, the next ordinary wake lands
        // on the lock screen again.
        setOverLockScreen(false);
    }

    /**
     * Show this window over the keyguard and turn the screen on only for a
     * launch caused by the deck (USB attach, or the plugin's wake-on-key-
     * press relaunch) and only when the user turned showOverLockScreen on;
     * see DeckPowerOptions. Any other launch clears both.
     */
    private void applyLockScreenPolicy(String action, boolean deckWake) {
        setOverLockScreen(DeckPowerOptions.of(this).showOverLockScreenFor(action, deckWake));
    }

    /**
     * The intent's EXTRA_DECK_WAKE, false when absent or unreadable. It is
     * the activity's first read of the extras, which any app can fill
     * since the activity is exported: a Parcelable of a class this app
     * lacks, or a malformed parcel, throws here and is caught. Below API 33
     * this read unparcels the whole bundle, and a bundle that failed once
     * keeps what it read before the failure, so later reads do not throw.
     */
    private static boolean isDeckWake(Intent intent) {
        if (intent == null) return false;
        try {
            return intent.getBooleanExtra(DeckPowerOptions.EXTRA_DECK_WAKE, false);
        } catch (RuntimeException e) {
            Log.w("MainActivity", "launch intent extras: " + e);
            return false;
        }
    }

    /**
     * setShowWhenLocked / setTurnScreenOn are API 27+. minSdk=24, so the
     * older path uses FLAG_SHOW_WHEN_LOCKED + FLAG_TURN_SCREEN_ON +
     * FLAG_DISMISS_KEYGUARD on the window, which has the same effect.
     */
    private void setOverLockScreen(boolean on) {
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(on);
            setTurnScreenOn(on);
        } else {
            int flags = android.view.WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                | android.view.WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                | android.view.WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD;
            if (on) getWindow().addFlags(flags);
            else getWindow().clearFlags(flags);
        }
    }

    @Override
    public void onStart() {
        super.onStart();
        // The EdgeToEdge plugin v8 auto-installs an IME insets listener in its load()
        // method that shifts the WebView up by the keyboard height. Override it here
        // (after Capacitor plugin init) with a listener that only applies system bar
        // insets, so the keyboard appears as an overlay without moving the layout.
        applyKeyboardOverlayInsetsListener();
    }

    @Override
    public void onResume() {
        super.onResume();
        if (callProbe != null) callProbe.onResume(getBridge().getWebView());
        // Re-apply the override every time the activity becomes active. When the app
        // is launched via a share intent, SendIntentActivity sits on top of
        // MainActivity; when it finishes, only onResume() is called (not onStart()).
        // Without this, the EdgeToEdge IME listener installed during the intent flow
        // can persist and shift the WebView off-screen when the keyboard opens.
        applyKeyboardOverlayInsetsListener();
    }

    /**
     * Sets the WebView's margins from the system bar insets it receives and
     * sends the page the keyboard's overlap on it (publishImeOverlap).
     *
     * Under adjustNothing, Capacitor's SystemBars listener on the decor view
     * hands its children insets whose IME is hidden and empty, so
     * keyboardVisible is false here and the bottom margin stays while the
     * keyboard shows; the branch only matters with SystemBars' insets
     * handling disabled. The overlap reads the root insets instead, which
     * keep the IME, and measures the WebView where it lies: it holds with
     * or without that margin. Each insets dispatch (the IME shown, hidden
     * or resized) sends it at once and again after the layout that follows;
     * a change of the WebView's bounds sends it when it differs. The page
     * takes it in whichever order it comes with the keyboard plugin's
     * events (KeyboardInset).
     */
    private void applyKeyboardOverlayInsetsListener() {
        View webView = getBridge().getWebView();
        ViewCompat.setOnApplyWindowInsetsListener(webView, (v, windowInsets) -> {
            Insets systemBarsInsets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            boolean keyboardVisible = windowInsets.isVisible(WindowInsetsCompat.Type.ime());
            ViewGroup.MarginLayoutParams mlp = (ViewGroup.MarginLayoutParams) v.getLayoutParams();
            mlp.topMargin = systemBarsInsets.top;
            mlp.leftMargin = systemBarsInsets.left;
            mlp.rightMargin = systemBarsInsets.right;
            mlp.bottomMargin = keyboardVisible ? 0 : systemBarsInsets.bottom;
            v.setLayoutParams(mlp);
            publishImeOverlap(v, true);
            v.post(() -> publishImeOverlap(v, false));
            return WindowInsetsCompat.CONSUMED;
        });
        if (!imeOverlapLayoutListener) {
            imeOverlapLayoutListener = true;
            webView.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> {
                if (t != ot || b != ob) publishImeOverlap(v, false);
            });
        }
    }

    /** The overlap last sent to the page, -1 before the first. */
    private int lastImeOverlap = -1;
    /** Whether the WebView's layout listener of publishImeOverlap is added (once per activity). */
    private boolean imeOverlapLayoutListener = false;

    /**
     * Sends the page the height, in CSS px, of the WebView's bottom the IME
     * covers (ImeOverlap.overlapCssPx: the root insets' IME against the
     * WebView's bottom in window coordinates), 0 while it is hidden, as
     * ImeOverlap.script. Unless forced, a value equal to the last one sent
     * is not sent again.
     */
    private void publishImeOverlap(View webView, boolean force) {
        WindowInsetsCompat root = ViewCompat.getRootWindowInsets(webView);
        View window = getWindow().getDecorView();
        int[] at = new int[2];
        webView.getLocationInWindow(at);
        int overlap = ImeOverlap.overlapCssPx(
            at[1] + webView.getHeight(),
            window.getHeight(),
            root != null ? root.getInsets(WindowInsetsCompat.Type.ime()).bottom : 0,
            root != null && root.isVisible(WindowInsetsCompat.Type.ime()),
            getResources().getDisplayMetrics().density
        );
        if (!force && overlap == lastImeOverlap) return;
        lastImeOverlap = overlap;
        getBridge().getWebView().evaluateJavascript(ImeOverlap.script(overlap), null);
    }
}
