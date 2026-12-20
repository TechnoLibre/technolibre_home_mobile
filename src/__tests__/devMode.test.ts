import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { EventBus } from "@odoo/owl";
import { SecureStoragePlugin } from "capacitor-secure-storage-plugin";
import { Events } from "../constants/events";
import { StorageConstants } from "../constants/storage";
import {
    isDevBuild,
    knownDevMode,
    lockDevMode,
    readDevMode,
    resetDevModeSession,
    unlockDevMode,
} from "../services/options/devMode";

const KEY = StorageConstants.DEV_MODE_UNLOCKED_KEY;
/** What the plugin rejects with for a key it does not hold. */
const MISSING = "Item with given key does not exist";
const store = () => (SecureStoragePlugin as any)._store as Map<string, string>;

/** A bus that records the events it carries, by name. */
function recordingBus(): { bus: EventBus; heard: string[] } {
    const heard: string[] = [];
    const bus = { trigger: (name: string) => { heard.push(name); } } as unknown as EventBus;
    return { bus, heard };
}

beforeEach(() => {
    store().clear();
    resetDevModeSession();
    vi.stubEnv("VITE_DEBUG_DEV", "false");
});

afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
});

describe("reading developer mode", () => {
    it("reads off without the key, and off for a key that is not \"true\"", async () => {
        expect(await readDevMode()).toBe(false);
        resetDevModeSession();
        store().set(KEY, "false");
        expect(await readDevMode()).toBe(false);
    });

    it("reads on from the stored key", async () => {
        store().set(KEY, "true");
        expect(await readDevMode()).toBe(true);
    });

    it("reads off when secure storage throws", async () => {
        vi.spyOn(SecureStoragePlugin, "get").mockRejectedValueOnce(new Error("locked"));
        expect(await readDevMode()).toBe(false);
    });

    it("keeps the first answer for the session, without reading the key again", async () => {
        expect(knownDevMode()).toBeNull();
        store().set(KEY, "true");
        expect(await readDevMode()).toBe(true);
        const get = vi.spyOn(SecureStoragePlugin, "get");
        store().delete(KEY);
        expect(await readDevMode()).toBe(true);
        expect(get).not.toHaveBeenCalled();
        expect(knownDevMode()).toBe(true);
    });

    it("is always on in a development build, whatever is stored", async () => {
        vi.stubEnv("VITE_DEBUG_DEV", "true");
        expect(isDevBuild()).toBe(true);
        expect(knownDevMode()).toBe(true);
        const get = vi.spyOn(SecureStoragePlugin, "get");
        expect(await readDevMode()).toBe(true);
        expect(get).not.toHaveBeenCalled();
    });
});

describe("unlocking developer mode", () => {
    it("turns it on for the session, announces it and stores the key", async () => {
        const { bus, heard } = recordingBus();
        await unlockDevMode(bus);
        expect(heard).toEqual([Events.DEV_MODE_UNLOCKED]);
        expect(store().get(KEY)).toBe("true");
        expect(knownDevMode()).toBe(true);
    });

    it("stays on for the session when secure storage refuses the write", async () => {
        const { bus, heard } = recordingBus();
        vi.spyOn(SecureStoragePlugin, "set").mockRejectedValueOnce(new Error("refused"));
        await unlockDevMode(bus);
        expect(heard).toEqual([Events.DEV_MODE_UNLOCKED]);
        expect(store().has(KEY)).toBe(false);
        expect(await readDevMode()).toBe(true);
    });

    it("wins over a read of the key that was still running", async () => {
        const { bus } = recordingBus();
        const reading = readDevMode();
        await unlockDevMode(bus);
        expect(await reading).toBe(true);
    });
});

