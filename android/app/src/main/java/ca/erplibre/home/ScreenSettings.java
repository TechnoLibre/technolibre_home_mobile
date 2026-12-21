package ca.erplibre.home;

import android.app.UiModeManager;
import android.content.ComponentCallbacks;
import android.content.ContentResolver;
import android.content.Context;
import android.content.res.Configuration;
import android.content.res.Resources;
import android.database.ContentObserver;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.hardware.display.DisplayManager;
import android.os.Handler;
import android.os.SystemClock;
import android.provider.Settings;
import android.view.Display;

import com.getcapacitor.JSObject;

/**
 * The screen settings behind HardwarePlugin's Écran section: read, the
 * brightness write, and the watch that reports their changes and the
 * ambient light.
 *
 * read gives the system brightness ({@code Settings.System}, 0 to
 * {@link HardwareMath#BRIGHTNESS_MAX}) and its automatic mode, the
 * screen-off timeout, auto-rotate, the dark theme (the system's setting
 * from UiModeManager and whether it is in effect, from the system
 * configuration, which the app's own theme does not change), the font
 * scale, the current refresh rate, whether a light sensor exists and
 * whether the app may write the settings. A value Android does not give
 * is null; nothing throws out of it.
 *
 * write needs the WRITE_SETTINGS special access, which the user grants in
 * the screen of {@code ACTION_MANAGE_WRITE_SETTINGS}: without it, or when
 * the system refuses, it returns an error code instead of throwing. Every
 * API used here is at most API 23, below minSdk.
 */
final class ScreenSettings {

    /** The {@code Settings.System} keys the section shows; the watch observes each. */
    private static final String[] KEYS = {
        Settings.System.SCREEN_BRIGHTNESS,
        Settings.System.SCREEN_BRIGHTNESS_MODE,
        Settings.System.SCREEN_OFF_TIMEOUT,
        Settings.System.ACCELEROMETER_ROTATION,
        Settings.System.FONT_SCALE,
    };

    /** Delay that gathers a burst of changes (a slider drag) into one event. */
    static final long SETTLE_MS = 100;

    private ScreenSettings() {}

    /** The settings as the bridge's ScreenSettings; fields Android does not give are null. */
    static JSObject read(Context ctx) {
        ContentResolver cr = ctx.getContentResolver();
        JSObject ret = new JSObject();
        DeviceStatsPlugin.putOrNull(ret, "brightness", brightness(ctx));
        ret.put("brightnessMax", HardwareMath.BRIGHTNESS_MAX);
        DeviceStatsPlugin.putOrNull(ret, "autoBrightness",
            HardwareMath.autoBrightness(systemInt(cr, Settings.System.SCREEN_BRIGHTNESS_MODE)));
        DeviceStatsPlugin.putOrNull(ret, "screenOffTimeoutMs",
            HardwareMath.screenTimeoutMs(systemInt(cr, Settings.System.SCREEN_OFF_TIMEOUT)));
        DeviceStatsPlugin.putOrNull(ret, "autoRotate",
            HardwareMath.flag(systemInt(cr, Settings.System.ACCELEROMETER_ROTATION)));

        Configuration sys = Resources.getSystem().getConfiguration();
        DeviceStatsPlugin.putOrNull(ret, "darkTheme", HardwareMath.nightActive(sys.uiMode));
        UiModeManager ui = (UiModeManager) ctx.getSystemService(Context.UI_MODE_SERVICE);
        DeviceStatsPlugin.putOrNull(ret, "darkThemeMode", ui == null ? null : HardwareMath.nightMode(ui.getNightMode()));
        DeviceStatsPlugin.putOrNull(ret, "fontScale", HardwareMath.fontScale(sys.fontScale));

        DisplayManager dm = (DisplayManager) ctx.getSystemService(Context.DISPLAY_SERVICE);
        Display d = dm == null ? null : dm.getDisplay(Display.DEFAULT_DISPLAY);
        DeviceStatsPlugin.putOrNull(ret, "refreshRateHz", d == null ? null : HardwareMath.refreshHz(d.getRefreshRate()));
        ret.put("lightSensor", lightSensor(ctx) != null);
        ret.put("canWrite", Settings.System.canWrite(ctx));
        return ret;
    }

    /** The system brightness as read, a wider scale kept; null when unread. */
    static Integer brightness(Context ctx) {
        return HardwareMath.brightness(systemInt(ctx.getContentResolver(), Settings.System.SCREEN_BRIGHTNESS));
    }

    /** An integer of {@code Settings.System}; null when absent or unreadable. */
    private static Integer systemInt(ContentResolver cr, String key) {
        try {
            return Settings.System.getInt(cr, key);
        } catch (Settings.SettingNotFoundException | RuntimeException e) {
            return null;
        }
    }

    private static Sensor lightSensor(Context ctx) {
        SensorManager sm = (SensorManager) ctx.getSystemService(Context.SENSOR_SERVICE);
        return sm == null ? null : sm.getDefaultSensor(Sensor.TYPE_LIGHT);
    }

    /**
     * Writes the automatic mode, then the level, each only when given.
     * Returns null once written, {@code no_permission} without the
     * WRITE_SETTINGS access, {@code write_failed} when the system refuses.
     */
    static String write(Context ctx, Integer value, Boolean auto) {
        if (!Settings.System.canWrite(ctx)) return "no_permission";
        ContentResolver cr = ctx.getContentResolver();
        try {
            if (auto != null) {
                Settings.System.putInt(cr, Settings.System.SCREEN_BRIGHTNESS_MODE, HardwareMath.brightnessMode(auto));
            }
            if (value != null) Settings.System.putInt(cr, Settings.System.SCREEN_BRIGHTNESS, value);
            return null;
        } catch (RuntimeException e) {
            return "write_failed";
        }
    }

