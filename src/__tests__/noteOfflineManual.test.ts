import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
import type { SyncConfig } from "../models/syncConfig";
import { translations as fr } from "../i18n/fr";

const config = (database: string, autoSync: boolean): SyncConfig => ({
    id: `https://odoo.example.test|u|${database}`, name: "", appUrl: "https://odoo.example.test", appUsername: "u",
    database, autoSync, pollIntervalMinutes: 5, ntfyUrl: "", ntfyTopic: "",
});

/** A note screen without Owl, a note with a live task on each server. */
function screen() {
    const c = new (NoteComponent as any)();
    c.state = { noteId: "n1", syncStatus: "synced", syncAnnouncement: "" };
    const markNotePendingForConfigs = vi.fn(async () => undefined);
    c.env = {
        syncService: {
            noteKinds: vi.fn(async () => ["task"]),
            outbox: { find: vi.fn(async () => null) },
            attachedStates: vi.fn(async () => []),
        },
        databaseService: {
            findNoteLink: vi.fn(async () => ({ remoteState: "ok" })),
            markNotePendingForConfigs,
        },
    };
    return { c, markNotePendingForConfigs };
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("note screen: sync tapped offline", () => {
    it("on a server synced by itself, the note waits for the reconnect", async () => {
        const { c, markNotePendingForConfigs } = screen();
        await c.queueForReconnect([config("auto", true)]);
        expect(markNotePendingForConfigs).toHaveBeenCalledWith("n1", ["https://odoo.example.test|u|auto"]);
        expect(c.state.syncAnnouncement).toBe(fr["label.sync_announce_pending_offline"]);
    });

    it("on a server synced by hand, it says nothing leaves on the reconnect: the next tap sends it", async () => {
        const { c } = screen();
        await c.queueForReconnect([config("auto", true), config("manual", false)]);
        expect(c.state.syncStatus).toBe("pending");
        expect(c.state.syncAnnouncement).toBe(fr["label.sync_announce_pending_offline_manual"]);
    });
});
