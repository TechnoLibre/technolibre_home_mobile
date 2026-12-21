// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the panel on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("@capacitor/camera", () => ({
    Camera: { getPhoto: vi.fn(), requestPermissions: vi.fn() },
    CameraResultType: { Uri: "uri" },
    CameraSource: { Camera: "CAMERA", Photos: "PHOTOS" },
}));
vi.mock("../plugins/noteFilePlugin", () => ({
    NoteFile: {
        pick: vi.fn(),
        probe: vi.fn(),
        thumbnail: vi.fn(),
        copyIn: vi.fn(),
        cancel: vi.fn(),
        freeSpace: vi.fn(),
        release: vi.fn(),
        persisted: vi.fn(async () => ({ uris: [] })),
        open: vi.fn(),
        addListener: vi.fn(async () => ({ remove: vi.fn() })),
    },
    noteFileAvailable: vi.fn(() => true),
    NOTE_FILE_CANCELLED: "CANCELLED",
}));

import { EventBus, mount } from "@odoo/owl";
import { NoteFile, noteFileAvailable } from "../plugins/noteFilePlugin";
import { Events } from "../constants/events";
import { getCurrentLocale, t } from "../i18n";
import { formatBytes } from "../utils/formatBytes";
import { NoteEntryComponent } from "../components/note_entry/note_entry_component";
import { NoteEntryInfoComponent } from "../components/note/entry_info/note_entry_info_component";
import { NoteEntryDeleteComponent } from "../components/note_entry/delete/note_entry_delete_component";
import { Dialog } from "@capacitor/dialog";

const URI = "content://com.example.docs/document/42";

let host: HTMLElement;
let eventBus: EventBus;
let events: Array<{ type: string; detail: any }>;
let apps: Array<{ destroy(): void }>;

