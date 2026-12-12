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
import { Events } from "../constants/events";
import { takeHandoff } from "../services/card/handoff";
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

/** A second note, whose photo has the same name as the first note's. */
function secondNote(title = "Inspection"): ShareNote {
    return {
        note: {
            id: "n2", title, done: false, archived: false, pinned: false, tags: [],
            entries: [
                { id: "f1", type: "text", params: { text: "Fenêtre", readonly: false } },
                { id: "f2", type: "photo", params: { path: "q/door.jpg" } },
            ],
        },
        tags: [],
        odooUrls: [],
        media: [{ entryId: "f2", path: "q/door.jpg", name: "door.jpg", mimetype: "image/jpeg", size: 1024 }],
    };
}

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

    async function mounted(notes: ShareNote[] = [shareNote()], env: Record<string, unknown> = {}) {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const onClose = vi.fn();
        const sheet: any = await mount(NoteShareSheetComponent as any, host, { props: { notes, onClose }, env } as any);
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

    it("labels a file entry with the paperclip and its name", async () => {
        const note = shareNote();
        const entry = { id: "e9", type: "file", params: { path: "content://com.example.docs/document/43", name: "devis.pdf" } } as any;
        note.note.entries.push(entry);
        note.media.push({ entryId: "e9", path: "content://com.example.docs/document/43", name: "devis.pdf", mimetype: "application/pdf", size: 1 });
        const { sheet } = await mounted([note]);
        expect(sheet.entryLabel(note, entry)).toBe("📎 devis.pdf");
    });

    it("labels a track entry with the map icon, its name, distance and time", async () => {
        const note = shareNote();
        const entry = {
            id: "e9", type: "track",
            params: { name: "Trajet", state: "done", startedAt: 1_000, endedAt: 3_726_000, distanceM: 12_345.6, elapsedS: 3725, movingS: 3600, pointCount: 900, bbox: null },
        } as any;
        note.note.entries.push(entry);
        const { sheet } = await mounted([note]);
        expect(sheet.entryLabel(note, entry)).toBe("🗺️ Trajet — 12.35 km — 1:02:05");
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

    it("two notes: per-note checkbox, text separated by ———", async () => {
        const writeText = vi.fn().mockResolvedValue(undefined);
        vi.stubGlobal("navigator", { clipboard: { writeText } });
        const notes = [shareNote(), secondNote("Visite")];
        const { host, sheet } = await mounted(notes);
        const noteBoxes = () => [...host.querySelectorAll<HTMLInputElement>(".note-share__note-check input")];
        expect(noteBoxes()).toHaveLength(2);
        expect(noteBoxes().every((b) => b.checked)).toBe(true);
        expect([...host.querySelectorAll(".note-share__note-check .note-share__label")].map((e) => e.textContent))
            .toEqual(["Inspection", "Visite"]);
        // Folded: the elements show once their note is unfolded
        expect(host.querySelectorAll(".note-share__item")).toHaveLength(0);
        const chevron = host.querySelectorAll<HTMLButtonElement>(".note-share__expand")[1];
        expect(chevron.getAttribute("aria-expanded")).toBe("false");
        chevron.click();
        await until(() => expect(host.querySelectorAll(".note-share__item")).toHaveLength(3));
        expect(chevron.getAttribute("aria-expanded")).toBe("true");
        expect(sheet.selectedCount).toBe(7);

        await sheet.copy();
        const both = { ...ALL, n2: new Set(["header", "f1", "f2"]) };
        const text = composeShareText(notes, both, DEFAULT_SHARE_SETTINGS.options, "text", "fr");
        expect(text).toContain("\n———\nVisite");
        expect(writeText).toHaveBeenLastCalledWith(text);

        // The note's box takes the whole note off, then back on
        noteBoxes()[0].click();
        expect(["header", "e1", "e2", "e3"].some((id) => sheet.isChecked("n1", id))).toBe(false);
        await until(() => expect(noteBoxes()[0].checked).toBe(false));
        await sheet.copy();
        expect(writeText).toHaveBeenLastCalledWith(
            composeShareText(notes, { n1: new Set(), n2: both.n2 }, DEFAULT_SHARE_SETTINGS.options, "text", "fr"));
        // One element unchecked leaves the note's box unchecked; a tap on it checks the whole note
        sheet.toggle("n2", "f1");
        await until(() => expect(noteBoxes()[1].checked).toBe(false));
        noteBoxes()[1].click();
        expect(["header", "f1", "f2"].every((id) => sheet.isChecked("n2", id))).toBe(true);
    });

    it("a single note shows no note box and no chevron", async () => {
        const { host } = await mounted();
        expect(host.querySelector(".note-share__note-check")).toBeNull();
        expect(host.querySelector(".note-share__expand")).toBeNull();
        expect(host.querySelectorAll(".note-share__item")).toHaveLength(4);
    });

    it("zip has one folder per note with unique names", async () => {
        native.zip.mockResolvedValue({ path: "/cache/share/x.zip", bytes: 1 });
        shareMock.mockResolvedValue({});
        zipPathsMock.mockResolvedValue({ dir: "/cache/share", sources: ["/src/1.jpg", "/src/2.jpg"] });
        const notes = [shareNote(), secondNote("Inspection")];
        const { sheet } = await mounted(notes);
        sheet.setMode("zip");
        await sheet.share();

        expect(zipPathsMock).toHaveBeenCalledWith([notes[0].media[0], notes[1].media[0]]);
        const call = native.zip.mock.calls[0][0];
        expect(call.files).toEqual([
            { path: "/src/1.jpg", name: "Inspection/media/door.jpg" },
            { path: "/src/2.jpg", name: "Inspection (2)/media/door.jpg" },
        ]);
        const opts = DEFAULT_SHARE_SETTINGS.options;
        const n2 = new Set(["header", "f1", "f2"]);
        expect(call.texts).toEqual([
            { name: "Inspection/note.txt", text: composeShareText([notes[0]], ALL, opts, "text", "fr") },
            { name: "Inspection/note.json", text: toShareJson(notes[0], ALL.n1, new Map([["e3", "door.jpg"]]), DEFAULT_SHARE_SETTINGS.options) },
            { name: "Inspection (2)/note.txt", text: composeShareText([notes[1]], { n2 }, opts, "text", "fr") },
            { name: "Inspection (2)/note.json", text: toShareJson(notes[1], n2, new Map([["f2", "door.jpg"]]), DEFAULT_SHARE_SETTINGS.options) },
        ]);

        // A note with nothing checked has no folder
        sheet.toggleNote("n1", false);
        zipPathsMock.mockResolvedValue({ dir: "/cache/share", sources: ["/src/2.jpg"] });
        await sheet.share();
        const second = native.zip.mock.calls[1][0];
        expect(second.texts.map((t: any) => t.name)).toEqual(["Inspection/note.txt", "Inspection/note.json"]);
        expect(second.files).toEqual([{ path: "/src/2.jpg", name: "Inspection/media/door.jpg" }]);
    });

    it("As QR needs exactly one checked note and opens the generator on it", async () => {
        takeHandoff("qr");
        const navigations: string[] = [];
        const eventBus = new EventTarget();
        eventBus.addEventListener(Events.ROUTER_NAVIGATION, (ev: any) => navigations.push(ev.detail.url));
        const { host, sheet, onClose } = await mounted([shareNote(), secondNote("Atelier")], { eventBus });
        const toQr = () => host.querySelector<HTMLButtonElement>(".note-share__to-qr")!;
        expect(toQr().textContent).toBe("En QR");
        expect(toQr().disabled).toBe(true);
        toQr().click();
        expect(takeHandoff("qr")).toBeNull();

        // The second note left with nothing checked; the first one's text unchecked.
        sheet.toggleNote("n2", false);
        sheet.toggle("n1", "e1");
        await until(() => expect(toQr().disabled).toBe(false));
        toQr().click();
        await until(() => expect(navigations).toEqual(["/options/qr"]));
        expect(onClose).toHaveBeenCalledTimes(1);

        const handoff = takeHandoff("qr")!;
        expect(handoff.masked).toBe(false);
        expect(handoff.items).toHaveLength(1);
        expect(handoff.items[0].writerId).toBe("note");
        const draft = handoff.items[0].draft as any;
        expect(draft).toMatchObject({ noteId: "n1", format: "erplibre", off: [], odoo: null, lang: "fr" });
        // Every part of the note, whatever the sheet had checked.
        expect(draft.card).toEqual({
            title: "Inspection",
            entries: [
                { type: "text", text: "Porte à réparer" },
                { type: "geolocation", text: "", latitude: 45.5, longitude: -73.6 },
            ],
        });
        expect(draft.media).toEqual({ photo: 1, audio: 0, video: 0, file: 0 });
    });

    it("a second tap on As QR while the sheet leaves does nothing", async () => {
        takeHandoff("qr");
        const navigations: string[] = [];
        const eventBus = new EventTarget();
        eventBus.addEventListener(Events.ROUTER_NAVIGATION, (ev: any) => navigations.push(ev.detail.url));
        const go = vi.spyOn(window.history, "go");
        const { host, onClose } = await mounted([shareNote()], { eventBus });
        const toQr = host.querySelector<HTMLButtonElement>(".note-share__to-qr")!;
        toQr.click();
        toQr.click();
        await until(() => expect(navigations).toEqual(["/options/qr"]));
        // Past leaveAll's own wait: a second leave would have navigated by now.
        await new Promise((r) => setTimeout(r, 1100));
        expect(navigations).toEqual(["/options/qr"]);
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(go).toHaveBeenCalledTimes(1);
        go.mockRestore();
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
