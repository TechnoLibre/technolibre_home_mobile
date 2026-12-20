import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventBus } from "@odoo/owl";
import { SecureStoragePlugin } from "capacitor-secure-storage-plugin";
import { Events } from "../constants/events";
import { StorageConstants } from "../constants/storage";
import {
    isDevBuild,
    knownDevMode,
    readDevMode,
    resetDevModeSession,
    unlockDevMode,
} from "../services/options/devMode";

const KEY = StorageConstants.DEV_MODE_UNLOCKED_KEY;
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
