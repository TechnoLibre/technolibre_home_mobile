// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the sheet on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

const shareMock = vi.hoisted(() => vi.fn());
const stageMock = vi.hoisted(() => vi.fn());
const zipPathsMock = vi.hoisted(() => vi.fn());
const native = vi.hoisted(() => ({
    zip: vi.fn(),
    cancel: vi.fn(),
    listeners: {} as Record<string, (ev: any) => void>,
}));
vi.mock("../services/share/noteShareFiles", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../services/share/noteShareFiles")>()),
    stageShareFiles: stageMock,
    zipPaths: zipPathsMock,
}));
vi.mock("@capacitor/share", () => ({ Share: { share: shareMock } }));
vi.mock("../plugins/noteSharePlugin", () => ({
    NOTE_SHARE_CANCELLED: "CANCELLED",
    NoteShare: {
        zip: native.zip,
        cancel: native.cancel,
        addListener: async (event: string, fn: (ev: any) => void) => {
            native.listeners[event] = fn;
            return { remove: async () => { delete native.listeners[event]; } };
        },
    },
}));

import { mount } from "@odoo/owl";
import { Dialog } from "@capacitor/dialog";
import { NoteShareSheetComponent } from "../components/note/share_sheet/note_share_sheet_component";
import { toShareJson } from "../services/share/noteShareJson";
import { composeShareText } from "../services/share/noteShareText";
import { DEFAULT_SHARE_SETTINGS, NOTE_SHARE_SETTINGS_KEY } from "../services/share/noteShareSettings";
import type { ShareNote } from "../services/share/noteShareTypes";

let store: Record<string, string>;

function stubStorage(lang = "fr") {
    store = { app_lang: lang };
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => { store[k] = v; },
        removeItem: (k: string) => { delete store[k]; },
    });
}

function shareNote(): ShareNote {
    return {
        note: {
            id: "n1", title: "Inspection", done: false, archived: false, pinned: false, tags: ["t1"],
            entries: [
                { id: "e1", type: "text", params: { text: "Porte à réparer", readonly: false } },
                { id: "e2", type: "geolocation", params: { text: "", latitude: 45.5, longitude: -73.6, timestamp: 0 } },
                { id: "e3", type: "photo", params: { path: "p/door.jpg" } },
            ],
        },
        tags: [{ id: "t1", name: "atelier", color: "#000" }],
        odooUrls: ["https://odoo.example/web#id=3&model=project.task&view_type=form"],
        media: [{ entryId: "e3", path: "p/door.jpg", name: "door.jpg", mimetype: "image/jpeg", size: 2048 }],
    };
}

const ALL = { n1: new Set(["header", "e1", "e2", "e3"]) };

