package ca.erplibre.home;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraManager;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.function.Supplier;

/**
 * The phone's hardware beyond DeviceStatsPlugin: the torch, the cameras,
 * the vibrator, the audio devices, the hardware present, the screen and
 * sound settings, the microphones with their level meter, the buttons
 * with their live test, the USB port and the speaker test.
 *
 * Torch: getTorch describes the flash of the first camera that has one;
 * setTorch switches it, at a strength on API 33+ when the flash has more
 * than one level, and rejects {@code no_flash} without a flash and
 * {@code torch_unavailable} while a camera holds it. No CAMERA permission
 * is needed. The state shown comes only from the {@code torch} event
 * {@code {cameraId, state, level}}: Android sends the current state when
 * the watch registers, then each change, whoever makes it.
 *
 * Watches: startTorchWatch / startAudioWatch take an {@code owner}, one per
 * page, and the callback stays registered while one owner remains, so a
 * page's late stop after the next page's start leaves the watch running.
 * A missing owner rejects {@code missing_owner}. The callbacks are removed
 * while the activity is paused and registered again at the resume for a
 * non-empty owner set; the destruction forgets the owners. None of these
 * hooks, nor stopTorchWatch, switches the torch: it stays as the user set
 * it when a page is left. Callbacks run on the main looper. Events are not
 * retained.
 *
 * openCameraPreview({cameraId, labels?: {title, back}}) shows the live
 * preview of one camera in CameraPreviewActivity. The CAMERA permission
 * (alias "camera") is asked by this method only, once per call and only
 * when not granted; a refusal rejects {@code CAMERA_DENIED} or
 * {@code CAMERA_BLOCKED} as QrScanPlugin.refusalCode decides, and is never
 * asked again by itself. It resolves when the screen is left, and rejects
 * {@code UNAVAILABLE} without an id or when CameraX cannot open the camera.
 *
 * Vibrator: vibrate plays one pulse, vibratePattern the three pulses of
 * {@link HardwareMath#PATTERN_TIMINGS}, startVibration a waveform looped
 * until stopVibration; each start rejects {@code no_vibrator} without a
 * vibrator. The loop also ends by itself after
 * {@link HardwareMath#HOLD_MAX_MS}, at the pause and at the destruction,
 * so a page that never sends its stop leaves no motor running; a start
 * while paused resolves without vibrating. A stop
 * while no hold runs does nothing: it never cuts a pulse or a pattern.
 *
 * listCameras, getVibrator, listAudioDevices (event {@code audioDevices}
 * with the full list at each change while watched) and getPresences read
 * through {@link HardwareReader}, which holds every API newer than minSdk.
 *
 * Device sheet: getDisplay, getBatteryHardware, getChip, getMemory and
 * getBootState read once per call through {@link DeviceInfoReader}, with
 * no permission; a reader that throws, or finds no display or no
 * ActivityManager, rejects {@code read_failed}. Capacitor runs plugin
 * methods off the main thread, which the getprop fallback of the boot
 * state relies on.
 *
 * openDeveloperSettings starts Android's developer options screen
 * (ACTION_APPLICATION_DEVELOPMENT_SETTINGS) and resolves at once; it
 * rejects {@code no_settings} when no activity takes the intent.
 *
 * Screen: getScreenSettings reads {@link ScreenSettings#read} like the
 * device sheet. setScreenBrightness({value?, auto?}) writes the automatic
 * mode, then the level clamped to 0..BRIGHTNESS_MAX, or up to the
 * current level when a wider scale puts it above; it rejects
 * {@code missing_value} without either, {@code no_permission} without the
 * WRITE_SETTINGS special access and {@code write_failed} when the system
 * refuses. openWriteSettings opens the app's page of that access
 * (ACTION_MANAGE_WRITE_SETTINGS) and resolves at once, rejecting
 * {@code no_settings} like openDeveloperSettings. startScreenWatch /
 * stopScreenWatch follow the owner rule of the other watches and the same
 * pause and resume; the watch sends {@code screenSettings} with the whole
 * reading when a shown setting changes, and {@code ambientLight}
 * {@code {lux}} from the light sensor.
 *
 * Sound: getSoundSettings reads {@link SoundSettings#read} like the
 * device sheet. setStreamVolume({stream, value}) sets one stream, clamped
 * to its bounds, without showing Android's volume panel;
 * setRingerMode({mode}) sets normal, vibrate or silent;
 * setMicrophoneMute({muted}) mutes the phone's microphone. They reject
 * {@code missing_value} without a usable argument, {@code unknown_stream}
 * for a stream this Android lacks, {@code dnd_denied} when the change
 * would toggle Do Not Disturb without that access, {@code not_applied}
 * when the microphone keeps its state and {@code write_failed} for any
 * other refusal. openDndAccessSettings opens Android's list of the Do Not
 * Disturb access (ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS) and rejects
 * {@code no_settings} like openDeveloperSettings. startSoundWatch /
 * stopSoundWatch follow the owner rule and the pause and resume of the
 * other watches; the watch sends {@code soundSettings} with the whole
 * reading after a change.
 *
 * Microphones: listMicrophones reads {@link Microphones#list} like the
 * device sheet. startMicMeter({deviceId?}) runs one {@link MicMeter} on
 * that input device, or on the input Android picks without one, and
 * resolves {@code {meter, deviceId}}: meter numbers the run, and every
 * event of the run carries it. RECORD_AUDIO (alias "microphone") is asked
 * by the page through requestPermissions, never by this method, which
 * rejects {@code mic_denied} without it; it also rejects
 * {@code unknown_device} for an id no input has, {@code paused} while the
 * activity is paused and {@code unavailable} when no recording starts.
 * Only one meter runs: a start stops the previous one, and stopMicMeter
 * stops it, each waiting up to {@link #METER_HANDOVER_MS} for its
 * recorder to be released. The meter
 * sends {@code micLevel} {@code {meter, rmsDb, peakDb, routedDeviceId}}
 * ten times per second, routedDeviceId being the input Android actually
 * records from once known, and {@code micMeterEnded}
 * {@code {meter, reason}} when it ends by itself (time_limit, read_failed).
 * stopMicMeter, the pause and the destruction stop it without an event.
 *
 * Buttons: getButtons reads {@link Buttons#read} like the device sheet.
 * startKeyTest runs one {@link KeyTest}, replacing a running one, and
 * resolves {@code {test}}, the number its events carry: {@code keyPress}
 * {@code {test, keyCode, key, action, repeat}} for each key the activity
 * dispatches that the test relays, {@code screenPower}
 * {@code {test, screen}} when the screen goes off or on, and
 * {@code keyTestEnded} {@code {test, reason}} when it ends by itself.
 * No event is consumed: the key still does what it does. The pause does
 * not stop the test, since the power key it reports pauses the activity;
 * stopKeyTest and the destruction stop it without an event.
 *
 * USB port: getUsbPort reads {@link UsbPort#read} like the device sheet:
 * the power source and charge, the USB data link and its functions, USB
 * debugging and the USB devices and accessories plugged in. The page reads
 * it again at its own pace; there is no watch.
 *
 * Speaker test: playTestSound({sound}) plays one sound of
 * {@link SpeakerMath#SOUNDS} through a {@link SpeakerTest} and
 * startLoopback records {@link SpeakerMath#LOOP_MS} from the microphone,
 * then plays it back; each resolves {@code {run}}, the number its events
 * carry. Only one runs: a start stops the previous one and waits up to
 * {@link #SPEAKER_HANDOVER_MS} for its release, and stopSpeakerTest stops
 * it. Capacitor runs the plugin methods one at a time on its plugin
 * thread, so no other start installs its test between a start's take of
 * the previous one and its own install, as for the level meter.
 * playTestSound rejects {@code missing_value} for an unknown sound,
 * {@code no_earpiece} for the earpiece sound on a phone without one,
 * {@code busy} while the audio mode is not MODE_NORMAL (a call, another
 * communication app); startLoopback rejects {@code mic_denied} without
 * RECORD_AUDIO, which the page asks for, and {@code mic_busy} while a
 * level meter runs; both reject {@code paused} while the activity is
 * paused and {@code unavailable} when Android gives no track or
 * recorder. startMicMeter in turn rejects {@code unavailable} while the
 * loop records. The event {@code speakerTest} {@code {run, phase, reason}}
 * says each phase (recording, playing) and the end (done, or failed with
 * read_failed, write_failed or route_failed). stopSpeakerTest, the pause
 * and the destruction stop it without an event. The recording lives in
 * memory only and is zero-filled after its playback.
 *
 * Immersive: setImmersive({on}) hides the status and navigation bars
 * through {@link ImmersiveMode} on the UI thread, a swipe from an edge
 * showing them for a moment, or shows them again; it resolves once
 * applied and rejects {@code missing_value} without a boolean {@code on}.
 * The page that hides them shows them again when it closes; nothing here
 * follows the pause.
 */
