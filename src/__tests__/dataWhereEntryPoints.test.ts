import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";

// @capacitor/geolocation and @capacitor/app have no vitest alias; map_component imports them.
vi.mock("@capacitor/geolocation", () => ({
    Geolocation: {
        requestPermissions: vi.fn(),
        watchPosition: vi.fn(),
        clearWatch: vi.fn(async () => undefined),
    },
}));
vi.mock("@capacitor/app", () => ({
    App: { addListener: vi.fn(async () => ({ remove: vi.fn(async () => undefined) })) },
}));
vi.mock("sortablejs", () => ({ Sortable: { create: vi.fn(() => ({})) } }));
// The rules stay real: only the read of the local tables is stubbed.
vi.mock("../services/dataMap", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../services/dataMap")>()),
    loadDataMapInput: vi.fn(),
}));

import { EventBus } from "@odoo/owl";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { DataMapInput, loadDataMapInput } from "../services/dataMap";
import { NoteListComponent } from "../components/note_list/note_list_component";
import { MapComponent } from "../components/map/map_component";
import { OptionsSyncDataComponent } from "../components/options/sync_data/options_sync_data_component";

const NOW = Date.parse("2026-01-02T12:00:00.000Z");

/** The template source of a component file, read as text: the Owl stub keeps no template. */
const source = (path: string) => readFileSync(resolve(__dirname, "..", path), "utf8");

beforeEach(() => {
    vi.mocked(loadDataMapInput).mockReset();
});
afterEach(() => {
    vi.unstubAllGlobals();
});

describe("inspector entry points", () => {
    it("the note list opens the inspector on a note", () => {
        const c = new (NoteListComponent as any)();
        c.env = {
            eventBus: new EventBus(),
            tagService: { getAllTags: async () => [] },
            noteService: { getNotes: async () => [] },
            databaseService: { getNoteSyncCounts: async () => ({}) },
        };
        c.setup();
        expect(c.state.where).toBeNull();
        c.openWhere("n1");
        expect(c.state.where).toEqual({ kind: "note", noteId: "n1" });
        c.closeWhere();
        expect(c.state.where).toBeNull();
    });

    it("the Maps list opens it on a track", () => {
        const c = new (MapComponent as any)();
        c.state = { whereTarget: null };
        c.onTrackWhere("e1");
        expect(c.state.whereTarget).toEqual({ kind: "track", entryId: "e1" });
        c.closeWhere();
        expect(c.state.whereTarget).toBeNull();
    });

    it("the data page opens it from a listed note or track", async () => {
        const data: DataMapInput = {
            notes: [], syncRows: [], links: [], ops: [], uploads: [],
            liveConfigIds: [], geoTrackMissing: [], trackUploadEnabled: true, syncStopped: new Map(), now: NOW,
        };
        vi.mocked(loadDataMapInput).mockResolvedValue(data);
        const c = new (OptionsSyncDataComponent as any)();
        c.env = { databaseService: {} };
        c.setup();
        await c.load();
        expect(c.state.whereTarget).toBeNull();
        c.openItem("tracks", "e1");
        expect(c.state.whereTarget).toEqual({ kind: "track", entryId: "e1" });
        c.openItem("notes", "n2");
        expect(c.state.whereTarget).toEqual({ kind: "note", noteId: "n2" });
        c.openItem("tasks", "n1");
        expect(c.state.whereTarget).toEqual({ kind: "note", noteId: "n1" });
        c.closeWhere();
        expect(c.state.whereTarget).toBeNull();
    });

    it("each entry point carries the class the device tests read and mounts the dialog", () => {
        const item = source("components/note_list/item/note_list_item_component.ts");
        expect(item).toContain("notes-item__where");
        expect(item).toContain("t-if=\"props.openWhere\"");
        const list = source("components/note_list/note_list_component.ts");
        expect(list.match(/openWhere\.bind="openWhere"/g)).toHaveLength(2);
        expect(list).toContain("<DataWhereDialogComponent t-if=\"state.where\"");
        const map = source("components/map/map_component.ts");
        // A track of the Maps list reaches the inspector only through its ⋯ sheet.
        expect(map).not.toContain("map-component__track-where");
        expect(map).toContain("openWhere.bind=\"onTrackWhere\"");
        expect(map).toContain("<DataWhereDialogComponent t-if=\"state.whereTarget\"");
        const page = source("components/options/sync_data/options_sync_data_component.ts");
        expect(page).toContain("<DataWhereDialogComponent t-if=\"state.whereTarget\"");
    });

    it.each([["fr", fr], ["en", en]] as const)("the named button label exists in %s", (_lang, dict) => {
        expect(dict["data_map.where.open_named"]).toContain("{title}");
    });

    it("the French named label asks where the note is", () => {
        expect(fr["data_map.where.open_named"]).toBe("Où est « {title} » ?");
    });
});
