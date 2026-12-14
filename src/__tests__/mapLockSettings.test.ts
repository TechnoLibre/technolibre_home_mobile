import { beforeEach, describe, expect, it, vi } from "vitest";

import {
    getMapLockSettings,
    MAP_LOCK_ENABLED_KEY,
    MAP_LOCK_RELEASE_ON_SLEEP_KEY,
    setMapLockSetting,
} from "../services/map/mapLockSettings";

let store: Map<string, string>;

beforeEach(() => {
    store = new Map();
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
    });
});

describe("map lock settings", () => {
    it("are stored under map.lock.enabled and map.lock.releaseOnSleep", () => {
        expect(MAP_LOCK_ENABLED_KEY).toBe("map.lock.enabled");
        expect(MAP_LOCK_RELEASE_ON_SLEEP_KEY).toBe("map.lock.releaseOnSleep");
    });

    it("are both on when never stored", () => {
        expect(getMapLockSettings()).toEqual({ enabled: true, releaseOnSleep: true });
    });

    it("keep a switch turned off, and on again", () => {
        setMapLockSetting("enabled", false);
        expect(store.get("map.lock.enabled")).toBe("false");
        expect(getMapLockSettings()).toEqual({ enabled: false, releaseOnSleep: true });
        setMapLockSetting("releaseOnSleep", false);
        expect(getMapLockSettings()).toEqual({ enabled: false, releaseOnSleep: false });
        setMapLockSetting("enabled", true);
        expect(store.get("map.lock.enabled")).toBe("true");
        expect(getMapLockSettings().enabled).toBe(true);
    });

    it("read anything but \"false\" as on", () => {
        store.set("map.lock.enabled", "garbage");
        expect(getMapLockSettings().enabled).toBe(true);
    });
});
