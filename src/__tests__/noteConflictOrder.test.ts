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
import { conflictItems, conflictValueText } from "../services/note/noteConflict";

describe("conflict sheet: the order of paragraphs", () => {
    it("shows an order as its paragraphs and app items, one per line", () => {
        expect(conflictValueText("order", "TA")).toBe("1. Paragraphe\n2. Élément de l'app (trace, photo, date…)");
        expect(conflictValueText("title", "")).toBe("—");
        expect(conflictValueText("tags", ["a", "b"])).toBe("a, b");
    });

    it("lists an order conflict under its own field, each side as numbered lines", () => {
        const [item] = conflictItems([{
            linkId: "l1", configId: "cfg", model: "project.task", resId: 7,
            fields: { order: { mine: "TA", theirs: "AT" } }, base: {},
        }], () => "");
        const [row] = item.rows;
        expect(row.field).toBe("order");
        expect(row.mine).toBe("1. Paragraphe\n2. Élément de l'app (trace, photo, date…)");
        expect(row.theirs).toBe("1. Élément de l'app (trace, photo, date…)\n2. Paragraphe");
        expect(row.mineLines).toBeNull();
    });
});

describe("note screen: opening the conflict sheet", () => {
    function screen(conflicts: unknown[]) {
        const order: string[] = [];
        const c = new (NoteComponent as any)();
        c.state = { noteId: "n1", conflictSheet: false };
        c.env = { syncService: { conflictsOf: vi.fn(async () => conflicts) } };
        c.saveNoteData = vi.fn(async () => {
            order.push(`save:${c.state.conflictSheet}`);
        });
        return { c, order };
    }

    it("saves what was typed, then opens the sheet", async () => {
        const { c, order } = screen([{ linkId: "l1" }]);
        expect(await c.openConflictSheet()).toBe(true);
        expect(order).toEqual(["save:false"]);
        expect(c.state.conflictSheet).toBe(true);
    });

    it("opens nothing, and saves nothing, when the note has no conflict", async () => {
        const { c, order } = screen([]);
        expect(await c.openConflictSheet()).toBe(false);
        expect(order).toEqual([]);
        expect(c.state.conflictSheet).toBe(false);
    });

    it("« Résoudre » of the note's sync sheet opens the conflict sheet once that sheet has closed", async () => {
        const { c } = screen([{ linkId: "l1" }]);
        c.state.noteSyncSheet = true;
        c.resolveAfterSyncSheet();
        expect(c.state.conflictSheet).toBe(false);
        c.closeNoteSyncSheet();
        await vi.waitFor(() => expect(c.state.conflictSheet).toBe(true));
        expect(c.state.noteSyncSheet).toBe(false);
        // A later close of the sync sheet opens nothing
        c.state.conflictSheet = false;
        c.closeNoteSyncSheet();
        await Promise.resolve();
        expect(c.state.conflictSheet).toBe(false);
    });

    it("once resolved, reads the note again, then pushes it", async () => {
        const { c } = screen([]);
        const calls: string[] = [];
        c.reloadPulledFields = vi.fn(async () => { calls.push("reload"); });
        c.refreshSyncStatusFromDb = vi.fn(async () => { calls.push("status"); return "pending"; });
        c.pushToOdoo = vi.fn(async () => { calls.push("push"); });
        await c.onConflictResolved();
        expect(calls).toEqual(["reload", "status", "push"]);
    });

    it("the open note shows a banner with « Résoudre » while it is in conflict, in a live region always there", () => {
        const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../components/note/note_component.ts"), "utf-8");
        const banner = src.match(/<div t-if="state\.syncStatus === 'conflict'[^>]*>[\s\S]*?<\/div>\s*<\/div>/);
        expect(banner).not.toBeNull();
        // The region holds the banner and is rendered without a condition; the banner has no role of its own
        expect(src).toMatch(/<div class="note__conflict-region" role="status" aria-live="polite">\s*<div t-if="state\.syncStatus === 'conflict'/);
        expect(banner![0]).not.toContain('role="status"');
        expect(banner![0]).toContain("t('label.conflict_banner')");
        expect(banner![0]).toContain("this.openConflictSheet()");
        expect(src).toContain('<NoteConflictSheetComponent t-if="state.conflictSheet"');
    });
});