    /** What the watch reports, on its handler's thread. */
    interface Listener {
        /** A shown setting changed: the observed keys, the display or the configuration. */
        void settingsChanged();

        /** The ambient light, in lux, at most once per LIGHT_INTERVAL_MS. */
        void light(double lux);
    }

    /**
     * Follows the settings and the ambient light while started: a
     * ContentObserver on {@link #KEYS}, a DisplayListener on the default
     * display (the refresh rate), the application's configuration changes
     * (dark theme, font scale) and the light sensor when there is one.
     * Setting changes reach the listener {@link #SETTLE_MS} after the last
     * of a burst; light values at most once per
     * {@link HardwareMath#LIGHT_INTERVAL_MS}, the latest value of the
     * interval and never a stale one. Everything runs on the handler's
     * thread, so the fields need no lock.
     */
    static final class Watch {
        private final Context ctx;
        private final Handler handler;
        private final Listener listener;
        private final Runnable settle;
        private final Runnable flushLight = this::flushLight;

        private ContentObserver observer;
        private DisplayManager.DisplayListener displayListener;
        private ComponentCallbacks configCallbacks;
        private SensorEventListener lightListener;
        private long lastLightMs = -1;
        private Double pendingLux;
        private boolean lightPosted;

        Watch(Context ctx, Handler handler, Listener listener) {
            this.ctx = ctx.getApplicationContext();
            this.handler = handler;
            this.listener = listener;
            this.settle = listener::settingsChanged;
        }

        /** Registers every callback; nothing when already started. */
        void start() {
            if (observer != null) return;
            observer = new ContentObserver(handler) {
                @Override
                public void onChange(boolean selfChange) {
                    changed();
                }
            };
            ContentResolver cr = ctx.getContentResolver();
            for (String key : KEYS) cr.registerContentObserver(Settings.System.getUriFor(key), false, observer);

            DisplayManager dm = (DisplayManager) ctx.getSystemService(Context.DISPLAY_SERVICE);
            if (dm != null) {
                displayListener = new DisplayManager.DisplayListener() {
                    @Override
                    public void onDisplayAdded(int displayId) {}

                    @Override
                    public void onDisplayRemoved(int displayId) {}

                    @Override
                    public void onDisplayChanged(int displayId) {
                        if (displayId == Display.DEFAULT_DISPLAY) changed();
                    }
                };
                dm.registerDisplayListener(displayListener, handler);
            }

            configCallbacks = new ComponentCallbacks() {
                @Override
                public void onConfigurationChanged(Configuration newConfig) {
                    changed();
                }

                @Override
                public void onLowMemory() {}
            };
            ctx.registerComponentCallbacks(configCallbacks);

            Sensor light = lightSensor(ctx);
            if (light != null) {
                lastLightMs = -1;
                lightListener = new SensorEventListener() {
                    @Override
                    public void onSensorChanged(SensorEvent event) {
                        onLight(event.values.length > 0 ? event.values[0] : Float.NaN);
                    }

                    @Override
                    public void onAccuracyChanged(Sensor sensor, int accuracy) {}
                };
                SensorManager sm = (SensorManager) ctx.getSystemService(Context.SENSOR_SERVICE);
                sm.registerListener(lightListener, light, SensorManager.SENSOR_DELAY_NORMAL, handler);
            }
        }

        /** Unregisters every callback and drops what is pending; nothing when stopped. */
        void stop() {
            if (observer == null) return;
            ctx.getContentResolver().unregisterContentObserver(observer);
            observer = null;
            if (displayListener != null) {
                DisplayManager dm = (DisplayManager) ctx.getSystemService(Context.DISPLAY_SERVICE);
                if (dm != null) dm.unregisterDisplayListener(displayListener);
                displayListener = null;
            }
            if (configCallbacks != null) {
                ctx.unregisterComponentCallbacks(configCallbacks);
                configCallbacks = null;
            }
            if (lightListener != null) {
                SensorManager sm = (SensorManager) ctx.getSystemService(Context.SENSOR_SERVICE);
                if (sm != null) sm.unregisterListener(lightListener);
                lightListener = null;
            }
            handler.removeCallbacks(settle);
            handler.removeCallbacks(flushLight);
            lightPosted = false;
            pendingLux = null;
        }

        private void changed() {
            handler.removeCallbacks(settle);
            handler.postDelayed(settle, SETTLE_MS);
        }

        /** Keeps the latest value and posts one flush, at once or when the interval ends. */
        private void onLight(float raw) {
            Double lux = HardwareMath.lux(raw);
            if (lux == null) return;
            pendingLux = lux;
            if (lightPosted) return;
            lightPosted = true;
            handler.postDelayed(flushLight, HardwareMath.lightDelayMs(lastLightMs, SystemClock.elapsedRealtime()));
        }

        private void flushLight() {
            lightPosted = false;
            Double lux = pendingLux;
            pendingLux = null;
            if (lux == null || observer == null) return;
            lastLightMs = SystemClock.elapsedRealtime();
            listener.light(lux);
        }
    }
}
