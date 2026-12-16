import { registerPlugin } from "@capacitor/core";
import type { PluginListenerHandle } from "@capacitor/core";

/** Magnetometer calibration: `unknown` until the sensor reports one. */
export type CompassAccuracy = "unknown" | "unreliable" | "low" | "medium" | "high";

export interface CompassHeadingEvent {
    /** Degrees clockwise from magnetic north, in [0, 360), that the user faces. */
    magneticDeg: number;
    /**
     * The magnetometer's last calibration status, from its status changes
     * and from each of its readings, so a sensor already calibrated when
     * the compass starts leaves `unknown` at the magnetometer's first
     * reading.
     */
    accuracy: CompassAccuracy;
    /** The sensor's own heading error estimate, in radians; null when it gives none. */
    accuracyRad: number | null;
}

/**
 * Native compass (Android rotation-vector sensor). While started, `heading`
 * events arrive at most every 100 ms; none is retained, so a listener added
 * later waits for the next reading. A device held flat faces the top of
 * the screen as displayed, a device held upright faces its back camera.
 * The sensors stop while the app is paused and resume with it.
 */
export interface CompassApi {
    /** Whether the device has a rotation-vector sensor. */
    isAvailable(): Promise<{ available: boolean }>;
    /** Rejects `no_sensor`. Resolves at once when already started. */
    start(): Promise<void>;
    stop(): Promise<void>;
    /**
     * Angle of magnetic north from true north at a position, positive east,
     * from the World Magnetic Model: true heading = magnetic + declination.
     * `alt` is in metres; rejects `missing_position` without `lat` or `lon`.
     */
    declination(options: {
        lat: number;
        lon: number;
        alt: number;
        timeMs: number;
    }): Promise<{ declinationDeg: number }>;
    addListener(
        eventName: "heading",
        listener: (event: CompassHeadingEvent) => void,
    ): Promise<PluginListenerHandle>;
}

export const Compass = registerPlugin<CompassApi>("Compass");
