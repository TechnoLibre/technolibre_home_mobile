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

import { NoteComponent, conflictValueText } from "../components/note/note_component";

describe("conflict dialog: the order of paragraphs", () => {
    it("shows an order as its paragraphs and app items, one per line", () => {
        expect(conflictValueText("order", "TA")).toBe("1. Paragraphe\n2. Élément de l'app (trace, photo, date…)");
        expect(conflictValueText("title", "")).toBe("—");
        expect(conflictValueText("tags", ["a", "b"])).toBe("a, b");
    });

    it("lists an order conflict under its own label, each side as numbered lines", async () => {
        const c = new (NoteComponent as any)();
        c.state = { noteId: "n1", syncConfigs: [{ id: "cfg", name: "Server" }], conflictDialog: { items: [], visible: false } };
        c.env = {
            syncService: {
                conflictsOf: vi.fn(async () => [{
                    linkId: "l1", configId: "cfg", model: "project.task", resId: 7,
                    fields: { order: { mine: "TA", theirs: "AT" } },
                }]),
            },
        };
        expect(await c.openConflictDialog()).toBe(true);
        const [row] = c.state.conflictDialog.items[0].rows;
        expect(row.field).toBe("order");
        expect(row.mine).toBe("1. Paragraphe\n2. Élément de l'app (trace, photo, date…)");
        expect(row.theirs).toBe("1. Élément de l'app (trace, photo, date…)\n2. Paragraphe");
    });
});
