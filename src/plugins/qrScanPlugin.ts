import { Capacitor, registerPlugin } from "@capacitor/core";

import { t } from "../i18n";

/** Texts of the native scan screen, in the app's language. */
interface QrScanLabels {
    hint: string;
    cancel: string;
    torchOn: string;
    torchOff: string;
}

interface QrScanPluginApi {
    /**
     * Open the app's scan screen (CameraX preview, ML Kit decoder bundled in
     * the APK: nothing downloaded, works offline) and resolve with the raw
     * text of the first QR code read. Asks for the camera permission when it
     * is not granted. Rejects with code "CANCELLED" when the user leaves the
     * screen, "CAMERA_DENIED" when the permission is refused (the next scan
     * asks again), "CAMERA_BLOCKED" when Android no longer asks (only the
     * system settings grant it), and "UNAVAILABLE" when no camera can run.
     */
    scan(options: { labels: QrScanLabels }): Promise<{ value: string }>;
    /** Opens this app's page of the system settings. */
    openAppSettings(): Promise<void>;
    /**
     * The text of the first QR code in the image at path (a file path, or a
     * file: or content: URI), or null when the image holds none. Decoded by
     * the same bundled ML Kit model, without the camera permission. Rejects
     * with "decodeImage failed" when the image cannot be read or decoded.
     */
    decodeImage(options: { path: string }): Promise<{ text: string | null }>;
}

export const QrScan = registerPlugin<QrScanPluginApi>("QrScan");

/** The scanner cannot run on this device; the caller offers manual entry. */
export class QrScanUnavailableError extends Error {
    constructor(message = "QR scanner unavailable") {
        super(message);
        this.name = "QrScanUnavailableError";
    }
}

/**
 * The camera permission was refused. `blocked` is true when Android no
 * longer asks for it, so only the app's system settings can grant it; false
 * when the next scan asks again.
 */
export class QrScanPermissionError extends Error {
    readonly blocked: boolean;

    constructor(blocked: boolean) {
        super("camera permission refused");
        this.name = "QrScanPermissionError";
        this.blocked = blocked;
    }
}

/**
 * Scan one QR code. Returns its text, or null when the user cancels.
 * Throws QrScanPermissionError when the camera permission is refused, and
 * QrScanUnavailableError carrying the native message for any other failure.
 */
export async function scanQrCode(): Promise<string | null> {
    try {
        const { value } = await QrScan.scan({
            labels: {
                hint: t("qrscan.hint"),
                cancel: t("qrscan.cancel"),
                torchOn: t("qrscan.torch_on"),
                torchOff: t("qrscan.torch_off"),
            },
        });
        return value;
    } catch (e: any) {
        if (e?.code === "CANCELLED") return null;
        if (e?.code === "CAMERA_DENIED") throw new QrScanPermissionError(false);
        if (e?.code === "CAMERA_BLOCKED") throw new QrScanPermissionError(true);
        throw new QrScanUnavailableError(e?.message || undefined);
    }
}

/**
 * The text of the first QR code in the image at path (a file path, or a
 * file: or content: URI), or null when there is none. Rejects as
 * QrScan.decodeImage does.
 */
export async function decodeQrImage(path: string): Promise<string | null> {
    const { text } = await QrScan.decodeImage({ path });
    return text ?? null;
}

/** Opens this app's page of the system settings, where the camera is allowed again. */
export async function openQrScanSettings(): Promise<void> {
    await QrScan.openAppSettings();
}

/**
 * Whether QR codes can be read here, by the camera or from an image: the
 * scanner and the image decoder are native, Android only.
 */
export function qrReadAvailable(): boolean {
    return Capacitor.getPlatform() === "android";
}
