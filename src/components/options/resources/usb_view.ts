/**
 * Pure helpers of Options › Ressources › Port USB: the current, voltage and
 * power as text, the direction of the current, and what the USB data link
 * amounts to.
 */

import type { BatteryStatus, UsbDataState, UsbDeviceInfo, UsbFunction } from "../../../plugins/hardwarePlugin";

/**
 * The current's size in mA, whole. Its sign is dropped: Android documents
 * positive as entering the battery, and some makers report the opposite,
 * so the direction comes from the charge status instead (currentFlow).
 */
export function currentMa(ua: number): number {
    return Math.round(Math.abs(ua) / 1_000);
}

/** Where the current goes: into the battery while it charges, out of it while it discharges; null otherwise. */
export function currentFlow(status: BatteryStatus): "in" | "out" | null {
    if (status === "charging") return "in";
    if (status === "discharging") return "out";
    return null;
}

/** Volts with two decimals: 4216 mV → "4.22 V". */
export function fmtVolts(mv: number): string {
    return `${(mv / 1_000).toFixed(2)} V`;
}

/** The power the battery takes, in watts: |current| × voltage; null without both. */
export function powerW(ua: number | null, mv: number | null): number | null {
    if (ua === null || mv === null) return null;
    return (Math.abs(ua) / 1_000_000) * (mv / 1_000);
}

/** Watts with one decimal, two below 1 W: "7.5 W", "0.45 W". */
export function fmtWatts(w: number): string {
    return `${w < 1 ? w.toFixed(2) : w.toFixed(1)} W`;
}

/** The power row shows only while the battery charges: the current then comes from the charger. */
export function showsPower(status: BatteryStatus): boolean {
    return status === "charging";
}

/** The functions that exchange data, USB debugging left out: it has its own row. */
export function dataModes(functions: readonly UsbFunction[]): UsbFunction[] {
    return functions.filter((f) => f !== "adb");
}

/**
 * What the data link amounts to: unknown without a USB state, no computer,
 * charging only when a computer is there but no mode exchanges data, or
 * data when one does.
 */
export type UsbLinkSummary = "unknown" | "disconnected" | "charge_only" | "data";

export function linkSummary(data: UsbDataState | null): UsbLinkSummary {
    if (data === null) return "unknown";
    if (data.link === "disconnected") return "disconnected";
    return dataModes(data.functions).length > 0 ? "data" : "charge_only";
}

/** True while USB debugging runs over the cable: the link carries the adb function. */
export function debuggingOnCable(data: UsbDataState | null): boolean {
    return data !== null && data.link !== "disconnected" && data.functions.includes("adb");
}

/** « vendor:product », the pair a device is looked up by. */
export function usbIdText(d: Pick<UsbDeviceInfo, "vendorId" | "productId">): string {
    return `${d.vendorId}:${d.productId}`;
}

/** The name a device gives itself: its product, else its maker; null when it gives neither. */
export function deviceName(d: Pick<UsbDeviceInfo, "product" | "manufacturer">): string | null {
    return d.product ?? d.manufacturer;
}
