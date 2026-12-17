import { afterEach, describe, expect, it, vi } from "vitest";

// Neither plugin has a vitest alias; the note screen imports both.
vi.mock("@capacitor/camera", () => ({
    Camera: { getPhoto: vi.fn(), requestPermissions: vi.fn() },
    CameraResultType: { Uri: "uri" },
    CameraSource: { Camera: "CAMERA", Photos: "PHOTOS" },
}));
vi.mock("@capacitor/geolocation", () => ({
    Geolocation: { requestPermissions: vi.fn(), watchPosition: vi.fn(), clearWatch: vi.fn(async () => undefined) },
}));

import { NoteComponent } from "../components/note/note_component";
import { networkService } from "../services/networkService";
import type { SyncConfig } from "../models/syncConfig";

const APPS = [
    { url: "https://a.example.test", username: "u", password: "p", database: "da" },
    { url: "https://b.example.test", username: "u", password: "p", database: "db" },
];

const config = (app: typeof APPS[number]): SyncConfig => ({
    id: `${app.url}|${app.username}|${app.database}`, name: "", appUrl: app.url, appUsername: app.username,
    database: app.database,
} as SyncConfig);

/** A note screen without Owl whose pushes are recorded after the recheck of each server. */
function screen() {
    const order: string[] = [];
    const c = new (NoteComponent as any)();
    c.state = { noteId: "n1", isSyncing: false, syncConfigs: [] };
    const recheckOptionalModels = vi.fn(async (creds: any, options: any) => {
        order.push(`recheck ${creds.odooUrl} ${JSON.stringify(options)}`);
        return { reached: true, caps: {} };
    });
    c.env = {
        appService: { getApps: vi.fn(async () => APPS) },
        syncService: { recheckOptionalModels },
    };
    c.doPush = vi.fn(async (cfg: SyncConfig) => { order.push(`push ${cfg.appUrl}`); });
    c.doPushAll = vi.fn(async (cfgs: SyncConfig[]) => { order.push(`push all ${cfgs.length}`); });
    c.queueForReconnect = vi.fn(async () => { order.push("queued"); });
    return { c, order, recheckOptionalModels };
}

afterEach(() => vi.restoreAllMocks());

describe("note screen: a sync tapped by hand rechecks the server first", () => {
    it("online, each chosen server is rechecked before the push", async () => {
        vi.spyOn(networkService, "isOnline").mockResolvedValue(true);
        const { c, order } = screen();
        await c.doPushSelected([config(APPS[0])]);
        expect(order).toEqual([`recheck https://a.example.test {"online":true}`, "push https://a.example.test"]);

        order.length = 0;
        await c.doPushSelected(APPS.map(config));
        expect(order).toEqual([
            `recheck https://a.example.test {"online":true}`,
            `recheck https://b.example.test {"online":true}`,
            "push all 2",
        ]);
    });

    it("offline, nothing is rechecked: the cache stays and the note waits", async () => {
        vi.spyOn(networkService, "isOnline").mockResolvedValue(false);
        const { c, order, recheckOptionalModels } = screen();
        await c.doPushSelected([config(APPS[0])]);
        expect(recheckOptionalModels).not.toHaveBeenCalled();
        expect(order).toEqual(["queued"]);
    });

    it("a recheck that fails still pushes", async () => {
        vi.spyOn(networkService, "isOnline").mockResolvedValue(true);
        const { c, order, recheckOptionalModels } = screen();
        recheckOptionalModels.mockRejectedValueOnce(new Error("db busy"));
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        await c.doPushSelected([config(APPS[0])]);
        expect(order).toEqual(["push https://a.example.test"]);
        expect(c.state.isSyncing).toBe(false);
        expect(warn).toHaveBeenCalledWith("[sync] recheck failed:", "Error");
    });
});
