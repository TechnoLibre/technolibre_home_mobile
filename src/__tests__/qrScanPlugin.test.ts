import { describe, it, expect, beforeEach } from "vitest";

import { __setPluginMock, __clearPluginMocks } from "../__mocks__/@capacitor/core";
import {
    decodeQrImage,
    scanQrCode,
    QrScanPermissionError,
    QrScanUnavailableError,
} from "../plugins/qrScanPlugin";
import { translations as fr } from "../i18n/fr";

/** Shape of a Capacitor call.reject() as it reaches the web layer. */
function rejection(message: string, code: string): Error {
    return Object.assign(new Error(message), { code });
}

describe("scanQrCode", () => {
    beforeEach(() => {
        __clearPluginMocks();
    });

    it("returns the scanned text", async () => {
        __setPluginMock("QrScan", {
            scan: async () => ({ value: "erplibre://pair?url=https://example.org" }),
        });
        await expect(scanQrCode()).resolves.toBe("erplibre://pair?url=https://example.org");
    });

    it("passes the scan screen its texts in the app's language", async () => {
        let received: any = null;
        __setPluginMock("QrScan", {
            scan: async (options: any) => {
                received = options;
                return { value: "x" };
            },
        });
        await scanQrCode();
        expect(received.labels).toEqual({
            hint: fr["qrscan.hint"],
            cancel: fr["qrscan.cancel"],
            torchOn: fr["qrscan.torch_on"],
            torchOff: fr["qrscan.torch_off"],
        });
    });

    it("cancel gives null", async () => {
        __setPluginMock("QrScan", {
            scan: async () => {
                throw rejection("cancelled", "CANCELLED");
            },
        });
        await expect(scanQrCode()).resolves.toBeNull();
    });

    it("a refused camera throws QrScanPermissionError, not blocked", async () => {
        __setPluginMock("QrScan", {
            scan: async () => {
                throw rejection("camera permission refused", "CAMERA_DENIED");
            },
        });
        const error = await scanQrCode().catch((e) => e);
        expect(error).toBeInstanceOf(QrScanPermissionError);
        expect(error).not.toBeInstanceOf(QrScanUnavailableError);
        expect(error.blocked).toBe(false);
    });

    it("a camera Android no longer asks for is blocked", async () => {
        __setPluginMock("QrScan", {
            scan: async () => {
                throw rejection("camera permission refused", "CAMERA_BLOCKED");
            },
        });
        const error = await scanQrCode().catch((e) => e);
        expect(error).toBeInstanceOf(QrScanPermissionError);
        expect(error.blocked).toBe(true);
    });

    it("unavailable throws QrScanUnavailableError", async () => {
        __setPluginMock("QrScan", {
            scan: async () => {
                throw rejection("no camera", "UNAVAILABLE");
            },
        });
        const error = await scanQrCode().catch((e) => e);
        expect(error).toBeInstanceOf(QrScanUnavailableError);
        expect(error.message).toBe("no camera");
    });

    it("a rejection with no code or message is unavailable", async () => {
        __setPluginMock("QrScan", {
            scan: async () => {
                throw new Error("");
            },
        });
        const error = await scanQrCode().catch((e) => e);
        expect(error).toBeInstanceOf(QrScanUnavailableError);
        expect(error.message).toBe("QR scanner unavailable");
    });
});

describe("decodeQrImage", () => {
    beforeEach(() => {
        __clearPluginMocks();
    });

    it("decodeQrImage returns the text", async () => {
        let received: any = null;
        __setPluginMock("QrScan", {
            decodeImage: async (o: any) => {
                received = o;
                return { text: "https://example.org" };
            },
        });
        await expect(decodeQrImage("file:///x/qr.png")).resolves.toBe("https://example.org");
        expect(received).toEqual({ path: "file:///x/qr.png" });
    });

    it("decodeQrImage returns null when the image holds no QR", async () => {
        __setPluginMock("QrScan", { decodeImage: async () => ({ text: null }) });
        await expect(decodeQrImage("file:///x/qr.png")).resolves.toBeNull();
    });

    it("decodeQrImage rejects on failure", async () => {
        __setPluginMock("QrScan", {
            decodeImage: async () => {
                throw rejection("decodeImage failed", "");
            },
        });
        await expect(decodeQrImage("file:///x/qr.png")).rejects.toThrow("decodeImage failed");
    });
});
