import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getNfcSettings } from "../services/nfc/nfcSettings";
import {
    DEFAULT_MAX_RECEIVE,
    DEFAULT_THRESHOLD,
    MAX_DEVICE_BYTES,
    MAX_RECEIVE_CHOICES,
    THRESHOLD_CHOICES,
    cutUtf8,
    getTransferSettings,
    setTransferSetting,
} from "../services/nfcTransfer/transferSettings";

let store: Record<string, string>;

beforeEach(() => {
    store = {};
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k in store ? store[k] : null),
        setItem: (k: string, v: string) => {
            store[k] = String(v);
        },
        removeItem: (k: string) => {
            delete store[k];
        },
    });
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("NFC transfer settings", () => {
    it("lists the choices and their defaults", () => {
        expect(THRESHOLD_CHOICES).toEqual([262_144, 524_288, 1_048_576, 2_097_152, 5_242_880]);
        expect(MAX_RECEIVE_CHOICES).toEqual([10, 25, 50, 100, 250, 500].map((n) => n * 1_048_576));
        expect(DEFAULT_THRESHOLD).toBe(1_048_576);
        expect(DEFAULT_MAX_RECEIVE).toBe(52_428_800);
        expect(MAX_DEVICE_BYTES).toBe(40);
        expect(THRESHOLD_CHOICES).toContain(DEFAULT_THRESHOLD);
        expect(MAX_RECEIVE_CHOICES).toContain(DEFAULT_MAX_RECEIVE);
    });

    it("reads the defaults when nothing is stored", () => {
        expect(getTransferSettings()).toEqual({
            threshold: 1_048_576,
            maxReceive: 52_428_800,
            verifyDevice: false,
            deviceName: "",
        });
    });

    it("reads a stored value outside its list as the default", () => {
        store["options.nfc.transfer.threshold"] = "3";
        store["options.nfc.transfer.maxReceive"] = "abc";
        store["options.nfc.transfer.verifyDevice"] = "yes";
        const s = getTransferSettings();
        expect(s.threshold).toBe(DEFAULT_THRESHOLD);
        expect(s.maxReceive).toBe(DEFAULT_MAX_RECEIVE);
        expect(s.verifyDevice).toBe(false);
    });

    it("stores and reads back every setting", () => {
        setTransferSetting("threshold", 5_242_880);
        setTransferSetting("maxReceive", 524_288_000);
        setTransferSetting("verifyDevice", true);
        setTransferSetting("deviceName", "Téléphone Exemple");
        expect(getTransferSettings()).toEqual({
            threshold: 5_242_880,
            maxReceive: 524_288_000,
            verifyDevice: true,
            deviceName: "Téléphone Exemple",
        });
        setTransferSetting("verifyDevice", false);
        expect(getTransferSettings().verifyDevice).toBe(false);
    });

    it("stores nothing for a value outside its list", () => {
        setTransferSetting("threshold", 3);
        setTransferSetting("maxReceive", 1_048_576);
        expect(store).toEqual({});
        setTransferSetting("threshold", 262_144);
        setTransferSetting("threshold", 3);
        expect(getTransferSettings().threshold).toBe(262_144);
    });

    it("cuts the device name to 40 UTF-8 bytes", () => {
        setTransferSetting("deviceName", "a".repeat(41));
        expect(store["options.nfc.transfer.deviceName"]).toBe("a".repeat(40));
        store["options.nfc.transfer.deviceName"] = "b".repeat(60);
        expect(getTransferSettings().deviceName).toBe("b".repeat(40));
    });

    it("drops the spaces around the device name, so blank means the phone's name", () => {
        setTransferSetting("deviceName", "   ");
        expect(getTransferSettings().deviceName).toBe("");
        setTransferSetting("deviceName", "  Téléphone Exemple ");
        expect(getTransferSettings().deviceName).toBe("Téléphone Exemple");
    });

    it("cuts on a code point boundary", () => {
        expect(cutUtf8("é".repeat(21), 40)).toBe("é".repeat(20));
        expect(cutUtf8("ab" + "😀".repeat(3), 9)).toBe("ab😀");
        expect(cutUtf8("abc", 40)).toBe("abc");
        expect(cutUtf8("abc", 0)).toBe("");
        const cut = cutUtf8("x".repeat(37) + "€€", 40);
        expect(cut).toBe("x".repeat(37) + "€");
        expect(new TextEncoder().encode(cut).length).toBeLessThanOrEqual(40);
    });

    it("leaves the NFC settings unchanged", () => {
        const before = getNfcSettings();
        setTransferSetting("threshold", 262_144);
        setTransferSetting("maxReceive", 10_485_760);
        setTransferSetting("verifyDevice", true);
        setTransferSetting("deviceName", "Téléphone Exemple");
        expect(getNfcSettings()).toEqual(before);
        for (const k of Object.keys(store)) expect(k.startsWith("options.nfc.transfer.")).toBe(true);
    });
});
