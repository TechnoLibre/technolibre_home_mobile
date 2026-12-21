// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the sheet on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

import { mount } from "@odoo/owl";
import { NoteFileSheetComponent } from "../components/note/file_sheet/note_file_sheet_component";
import { t } from "../i18n";
import { orphanRowText, type OrphanVideo } from "../services/note/orphanVideos";

let host: HTMLElement;
let app: { destroy(): void } | null;

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

/** The popstate of the sheet's back over its own history entry. */
function popSheetEntry() {
    const rest = { ...(window.history.state ?? {}) };
    delete rest.noteFileSheet;
    window.history.replaceState(rest, "");
    window.dispatchEvent(new PopStateEvent("popstate", { state: rest }));
}

async function mountSheet(kinds: string[], extra: Record<string, any> = {}) {
    const onChoose = vi.fn();
    const onClose = vi.fn();
    const c: any = await mount(NoteFileSheetComponent as any, host, { props: { kinds, onChoose, onClose, ...extra }, env: {} } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await flush();
    return { onChoose, onClose };
}

function orphan(name: string, day: number): OrphanVideo {
    return {
        name, uri: "file:///storage/x/files/" + name, path: "http://localhost/_capacitor_file_/storage/x/files/" + name,
        date: new Date(2026, 0, day, 12, 0, 0), durationMs: 192_000, size: 1_000, readable: true,
    };
}

const items = () => [...host.querySelectorAll<HTMLElement>('[role="menuitem"]')];

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    vi.spyOn(window.history, "back").mockImplementation(() => {});
    window.history.replaceState({}, "");
    host = document.createElement("div");
    document.body.appendChild(host);
    app = null;
});

afterEach(() => {
    app?.destroy();
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("File sheet", () => {
    it("offers Video, Image and Other, in that order", async () => {
        await mountSheet(["any", "image", "video"]);
        expect(host.textContent).toContain(t("note_file.sheet_title"));
        expect(items().map((el) => el.textContent!.trim())).toEqual([
            expect.stringContaining(t("note_file.kind_video")),
            expect.stringContaining(t("note_file.kind_image")),
            expect.stringContaining(t("note_file.kind_any")),
        ]);
        expect(host.querySelector('[role="menu"]')).not.toBeNull();
    });

    it("Other calls onChoose with any, then closes over its history entry", async () => {
        const { onChoose, onClose } = await mountSheet(["video", "image", "any"]);
        items()[2].click();
        expect(onChoose).toHaveBeenCalledWith("any");
        expect(window.history.back).toHaveBeenCalledTimes(1);
        popSheetEntry();
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("a second tap before the sheet closes chooses nothing more", async () => {
        const { onChoose } = await mountSheet(["video", "image", "any"]);
        items()[0].click();
        items()[1].click();
        expect(onChoose).toHaveBeenCalledTimes(1);
        expect(onChoose).toHaveBeenCalledWith("video");
        expect(window.history.back).toHaveBeenCalledTimes(1);
    });

    it("Video calls onChoose with video", async () => {
        const { onChoose } = await mountSheet(["video", "image", "any"]);
        items()[0].click();
        expect(onChoose).toHaveBeenCalledWith("video");
    });

    it("Cancel closes without a choice", async () => {
        const { onChoose, onClose } = await mountSheet(["video", "image", "any"]);
        const cancel = [...host.querySelectorAll("button")].find((b) => b.textContent === t("button.cancel"));
        expect(cancel).toBeDefined();
        cancel!.click();
        popSheetEntry();
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(onChoose).not.toHaveBeenCalled();
    });

    it("Escape closes the sheet", async () => {
        const { onClose } = await mountSheet(["video", "image", "any"]);
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        expect(window.history.back).toHaveBeenCalledTimes(1);
        popSheetEntry();
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("Android's back closes the sheet", async () => {
        const { onClose } = await mountSheet(["video", "image", "any"]);
        popSheetEntry();
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("off Android, only Image is offered", async () => {
        await mountSheet(["image"]);
        expect(items()).toHaveLength(1);
        expect(items()[0].textContent).toContain(t("note_file.kind_image"));
    });

    it("Video goes straight to the picker without orphans", async () => {
        const loadOrphans = vi.fn(async () => []);
        const onAttachOrphan = vi.fn();
        const { onChoose } = await mountSheet(["video", "image", "any"], { loadOrphans, onAttachOrphan });
        items()[0].click();
        await flush();
        expect(loadOrphans).toHaveBeenCalledTimes(1);
        expect(onChoose).toHaveBeenCalledWith("video");
        expect(window.history.back).toHaveBeenCalledTimes(1);
        expect(onAttachOrphan).not.toHaveBeenCalled();
    });

    it("Video goes to the picker when the orphans cannot be listed", async () => {
        const loadOrphans = vi.fn(async () => { throw new Error("no folder"); });
        const { onChoose } = await mountSheet(["video", "image", "any"], { loadOrphans, onAttachOrphan: vi.fn() });
        items()[0].click();
        await flush();
        expect(onChoose).toHaveBeenCalledWith("video");
    });

    it("Video lists orphans and attaches only the one tapped", async () => {
        const two = [orphan("VID_20260102120000.mp4", 2), orphan("VID_20260101120000.mp4", 1)];
        const loadOrphans = vi.fn(async () => two);
        const onAttachOrphan = vi.fn();
        const { onChoose, onClose } = await mountSheet(["video", "image", "any"], { loadOrphans, onAttachOrphan });
        items()[0].click();
        await flush();
        expect(onChoose).not.toHaveBeenCalled();
        expect(window.history.back).not.toHaveBeenCalled();
        expect(host.textContent).toContain(t("note_file.video_title"));
        expect(host.textContent).toContain(t("note_file.orphans_heading", { count: 2 }));
        const rows = [...host.querySelectorAll<HTMLElement>(".note-file-sheet__orphan")];
        expect(rows.map((r) => r.textContent!.trim())).toEqual([
            expect.stringContaining(orphanRowText(two[0], "fr")),
            expect.stringContaining(orphanRowText(two[1], "fr")),
        ]);
        expect(host.textContent).toContain(t("note_file.pick_device"));
        rows[1].click();
        rows[0].click();
        expect(onAttachOrphan).toHaveBeenCalledTimes(1);
        expect(onAttachOrphan).toHaveBeenCalledWith(two[1]);
        expect(onChoose).not.toHaveBeenCalled();
        expect(window.history.back).toHaveBeenCalledTimes(1);
        popSheetEntry();
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("Choose on the device… opens the picker from the orphan list", async () => {
        const loadOrphans = vi.fn(async () => [orphan("VID_20260101120000.mp4", 1)]);
        const onAttachOrphan = vi.fn();
        const { onChoose } = await mountSheet(["video", "image", "any"], { loadOrphans, onAttachOrphan });
        items()[0].click();
        await flush();
        const device = host.querySelector<HTMLElement>(".note-file-sheet__device")!;
        expect(device.textContent).toContain(t("note_file.pick_device"));
        device.click();
        expect(onChoose).toHaveBeenCalledTimes(1);
        expect(onChoose).toHaveBeenCalledWith("video");
        expect(onAttachOrphan).not.toHaveBeenCalled();
        expect(window.history.back).toHaveBeenCalledTimes(1);
    });

    it("Image and Other never wait for the orphans", async () => {
        const loadOrphans = vi.fn(() => new Promise<OrphanVideo[]>(() => {}));
        const { onChoose } = await mountSheet(["video", "image", "any"], { loadOrphans, onAttachOrphan: vi.fn() });
        items()[1].click();
        expect(onChoose).toHaveBeenCalledWith("image");
    });
});