/** Owl renders on the next animation frame; the probe resolves before it. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

function env() {
    return {
        eventBus,
        transcriptionService: { isEnabled: async () => false, isTranscribing: () => false },
    };
}

function note(entries: any[]) {
    return { id: "n1", title: "n", done: false, archived: false, pinned: false, tags: [], entries };
}

function link(params: Record<string, any>) {
    return { id: "l1", noteId: "n1", configId: "c", model: "project.task", resId: 1, kind: "create", remoteState: "ok", createdAt: "", lastSyncedAt: null, params };
}

async function mountPanel(entry: any, extra: Record<string, any> = {}) {
    const onClose = vi.fn();
    const onCopy = vi.fn();
    const c: any = await mount(NoteEntryInfoComponent as any, host, {
        props: { note: note([entry]), entry, links: [], onClose, onCopy, ...extra },
        env: env(),
    } as any);
    apps.push({ destroy: () => c.__owl__.app.destroy() });
    await flush();
    await flush();
    return { onClose, onCopy };
}

const text = () => host.textContent ?? "";

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    vi.mocked(noteFileAvailable).mockReturnValue(true);
    vi.mocked(NoteFile.probe).mockReset().mockResolvedValue({ exists: true, readable: true } as any);
    vi.mocked(NoteFile.open).mockReset().mockResolvedValue(undefined);
    host = document.createElement("div");
    document.body.appendChild(host);
    eventBus = new EventBus();
    events = [];
    apps = [];
    for (const type of [Events.RELINK_ENTRY, Events.OPEN_ENTRY_INFO]) {
        eventBus.addEventListener(type, (ev: any) => events.push({ type, detail: ev.detail }));
    }
});

afterEach(() => {
    for (const app of apps) app.destroy();
    host.remove();
    vi.unstubAllGlobals();
});

describe("entry information panel", () => {
    it("shows the probed facts of a linked video", async () => {
        vi.mocked(NoteFile.probe).mockResolvedValue({
            exists: true, readable: true, persisted: true, size: 1_632_000_000, durationMs: 708_000,
            width: 3840, height: 2160, rotation: 90, bitrate: 17_000_000, mimeType: "video/mp4",
        } as any);
        await mountPanel({ id: "e1", type: "video", params: { path: URI, linked: true, name: "VID_20260101120000.mp4" } });
        expect(NoteFile.probe).toHaveBeenCalledWith({ path: URI });
        expect(text()).toContain("VID_20260101120000.mp4");
        expect(text()).toContain("video/mp4");
        expect(text()).toContain(formatBytes(1_632_000_000, getCurrentLocale()));
        expect(text()).toContain("11 min 48 s");
        expect(text()).toContain("3840 × 2160, rotation 90°");
        expect(text()).toContain("17 Mb/s");
        expect(text()).toContain(t("note_file.info_linked"));
        expect(text()).toContain(URI);
    });

    it("a linked file without a lasting permission says so", async () => {
        vi.mocked(NoteFile.probe).mockResolvedValue({ exists: true, readable: true, persisted: false } as any);
        await mountPanel({ id: "e1", type: "file", params: { path: URI, linked: true, name: "a.pdf", mimeType: "application/pdf" } });
        expect(text()).toContain(t("note_file.info_linked_temporary"));
    });

    it("shows an image's dimensions, orientation and capture date", async () => {
        vi.mocked(NoteFile.probe).mockResolvedValue({
            exists: true, readable: true, width: 4000, height: 3000, rotation: 90, capturedAt: "2026-01-01T12:00:00",
            lastModified: new Date(2026, 0, 2, 8, 30).getTime(),
        } as any);
        await mountPanel({ id: "e1", type: "photo", params: { path: URI, linked: true, name: "IMG.jpg" } });
        expect(text()).toContain("4000 × 3000, rotation 90°");
        expect(text()).toContain(t("note_file.info_captured"));
        expect(text()).toContain("2026-01-01 12:00");
        expect(text()).toContain("2026-01-02 08:30");
    });

    it("shows a copied entry's copy date and original", async () => {
        await mountPanel({
            id: "e1", type: "video",
            params: { path: "file:///storage/x/files/notes/n1/e1-a.mp4", linked: false, copiedAt: "2026-01-03T09:10:00", originalUri: URI, addedAt: "2026-01-01T09:00:00" },
        });
        expect(text()).toContain(t("note_file.info_in_app"));
        expect(text()).toContain(t("note_file.info_copied", { date: "2026-01-03 09:10" }));
        expect(text()).toContain(t("note_file.info_original", { uri: URI }));
        expect(text()).toContain("2026-01-01 09:00");
    });

    it("never shows a position", async () => {
        vi.mocked(NoteFile.probe).mockResolvedValue({ exists: true, readable: true, latitude: 12.3456, longitude: -65.4321 } as any);
        await mountPanel({ id: "e1", type: "photo", params: { path: URI, linked: true } });
        expect(text()).not.toContain("12.3456");
        expect(text()).not.toContain("65.4321");
    });

    it("reads the four Odoo states from the links", async () => {
        const entry = { id: "e1", type: "video", params: { path: URI, linked: true } };
        const cases: Array<[any[], string]> = [
            [[link({ attachments: { e1: { id: 7, path: URI } } })], "note_file.info_odoo_sent"],
            [[link({ attachmentsSkipped: { e1: 1_632_000_000 } })], "note_file.info_odoo_too_big"],
            [[link({ attachmentsSkipped: { e1: "missing" } })], "note_file.info_odoo_missing"],
            [[], "note_file.info_odoo_none"],
        ];
        for (const [links, key] of cases) {
            host.innerHTML = "";
            await mountPanel(entry, { links });
            expect(host.querySelector(".note-entry-info__odoo")!.textContent).toContain(t(key));
            apps.pop()!.destroy();
        }
    });

    it("Open with opens the file; never for audio", async () => {
        await mountPanel({ id: "e1", type: "video", params: { path: URI, linked: true, mimeType: "video/mp4" } });
        host.querySelector<HTMLElement>(".note-entry-info__open")!.click();
        expect(NoteFile.open).toHaveBeenCalledWith({ path: URI, mimeType: "video/mp4" });
        apps.pop()!.destroy();
        host.innerHTML = "";
        await mountPanel({ id: "a1", type: "audio", params: { path: "file:///storage/x/files/a.m4a" } });
        expect(host.querySelector(".note-entry-info__open")).toBeNull();
    });

    it("Location copies the path to the clipboard", async () => {
        const writeText = vi.fn(async () => {});
        vi.stubGlobal("navigator", { clipboard: { writeText } });
        await mountPanel({ id: "e1", type: "file", params: { path: URI, linked: true, name: "a.pdf", mimeType: "application/pdf" } });
        host.querySelector<HTMLElement>(".note-entry-info__clipboard")!.click();
        expect(writeText).toHaveBeenCalledWith(URI);
    });

    it("a missing original offers Link again", async () => {
        vi.mocked(NoteFile.probe).mockResolvedValue({ exists: false, readable: false } as any);
        const { onClose } = await mountPanel({ id: "e1", type: "video", params: { path: URI, linked: true } });
        expect(text()).toContain(t("note_file.missing"));
        expect(host.querySelector(".note-entry-info__open")).toBeNull();
        host.querySelector<HTMLElement>(".note-entry-info__relink")!.click();
        expect(events).toEqual([{ type: Events.RELINK_ENTRY, detail: { entryId: "e1" } }]);
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("offers Copy into the app only for a linked entry", async () => {
        const { onCopy } = await mountPanel({ id: "e1", type: "video", params: { path: URI, linked: true } });
        host.querySelector<HTMLElement>(".note-entry-info__copy")!.click();
        expect(onCopy).toHaveBeenCalledTimes(1);
        apps.pop()!.destroy();
        for (const params of [
            { path: "file:///storage/x/files/notes/n1/e1-a.mp4", linked: false, copiedAt: "2026-01-01T00:00:00Z", originalUri: URI },
            { path: "file:///storage/x/files/VID_20260101120000.mp4" },
        ]) {
            host.innerHTML = "";
            await mountPanel({ id: "e1", type: "video", params });
            expect(host.querySelector(".note-entry-info__copy")).toBeNull();
            apps.pop()!.destroy();
        }
    });

    it("Close calls onClose", async () => {
        const { onClose } = await mountPanel({ id: "e1", type: "video", params: { path: URI, linked: true } });
        host.querySelector<HTMLElement>(".note-entry-info__close")!.click();
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("off Android: no probe, the remembered facts, no native buttons", async () => {
        vi.mocked(noteFileAvailable).mockReturnValue(false);
        await mountPanel({ id: "e1", type: "file", params: { path: URI, linked: true, name: "a.pdf", mimeType: "application/pdf", size: 2048 } });
        expect(NoteFile.probe).not.toHaveBeenCalled();
        expect(text()).toContain("application/pdf");
        expect(text()).toContain(formatBytes(2048, getCurrentLocale()));
        expect(host.querySelector(".note-entry-info__open")).toBeNull();
    });
});

describe("entry i button", () => {
    async function mountEntry(type: string, editMode: boolean) {
        const c: any = await mount(NoteEntryComponent as any, host, {
            props: { id: "e1", type, editMode, params: type === "text" ? { text: "", readonly: false } : type === "date" ? { date: "2026-01-01" } : { path: URI, linked: true, name: "a" }, deleteEntry: () => {} },
            env: env(),
        } as any);
        apps.push({ destroy: () => c.__owl__.app.destroy() });
        await flush();
    }

    it("the i button shows only in edit mode, for file-bearing types", async () => {
        await mountEntry("video", false);
        expect(host.querySelector(".note-entry__info")).toBeNull();
        apps.pop()!.destroy();
        for (const type of ["photo", "video", "file", "audio"]) {
            host.innerHTML = "";
            await mountEntry(type, true);
            expect(host.querySelectorAll(".note-entry__info")).toHaveLength(1);
            expect(host.querySelector(".note-entry__info")!.getAttribute("aria-label")).toBe(t("aria.entry_info"));
            apps.pop()!.destroy();
        }
        for (const type of ["text", "date"]) {
            host.innerHTML = "";
            await mountEntry(type, true);
            expect(host.querySelector(".note-entry__info")).toBeNull();
            apps.pop()!.destroy();
        }
        host.innerHTML = "";
        await mountEntry("file", true);
        host.querySelector<HTMLElement>(".note-entry__info")!.click();
        expect(events).toEqual([{ type: Events.OPEN_ENTRY_INFO, detail: { entryId: "e1" } }]);
    });
});

describe("entry delete confirmation", () => {
    async function mountDelete(props: Record<string, any>) {
        const deleteEntry = vi.fn();
        const c: any = await mount(NoteEntryDeleteComponent as any, host, {
            props: { id: "e1", editMode: true, deleteEntry, ...props },
            env: env(),
        } as any);
        apps.push({ destroy: () => c.__owl__.app.destroy() });
        await flush();
        return { c, deleteEntry };
    }

    it("names the size of the app copy the deletion frees", async () => {
        vi.mocked(Dialog.confirm).mockReset().mockResolvedValue({ value: true });
        const copyNotice = vi.fn(async () => ({ count: 1, bytes: 1_632_000_000 }));
        const { c, deleteEntry } = await mountDelete({ copyNotice });
        await c.onNoteEntryDeleteClick();
        expect(copyNotice).toHaveBeenCalledWith("e1");
        const message = vi.mocked(Dialog.confirm).mock.calls[0][0].message;
        expect(message).toContain(t("note_file.delete_copy_confirm", { size: formatBytes(1_632_000_000, getCurrentLocale()) }));
        expect(deleteEntry).toHaveBeenCalledWith("e1");
    });

    it("says nothing of copies when none is freed, or when the count fails", async () => {
        vi.mocked(Dialog.confirm).mockReset().mockResolvedValue({ value: false });
        const { c, deleteEntry } = await mountDelete({ copyNotice: vi.fn(async () => ({ count: 0, bytes: 0 })) });
        await c.onNoteEntryDeleteClick();
        const plain = vi.mocked(Dialog.confirm).mock.calls[0][0].message;
        expect(plain).not.toContain("\n");
        expect(deleteEntry).not.toHaveBeenCalled();
        apps.pop()!.destroy();
        host.innerHTML = "";
        const failing = await mountDelete({ copyNotice: vi.fn(async () => { throw new Error("db"); }) });
        await failing.c.onNoteEntryDeleteClick();
        expect(vi.mocked(Dialog.confirm).mock.calls[1][0].message).toBe(plain);
    });
});

