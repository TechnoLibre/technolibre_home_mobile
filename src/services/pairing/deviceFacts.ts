import { App } from "@capacitor/app";
import { Device } from "@capacitor/device";

/** Facts about the phone sent to the pairing routes; "" for an unknown one. */
export interface DeviceFacts {
  phoneModel: string;
  appVersion: string;
  hardwareId: string;
}

/**
 * Reads the facts from the Device and App plugins. Each read runs on its
 * own, so a plugin the platform lacks (App on the web) leaves only its fact
 * empty; the promise never rejects.
 */
export async function getDeviceFacts(): Promise<DeviceFacts> {
  const facts: DeviceFacts = { phoneModel: "", appVersion: "", hardwareId: "" };
  try {
    const info = await Device.getInfo();
    facts.phoneModel = `${info.manufacturer ?? ""} ${info.model ?? ""}`.trim();
  } catch {
    // no device info on this platform
  }
  try {
    facts.appVersion = (await App.getInfo()).version ?? "";
  } catch {
    // App.getInfo is not implemented on the web
  }
  try {
    facts.hardwareId = (await Device.getId()).identifier ?? "";
  } catch {
    // no identifier on this platform
  }
  return facts;
}
