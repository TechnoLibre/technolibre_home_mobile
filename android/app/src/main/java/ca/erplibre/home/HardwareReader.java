package ca.erplibre.home;

import android.content.Context;
import android.content.pm.PackageManager;
import android.graphics.ImageFormat;
import android.graphics.Rect;
import android.hardware.ConsumerIrManager;
import android.hardware.Sensor;
import android.hardware.SensorManager;
import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.util.Size;
import android.util.SizeF;

import androidx.annotation.RequiresApi;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.util.Set;

/**
 * Static readers behind HardwarePlugin: the torch, the cameras, the
 * vibrator, the audio devices and the hardware present.
 *
 * Every class or method newer than minSdk (24) is used here, behind a
 * {@code Build.VERSION.SDK_INT} check, and never in a member signature of
 * the plugin: Capacitor resolves the plugin's declared methods when it
 * registers it, and an unknown class there stops the app at launch on an
 * older Android. The camera callback is therefore built here and handed
 * to the plugin as an {@code Object}.
 *
 * Nothing here needs the CAMERA permission: the torch and the camera
 * characteristics are readable without it.
 */
final class HardwareReader {

    /** Receives the torch state of the torch camera. */
    interface TorchListener {
        void onTorch(String cameraId, String state, Integer level);
    }

    /** {@code VibrationEffect.EFFECT_*} value → name. */
    private static final Object[][] EFFECTS = {
        {0, "click"},
        {1, "double_click"},
        {2, "tick"},
        {5, "heavy_click"},
    };

    /** {@code Vibrator.VIBRATION_EFFECT_SUPPORT_YES}. */
    private static final int EFFECT_SUPPORTED = 1;

    private HardwareReader() {}

    // ── Torch ────────────────────────────────────────────────────────────────

    /** Id of the first camera whose {@code FLASH_INFO_AVAILABLE} is true, or null. */
    static String torchCameraId(CameraManager cm) {
        if (cm == null) return null;
        try {
            for (String id : cm.getCameraIdList()) {
                Boolean flash = cm.getCameraCharacteristics(id)
                    .get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
                if (Boolean.TRUE.equals(flash)) return id;
            }
        } catch (CameraAccessException | IllegalArgumentException e) {
            return null;
        }
        return null;
    }

    /**
     * {@code {present, cameraId, maxLevel, defaultLevel}}: both levels are
     * null unless the strength is adjustable (API 33+, more than one level).
     */
    static JSObject torchInfo(CameraManager cm) {
        String id = torchCameraId(cm);
        JSObject ret = new JSObject();
        ret.put("present", id != null);
        DeviceStatsPlugin.putOrNull(ret, "cameraId", id);
        Integer max = null;
        Integer def = null;
        if (id != null && Build.VERSION.SDK_INT >= 33) {
            try {
                int m = strengthMax(cm, id);
                if (HardwareMath.strengthAdjustable(Build.VERSION.SDK_INT, m)) {
                    max = m;
                    def = strengthDefault(cm, id);
                }
            } catch (CameraAccessException | IllegalArgumentException e) {
                max = null;
                def = null;
            }
        }
        DeviceStatsPlugin.putOrNull(ret, "maxLevel", max);
        DeviceStatsPlugin.putOrNull(ret, "defaultLevel", def);
        return ret;
    }

    /**
     * Turns the torch on at a strength (API 33+, adjustable flash, {@code on})
     * or switches it with {@code setTorchMode}. Throws when the camera is busy
     * or the id is unknown.
     */
    static void setTorch(CameraManager cm, String id, boolean on, Object level)
            throws CameraAccessException {
        if (on && Build.VERSION.SDK_INT >= 33) {
            int max = strengthMax(cm, id);
            if (HardwareMath.strengthAdjustable(Build.VERSION.SDK_INT, max)) {
                int strength = HardwareMath.clampStrength(level, max, strengthDefault(cm, id));
                cm.turnOnTorchWithStrengthLevel(id, strength);
                return;
            }
        }
        cm.setTorchMode(id, on);
    }

