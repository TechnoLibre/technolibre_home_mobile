import { describe, expect, it, vi } from "vitest";

// Neither plugin has a vitest alias; the note screen imports both.
vi.mock("@capacitor/camera", () => ({
    Camera: { getPhoto: vi.fn(), requestPermissions: vi.fn() },
    CameraResultType: { Uri: "uri" },
    CameraSource: { Camera: "CAMERA", Photos: "PHOTOS" },
}));
vi.mock("@capacitor/geolocation", () => ({
    Geolocation: { requestPermissions: vi.fn(), watchPosition: vi.fn(), clearWatch: vi.fn(async () => undefined) },
}));

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { NoteComponent } from "../components/note/note_component";
import type { NoteSyncStop } from "../services/databaseService";

/** A note screen without Owl, on note n1, whose sync stop is `stop`. */
function screen(stop: NoteSyncStop | null) {
    const c = new (NoteComponent as any)();
    c.state = {
        noteId: "n1", isSyncing: false, newNote: false, syncStatus: "local", showConfigPicker: false,
        selectedConfigIds: [], syncConfigs: [], noteSyncSheet: false,
    };
    c.env = {
        databaseService: { getNoteSyncStop: vi.fn(async () => stop) },
        appService: { getApps: vi.fn(async () => []) },
    };
    return c;
}

describe("note screen: ⟳ | ⋯", () => {
    it("⋯ sits beside ⟳ in the sync pill, named for screen readers", () => {
        // The suite's Owl stub keeps no template: the source holds it
        const tpl = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../components/note/note_component.ts"), "utf-8");
        const wrap = tpl.slice(tpl.indexOf('class="breadcrumb__sync-wrap"'), tpl.indexOf('class="breadcrumb__config-picker"'));
        expect(wrap).toContain("breadcrumb__sync-btn");
        expect(wrap).toContain('class="breadcrumb__sync-more"');
        expect(wrap).toContain("t('note_sync.more')");
        expect(tpl).toContain('<NoteSyncSheetComponent t-if="state.noteSyncSheet"');
    });

    it("⋯ opens the sheet, its close removes it", () => {
        const c = screen(null);
        c.openNoteSyncSheet();
        expect(c.state.noteSyncSheet).toBe(true);
        c.closeNoteSyncSheet();
        expect(c.state.noteSyncSheet).toBe(false);
    });

    it("⟳ on a stopped note opens the sheet and sends nothing", async () => {
        const c = screen({ at: "2026-01-02T12:00:00.000Z", mode: "keep", removed: [] });
        await c.pushToOdoo();
        expect(c.state.noteSyncSheet).toBe(true);
        expect(c.env.appService.getApps).not.toHaveBeenCalled();
    });

    it("a long-press on ⟳ of a stopped note opens the sheet, not the server picker", async () => {
        for (const mode of ["keep", "remove"] as const) {
            const c = screen({ at: "2026-01-02T12:00:00.000Z", mode, removed: [] });
            const setTarget = vi.fn();
            const enqueue = vi.fn();
            c.env.syncService = { setTarget, outbox: { enqueue } };
            c.showPicker = vi.fn(async () => undefined);
            await c.openSyncPicker();
            expect(c.state.noteSyncSheet).toBe(true);
            expect(c.state.showConfigPicker).toBe(false);
            expect(c.showPicker).not.toHaveBeenCalled();
            expect(c.env.appService.getApps).not.toHaveBeenCalled();
            expect(setTarget).not.toHaveBeenCalled();
            expect(enqueue).not.toHaveBeenCalled();
        }
    });

    it("⟳ on a note still synced goes on as before", async () => {
        const c = screen(null);
        c.offerServer = vi.fn(async () => undefined);
        await c.pushToOdoo();
        expect(c.state.noteSyncSheet).toBe(false);
        expect(c.env.appService.getApps).toHaveBeenCalled();
        expect(c.offerServer).toHaveBeenCalled();
    });
});
