// One GPS fix for the geographic point writer, through @capacitor/geolocation.
// Never throws: every outcome is a FixResult the editor turns into a message.

import { Geolocation } from "@capacitor/geolocation";

/** Above this accuracy radius, in metres, the editor flags the fix as poor. */
export const POOR_ACCURACY_M = 100;

export type FixResult =
  | { ok: true; lat: number; lon: number; accuracy: number }
  | { ok: false; error: "denied" | "unavailable" | "timeout" };

/**
 * Asks for the location permission once when it is not granted, then takes a
 * fresh high-accuracy fix (no cached position, 20 s limit). A rejection whose
 * message mentions a timeout is `timeout`; any other, including the one
 * Android raises when the phone's location is off, is `unavailable`.
 */
export async function getCurrentFix(): Promise<FixResult> {
  try {
    let status = await Geolocation.checkPermissions();
    if (status.location !== "granted") status = await Geolocation.requestPermissions();
    if (status.location !== "granted") return { ok: false, error: "denied" };
    const pos = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
    return { ok: true, lat: pos.coords.latitude, lon: pos.coords.longitude, accuracy: pos.coords.accuracy };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { ok: false, error: /timeout/i.test(message) ? "timeout" : "unavailable" };
  }
}
