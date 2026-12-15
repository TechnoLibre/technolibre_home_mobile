package ca.erplibre.home.map;

import android.content.Context;
import android.hardware.GeomagneticField;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Build;
import android.os.SystemClock;
import android.view.Display;
import android.view.WindowManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

/**
 * Magnetic heading of the device, for the map.
 *
 * {@code start} listens to the rotation-vector sensor, whose readings
 * become {@code heading} events: {@code magneticDeg} from
 * {@link CompassMath#headingDeg} with the display rotation read at each
 * reading, {@code accuracy} from the magnetometer's last status, and
 * {@code accuracyRad}, the sensor's own estimate when it gives one. The
 * magnetometer is registered for its status alone, read from
 * {@code onAccuracyChanged} and from the {@code accuracy} of each of its
 * readings: a sensor already calibrated when registered may never call
 * {@code onAccuracyChanged}. Events are at most
 * {@link #EMIT_INTERVAL_MS} apart, readings in between are dropped, and
 * none is retained: a listener added later waits for the next reading.
 *
 * The sensors stop while the activity is paused and resume with it if
 * {@code start} was called; a {@code start} that lands while paused
 * registers them only at the resume. {@code stop} and the plugin's
 * destruction stop them for good. {@code declination} gives the angle of magnetic north
 * from true north at a position, from the World Magnetic Model.
 */
@CapacitorPlugin(name = "Compass")
public class CompassPlugin extends Plugin {

    /** Minimum time between two {@code heading} events. */
    static final long EMIT_INTERVAL_MS = 100;

    /** {@code SENSOR_STATUS_*} of the magnetometer; -1 until it reports one. */
    private volatile int magneticStatus = -1;
    /** {@code elapsedRealtime} of the last {@code heading} event. */
    private long lastEmitMs;
    /**
     * Set by {@code start}, cleared by {@code stop}: whether a resume
     * registers again. Plugin methods run on the plugin thread and the
     * lifecycle hooks on the main thread, so {@code started} and
     * {@code paused} change only under the lock on this plugin.
     */
    private boolean started;
    /** Set while the activity is paused: {@code start} then waits for the resume. */
    private boolean paused;
    private final float[] rotation = new float[9];

    private final SensorEventListener listener = new SensorEventListener() {
        @Override
        public void onSensorChanged(SensorEvent event) {
            int type = event.sensor.getType();
            if (type == Sensor.TYPE_ROTATION_VECTOR) {
                onRotation(event);
            } else if (type == Sensor.TYPE_MAGNETIC_FIELD) {
                magneticStatus = event.accuracy;
            }
        }

        @Override
        public void onAccuracyChanged(Sensor sensor, int accuracy) {
            if (sensor.getType() == Sensor.TYPE_MAGNETIC_FIELD) magneticStatus = accuracy;
        }
    };

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("available", rotationSensor() != null);
        call.resolve(ret);
    }

    /** Rejects {@code no_sensor} when the device has no rotation-vector sensor. */
    @PluginMethod
    public void start(PluginCall call) {
        if (rotationSensor() == null) {
            call.reject("no_sensor", "no_sensor");
            return;
        }
        synchronized (this) {
            if (!started) {
                started = true;
                if (!paused) register();
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        synchronized (this) {
            started = false;
            sensorManager().unregisterListener(listener);
        }
        call.resolve();
    }

    /**
     * Resolves {@code declinationDeg}, the angle of magnetic north from true
     * north, positive east: a true heading is the magnetic heading plus the
     * declination. Rejects {@code missing_position} without {@code lat}
     * or {@code lon}; {@code alt} (metres) defaults to 0 and {@code timeMs}
     * to now.
     */
    @PluginMethod
    public void declination(PluginCall call) {
        Double lat = number(call, "lat");
        Double lon = number(call, "lon");
        if (lat == null || lon == null) {
            call.reject("missing_position", "missing_position");
            return;
        }
        Double alt = number(call, "alt");
        Double timeMs = number(call, "timeMs");
        GeomagneticField field = new GeomagneticField(
            lat.floatValue(),
            lon.floatValue(),
            alt == null ? 0f : alt.floatValue(),
            timeMs == null ? System.currentTimeMillis() : timeMs.longValue());
        JSObject ret = new JSObject();
        ret.put("declinationDeg", (double) field.getDeclination());
        call.resolve(ret);
    }

    @Override
    protected void handleOnPause() {
        synchronized (this) {
            paused = true;
            sensorManager().unregisterListener(listener);
        }
        super.handleOnPause();
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        synchronized (this) {
            paused = false;
            if (started) register();
        }
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (this) {
            started = false;
            paused = true;
            sensorManager().unregisterListener(listener);
        }
        super.handleOnDestroy();
    }

    // ------------------------------------------------------------------

    /**
     * Turns a rotation-vector reading into a {@code heading} event, unless
     * one went out less than {@link #EMIT_INTERVAL_MS} ago.
     */
    private void onRotation(SensorEvent event) {
        long now = SystemClock.elapsedRealtime();
        if (now - lastEmitMs < EMIT_INTERVAL_MS) return;
        lastEmitMs = now;
        SensorManager.getRotationMatrixFromVector(rotation, event.values);
        JSObject data = new JSObject();
        data.put("magneticDeg", CompassMath.headingDeg(rotation, displayRotation()));
        data.put("accuracy", CompassMath.accuracyLabel(magneticStatus));
        if (event.values.length > 4 && event.values[4] >= 0) {
            data.put("accuracyRad", (double) event.values[4]);
        } else {
            data.put("accuracyRad", JSONObject.NULL);
        }
        notifyListeners("heading", data);
    }

    /** Registering a listener already registered for a sensor is a no-op. */
    private void register() {
        SensorManager sm = sensorManager();
        Sensor rotationSensor = sm.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR);
        if (rotationSensor == null) return;
        sm.registerListener(listener, rotationSensor, SensorManager.SENSOR_DELAY_UI);
        Sensor magnetic = sm.getDefaultSensor(Sensor.TYPE_MAGNETIC_FIELD);
        if (magnetic != null) {
            sm.registerListener(listener, magnetic, SensorManager.SENSOR_DELAY_NORMAL);
        }
    }

    private SensorManager sensorManager() {
        return (SensorManager) getContext().getSystemService(Context.SENSOR_SERVICE);
    }

    private Sensor rotationSensor() {
        return sensorManager().getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR);
    }

    /** {@code Surface.ROTATION_*} of the display the activity is on; 0 when unknown. */
    @SuppressWarnings("deprecation")
    private int displayRotation() {
        Display display;
        if (Build.VERSION.SDK_INT >= 30) {
            try {
                display = getContext().getDisplay();
            } catch (UnsupportedOperationException e) {
                return 0;
            }
        } else {
            WindowManager wm =
                (WindowManager) getContext().getSystemService(Context.WINDOW_SERVICE);
            display = wm == null ? null : wm.getDefaultDisplay();
        }
        return display == null ? 0 : display.getRotation();
    }

    /**
     * Returns the numeric argument {@code key}, whatever JSON number type
     * carries it; null when absent or not a finite number.
     */
    private static Double number(PluginCall call, String key) {
        Object value = call.getData().opt(key);
        if (!(value instanceof Number)) return null;
        double d = ((Number) value).doubleValue();
        return Double.isNaN(d) || Double.isInfinite(d) ? null : d;
    }
}