    /**
     * The strength Android reports for a torch that is on: null when off,
     * below API 33, on a single-level flash, or when the camera cannot be read.
     */
    static Integer torchLevel(CameraManager cm, String id, boolean on) {
        if (on && Build.VERSION.SDK_INT >= 33) {
            try {
                if (HardwareMath.strengthAdjustable(Build.VERSION.SDK_INT, strengthMax(cm, id))) {
                    return cm.getTorchStrengthLevel(id);
                }
            } catch (CameraAccessException | IllegalArgumentException e) {
                // An unreadable level reads as unknown.
            }
        }
        return null;
    }

    /**
     * The callback that reports the state of {@code torchId} only. Android
     * calls it with the current state as soon as it is registered, and does
     * not report a strength change through the mode callback, hence the
     * strength override (called on API 33+ only). That override reports
     * "on" only while the last mode event said on: a level reset that
     * arrives after the torch went off would otherwise show it lit. Turning
     * on always goes through onTorchModeChanged, which carries the level.
     */
    static CameraManager.TorchCallback torchCallback(
            CameraManager cm, String torchId, TorchListener l) {
        return new CameraManager.TorchCallback() {
            /** Last mode Android reported for torchId; events run on one handler. */
            private boolean lastOn;

            @Override
            public void onTorchModeChanged(String cameraId, boolean enabled) {
                if (!torchId.equals(cameraId)) return;
                lastOn = enabled;
                l.onTorch(cameraId, enabled ? "on" : "off", torchLevel(cm, cameraId, enabled));
            }

            @Override
            public void onTorchModeUnavailable(String cameraId) {
                if (!torchId.equals(cameraId)) return;
                lastOn = false;
                l.onTorch(cameraId, "unavailable", null);
            }

            @Override
            public void onTorchStrengthLevelChanged(String cameraId, int newStrengthLevel) {
                if (!torchId.equals(cameraId)) return;
                if (!lastOn) return;
                l.onTorch(cameraId, "on", newStrengthLevel);
            }
        };
    }

    /** Registers a callback built by {@link #torchCallback}; events run on {@code handler}. */
    static void registerTorch(CameraManager cm, Object callback, Handler handler) {
        cm.registerTorchCallback((CameraManager.TorchCallback) callback, handler);
    }

    static void unregisterTorch(CameraManager cm, Object callback) {
        cm.unregisterTorchCallback((CameraManager.TorchCallback) callback);
    }

    @RequiresApi(33)
    private static int strengthMax(CameraManager cm, String id) throws CameraAccessException {
        Integer max = cm.getCameraCharacteristics(id)
            .get(CameraCharacteristics.FLASH_INFO_STRENGTH_MAXIMUM_LEVEL);
        return max == null ? 1 : max;
    }

    @RequiresApi(33)
    private static int strengthDefault(CameraManager cm, String id) throws CameraAccessException {
        Integer def = cm.getCameraCharacteristics(id)
            .get(CameraCharacteristics.FLASH_INFO_STRENGTH_DEFAULT_LEVEL);
        return def == null ? 1 : def;
    }

    // ── Cameras ──────────────────────────────────────────────────────────────

    /** One entry per camera id the system lists; a camera that fails to read is skipped. */
    static JSArray listCameras(CameraManager cm) throws CameraAccessException {
        JSArray cameras = new JSArray();
        if (cm == null) return cameras;
        for (String id : cm.getCameraIdList()) {
            try {
                cameras.put(cameraInfo(id, cm.getCameraCharacteristics(id)));
            } catch (CameraAccessException | IllegalArgumentException e) {
                // A camera that disappears between the list and the read is left out.
            }
        }
        return cameras;
    }