@CapacitorPlugin(
        name = "HardwarePlugin",
        permissions = {
                @Permission(alias = HardwarePlugin.CAMERA, strings = { Manifest.permission.CAMERA }),
                @Permission(alias = HardwarePlugin.MICROPHONE, strings = { Manifest.permission.RECORD_AUDIO }),
        })
public class HardwarePlugin extends Plugin {

    /** Permission alias of CAMERA, needed by the preview only. */
    static final String CAMERA = "camera";

    /** Permission alias of RECORD_AUDIO, needed by the level meter and the speaker test's loop only. */
    static final String MICROPHONE = "microphone";

    /** Longest wait, in ms, for the previous meter's recorder to be released before the next one opens. */
    static final long METER_HANDOVER_MS = 300;

    /** Longest wait, in ms, for the previous speaker test to release its track and recorder. */
    static final long SPEAKER_HANDOVER_MS = 300;

    /** Key of the call data holding the camera permission state before the request. */
    private static final String STATE_BEFORE = "_cameraStateBefore";

    private final HardwareMath.WatchSet torchOwners = new HardwareMath.WatchSet();
    private final HardwareMath.WatchSet audioOwners = new HardwareMath.WatchSet();
    private final HardwareMath.WatchSet screenOwners = new HardwareMath.WatchSet();
    private final HardwareMath.WatchSet soundOwners = new HardwareMath.WatchSet();
    private final Handler handler = new Handler(Looper.getMainLooper());