describe("turning developer mode off", () => {
    it("removes the key, turns the session off and announces it", async () => {
        const { bus, heard } = recordingBus();
        await unlockDevMode(bus);
        expect(await lockDevMode(bus)).toBe("off");
        expect(heard).toEqual([Events.DEV_MODE_UNLOCKED, Events.DEV_MODE_LOCKED]);
        expect(store().has(KEY)).toBe(false);
        expect(knownDevMode()).toBe(false);
        expect(await readDevMode()).toBe(false);
    });

    it("changes nothing in a development build", async () => {
        vi.stubEnv("VITE_DEBUG_DEV", "true");
        store().set(KEY, "true");
        const { bus, heard } = recordingBus();
        expect(await lockDevMode(bus)).toBe("build");
        expect(heard).toEqual([]);
        expect(store().get(KEY)).toBe("true");
        expect(await readDevMode()).toBe(true);
    });

    it("counts a removal refused for a key it does not hold as done", async () => {
        const { bus, heard } = recordingBus();
        vi.spyOn(SecureStoragePlugin, "remove").mockRejectedValueOnce(new Error(MISSING));
        const get = vi.spyOn(SecureStoragePlugin, "get");
        expect(await lockDevMode(bus)).toBe("off");
        expect(get).not.toHaveBeenCalled();
        expect(heard).toEqual([Events.DEV_MODE_LOCKED]);
        expect(knownDevMode()).toBe(false);
    });

    it("counts a removal that throws as done when the key reads as gone all the same", async () => {
        const { bus, heard } = recordingBus();
        vi.spyOn(SecureStoragePlugin, "remove").mockRejectedValueOnce(new Error("keystore busy"));
        // The web build rejects with the bare string, not an Error.
        vi.spyOn(SecureStoragePlugin, "get").mockRejectedValueOnce(MISSING);
        expect(await lockDevMode(bus)).toBe("off");
        expect(heard).toEqual([Events.DEV_MODE_LOCKED]);
        expect(knownDevMode()).toBe(false);
    });

    it("rejects and stays on when neither the removal nor the read of the key succeeds", async () => {
        store().set(KEY, "true");
        expect(await readDevMode()).toBe(true);
        const { bus, heard } = recordingBus();
        vi.spyOn(SecureStoragePlugin, "remove").mockRejectedValueOnce(new Error("keystore busy"));
        vi.spyOn(SecureStoragePlugin, "get").mockRejectedValueOnce(new Error("keystore busy"));
        await expect(lockDevMode(bus)).rejects.toThrow("keystore busy");
        expect(heard).toEqual([]);
        expect(store().get(KEY)).toBe("true");
        expect(knownDevMode()).toBe(true);
    });

    it("rejects and stays on when the key is still stored after a failed removal", async () => {
        store().set(KEY, "true");
        expect(await readDevMode()).toBe(true);
        const { bus, heard } = recordingBus();
        vi.spyOn(SecureStoragePlugin, "remove").mockRejectedValueOnce(new Error("keystore busy"));
        await expect(lockDevMode(bus)).rejects.toThrow("keystore busy");
        expect(heard).toEqual([]);
        expect(store().get(KEY)).toBe("true");
        expect(knownDevMode()).toBe(true);
    });
});

// The call probe (src/call_probe/, built in by CALL_SPIKE=1) reads its own
// switch at each start and runs from there, not from its Options row.
// Turning developer mode off hides that row, its only off switch: the
// probe's start must read developer mode too. A checkout without the probe
// has nothing to check.
const PROBE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../call_probe");

describe("developer tools that run from the start of the app", () => {
    it.runIf(existsSync(PROBE_DIR))("the call probe reads developer mode, so that turning it off stops the probe", () => {
        const sources = readdirSync(PROBE_DIR)
            .filter((name) => name.endsWith(".ts"))
            .map((name) => readFileSync(resolve(PROBE_DIR, name), "utf8"));
        expect(sources.some((text) => /\b(readDevMode|knownDevMode|DEV_MODE_LOCKED)\b/.test(text))).toBe(true);
    });
});
