import { describe, it, expect, beforeEach, vi } from "vitest";
import * as nfcSettings from "../services/nfc/nfcSettings";
import { getNfcSettings, setNfcSetting } from "../services/nfc/nfcSettings";

describe("nfcSettings", () => {
    let store: Map<string, string>;

    beforeEach(() => {
        store = new Map();
        vi.stubGlobal("localStorage", {
            getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
            setItem: (k: string, v: string) => void store.set(k, v),
        });
    });

    it("defaults every function on except the lock", () => {
        expect(getNfcSettings()).toEqual({
            tool: true,
            copy: true,
            templates: true,
            history: true,
            multiContent: true,
            lock: false,
            odooSource: true,
        });
    });

    it("keeps a lock switched on by the user", () => {
        setNfcSetting("lock", true);
        expect(getNfcSettings().lock).toBe(true);
        expect(store.get("options.nfc.lock")).toBe("true");
    });

    it("persists a switch", () => {
        setNfcSetting("lock", false);
        expect(getNfcSettings().lock).toBe(false);
        expect(getNfcSettings().tool).toBe(true);
        expect(store.get("options.nfc.lock")).toBe("false");
    });

    it("has no geo open mode and ignores one left in storage", () => {
        const defaults = getNfcSettings();
        store.set("options.nfc.geoOpen", "auto");

        expect(getNfcSettings()).toEqual(defaults);
        expect(nfcSettings).not.toHaveProperty("getGeoOpenMode");
        expect(nfcSettings).not.toHaveProperty("setGeoOpenMode");
    });
});