    /** The registered torch callback, typed in HardwareReader; null when none. */
    private Object torchWatch;
    private AudioDeviceCallback audioWatch;
    private ScreenSettings.Watch screenWatch;
    private SoundSettings.Watch soundWatch;
    private boolean paused;

    /** The running level meter; null when none. */
    private MicMeter meter;
    /** Number of the running meter, 0 when none; each start takes the next. */
    private int meterId;
    private int meterSeq;

    /** The running key test; null when none. */
    private KeyTest keyTest;
    /** Number of the running key test, 0 when none; each start takes the next. */
    private int keyTestId;
    private int keyTestSeq;

    /** The running speaker test; null when none. */
    private SpeakerTest speaker;
    /** Number of the running speaker test, 0 when none; each start takes the next. */
    private int speakerId;
    private int speakerSeq;

    /** True from startVibration until its stop, its cap, a pulse or pattern, the pause or the destruction. */
    private boolean holding;
    /** Posted on {@link #handler} at each startVibration: ends the hold after HOLD_MAX_MS. */
    private final Runnable holdCap = this::endHold;

    private CameraManager cameraManager() {
        return (CameraManager) getContext().getSystemService(Context.CAMERA_SERVICE);
    }

    private AudioManager audioManager() {
        return (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
    }

    // ── Torch ────────────────────────────────────────────────────────────────

    @PluginMethod
    public void getTorch(PluginCall call) {
        call.resolve(HardwareReader.torchInfo(cameraManager()));
    }

    @PluginMethod
    public void setTorch(PluginCall call) {
        CameraManager cm = cameraManager();
        String id = HardwareReader.torchCameraId(cm);
        if (id == null) {
            call.reject("This phone has no flash", "no_flash");
            return;
        }
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        try {
            HardwareReader.setTorch(cm, id, on, call.getData().opt("level"));
            call.resolve();
        } catch (CameraAccessException | IllegalArgumentException e) {
            call.reject("Torch unavailable: " + e.getMessage(), "torch_unavailable");
        }
    }

    @PluginMethod
    public void startTorchWatch(PluginCall call) {
        String owner = owner(call);
        if (owner == null) return;
        synchronized (this) {
            if (torchOwners.add(owner) && !paused) registerTorch();
        }
        call.resolve();
    }

    @PluginMethod
    public void stopTorchWatch(PluginCall call) {
        String owner = owner(call);
        if (owner == null) return;
        synchronized (this) {
            if (torchOwners.remove(owner)) unregisterTorch();
        }
        call.resolve();
    }

    // ── Cameras ──────────────────────────────────────────────────────────────

    @PluginMethod
    public void listCameras(PluginCall call) {
        try {
            JSObject ret = new JSObject();
            ret.put("cameras", HardwareReader.listCameras(cameraManager()));
            call.resolve(ret);
        } catch (CameraAccessException e) {
            call.reject("Cameras unreadable: " + e.getMessage(), "read_failed");
        }
    }

    /**
     * Opens the preview of {@code cameraId}, asking CAMERA first when it is
     * not granted; the state before the request is kept in the call data
     * for the refusal code.
     */
    @PluginMethod
    public void openCameraPreview(PluginCall call) {
        String id = call.getString("cameraId");
        if (id == null || id.isEmpty()) {
            call.reject("cameraId is required", "UNAVAILABLE");
            return;
        }
        PermissionState before = getPermissionState(CAMERA);
        if (before == PermissionState.GRANTED) {
            launchPreview(call, id);
            return;
        }
        call.getData().put(STATE_BEFORE, before.toString());
        requestPermissionForAlias(CAMERA, call, "previewPermission");
    }

    /** Follows the permission request: granted opens the preview, refused rejects once. */
    @PermissionCallback
    private void previewPermission(PluginCall call) {
        PermissionState state = getPermissionState(CAMERA);
        if (state == PermissionState.GRANTED) {
            launchPreview(call, call.getString("cameraId"));
            return;
        }
        PermissionState before = PermissionState.byState(call.getString(STATE_BEFORE, "prompt"));
        call.reject("camera permission refused", QrScanPlugin.refusalCode(before, state));
    }

    /** Starts the preview screen with the caller's labels. */
    private void launchPreview(PluginCall call, String id) {
        Intent intent = new Intent(getContext(), CameraPreviewActivity.class);
        JSObject labels = call.getObject("labels", new JSObject());
        intent.putExtra(CameraPreviewActivity.EXTRA_CAMERA_ID, id);
        intent.putExtra(CameraPreviewActivity.EXTRA_LABEL_TITLE, labels.optString("title", ""));
        intent.putExtra(CameraPreviewActivity.EXTRA_LABEL_BACK, labels.optString("back", ""));
        try {
            startActivityForResult(call, intent, "previewClosed");
        } catch (ActivityNotFoundException e) {
            getBridge().releaseCall(call);
            call.reject("preview screen missing", "UNAVAILABLE");
        }
    }

    /** Turns the preview screen's result into the resolution or rejection of openCameraPreview. */
    @ActivityCallback
    private void previewClosed(PluginCall call, ActivityResult result) {
        if (call == null) return;
        switch (result.getResultCode()) {
            case CameraPreviewActivity.RESULT_UNAVAILABLE: {
                Intent data = result.getData();
                String reason = data == null ? null : data.getStringExtra(CameraPreviewActivity.EXTRA_ERROR);
                call.reject(reason != null ? reason : "camera unavailable", "UNAVAILABLE");
                return;
            }
            case CameraPreviewActivity.RESULT_NO_PERMISSION:
                call.reject("camera permission refused", "CAMERA_DENIED");
                return;
            case Activity.RESULT_OK:
            case Activity.RESULT_CANCELED:
            default:
                call.resolve();
        }
    }

    // ── Vibrator ─────────────────────────────────────────────────────────────

    @PluginMethod
    public void getVibrator(PluginCall call) {
        call.resolve(HardwareReader.vibratorInfo(getContext()));
    }

    @PluginMethod
    public void vibrate(PluginCall call) {
        forgetHold();
        boolean done = HardwareReader.vibrate(getContext(),
            call.getData().opt("ms"), call.getData().opt("amplitude"));
        settleVibration(call, done);
    }

    @PluginMethod
    public void vibratePattern(PluginCall call) {
        forgetHold();
        settleVibration(call, HardwareReader.vibratePattern(getContext(), call.getData().opt("amplitude")));
    }

    /**
     * Vibrates until stopVibration; a second start restarts the loop and its
     * cap. While the activity is paused it resolves and vibrates nothing, so
     * a start queued behind the pause never runs the motor in the background.
     */
    @PluginMethod
    public void startVibration(PluginCall call) {
        boolean done;
        synchronized (this) {
            if (paused) {
                call.resolve();
                return;
            }
            done = HardwareReader.vibrateHold(getContext(), call.getData().opt("amplitude"));
            handler.removeCallbacks(holdCap);
            holding = done;
            if (done) handler.postDelayed(holdCap, HardwareMath.HOLD_MAX_MS);
        }
        settleVibration(call, done);
    }

    @PluginMethod
    public void stopVibration(PluginCall call) {
        endHold();
        call.resolve();
    }

    private static void settleVibration(PluginCall call, boolean done) {
        if (done) {
            call.resolve();
        } else {
            call.reject("This phone has no vibrator", "no_vibrator");
        }
    }

    /** Cancels the hold vibration; nothing when none runs, so no pulse or pattern is cut. */
    private synchronized void endHold() {
        if (!holding) return;
        holding = false;
        handler.removeCallbacks(holdCap);
        HardwareReader.cancelVibration(getContext());
    }

    /**
     * A pulse or a pattern replaces the hold vibration on the motor: the
     * hold and its cap are dropped, so neither a later stop nor the cap cuts
     * the new one.
     */
    private synchronized void forgetHold() {
        holding = false;
        handler.removeCallbacks(holdCap);
    }

    // ── Audio ────────────────────────────────────────────────────────────────

    @PluginMethod
    public void listAudioDevices(PluginCall call) {
        call.resolve(HardwareReader.audioInfo(audioManager(), getContext().getPackageManager()));
    }

    @PluginMethod
    public void startAudioWatch(PluginCall call) {
        String owner = owner(call);
        if (owner == null) return;
        synchronized (this) {
            if (audioOwners.add(owner) && !paused) registerAudio();
        }
        call.resolve();
    }

    @PluginMethod
    public void stopAudioWatch(PluginCall call) {
        String owner = owner(call);
        if (owner == null) return;
        synchronized (this) {
            if (audioOwners.remove(owner)) unregisterAudio();
        }
        call.resolve();
    }

    // ── Presences ────────────────────────────────────────────────────────────

    @PluginMethod
    public void getPresences(PluginCall call) {
        call.resolve(HardwareReader.presences(getContext()));
    }

    // ── Device sheet ─────────────────────────────────────────────────────────

    @PluginMethod
    public void getDisplay(PluginCall call) {
        resolveRead(call, "display", () -> DeviceInfoReader.display(getContext()));
    }

    @PluginMethod
    public void getBatteryHardware(PluginCall call) {
        resolveRead(call, "battery", () -> DeviceInfoReader.batteryHardware(getContext()));
    }

    @PluginMethod
    public void getChip(PluginCall call) {
        resolveRead(call, "chip", () -> DeviceInfoReader.chip(getContext()));
    }

    @PluginMethod
    public void getMemory(PluginCall call) {
        resolveRead(call, "memory", () -> DeviceInfoReader.memory(getContext()));
    }

    @PluginMethod
    public void getBootState(PluginCall call) {
        resolveRead(call, "boot state", () -> DeviceInfoReader.bootState(getContext()));
    }

    @PluginMethod
    public void openDeveloperSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS);
        try {
            startSettings(intent);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("no_settings", "no_settings");
        }
    }

    /** Starts a settings screen from the activity, or as a new task without one. */
    private void startSettings(Intent intent) {
        Activity activity = getActivity();
        if (activity != null) {
            activity.startActivity(intent);
        } else {
            getContext().startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        }
    }

    // ── Screen settings ──────────────────────────────────────────────────────

    @PluginMethod
    public void getScreenSettings(PluginCall call) {
        resolveRead(call, "screen settings", () -> ScreenSettings.read(getContext()));
    }

    @PluginMethod
    public void setScreenBrightness(PluginCall call) {
        Integer value = HardwareMath.clampBrightness(call.getData().opt("value"),
            HardwareMath.brightnessCeiling(ScreenSettings.brightness(getContext())));
        Object rawAuto = call.getData().opt("auto");
        Boolean auto = rawAuto instanceof Boolean ? (Boolean) rawAuto : null;
        if (value == null && auto == null) {
            call.reject("value or auto is required", "missing_value");
            return;
        }
        String error = ScreenSettings.write(getContext(), value, auto);
        if (error == null) {
            call.resolve();
        } else {
            call.reject("brightness not written: " + error, error);
        }
    }

    /** Opens the app's page of the WRITE_SETTINGS access, else the list of every app's. */
    @PluginMethod
    public void openWriteSettings(PluginCall call) {
        Intent own = new Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS,
            Uri.parse("package:" + getContext().getPackageName()));
        try {
            startSettings(own);
            call.resolve();
            return;
        } catch (ActivityNotFoundException e) {
            // Some systems only offer the list
        }
        try {
            startSettings(new Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS));
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("no_settings", "no_settings");
        }
    }

    @PluginMethod
    public void startScreenWatch(PluginCall call) {
        String owner = owner(call);
        if (owner == null) return;
        synchronized (this) {
            if (screenOwners.add(owner) && !paused) registerScreen();
        }
        call.resolve();
    }

    @PluginMethod
    public void stopScreenWatch(PluginCall call) {
        String owner = owner(call);
        if (owner == null) return;
        synchronized (this) {
            if (screenOwners.remove(owner)) unregisterScreen();
        }
        call.resolve();
    }

    // ── Sound settings ───────────────────────────────────────────────────────

    @PluginMethod
    public void getSoundSettings(PluginCall call) {
        resolveRead(call, "sound settings", () -> SoundSettings.read(getContext()));
    }

    @PluginMethod
    public void setStreamVolume(PluginCall call) {
        String key = call.getString("stream");
        if (key == null || key.isEmpty()) {
            call.reject("stream is required", "missing_value");
            return;
        }
        Integer stream = HardwareMath.streamOf(key, Build.VERSION.SDK_INT);
        if (stream == null) {
            call.reject("unknown stream: " + key, "unknown_stream");
            return;
        }
        settleWrite(call, "volume", SoundSettings.setVolume(getContext(), stream, call.getData().opt("value")));
    }

    @PluginMethod
    public void setRingerMode(PluginCall call) {
        Integer mode = HardwareMath.ringerModeValue(call.getString("mode"));
        if (mode == null) {
            call.reject("mode is normal, vibrate or silent", "missing_value");
            return;
        }
        settleWrite(call, "ringer mode", SoundSettings.setRingerMode(getContext(), mode));
    }

    @PluginMethod
    public void setMicrophoneMute(PluginCall call) {
        Object raw = call.getData().opt("muted");
        if (!(raw instanceof Boolean)) {
            call.reject("muted is required", "missing_value");
            return;
        }
        settleWrite(call, "microphone mute", SoundSettings.setMicMute(getContext(), (Boolean) raw));
    }

    /** Resolves a write that returned null, rejects with the code it returned otherwise. */
    private static void settleWrite(PluginCall call, String what, String error) {
        if (error == null) {
            call.resolve();
        } else {
            call.reject(what + " not written: " + error, error);
        }
    }

    @PluginMethod
    public void openDndAccessSettings(PluginCall call) {
        try {
            startSettings(new Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS));
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("no_settings", "no_settings");
        }
    }

    @PluginMethod
    public void startSoundWatch(PluginCall call) {
        String owner = owner(call);
        if (owner == null) return;
        synchronized (this) {
            if (soundOwners.add(owner) && !paused) registerSound();
        }
        call.resolve();
    }

    @PluginMethod
    public void stopSoundWatch(PluginCall call) {
        String owner = owner(call);
        if (owner == null) return;
        synchronized (this) {
            if (soundOwners.remove(owner)) unregisterSound();
        }
        call.resolve();
    }

    // ── Microphones ─────────────────────────────────────────────────────────

    @PluginMethod
    public void listMicrophones(PluginCall call) {
        resolveRead(call, "microphones", () -> Microphones.list(audioManager()));
    }

    @PluginMethod
    public void startMicMeter(PluginCall call) {
        if (getPermissionState(MICROPHONE) != PermissionState.GRANTED) {
            call.reject("RECORD_AUDIO is not granted", "mic_denied");
            return;
        }
        Object raw = call.getData().opt("deviceId");
        AudioDeviceInfo device = null;
        if (raw instanceof Number) {
            AudioManager am = audioManager();
            device = am == null ? null : Microphones.input(am, ((Number) raw).intValue());
            if (device == null) {
                call.reject("no input device " + raw, "unknown_device");
                return;
            }
        }
        MicMeter previous = takeMeter();
        if (previous != null) previous.stopAndWait(METER_HANDOVER_MS);
        int id;
        synchronized (this) {
            if (paused) {
                call.reject("app paused", "paused");
                return;
            }
            if (speaker != null && speaker.recording()) {
                call.reject("the speaker test records", "unavailable");
                return;
            }
            MicMeter m = MicMeter.open(device);
            id = ++meterSeq;
            if (m == null || !m.start(meterListener(m, id))) {
                call.reject("microphone unavailable", "unavailable");
                return;
            }
            meter = m;
            meterId = id;
        }
        JSObject ret = new JSObject();
        ret.put("meter", id);
        DeviceStatsPlugin.putOrNull(ret, "deviceId", device == null ? null : device.getId());
        call.resolve(ret);
    }

    /**
     * Stops the meter and waits, like a start, for its recorder to be
     * released: the page stops one test before it starts the next, and
     * below Android 10 a second recorder does not start while the first
     * holds the input. It runs on the plugin thread, never the main one.
     */
    @PluginMethod
    public void stopMicMeter(PluginCall call) {
        MicMeter previous = takeMeter();
        if (previous != null) previous.stopAndWait(METER_HANDOVER_MS);
        call.resolve();
    }

    /** Forgets the running meter and returns it, still running; null when none. */
    private synchronized MicMeter takeMeter() {
        MicMeter m = meter;
        meter = null;
        meterId = 0;
        return m;
    }

    /** Stops the running meter, without an event or a wait (pause, destruction); nothing when none runs. */
    private synchronized void stopMeter() {
        if (meter != null) meter.stop();
        meter = null;
        meterId = 0;
    }

    /**
     * Sends the levels of meter {@code id} with the input Android routed it
     * to, looked up until known; at its own end, forgets it and sends why.
     */
    private MicMeter.Listener meterListener(MicMeter m, int id) {
        return new MicMeter.Listener() {
            private Integer routed;

            @Override
            public void level(double rmsDb, double peakDb) {
                if (routed == null) routed = m.routedDeviceId();
                JSObject ev = new JSObject();
                ev.put("meter", id);
                ev.put("rmsDb", rmsDb);
                ev.put("peakDb", peakDb);
                DeviceStatsPlugin.putOrNull(ev, "routedDeviceId", routed);
                notifyListeners("micLevel", ev);
            }

            @Override
            public void ended(String reason) {
                synchronized (HardwarePlugin.this) {
                    if (meterId == id) {
                        meter = null;
                        meterId = 0;
                    }
                }
                JSObject ev = new JSObject();
                ev.put("meter", id);
                ev.put("reason", reason);
                notifyListeners("micMeterEnded", ev);
            }
        };
    }

    // ── Buttons ──────────────────────────────────────────────────────────────

    @PluginMethod
    public void getButtons(PluginCall call) {
        resolveRead(call, "buttons", () -> Buttons.read(getContext()));
    }

    @PluginMethod
    public void startKeyTest(PluginCall call) {
        int id;
        synchronized (this) {
            stopKeys();
            id = ++keyTestSeq;
            KeyTest test = new KeyTest(getContext(), handler, keyListener(id));
            try {
                test.start();
            } catch (RuntimeException e) {
                test.stop();
                call.reject("key test unavailable: " + e.getMessage(), "unavailable");
                return;
            }
            keyTest = test;
            keyTestId = id;
        }
        JSObject ret = new JSObject();
        ret.put("test", id);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopKeyTest(PluginCall call) {
        stopKeys();
        call.resolve();
    }

    /** Stops the running key test, without an event; nothing when none runs. */
    private synchronized void stopKeys() {
        if (keyTest != null) keyTest.stop();
        keyTest = null;
        keyTestId = 0;
    }

    /** Sends the keys and screen changes of key test {@code id}; at its own end, forgets it and sends why. */
    private KeyTest.Listener keyListener(int id) {
        return new KeyTest.Listener() {
            @Override
            public void key(int keyCode, String key, String action, int repeat) {
                JSObject ev = new JSObject();
                ev.put("test", id);
                ev.put("keyCode", keyCode);
                DeviceStatsPlugin.putOrNull(ev, "key", key);
                ev.put("action", action);
                ev.put("repeat", repeat);
                notifyListeners("keyPress", ev);
            }

            @Override
            public void screen(boolean on) {
                JSObject ev = new JSObject();
                ev.put("test", id);
                ev.put("screen", on ? "on" : "off");
                notifyListeners("screenPower", ev);
            }

            @Override
            public void ended(String reason) {
                synchronized (HardwarePlugin.this) {
                    if (keyTestId == id) {
                        keyTest = null;
                        keyTestId = 0;
                    }
                }
                JSObject ev = new JSObject();
                ev.put("test", id);
                ev.put("reason", reason);
                notifyListeners("keyTestEnded", ev);
            }
        };
    }

    // ── USB port ─────────────────────────────────────────────────────────────

    @PluginMethod
    public void getUsbPort(PluginCall call) {
        resolveRead(call, "usb port", () -> UsbPort.read(getContext()));
    }

    /** Resolves what {@code read} returns; null or a runtime exception rejects {@code read_failed}. */
    private static void resolveRead(PluginCall call, String what, Supplier<JSObject> read) {
        JSObject ret;
        try {
            ret = read.get();
        } catch (RuntimeException e) {
            call.reject(what + " unreadable: " + e.getMessage(), "read_failed");
            return;
        }
        if (ret == null) {
            call.reject(what + " unreadable", "read_failed");
        } else {
            call.resolve(ret);
        }
    }

    // ── Speaker test ─────────────────────────────────────────────────────────

    @PluginMethod
    public void playTestSound(PluginCall call) {
        String sound = call.getString("sound");
        if (!SpeakerMath.isSound(sound)) {
            call.reject("sound is left, right, both, earpiece or sweep", "missing_value");
            return;
        }
        AudioManager am = audioManager();
        if (am == null) {
            call.reject("no AudioManager", "unavailable");
            return;
        }
        if ("earpiece".equals(sound) && !SpeakerRoute.hasEarpiece(am)) {
            call.reject("this phone has no earpiece", "no_earpiece");
            return;
        }
        // The previous test gives its route back before the mode is read
        SpeakerTest previous = takeSpeaker();
        if (previous != null) previous.stopAndWait(SPEAKER_HANDOVER_MS);
        int id;
        synchronized (this) {
            if (paused) {
                call.reject("app paused", "paused");
                return;
            }
            if (SpeakerMath.routeBusy(am.getMode())) {
                call.reject("a call or another app holds the audio", "busy");
                return;
            }
            id = ++speakerSeq;
            SpeakerTest test = SpeakerTest.forSound(sound);
            if (!test.start(am, speakerListener(id))) {
                call.reject("speaker unavailable", "unavailable");
                return;
            }
            speaker = test;
            speakerId = id;
        }
        resolveRun(call, id);
    }

    /**
     * Records LOOP_MS from the microphone, then plays it back. RECORD_AUDIO
     * is asked by the page, never here; a running level meter keeps the
     * microphone, so the loop does not stop it.
     */
    @PluginMethod
    public void startLoopback(PluginCall call) {
        if (getPermissionState(MICROPHONE) != PermissionState.GRANTED) {
            call.reject("RECORD_AUDIO is not granted", "mic_denied");
            return;
        }
        synchronized (this) {
            if (meter != null) {
                call.reject("the level meter holds the microphone", "mic_busy");
                return;
            }
        }
        SpeakerTest previous = takeSpeaker();
        if (previous != null) previous.stopAndWait(SPEAKER_HANDOVER_MS);
        int id;
        synchronized (this) {
            if (paused) {
                call.reject("app paused", "paused");
                return;
            }
            if (meter != null) {
                call.reject("the level meter holds the microphone", "mic_busy");
                return;
            }
            id = ++speakerSeq;
            SpeakerTest test = SpeakerTest.forLoop();
            if (!test.start(audioManager(), speakerListener(id))) {
                call.reject("microphone or speaker unavailable", "unavailable");
                return;
            }
            speaker = test;
            speakerId = id;
        }
        resolveRun(call, id);
    }

    /** Stops the running speaker test, without an event, once its track is released; resolves when none runs. */
    @PluginMethod
    public void stopSpeakerTest(PluginCall call) {
        SpeakerTest previous = takeSpeaker();
        if (previous != null) previous.stopAndWait(SPEAKER_HANDOVER_MS);
        call.resolve();
    }

    private static void resolveRun(PluginCall call, int id) {
        JSObject ret = new JSObject();
        ret.put("run", id);
        call.resolve(ret);
    }

    /** Forgets the running speaker test and returns it, still running; null when none. */
    private synchronized SpeakerTest takeSpeaker() {
        SpeakerTest t = speaker;
        speaker = null;
        speakerId = 0;
        return t;
    }

    /** Stops the running speaker test, without an event or a wait (pause, destruction); nothing when none runs. */
    private synchronized void stopSpeaker() {
        if (speaker != null) speaker.stop();
        speaker = null;
        speakerId = 0;
    }

    /** Sends the phases of speaker test {@code id}; at its own end, forgets it and sends how it ended. */
    private SpeakerTest.Listener speakerListener(int id) {
        return new SpeakerTest.Listener() {
            @Override
            public void phase(String phase) {
                notifyListeners("speakerTest", speakerEvent(id, phase, null));
            }

            @Override
            public void ended(String phase, String reason) {
                synchronized (HardwarePlugin.this) {
                    if (speakerId == id) {
                        speaker = null;
                        speakerId = 0;
                    }
                }
                notifyListeners("speakerTest", speakerEvent(id, phase, reason));
            }
        };
    }

    private static JSObject speakerEvent(int id, String phase, String reason) {
        JSObject ev = new JSObject();
        ev.put("run", id);
        ev.put("phase", phase);
        DeviceStatsPlugin.putOrNull(ev, "reason", reason);
        return ev;
    }

    // ── Immersive ────────────────────────────────────────────────────────────

    /** Hides the system bars ({@code on: true}) or shows them, on the UI thread, then resolves. */
    @PluginMethod
    public void setImmersive(PluginCall call) {
        Object raw = call.getData().opt("on");
        if (!(raw instanceof Boolean)) {
            call.reject("on is true or false", "missing_value");
            return;
        }
        boolean on = (Boolean) raw;
        Activity activity = getActivity();
        activity.runOnUiThread(() -> {
            ImmersiveMode.apply(activity.getWindow(), on);
            call.resolve();
        });
    }

    // ── Lifecycle ────────────────────────────────────────────────────────────

    @Override
    protected void handleOnPause() {
        synchronized (this) {
            paused = true;
            unregisterTorch();
            unregisterAudio();
            unregisterScreen();
            unregisterSound();
            stopMeter();
            stopSpeaker();
            endHold();
            // The key test keeps running: the power key it reports turns the screen off, which pauses
        }
        super.handleOnPause();
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        synchronized (this) {
            paused = false;
            if (!torchOwners.isEmpty()) registerTorch();
            if (!audioOwners.isEmpty()) registerAudio();
            if (!screenOwners.isEmpty()) registerScreen();
            if (!soundOwners.isEmpty()) registerSound();
        }
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (this) {
            paused = true;
            torchOwners.clear();
            audioOwners.clear();
            screenOwners.clear();
            soundOwners.clear();
            unregisterTorch();
            unregisterAudio();
            unregisterScreen();
            unregisterSound();
            stopMeter();
            stopSpeaker();
            stopKeys();
            endHold();
        }
        super.handleOnDestroy();
    }

    // ── Registration (called under the lock on this plugin) ──────────────────

    /** The call's owner, or null after rejecting {@code missing_owner}. */
    private static String owner(PluginCall call) {
        String owner = call.getString("owner");
        if (owner == null || owner.isEmpty()) {
            call.reject("owner is required", "missing_owner");
            return null;
        }
        return owner;
    }

    /** No-op when already registered or when the phone has no flash. */
    private void registerTorch() {
        if (torchWatch != null) return;
        CameraManager cm = cameraManager();
        String id = HardwareReader.torchCameraId(cm);
        if (id == null) return;
        torchWatch = HardwareReader.torchCallback(cm, id, this::emitTorch);
        HardwareReader.registerTorch(cm, torchWatch, handler);
    }

    private void unregisterTorch() {
        if (torchWatch == null) return;
        CameraManager cm = cameraManager();
        if (cm != null) HardwareReader.unregisterTorch(cm, torchWatch);
        torchWatch = null;
    }

    private void registerAudio() {
        if (audioWatch != null) return;
        AudioManager am = audioManager();
        if (am == null) return;
        audioWatch = HardwareReader.audioCallback(this::emitAudio);
        am.registerAudioDeviceCallback(audioWatch, handler);
    }

    private void unregisterAudio() {
        if (audioWatch == null) return;
        AudioManager am = audioManager();
        if (am != null) am.unregisterAudioDeviceCallback(audioWatch);
        audioWatch = null;
    }

    private void registerScreen() {
        if (screenWatch != null) return;
        screenWatch = new ScreenSettings.Watch(getContext(), handler, new ScreenSettings.Listener() {
            @Override
            public void settingsChanged() {
                emitScreen();
            }

            @Override
            public void light(double lux) {
                JSObject ev = new JSObject();
                ev.put("lux", lux);
                notifyListeners("ambientLight", ev);
            }
        });
        // Registration posts to the main looper's handler; the calls themselves may run on any thread
        handler.post(screenWatch::start);
    }

    private void unregisterScreen() {
        if (screenWatch == null) return;
        ScreenSettings.Watch watch = screenWatch;
        screenWatch = null;
        handler.post(watch::stop);
    }

    private void registerSound() {
        if (soundWatch != null) return;
        soundWatch = new SoundSettings.Watch(getContext(), handler, this::emitSound);
        // Registration posts to the main looper's handler, like the screen watch
        handler.post(soundWatch::start);
    }

    private void unregisterSound() {
        if (soundWatch == null) return;
        SoundSettings.Watch watch = soundWatch;
        soundWatch = null;
        handler.post(watch::stop);
    }

    // ── Events ───────────────────────────────────────────────────────────────

    private void emitTorch(String cameraId, String state, Integer level) {
        JSObject ev = new JSObject();
        ev.put("cameraId", cameraId);
        ev.put("state", state);
        DeviceStatsPlugin.putOrNull(ev, "level", level);
        notifyListeners("torch", ev);
    }

    /** The whole reading after a change; a read that throws sends nothing. */
    private void emitScreen() {
        JSObject ev;
        try {
            ev = ScreenSettings.read(getContext());
        } catch (RuntimeException e) {
            return;
        }
        notifyListeners("screenSettings", ev);
    }

    /** The whole reading after a change; a read that throws or finds no AudioManager sends nothing. */
    private void emitSound() {
        JSObject ev;
        try {
            ev = SoundSettings.read(getContext());
        } catch (RuntimeException e) {
            return;
        }
        if (ev != null) notifyListeners("soundSettings", ev);
    }

    private void emitAudio() {
        JSObject ev = new JSObject();
        ev.put("devices", HardwareReader.audioDevices(audioManager()));
        notifyListeners("audioDevices", ev);
    }
}
