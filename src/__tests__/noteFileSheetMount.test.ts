// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the sheet on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

import { mount } from "@odoo/owl";
import { NoteFileSheetComponent } from "../components/note/file_sheet/note_file_sheet_component";
import { t } from "../i18n";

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

async function mountSheet(kinds: string[]) {
    const onChoose = vi.fn();
    const onClose = vi.fn();
    const c: any = await mount(NoteFileSheetComponent as any, host, { props: { kinds, onChoose, onClose }, env: {} } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await flush();
    return { onChoose, onClose };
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
});