    private static JSObject cameraInfo(String id, CameraCharacteristics c) {
        JSObject cam = new JSObject();
        cam.put("id", id);
        Integer facing = c.get(CameraCharacteristics.LENS_FACING);
        cam.put("facing", HardwareMath.facing(facing == null ? -1 : facing));

        Rect active = c.get(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE);
        Double mp = active == null ? null
            : HardwareMath.megapixels(active.width(), active.height());
        if (mp == null) mp = largestJpegMegapixels(c);
        DeviceStatsPlugin.putOrNull(cam, "megapixels", mp);

        float[] focals = c.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS);
        cam.put("focalLengthsMm", roundedArray(focals));
        cam.put("apertures", roundedArray(c.get(CameraCharacteristics.LENS_INFO_AVAILABLE_APERTURES)));

        SizeF physical = c.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE);
        Double fov = null;
        if (physical != null && focals != null && focals.length > 0) {
            fov = HardwareMath.horizontalFovDeg(physical.getWidth(), focals[0]);
        }
        DeviceStatsPlugin.putOrNull(cam, "horizontalFovDeg", fov);

        cam.put("flash", Boolean.TRUE.equals(c.get(CameraCharacteristics.FLASH_INFO_AVAILABLE)));
        int[] stab = c.get(CameraCharacteristics.LENS_INFO_AVAILABLE_OPTICAL_STABILIZATION);
        boolean ois = false;
        if (stab != null) {
            for (int mode : stab) {
                // LENS_OPTICAL_STABILIZATION_MODE_ON
                if (mode == 1) ois = true;
            }
        }
        cam.put("ois", ois);

        Integer level = c.get(CameraCharacteristics.INFO_SUPPORTED_HARDWARE_LEVEL);
        cam.put("level", HardwareMath.hardwareLevel(level == null ? -1 : level));
        int[] caps = c.get(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES);
        JSArray capNames = new JSArray();
        for (String name : HardwareMath.capabilities(caps)) capNames.put(name);
        cam.put("capabilities", capNames);
        cam.put("previewable", HardwareMath.previewable(caps));

        JSArray physicalIds = new JSArray();
        if (Build.VERSION.SDK_INT >= 28) {
            Set<String> ids = c.getPhysicalCameraIds();
            for (String pid : ids) physicalIds.put(pid);
        }
        cam.put("physicalIds", physicalIds);
        return cam;
    }

    /** Megapixels of the largest JPEG output, for a camera without an active array size. */
    private static Double largestJpegMegapixels(CameraCharacteristics c) {
        StreamConfigurationMap map = c.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
        if (map == null) return null;
        Size[] sizes = map.getOutputSizes(ImageFormat.JPEG);
        if (sizes == null) return null;
        long best = 0;
        Size bestSize = null;
        for (Size s : sizes) {
            long px = (long) s.getWidth() * s.getHeight();
            if (px > best) {
                best = px;
                bestSize = s;
            }
        }
        return bestSize == null ? null
            : HardwareMath.megapixels(bestSize.getWidth(), bestSize.getHeight());
    }

    /** Floats as doubles rounded to two decimals, so 4.38f reads 4.38 and not 4.380000114. */
    private static JSArray roundedArray(float[] values) {
        JSArray out = new JSArray();
        if (values == null) return out;
        for (float v : values) out.put(Double.valueOf(Math.round(v * 100.0) / 100.0));
        return out;
    }

    // ── Vibrator ─────────────────────────────────────────────────────────────

    /** The default vibrator: through VibratorManager on API 31+, the service before. */
    private static Vibrator vibrator(Context ctx) {
        if (Build.VERSION.SDK_INT >= 31) {
            VibratorManager vm = (VibratorManager) ctx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
            return vm == null ? null : vm.getDefaultVibrator();
        }
        return (Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
    }

    /**
     * {@code {present, amplitudeControl, count, effects}}: amplitude control
     * from API 26, the vibrator count from API 31, the supported effects from
     * API 30; null where the API is older.
     */
    static JSObject vibratorInfo(Context ctx) {
        Vibrator v = vibrator(ctx);
        boolean present = v != null && v.hasVibrator();
        JSObject ret = new JSObject();
        ret.put("present", present);
        ret.put("amplitudeControl", present && Build.VERSION.SDK_INT >= 26 && v.hasAmplitudeControl());
        Integer count = null;
        if (Build.VERSION.SDK_INT >= 31) {
            VibratorManager vm = (VibratorManager) ctx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
            if (vm != null) count = vm.getVibratorIds().length;
        }
        DeviceStatsPlugin.putOrNull(ret, "count", count);
        JSArray effects = null;
        if (present && Build.VERSION.SDK_INT >= 30) {
            int[] ids = new int[EFFECTS.length];
            for (int i = 0; i < EFFECTS.length; i++) ids[i] = (Integer) EFFECTS[i][0];
            int[] support = v.areEffectsSupported(ids);
            effects = new JSArray();
            for (int i = 0; i < EFFECTS.length && i < support.length; i++) {
                if (support[i] == EFFECT_SUPPORTED) effects.put(EFFECTS[i][1]);
            }
        }
        DeviceStatsPlugin.putOrNull(ret, "effects", effects);
        return ret;
    }

    /**
     * One vibration of {@code ms} (clamped 10..1000, default 300) at
     * {@code amplitude} (1..255, the vibrator's default when absent or when
     * the amplitude is not controllable). False when there is no vibrator.
     */
    @SuppressWarnings("deprecation")
    static boolean vibrate(Context ctx, Object ms, Object amplitude) {
        Vibrator v = vibrator(ctx);
        if (v == null || !v.hasVibrator()) return false;
        long duration = HardwareMath.clampVibrateMs(ms);
        if (Build.VERSION.SDK_INT >= 26) {
            v.vibrate(VibrationEffect.createOneShot(duration, amplitude(v, amplitude)));
        } else {
            v.vibrate(duration);
        }
        return true;
    }

    /**
     * Starts {@link HardwareMath#HOLD_TIMINGS} looped from its zero-length
     * off: the vibrator runs until {@link #cancelVibration}. False when there
     * is no vibrator.
     */
    static boolean vibrateHold(Context ctx, Object amplitude) {
        return waveform(ctx, HardwareMath.HOLD_TIMINGS, HardwareMath.HOLD_REPEAT, amplitude);
    }

    /** Plays {@link HardwareMath#PATTERN_TIMINGS} once. False when there is no vibrator. */
    static boolean vibratePattern(Context ctx, Object amplitude) {
        return waveform(ctx, HardwareMath.PATTERN_TIMINGS, HardwareMath.NO_REPEAT, amplitude);
    }

    /**
     * An off/on waveform repeated from {@code repeat} (-1: once). API 26+
     * builds a VibrationEffect at {@code amplitude}; before, the legacy
     * {@code vibrate(long[], int)} plays the same timings at the default
     * strength until {@code cancel()}. That legacy loop reads the entry at
     * {@code repeat} as an off, so a repeat index must point at an off
     * entry, an even one, for both paths to play the same loop.
     */
    @SuppressWarnings("deprecation")
    private static boolean waveform(Context ctx, long[] timings, int repeat, Object amplitude) {
        Vibrator v = vibrator(ctx);
        if (v == null || !v.hasVibrator()) return false;
        if (Build.VERSION.SDK_INT >= 26) {
            int[] amplitudes = HardwareMath.onOffAmplitudes(timings, amplitude(v, amplitude));
            v.vibrate(VibrationEffect.createWaveform(timings, amplitudes, repeat));
        } else {
            v.vibrate(timings, repeat);
        }
        return true;
    }

    /** Cancels the vibration this app runs, whichever started it. */
    static void cancelVibration(Context ctx) {
        Vibrator v = vibrator(ctx);
        if (v != null) v.cancel();
    }

    /** {@code raw} clamped to 1..255, or the default amplitude when the vibrator has no amplitude control. */
    @RequiresApi(26)
    private static int amplitude(Vibrator v, Object raw) {
        return v.hasAmplitudeControl() ? HardwareMath.clampAmplitude(raw) : HardwareMath.DEFAULT_AMPLITUDE;
    }

    // ── Audio ────────────────────────────────────────────────────────────────

    /** Every input and output device the system lists. */
    static JSArray audioDevices(AudioManager am) {
        JSArray devices = new JSArray();
        if (am == null) return devices;
        for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_ALL)) {
            JSObject o = new JSObject();
            o.put("id", d.getId());
            o.put("kind", HardwareMath.audioKind(d.getType()));
            o.put("type", d.getType());
            CharSequence name = d.getProductName();
            o.put("productName", name == null ? "" : name.toString());
            o.put("input", d.isSource());
            o.put("output", d.isSink());
            JSArray channels = new JSArray();
            for (int n : d.getChannelCounts()) channels.put(n);
            o.put("channelCounts", channels);
            JSArray rates = new JSArray();
            for (int r : d.getSampleRates()) rates.put(r);
            o.put("sampleRates", rates);
            devices.put(o);
        }
        return devices;
    }

    /** {@code {devices, lowLatency, pro}}, the two flags from the audio system features. */
    static JSObject audioInfo(AudioManager am, PackageManager pm) {
        JSObject ret = new JSObject();
        ret.put("devices", audioDevices(am));
        ret.put("lowLatency", pm.hasSystemFeature(PackageManager.FEATURE_AUDIO_LOW_LATENCY));
        ret.put("pro", pm.hasSystemFeature(PackageManager.FEATURE_AUDIO_PRO));
        return ret;
    }

    /**
     * A callback that runs {@code changed} at each device added or removed.
     * Android calls it with every current device as soon as it is registered.
     */
    static AudioDeviceCallback audioCallback(Runnable changed) {
        return new AudioDeviceCallback() {
            @Override
            public void onAudioDevicesAdded(AudioDeviceInfo[] added) {
                changed.run();
            }

            @Override
            public void onAudioDevicesRemoved(AudioDeviceInfo[] removed) {
                changed.run();
            }
        };
    }

    // ── Presences ────────────────────────────────────────────────────────────

    /**
     * {@code {presences, vendorSensors}}: each {@link HardwareMath#PRESENCE_FEATURES}
     * key from the system features, infrared also true when ConsumerIrManager
     * has an emitter; the sensors outside the platform's types.
     */
    static JSObject presences(Context ctx) {
        PackageManager pm = ctx.getPackageManager();
        JSObject presences = new JSObject();
        for (String[] row : HardwareMath.PRESENCE_FEATURES) {
            presences.put(row[0], pm.hasSystemFeature(row[1]));
        }
        ConsumerIrManager ir = (ConsumerIrManager) ctx.getSystemService(Context.CONSUMER_IR_SERVICE);
        if (ir != null && ir.hasIrEmitter()) presences.put("infrared", true);

        JSArray vendor = new JSArray();
        SensorManager sm = (SensorManager) ctx.getSystemService(Context.SENSOR_SERVICE);
        if (sm != null) {
            for (Sensor s : sm.getSensorList(Sensor.TYPE_ALL)) {
                String stringType = s.getStringType();
                if (!HardwareMath.isVendorSensor(s.getType(), stringType)) continue;
                JSObject o = new JSObject();
                o.put("name", s.getName());
                o.put("vendor", s.getVendor());
                o.put("typeName", stringType == null || stringType.isEmpty()
                    ? String.valueOf(s.getType()) : stringType);
                vendor.put(o);
            }
        }
        JSObject ret = new JSObject();
        ret.put("presences", presences);
        ret.put("vendorSensors", vendor);
        return ret;
    }
}
