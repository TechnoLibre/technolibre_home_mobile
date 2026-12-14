import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SecureStoragePlugin } from "capacitor-secure-storage-plugin";

import { StorageConstants } from "../constants/storage";
import { StorageUtils } from "../utils/storageUtils";
import { LAST_SYNC_RUN_KEY } from "../services/lastSyncRun";
import { KEEP_AWAKE_STORAGE_KEY } from "../components/options/keep_awake/options_keep_awake_component";
import {
    biometryStatus,
    keepAwakeStatus,
    languageStatus,
    lastSyncStatus,
    serversStatus,
} from "../services/options/optionsStatus";

let store: Map<string, string>;

function stubStorage(entries: Record<string, string> = {}): void {
    store = new Map(Object.entries(entries));
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
    });
}

const apps = (...databases: string[]) => ({
    appService: { getApps: async () => databases.map((database, i) => ({ url: `https://h${i}.invalid`, username: "u", database })) },
}) as any;

beforeEach(() => {
    stubStorage();
    (SecureStoragePlugin as any)._store.clear();
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("options status: language", () => {
    it("names the current language", async () => {
        stubStorage({ app_lang: "fr" });
        expect(await languageStatus()).toBe("Français (Canada)");
        stubStorage({ app_lang: "en" });
        expect(await languageStatus()).toBe("English (Canada)");
    });
});

describe("options status: biometry", () => {
    it("says on when the user enabled it", async () => {
        await StorageUtils.setKeyValuePair(StorageConstants.BIOMETRY_ENABLED_STORAGE_KEY, true);
        expect(await biometryStatus()).toBe("Activée");
    });

    it("says off when disabled or never set", async () => {
        expect(await biometryStatus()).toBe("Désactivée");
        await StorageUtils.setKeyValuePair(StorageConstants.BIOMETRY_ENABLED_STORAGE_KEY, false);
        expect(await biometryStatus()).toBe("Désactivée");
        stubStorage({ app_lang: "en" });
        expect(await biometryStatus()).toBe("Off");
    });

    it("gives no state when the storage fails", async () => {
        vi.spyOn(StorageUtils, "getValueByKey").mockRejectedValue(new Error("x"));
        expect(await biometryStatus()).toBeNull();
    });
});

describe("options status: screen kept on", () => {
    it("reads the keep-awake flag", async () => {
        expect(KEEP_AWAKE_STORAGE_KEY).toBe("options.keepAwake.enabled");
        stubStorage({ [KEEP_AWAKE_STORAGE_KEY]: "true" });
        expect(await keepAwakeStatus()).toBe("Écran allumé");
        stubStorage({ [KEEP_AWAKE_STORAGE_KEY]: "false" });
        expect(await keepAwakeStatus()).toBe("Veille normale");
        stubStorage();
        expect(await keepAwakeStatus()).toBe("Veille normale");
        stubStorage({ app_lang: "en", [KEEP_AWAKE_STORAGE_KEY]: "true" });
        expect(await keepAwakeStatus()).toBe("Screen on");
    });

    it("gives no state when storage is unreadable", async () => {
        vi.stubGlobal("localStorage", { getItem: () => { throw new Error("x"); } });
        expect(await keepAwakeStatus()).toBeNull();
    });
});

describe("options status: servers", () => {
    it("counts the Odoo servers set up for sync", async () => {
        expect(await serversStatus(apps())).toBe("Aucun serveur");
        expect(await serversStatus(apps("db1"))).toBe("1 serveur");
        expect(await serversStatus(apps("db1", "db2", "db3"))).toBe("3 serveurs");
    });

    it("leaves out applications without a database", async () => {
        expect(await serversStatus(apps("db1", ""))).toBe("1 serveur");
    });

    it("speaks English too", async () => {
        stubStorage({ app_lang: "en" });
        expect(await serversStatus(apps("db1", "db2"))).toBe("2 servers");
    });

    it("gives no state when the applications cannot be read", async () => {
        const ctx = { appService: { getApps: async () => { throw new Error("x"); } } } as any;
        expect(await serversStatus(ctx)).toBeNull();
    });
});

const lastSynced = (value: string | null | Error) => ({
    databaseService: {
        getLastNoteSyncedAt: async () => {
            if (value instanceof Error) throw value;
            return value;
        },
    },
}) as any;

/** The state with its no-break spaces (« 5 min » kept together) read as spaces. */
const spaced = (text: string | null) => text?.replace(/\s/g, " ") ?? null;

describe("options status: last sync", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-06-15T12:00:00.000Z"));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("says how long ago the newest sync was", async () => {
        expect(spaced(await lastSyncStatus(lastSynced("2026-06-15T11:55:00.000Z")))).toBe("il y a 5 min");
        expect(spaced(await lastSyncStatus(lastSynced("2026-06-15T09:00:00.000Z")))).toBe("il y a 3 h");
        expect(spaced(await lastSyncStatus(lastSynced("2026-06-14T10:00:00.000Z")))).toBe("hier");
        stubStorage({ app_lang: "en" });
        expect(spaced(await lastSyncStatus(lastSynced("2026-06-15T11:55:00.000Z")))).toBe("5 min. ago");
    });

    it("gives no state when nothing ever synced, or when the base cannot be read", async () => {
        expect(await lastSyncStatus(lastSynced(null))).toBeNull();
        expect(await lastSyncStatus(lastSynced(new Error("x")))).toBeNull();
    });

    it("takes the newer of the last sync without error and the notes' sync", async () => {
        stubStorage({ [LAST_SYNC_RUN_KEY]: "2026-06-15T11:58:00.000Z" });
        // A sync that changed no note: the notes still say three days
        expect(spaced(await lastSyncStatus(lastSynced("2026-06-12T12:00:00.000Z")))).toBe("il y a 2 min");
        expect(spaced(await lastSyncStatus(lastSynced("2026-06-15T11:59:00.000Z")))).toBe("il y a 1 min");
        expect(spaced(await lastSyncStatus(lastSynced(null)))).toBe("il y a 2 min");
        expect(spaced(await lastSyncStatus(lastSynced(new Error("x"))))).toBe("il y a 2 min");
        stubStorage({ [LAST_SYNC_RUN_KEY]: "not a date" });
        expect(spaced(await lastSyncStatus(lastSynced("2026-06-15T11:55:00.000Z")))).toBe("il y a 5 min");
    });
});