describe("NoteShareSheetComponent mounted", () => {
    let back: ReturnType<typeof vi.spyOn>;
    let apps: Array<{ destroy(): void }>;

    beforeEach(() => {
        stubStorage();
        shareMock.mockReset();
        stageMock.mockReset();
        stageMock.mockResolvedValue([]);
        zipPathsMock.mockReset();
        zipPathsMock.mockResolvedValue({ dir: "/cache/share", sources: ["/data/files/p/door.jpg"] });
        native.zip.mockReset();
        native.cancel.mockReset();
        native.cancel.mockResolvedValue(undefined);
        vi.mocked(Dialog.alert).mockClear();
        back = vi.spyOn(window.history, "back").mockImplementation(() => {});
        apps = [];
    });

    afterEach(() => {
        for (const app of apps) app.destroy();
        back.mockRestore();
        vi.unstubAllGlobals();
        document.body.innerHTML = "";
        window.history.replaceState({}, "");
    });

    async function mounted(notes: ShareNote[] = [shareNote()]) {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const onClose = vi.fn();
        const sheet: any = await mount(NoteShareSheetComponent as any, host, { props: { notes, onClose }, env: {} } as any);
        apps.push({ destroy: () => sheet.__owl__.app.destroy() });
        return { host, sheet, onClose };
    }

    /** Owl renders on the next animation frame: waits until the DOM shows the change. */
    const until = (fn: () => void) => vi.waitFor(fn, { timeout: 5_000 });

    it("opens with every entry and the header checked", async () => {
        const { host, sheet } = await mounted();
        const items = [...host.querySelectorAll<HTMLInputElement>(".note-share__item input[type=checkbox]")];
        expect(items).toHaveLength(4);
        expect(items.every((i) => i.checked)).toBe(true);
        expect(host.querySelector<HTMLInputElement>(".note-share__all input")!.checked).toBe(true);
        expect(sheet.selectedCount).toBe(4);
        expect(sheet.checkedBytes).toBe(2048);
        expect(sheet.overLimit).toBe(false);
    });

    it("toggleAll(false) disables share, copy and print", async () => {
        const { host, sheet } = await mounted();
        const button = (cls: string) => host.querySelector<HTMLButtonElement>(`.note-share__${cls}`)!;
        expect(button("share").disabled).toBe(false);
        sheet.toggleAll(false);
        expect(sheet.selectedCount).toBe(0);
        await until(() => {
            for (const cls of ["share", "copy", "print"]) expect(button(cls).disabled).toBe(true);
        });
        expect(host.querySelector<HTMLInputElement>(".note-share__all input")!.checked).toBe(false);
        sheet.toggle("n1", "e1");
        await until(() => {
            expect(button("share").disabled).toBe(false);
            expect(button("copy").disabled).toBe(false);
        });
    });

    it("share() calls Share.share with the composed text and the note title", async () => {
        shareMock.mockResolvedValue({});
        const { sheet } = await mounted();
        await sheet.share();
        const text = composeShareText([shareNote()], ALL, DEFAULT_SHARE_SETTINGS.options, "text", "fr");
        expect(shareMock).toHaveBeenCalledWith({ title: "Inspection", text, dialogTitle: "Partager la note" });
        expect(Dialog.alert).not.toHaveBeenCalled();
    });

    it('a "Share canceled" rejection shows no alert', async () => {
        shareMock.mockRejectedValue(new Error("Share canceled"));
        const { sheet } = await mounted();
        await sheet.share();
        expect(Dialog.alert).not.toHaveBeenCalled();

        shareMock.mockRejectedValue(new Error("No activity found"));
        await sheet.share();
        expect(Dialog.alert).toHaveBeenCalledTimes(1);
        expect(vi.mocked(Dialog.alert).mock.calls[0][0].message).toContain("No activity found");
    });

    it("copy() writes the composed text to the clipboard", async () => {
        const writeText = vi.fn().mockResolvedValue(undefined);
        vi.stubGlobal("navigator", { clipboard: { writeText } });
        const { host, sheet } = await mounted();
        sheet.toggle("n1", "e2");
        await sheet.copy();
        const text = composeShareText(
            [shareNote()], { n1: new Set(["header", "e1", "e3"]) }, DEFAULT_SHARE_SETTINGS.options, "text", "fr");
        expect(writeText).toHaveBeenCalledWith(text);
        await until(() => expect(host.querySelector(".note-share__flash")?.textContent).toBe("Copié"));

        writeText.mockRejectedValue(new Error("denied"));
        await sheet.copy();
        await until(() =>
            expect(host.querySelector(".note-share__flash")?.textContent).toBe("Le texte n'a pas pu être copié"));
    });

    it("changing format persists options.note_share; the selection is not persisted", async () => {
        const writeText = vi.fn().mockResolvedValue(undefined);
        vi.stubGlobal("navigator", { clipboard: { writeText } });
        const { host, sheet } = await mounted();
        sheet.toggle("n1", "e1");
        const markdown = host.querySelector<HTMLInputElement>(".note-share__format input[value=markdown]")!;
        markdown.checked = true;
        markdown.dispatchEvent(new Event("change"));
        const stored = JSON.parse(store[NOTE_SHARE_SETTINGS_KEY]);
        expect(stored).toEqual({ options: DEFAULT_SHARE_SETTINGS.options, format: "markdown", mode: "files" });
        expect(Object.keys(stored).sort()).toEqual(["format", "mode", "options"]);

        const tags = host.querySelector<HTMLInputElement>(".note-share__option--tags input")!;
        tags.checked = false;
        tags.dispatchEvent(new Event("change"));
        expect(JSON.parse(store[NOTE_SHARE_SETTINGS_KEY]).options.tags).toBe(false);

        // A new sheet starts from the stored settings, every entry checked again
        const again = await mounted();
        expect(again.sheet.selectedCount).toBe(4);
        await again.sheet.copy();
        expect(writeText).toHaveBeenLastCalledWith(composeShareText(
            [shareNote()], ALL, { ...DEFAULT_SHARE_SETTINGS.options, tags: false }, "markdown", "fr"));
    });

    it("a missing media is unchecked and disabled", async () => {
        const note = shareNote();
        note.media[0].size = null;
        const { host, sheet } = await mounted([note]);
        const boxes = [...host.querySelectorAll<HTMLInputElement>(".note-share__item input[type=checkbox]")];
        const photo = boxes[3];
        expect(photo.checked).toBe(false);
        expect(photo.disabled).toBe(true);
        expect(host.querySelector(".note-share__size")!.textContent).toBe("introuvable");
        sheet.toggleAll(true);
        sheet.toggle("n1", "e3");
        expect(sheet.isChecked("n1", "e3")).toBe(false);
        expect(sheet.allChecked).toBe(true);
        shareMock.mockResolvedValue({});
        await sheet.share();
        expect(stageMock).toHaveBeenCalledWith([]);
        expect(shareMock.mock.calls[0][0].files).toBeUndefined();
    });

    it("share() hands the staged files of the checked media", async () => {
        stageMock.mockResolvedValue(["file:///cache/share/door.jpg"]);
        shareMock.mockResolvedValue({});
        const { sheet } = await mounted();
        await sheet.share();
        expect(stageMock).toHaveBeenCalledWith(shareNote().media);
        expect(shareMock.mock.calls[0][0].files).toEqual(["file:///cache/share/door.jpg"]);
    });

    it("over 25 MB shows the warning; share still allowed", async () => {
        const note = shareNote();
        note.media[0].size = 26 * 1024 * 1024;
        const { host, sheet } = await mounted([note]);
        expect(sheet.overLimit).toBe(true);
        await until(() => {
            expect(host.querySelector(".note-share__warning")!.textContent).toContain("25 Mo");
            expect(host.querySelector(".note-share__total")!.textContent).toBe("Total : 26,0 Mo");
        });
        expect(host.querySelector<HTMLButtonElement>(".note-share__share")!.disabled).toBe(false);
        sheet.toggle("n1", "e3");
        await until(() => expect(host.querySelector(".note-share__warning")).toBeNull());
    });

    it("Escape calls onClose", async () => {
        const { onClose } = await mounted();
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        expect(back).toHaveBeenCalledTimes(1);
        const rest = { ...(window.history.state ?? {}) };
        delete rest.noteShare;
        window.history.replaceState(rest, "");
        window.dispatchEvent(new PopStateEvent("popstate", { state: rest }));
        expect(onClose).toHaveBeenCalledTimes(1);
    });
    it("zip mode stages nothing, calls NoteShare.zip then Share.share with the zip uri", async () => {
        native.zip.mockResolvedValue({ path: "/cache/share/Inspection #1.zip", bytes: 4096 });
        shareMock.mockResolvedValue({});
        const { host, sheet } = await mounted();
        const zip = host.querySelector<HTMLInputElement>(".note-share__mode input[value=zip]")!;
        expect(zip.disabled).toBe(false);
        zip.checked = true;
        zip.dispatchEvent(new Event("change"));
        expect(JSON.parse(store[NOTE_SHARE_SETTINGS_KEY]).mode).toBe("zip");
        await sheet.share();

        expect(stageMock).not.toHaveBeenCalled();
        expect(zipPathsMock).toHaveBeenCalledWith(shareNote().media);
        const text = composeShareText([shareNote()], ALL, DEFAULT_SHARE_SETTINGS.options, "text", "fr");
        const json = toShareJson(shareNote(), ALL.n1, new Map([["e3", "door.jpg"]]), DEFAULT_SHARE_SETTINGS.options);
        expect(native.zip).toHaveBeenCalledWith({
            id: expect.any(String),
            out: "/cache/share/Inspection.zip",
            files: [{ path: "/data/files/p/door.jpg", name: "media/door.jpg" }],
            texts: [{ name: "note.txt", text }, { name: "note.json", text: json }],
        });
        expect(native.zip.mock.invocationCallOrder[0]).toBeLessThan(shareMock.mock.invocationCallOrder[0]);
        expect(shareMock).toHaveBeenCalledWith({
            title: "Inspection",
            files: ["file:///cache/share/Inspection%20%231.zip"],
            dialogTitle: "Partager la note",
        });
        expect(Dialog.alert).not.toHaveBeenCalled();

        // Markdown writes note.md
        sheet.setFormat("markdown");
        await sheet.share();
        expect(native.zip.mock.calls[1][0].texts[0].name).toBe("note.md");
    });

    it("zip note.json follows the sheet's options: no tags when Tags is off", async () => {
        native.zip.mockResolvedValue({ path: "/cache/share/Inspection.zip", bytes: 4096 });
        shareMock.mockResolvedValue({});
        const { host, sheet } = await mounted();
        const tags = host.querySelector<HTMLInputElement>(".note-share__option--tags input")!;
        tags.checked = false;
        tags.dispatchEvent(new Event("change"));
        sheet.setMode("zip");
        await sheet.share();
        const json = native.zip.mock.calls[0][0].texts[1];
        expect(json.name).toBe("note.json");
        expect(JSON.parse(json.text).data.tags).toEqual([]);
        expect(json.text).not.toContain("atelier");
    });

    it("shows the zip progress; Cancel stops the zip and keeps the sheet open", async () => {
        let reject!: (e: unknown) => void;
        native.zip.mockReturnValue(new Promise((_, r) => { reject = r; }));
        const { host, sheet } = await mounted();
        sheet.setMode("zip");
        const running = sheet.share();
        await until(() => expect(native.zip).toHaveBeenCalled());
        const id = native.zip.mock.calls[0][0].id;
        await until(() => expect(host.querySelector(".note-share__progress")).not.toBeNull());
        native.listeners.noteShareProgress({ id, done: 50, total: 200 });
        native.listeners.noteShareProgress({ id: "other", done: 199, total: 200 });
        await until(() => {
            const bar = host.querySelector<HTMLProgressElement>(".note-share__progress progress")!;
            expect(bar.value).toBe(50);
            expect(bar.max).toBe(200);
        });
        host.querySelector<HTMLButtonElement>(".note-share__cancel")!.click();
        expect(native.cancel).toHaveBeenCalledWith({ id });
        reject(Object.assign(new Error("NoteShare zip cancelled"), { code: "CANCELLED" }));
        await running;
        expect(Dialog.alert).not.toHaveBeenCalled();
        expect(shareMock).not.toHaveBeenCalled();
        expect(back).not.toHaveBeenCalled();
        await until(() => expect(host.querySelector(".note-share__progress")).toBeNull());
        expect(native.listeners.noteShareProgress).toBeUndefined();
    });

    it("closing during zip calls NoteShare.cancel", async () => {
        let resolve!: (v: unknown) => void;
        native.zip.mockReturnValue(new Promise((r) => { resolve = r; }));
        const { sheet } = await mounted();
        sheet.setMode("zip");
        const running = sheet.share();
        await until(() => expect(native.zip).toHaveBeenCalled());
        const id = native.zip.mock.calls[0][0].id;
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        expect(native.cancel).toHaveBeenCalledWith({ id });
        expect(back).toHaveBeenCalledTimes(1);
        // A zip that ends after the close is not shared
        resolve({ path: "/cache/share/Inspection.zip", bytes: 1 });
        await running;
        expect(shareMock).not.toHaveBeenCalled();
    });

    it("closing while the zip is prepared never starts it", async () => {
        let ready!: (v: unknown) => void;
        zipPathsMock.mockReturnValue(new Promise((r) => { ready = r; }));
        const { sheet } = await mounted();
        sheet.setMode("zip");
        const running = sheet.share();
        await until(() => expect(zipPathsMock).toHaveBeenCalled());
        sheet.close();
        ready({ dir: "/cache/share", sources: ["/data/files/p/door.jpg"] });
        await running;
        expect(native.zip).not.toHaveBeenCalled();
        expect(shareMock).not.toHaveBeenCalled();
    });

    it("Android's back during zip cancels it before onClose", async () => {
        native.zip.mockReturnValue(new Promise(() => {}));
        const { sheet, onClose } = await mounted();
        sheet.setMode("zip");
        void sheet.share();
        await until(() => expect(native.zip).toHaveBeenCalled());
        const id = native.zip.mock.calls[0][0].id;
        const rest = { ...(window.history.state ?? {}) };
        delete rest.noteShare;
        window.history.replaceState(rest, "");
        window.dispatchEvent(new PopStateEvent("popstate", { state: rest }));
        expect(native.cancel).toHaveBeenCalledWith({ id });
        expect(native.cancel.mock.invocationCallOrder[0]).toBeLessThan(onClose.mock.invocationCallOrder[0]);
    });
});
