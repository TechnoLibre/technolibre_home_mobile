// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: the note screen's cases mount it on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("@capacitor/camera", () => ({
    Camera: { getPhoto: vi.fn(), requestPermissions: vi.fn() },
    CameraResultType: { Uri: "uri" },
    CameraSource: { Camera: "CAMERA", Photos: "PHOTOS" },
}));
// Filesystem.readdir is a stub the orphan cases set; every other method is the real one
const readdir = vi.hoisted(() => ({ fn: null as null | ((opts: any) => Promise<any>) }));
vi.mock("@capacitor/filesystem", async (importOriginal) => {
    const real: any = await importOriginal();
    return {
        ...real,
        Filesystem: new Proxy(real.Filesystem, {
            get: (target, key) => (key === "readdir" && readdir.fn ? readdir.fn : target[key]),
        }),
    };
});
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

import { EventBus, mount, xml } from "@odoo/owl";
import { Camera } from "@capacitor/camera";
import { NoteFile, noteFileAvailable } from "../plugins/noteFilePlugin";
import type { PickKind, PickedFile } from "../plugins/noteFilePlugin";
import { Events } from "../constants/events";
import { t } from "../i18n";
import { formatBytes } from "../utils/formatBytes";
import type { Note, NoteEntry } from "../models/note";
import { NoteEntrySubservice } from "../services/note/noteEntrySubservice";
import {
    attachFromPicker,
    relinkFromPicker,
    sheetKinds,
    type AttachDeps,
} from "../services/note/noteFileEntry";
import { NoteComponent } from "../components/note/note_component";

const OLD_URI = "content://com.example.docs/document/41";
const NEW_URI = "content://com.example.docs/document/42";
const now = new Date("2026-01-02T03:04:05.000Z");

function picked(over: Partial<PickedFile> = {}): PickedFile {
    return {
        uri: NEW_URI,
        name: "VID_20260101120000.mp4",
        mimeType: "video/mp4",
        size: 1_600_000_000,
        lastModified: 1,
        persisted: true,
        ...over,
    };
}

function note(entries: NoteEntry[] = []): Note {
    return { id: "n1", title: "", done: false, archived: false, pinned: false, tags: [], entries };
}

let ids = 0;
const subservice = new NoteEntrySubservice({ getNewId: () => `id-${++ids}` } as any);

function deps(over: Partial<AttachDeps> = {}): AttachDeps & { [K in keyof AttachDeps]: ReturnType<typeof vi.fn> } {
    return {
        pick: vi.fn(async () => picked()),
        newEntry: vi.fn((kind: PickKind, p: PickedFile) => subservice.getNewLinkedEntry(kind, p, now)),
        thumbnail: vi.fn(async () => undefined),
        alert: vi.fn(async () => {}),
        save: vi.fn(async () => {}),
        confirm: vi.fn(async () => false),
        copyNow: vi.fn(async () => null),
        ...over,
    } as any;
}

describe("attachFromPicker", () => {
    it("a cancelled pick creates no entry", async () => {
        const n = note();
        const d = deps({ pick: vi.fn(async () => null) });
        expect(await attachFromPicker(() => n, "any", d)).toBeNull();
        expect(n.entries).toHaveLength(0);
        expect(d.save).not.toHaveBeenCalled();
    });

    it("a persisted pick appends one linked entry and saves", async () => {
        const n = note([{ id: "t", type: "text", params: { text: "", readonly: false } }]);
        const d = deps({ pick: vi.fn(async () => picked({ name: "devis.pdf", mimeType: "application/pdf" })) });
        const entry = await attachFromPicker(() => n, "any", d);
        expect(d.pick).toHaveBeenCalledWith("any");
        expect(n.entries).toHaveLength(2);
        expect(n.entries[1]).toBe(entry);
        expect(entry).toMatchObject({ type: "file", params: { path: NEW_URI, linked: true, name: "devis.pdf" } });
        expect(d.save).toHaveBeenCalledTimes(1);
    });

    it("an image pick appends a gallery photo", async () => {
        const n = note();
        const entry = await attachFromPicker(() => n, "image", deps());
        expect(entry).toMatchObject({ type: "photo", params: { path: NEW_URI, linked: true, source: "gallery" } });
    });

    it("a video pick stores the native thumbnail", async () => {
        const n = note();
        const d = deps({ thumbnail: vi.fn(async (id: string) => `file:///x/thumb_${id}.jpg`) });
        const entry = await attachFromPicker(() => n, "video", d);
        expect(entry!.type).toBe("video");
        expect(d.thumbnail).toHaveBeenCalledWith(entry!.id, NEW_URI);
        expect((entry!.params as any).thumbnailPath).toBe(`file:///x/thumb_${entry!.id}.jpg`);
        expect(d.save).toHaveBeenCalledTimes(2);

        const d2 = deps();
        const fresh = note();
        const without = await attachFromPicker(() => fresh, "video", d2);
        expect((without!.params as any).thumbnailPath).toBeUndefined();
        expect(d2.save).toHaveBeenCalledTimes(1);
    });

    it("a video's entry is added and saved before its thumbnail is made", async () => {
        const n = note();
        let give!: (uri: string) => void;
        const d = deps({ thumbnail: vi.fn(() => new Promise<string>((r) => { give = r; })) });
        const attaching = attachFromPicker(() => n, "video", d);
        await vi.waitFor(() => expect(d.thumbnail).toHaveBeenCalled());
        expect(n.entries).toHaveLength(1);
        expect(d.save).toHaveBeenCalledTimes(1);
        expect(n.entries[0].params).not.toHaveProperty("thumbnailPath");

        give("file:///x/thumb.jpg");
        await attaching;
        expect((n.entries[0].params as any).thumbnailPath).toBe("file:///x/thumb.jpg");
        expect(d.save).toHaveBeenCalledTimes(2);
    });

    it("a thumbnail goes to the entry a pull put in place of the added one", async () => {
        const n = note();
        let give!: (uri: string) => void;
        const d = deps({ thumbnail: vi.fn(() => new Promise<string>((r) => { give = r; })) });
        const attaching = attachFromPicker(() => n, "video", d);
        await vi.waitFor(() => expect(d.thumbnail).toHaveBeenCalled());
        n.entries = JSON.parse(JSON.stringify(n.entries));
        give("file:///x/thumb.jpg");
        await attaching;
        expect((n.entries[0].params as any).thumbnailPath).toBe("file:///x/thumb.jpg");

        const gone = note();
        let give2!: (uri: string) => void;
        const d2 = deps({ thumbnail: vi.fn(() => new Promise<string>((r) => { give2 = r; })) });
        const attaching2 = attachFromPicker(() => gone, "video", d2);
        await vi.waitFor(() => expect(d2.thumbnail).toHaveBeenCalled());
        gone.entries = [];
        give2("file:///x/thumb.jpg");
        await attaching2;
        expect(d2.save).toHaveBeenCalledTimes(1);
    });

    it("a thumbnail that fails still links the video", async () => {
        const n = note();
        const d = deps({ thumbnail: vi.fn(async () => { throw new Error("no frame"); }) });
        const entry = await attachFromPicker(() => n, "video", d);
        expect(n.entries).toEqual([entry]);
        expect((entry!.params as any).thumbnailPath).toBeUndefined();
        expect(d.save).toHaveBeenCalledTimes(1);
    });

    it("the entry goes to the note loaded anew during the pick", async () => {
        let current = note();
        const reloaded = note();
        const d = deps({ pick: vi.fn(async () => { current = reloaded; return picked(); }) });
        const entry = await attachFromPicker(() => current, "any", d);
        expect(reloaded.entries).toEqual([entry]);
    });

    it("a non-persisted pick is saved only once copied", async () => {
        const COPY = "file:///storage/x/files/notes/n1/id-x-VID_20260101120000.mp4";
        const nonPersisted = { pick: vi.fn(async () => picked({ persisted: false })) };

        // Copy declined: no entry, no copy
        const declined = note();
        const d1 = deps(nonPersisted);
        expect(await attachFromPicker(() => declined, "video", d1)).toBeNull();
        expect(d1.confirm).toHaveBeenCalledWith(t("note_file.not_persisted_copy"));
        expect(d1.copyNow).not.toHaveBeenCalled();
        expect(declined.entries).toHaveLength(0);
        expect(d1.save).not.toHaveBeenCalled();

        // Copy accepted then closed or failed: no entry
        const closed = note();
        const d2 = deps({ ...nonPersisted, confirm: vi.fn(async () => true) });
        expect(await attachFromPicker(() => closed, "video", d2)).toBeNull();
        expect(d2.copyNow).toHaveBeenCalledTimes(1);
        expect(closed.entries).toHaveLength(0);
        expect(d2.save).not.toHaveBeenCalled();

        // Copy running: nothing saved until it resolves
        let resolveCopy!: (p: any) => void;
        const copied = note();
        const d3 = deps({
            ...nonPersisted,
            confirm: vi.fn(async () => true),
            copyNow: vi.fn((e: NoteEntry) => new Promise((r) => {
                resolveCopy = (p) => r({ ...e.params, ...p });
            })) as any,
        });
        const pending = attachFromPicker(() => copied, "video", d3, now);
        await new Promise((r) => setTimeout(r, 0));
        expect(d3.copyNow).toHaveBeenCalledTimes(1);
        const unsaved = vi.mocked(d3.copyNow).mock.calls[0][0] as NoteEntry;
        expect(unsaved.params).toMatchObject({ path: NEW_URI, linked: true });
        expect(copied.entries).toHaveLength(0);
        expect(d3.save).not.toHaveBeenCalled();
        resolveCopy({ path: COPY, linked: false, copiedAt: now.toISOString(), originalUri: NEW_URI });
        const entry = await pending;
        expect(copied.entries).toHaveLength(1);
        expect(copied.entries[0]).toBe(entry);
        expect(entry!.id).toBe(unsaved.id);
        expect(entry!.params).toMatchObject({ path: COPY, linked: false, originalUri: NEW_URI });
        expect(d3.save).toHaveBeenCalledTimes(1);
        expect(d3.thumbnail).toHaveBeenCalledWith(unsaved.id, COPY);
        expect(d3.alert).not.toHaveBeenCalled();
    });
});

describe("relinkFromPicker", () => {
    const photo = (): NoteEntry => ({ id: "p", type: "photo", params: { path: OLD_URI, linked: true, source: "gallery" } });
    const video = (): NoteEntry => ({
        id: "v",
        type: "video",
        params: {
            path: "file:///storage/x/files/notes/n1/v-VID_20251231120000.mp4",
            linked: false,
            source: "gallery",
            name: "VID_20251231120000.mp4",
            size: 900,
            copiedAt: "2026-01-01T00:00:00.000Z",
            originalUri: OLD_URI,
            thumbnailPath: "file:///storage/x/files/thumb_v.jpg",
            transcription: "Bonjour",
        },
    });
    const file = (): NoteEntry => ({ id: "f", type: "file", params: { path: OLD_URI, linked: true, name: "a.pdf", mimeType: "application/pdf" } });

    it("relink picks the entry's own kind", async () => {
        for (const [entry, kind] of [[photo(), "image"], [video(), "video"], [file(), "any"]] as const) {
            const d = deps({ pick: vi.fn(async () => null) });
            const n = note([entry]);
            await relinkFromPicker(() => n, entry.id, d, now);
            expect(d.pick).toHaveBeenCalledWith(kind);
        }
    });

    it("relink replaces path, name and size, keeps id and transcription", async () => {
        const n = note([video()]);
        const d = deps({ pick: vi.fn(async () => picked({ name: "VID_20260101120000.mp4", size: 2048 })) });
        const done = await relinkFromPicker(() => n, "v", d, now);
        expect(done).not.toBeNull();
        expect(done!.before).toEqual(video());
        expect(done!.before.params).toMatchObject({ copiedAt: "2026-01-01T00:00:00.000Z" });
        expect(done!.after).toBe(n.entries[0]);
        expect(done!.after.id).toBe("v");
        expect(done!.after.params).toMatchObject({
            path: NEW_URI,
            linked: true,
            name: "VID_20260101120000.mp4",
            size: 2048,
            transcription: "Bonjour",
            addedAt: now.toISOString(),
        });
        expect(done!.after.params).not.toHaveProperty("copiedAt");
        expect(done!.after.params).not.toHaveProperty("originalUri");
        expect(d.save).toHaveBeenCalledTimes(1);
    });

    it("relink regenerates a video thumbnail", async () => {
        const n = note([video()]);
        const d = deps({ thumbnail: vi.fn(async () => "file:///storage/x/files/thumb_v.jpg?new") });
        await relinkFromPicker(() => n, "v", d, now);
        expect(d.thumbnail).toHaveBeenCalledWith("v", NEW_URI);
        expect((n.entries[0].params as any).thumbnailPath).toBe("file:///storage/x/files/thumb_v.jpg?new");

        const n2 = note([video()]);
        await relinkFromPicker(() => n2, "v", deps(), now);
        expect(n2.entries[0].params).not.toHaveProperty("thumbnailPath");
    });

    it("a cancelled or non-persisted relink changes nothing", async () => {
        const n = note([file()]);
        const cancelled = deps({ pick: vi.fn(async () => null) });
        expect(await relinkFromPicker(() => n, "f", cancelled, now)).toBeNull();
        expect(cancelled.save).not.toHaveBeenCalled();

        const refused = deps({ pick: vi.fn(async () => picked({ persisted: false })) });
        expect(await relinkFromPicker(() => n, "f", refused, now)).toBeNull();
        expect(refused.alert).toHaveBeenCalledWith(t("note_file.not_persisted"));
        expect(refused.save).not.toHaveBeenCalled();
        expect(n.entries[0]).toEqual(file());
    });

    it("relink writes to the entry a pull put in place during the pick", async () => {
        const n = note([file()]);
        const d = deps({
            pick: vi.fn(async () => {
                n.entries = [{ ...file(), params: { ...file().params, name: "b.pdf" } }];
                return picked({ name: "c.pdf" });
            }),
        });
        const done = await relinkFromPicker(() => n, "f", d, now);
        expect(done!.after).toBe(n.entries[0]);
        expect(done!.before.params).toMatchObject({ name: "b.pdf" });
        expect(n.entries[0].params).toMatchObject({ path: NEW_URI, name: "c.pdf" });
        expect(d.save).toHaveBeenCalledTimes(1);
    });

    it("relink writes to the note loaded anew during the pick", async () => {
        let current = note([file()]);
        const reloaded = note([file()]);
        const d = deps({ pick: vi.fn(async () => { current = reloaded; return picked({ name: "c.pdf" }); }) });
        const done = await relinkFromPicker(() => current, "f", d, now);
        expect(done!.after).toBe(reloaded.entries[0]);
        expect(reloaded.entries[0].params).toMatchObject({ path: NEW_URI, name: "c.pdf" });
    });

    it("relink returns null when the entry is gone once the file is chosen", async () => {
        const n = note([file()]);
        const d = deps({ pick: vi.fn(async () => { n.entries = []; return picked(); }) });
        expect(await relinkFromPicker(() => n, "f", d, now)).toBeNull();
        expect(n.entries).toEqual([]);
        expect(d.save).not.toHaveBeenCalled();
    });

    it("an unknown entry or one without a file opens no picker", async () => {
        const d = deps();
        const n = note([{ id: "t", type: "text", params: { text: "", readonly: false } }]);
        expect(await relinkFromPicker(() => n, "t", d, now)).toBeNull();
        expect(await relinkFromPicker(() => n, "nope", d, now)).toBeNull();
        expect(d.pick).not.toHaveBeenCalled();
    });
});

describe("sheetKinds", () => {
    it("sheetKinds offers Video, Image and Other on Android", () => {
        expect(sheetKinds(true)).toEqual(["video", "image", "any"]);
    });

    it("sheetKinds offers only Image off Android", () => {
        expect(sheetKinds(false)).toEqual(["image"]);
    });
});

/** The note screen with an empty template: its wiring only, without the children it renders. */
class BareNoteComponent extends NoteComponent {
    static template = xml`<div/>`;
    static components = {};
}

describe("note screen wiring", () => {
    const OK = { exists: true, readable: true };
    const MISSING = { exists: false, readable: false };
    let host: HTMLElement;
    let eventBus: EventBus;
    let stored: Note;
    let screen: any;
    /** The device cleanup the screen's noteService gives, logging each call. */
    let cleanup: any;
    let cleanupCalls: string[];
    /** The open-note count of the screen mounted last. */
    let opened: { markOpen: ReturnType<typeof vi.fn>; markClosed: ReturnType<typeof vi.fn> };

    /** Owl renders on the next animation frame; the note's loads are promises. */
    const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

    function env() {
        let n = 0;
        opened = { markOpen: vi.fn(), markClosed: vi.fn() };
        return {
            eventBus,
            router: { getRouteParams: () => new Map([["id", "n1"]]) },
            noteService: {
                ...opened,
                getNewNote: (id?: string) => ({ ...note(), id: id ?? "" }),
                getMatch: async () => stored,
                getNotes: async () => [stored],
                isValidId: () => true,
                fileCleanup: cleanup,
                entry: new NoteEntrySubservice({ getNewId: () => `new-${++n}` } as any),
                crud: {
                    editSince: vi.fn(async (_id: string, current: Note) => {
                        const copy = JSON.parse(JSON.stringify(current));
                        return { mine: copy, saved: copy };
                    }),
                },
            },
            databaseService: {
                getNoteSyncInfo: async () => ({ syncStatus: "local", syncConfigId: null }),
                getNoteLinks: async () => [],
            },
        };
    }

    async function mountScreen(entries: NoteEntry[]) {
        stored = note(entries);
        screen = await mount(BareNoteComponent as any, host, { env: env() } as any);
        await flush();
    }

    beforeEach(() => {
        vi.stubGlobal("localStorage", {
            getItem: (k: string) => (k === "app_lang" ? "fr" : null),
            setItem: () => {},
            removeItem: () => {},
        });
        vi.spyOn(NoteComponent.prototype as any, "loadSyncStatus").mockResolvedValue(undefined);
        vi.mocked(noteFileAvailable).mockReturnValue(true);
        vi.mocked(NoteFile.pick).mockReset().mockResolvedValue({ file: picked() });
        vi.mocked(NoteFile.probe).mockReset().mockImplementation(async ({ path }) => (path === NEW_URI ? OK : MISSING));
        vi.mocked(NoteFile.thumbnail).mockReset().mockImplementation(async ({ out }) => ({ uri: `file:///storage/x/files/${out}` }));
        vi.mocked(Camera.getPhoto).mockReset();
        cleanupCalls = [];
        cleanup = {
            appRoot: async () => "file:///storage/x/files/",
            release: async (uri: string) => { cleanupCalls.push("release " + uri); },
            deleteFile: async (path: string) => { cleanupCalls.push("deleteFile " + path); },
            rmdir: async (path: string) => { cleanupCalls.push("rmdir " + path); },
            size: async () => 2048,
        };
        host = document.createElement("div");
        document.body.appendChild(host);
        eventBus = new EventBus();
        screen = null;
    });

    afterEach(() => {
        readdir.fn = null;
        screen?.__owl__.app.destroy();
        host.remove();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it("the screen holds its note open while it listens for transcriptions", async () => {
        await mountScreen([]);
        expect(opened.markOpen).toHaveBeenCalledWith("n1");
        expect(opened.markClosed).not.toHaveBeenCalled();
        screen.__owl__.app.destroy();
        screen = null;
        expect(opened.markClosed).toHaveBeenCalledWith("n1");
        expect(opened.markOpen).toHaveBeenCalledTimes(1);
    });

    it("RELINK_ENTRY picks the entry's kind and probes the new file", async () => {
        await mountScreen([{ id: "e1", type: "photo", params: { path: "file:///storage/x/files/IMG_0.jpg", source: "camera" } }]);
        expect(screen.state.files.e1).toEqual(MISSING);

        vi.mocked(NoteFile.pick).mockResolvedValue({ file: picked({ name: "IMG_1.jpg", mimeType: "image/jpeg" }) });
        eventBus.trigger(Events.RELINK_ENTRY, { entryId: "e1" });
        await flush();

        expect(NoteFile.pick).toHaveBeenCalledWith({ kind: "image" });
        expect(screen.state.note.entries[0].params.path).toBe(NEW_URI);
        expect(screen.state.note.entries[0].params.source).toBe("gallery");
        expect(NoteFile.probe).toHaveBeenCalledWith({ path: NEW_URI, light: true });
        expect(screen.state.files.e1).toEqual(OK);
    });

    it("RELINK_ENTRY on a video writes its thumbnail under the entry's name", async () => {
        await mountScreen([{ id: "e2", type: "video", params: { path: OLD_URI, linked: true, source: "gallery" } }]);
        eventBus.trigger(Events.RELINK_ENTRY, { entryId: "e2" });
        await flush();

        expect(NoteFile.pick).toHaveBeenCalledWith({ kind: "video" });
        expect(NoteFile.thumbnail).toHaveBeenCalledWith({ path: NEW_URI, out: "thumb_e2.jpg", maxEdge: 640 });
        expect(screen.state.note.entries[0].params.thumbnailPath).toBe("file:///storage/x/files/thumb_e2.jpg");
    });

    it("a camera retake of a relinked photo or video drops the picked file's description", async () => {
        vi.spyOn(NoteComponent.prototype as any, "generateThumbnail").mockResolvedValue("file:///storage/x/files/VID_2.jpg");
        const linked = { path: NEW_URI, linked: true, source: "camera", name: "IMG_1.jpg", mimeType: "image/jpeg", size: 2048, addedAt: now.toISOString() };
        await mountScreen([
            { id: "e1", type: "photo", params: { ...linked } },
            { id: "e2", type: "video", params: { ...linked, name: "VID_1.mp4", mimeType: "video/mp4", transcription: "Bonjour" } },
        ]);

        eventBus.trigger(Events.SET_PHOTO, { entryId: "e1", path: "file:///storage/x/files/IMG_2.jpg" });
        eventBus.trigger(Events.SET_VIDEO_RECORDING, { entryId: "e2", path: "file:///storage/x/files/VID_2.mp4" });
        await flush();

        expect(screen.state.note.entries[0].params).toEqual({ path: "file:///storage/x/files/IMG_2.jpg", source: "camera" });
        expect(screen.state.note.entries[1].params).toEqual({
            path: "file:///storage/x/files/VID_2.mp4",
            source: "camera",
            transcription: "Bonjour",
            thumbnailPath: "file:///storage/x/files/VID_2.jpg",
        });
    });

    it("a transcription of another note shows no dialog and changes nothing here", async () => {
        const { Dialog } = await import("@capacitor/dialog");
        vi.mocked(Dialog.alert).mockClear();
        await mountScreen([{ id: "e1", type: "video", params: { path: NEW_URI, linked: true, source: "gallery" } }]);

        eventBus.trigger(Events.SET_ENTRY_TRANSCRIPTION, { noteId: "n2", entryId: "e9", text: "Ailleurs" });
        eventBus.trigger(Events.SET_ENTRY_TRANSCRIPTION, { noteId: "n2", entryId: "e1", text: "Ailleurs" });
        await flush();
        expect(Dialog.alert).not.toHaveBeenCalled();
        expect(screen.state.note.entries[0].params).not.toHaveProperty("transcription");

        eventBus.trigger(Events.SET_ENTRY_TRANSCRIPTION, { noteId: "n1", entryId: "e1", text: "Ici" });
        await flush();
        expect(screen.state.note.entries[0].params.transcription).toBe("Ici");
    });

    it("a picker failure shows a translated alert, the plugin's message in the console", async () => {
        const { Dialog } = await import("@capacitor/dialog");
        vi.mocked(Dialog.alert).mockClear();
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        await mountScreen([{ id: "e1", type: "file", params: { path: OLD_URI, linked: true, name: "a.pdf", mimeType: "application/pdf" } }]);
        vi.mocked(NoteFile.pick).mockRejectedValue(new Error("no picker"));

        await screen.attachPicked("any");
        await screen.relinkEntry("e1");

        expect(vi.mocked(Dialog.alert).mock.calls).toEqual([
            [{ message: t("note_file.pick_failed") }],
            [{ message: t("note_file.pick_failed") }],
        ]);
        expect(warn).toHaveBeenCalledWith("[NoteFile] pick failed:", "no picker");
    });

    it("the « i » panel's Copy runs the confirmed copy and releases the link", async () => {
        const COPY = "file:///storage/x/files/notes/n1/e1-a.pdf";
        vi.mocked(NoteFile.copyIn).mockReset().mockResolvedValue({ uri: COPY, bytes: 10 });
        vi.mocked(NoteFile.release).mockReset().mockResolvedValue(undefined);
        await mountScreen([{ id: "e1", type: "file", params: { path: OLD_URI, linked: true, name: "a.pdf", mimeType: "application/pdf", size: 10 } }]);

        eventBus.trigger(Events.OPEN_ENTRY_INFO, { entryId: "e1" });
        await flush();
        expect(screen.entryInfoEntry?.id).toBe("e1");
        screen.copyEntryInfo();
        expect(screen.entryInfoEntry).toBeNull();
        expect(screen.state.fileCopy).toEqual({ name: "a.pdf", size: 10 });

        const params = await screen.runCopy("cp1");
        expect(NoteFile.copyIn).toHaveBeenCalledWith({ id: "cp1", path: OLD_URI, to: "notes/n1/e1-a.pdf" });
        expect(screen.state.note.entries[0].params).toMatchObject({ path: COPY, linked: false, originalUri: OLD_URI });
        expect(NoteFile.release).toHaveBeenCalledWith({ uri: OLD_URI });
        screen.copyDone(params);
        expect(screen.state.fileCopy).toBeNull();
    });

    it("a copy keeps what the entry gained while it ran, writing only the copy's fields", async () => {
        const COPY = "file:///storage/x/files/notes/n1/e1-VID_1.mp4";
        let finish!: (r: { uri: string; bytes: number }) => void;
        vi.mocked(NoteFile.copyIn).mockReset().mockReturnValue(new Promise((r) => { finish = r; }));
        vi.mocked(NoteFile.release).mockReset().mockResolvedValue(undefined);
        await mountScreen([{ id: "e1", type: "video", params: { path: OLD_URI, linked: true, name: "VID_1.mp4", mimeType: "video/mp4", size: 10 } }]);

        eventBus.trigger(Events.OPEN_ENTRY_INFO, { entryId: "e1" });
        await flush();
        screen.copyEntryInfo();
        const running = screen.runCopy("cp1");
        await flush();
        // A reload swaps in a new params object, carrying a transcription the copy never saw
        screen.state.note.entries[0].params = { ...screen.state.note.entries[0].params, transcription: "Bonjour" };
        finish({ uri: COPY, bytes: 10 });
        await running;

        expect(screen.state.note.entries[0].params).toMatchObject({
            path: COPY,
            linked: false,
            originalUri: OLD_URI,
            transcription: "Bonjour",
        });
        expect(screen.state.note.entries[0].params.copiedAt).toEqual(expect.any(String));
    });

    it("a non-persisted pick on the screen goes through the copy dialog", async () => {
        const { Dialog } = await import("@capacitor/dialog");
        const COPY = "file:///storage/x/files/notes/n1/x-a.pdf";
        vi.mocked(Dialog.confirm).mockReset().mockResolvedValue({ value: true });
        vi.mocked(NoteFile.copyIn).mockReset().mockResolvedValue({ uri: COPY, bytes: 10 });
        vi.mocked(NoteFile.pick).mockResolvedValue({ file: picked({ name: "a.pdf", mimeType: "application/pdf", size: 10, persisted: false }) });
        await mountScreen([]);

        const attached = screen.onFileKind("any");
        await flush();
        expect(Dialog.confirm).toHaveBeenCalledWith(expect.objectContaining({ message: t("note_file.not_persisted_copy") }));
        expect(screen.state.fileCopy).toEqual({ name: "a.pdf", size: 10 });
        expect(screen.state.note.entries).toHaveLength(0);
        screen.copyDone(await screen.runCopy("cp1"));
        await attached;

        expect(screen.state.note.entries).toHaveLength(1);
        expect(screen.state.note.entries[0].params).toMatchObject({ path: COPY, linked: false, originalUri: NEW_URI });
    });

    it("a copy dialog closed adds nothing", async () => {
        const { Dialog } = await import("@capacitor/dialog");
        vi.mocked(Dialog.confirm).mockReset().mockResolvedValue({ value: true });
        vi.mocked(NoteFile.pick).mockResolvedValue({ file: picked({ persisted: false }) });
        await mountScreen([]);
        const attached = screen.onFileKind("video");
        await flush();
        screen.copyClosed();
        await attached;
        expect(screen.state.note.entries).toHaveLength(0);
        expect(screen.state.fileCopy).toBeNull();
    });

    /** Makes the screen's saves write the stored note, as the database does. */
    function persistSaves() {
        vi.mocked(screen.noteService.crud.editSince).mockImplementation(async (_id: string, current: Note) => {
            stored = JSON.parse(JSON.stringify(current));
            return { mine: JSON.parse(JSON.stringify(current)), saved: JSON.parse(JSON.stringify(current)) };
        });
    }

    it("deleting an entry saves the note, then frees its copy and its link", async () => {
        const COPY = "file:///storage/x/files/notes/n1/e2-a.pdf";
        await mountScreen([
            { id: "e1", type: "file", params: { path: OLD_URI, linked: true, name: "a.pdf", mimeType: "application/pdf" } },
            { id: "e2", type: "file", params: { path: COPY, linked: false, copiedAt: "t", originalUri: NEW_URI, name: "a.pdf", mimeType: "application/pdf" } },
            { id: "e3", type: "file", params: { path: OLD_URI, linked: true, name: "a.pdf", mimeType: "application/pdf" } },
        ]);
        persistSaves();
        const save = vi.spyOn(screen, "saveNoteData");
        await screen.deleteEntry("e1");
        expect(save).toHaveBeenCalled();
        // e3 still links the same URI
        expect(cleanupCalls).toEqual([]);
        await screen.deleteEntry("e2");
        expect(cleanupCalls).toEqual(["deleteFile " + COPY]);
        await screen.deleteEntry("e3");
        expect(cleanupCalls).toEqual(["deleteFile " + COPY, "release " + OLD_URI]);
    });

    it("an entry the save did not remove from the stored note keeps its copy", async () => {
        const COPY = "file:///storage/x/files/notes/n1/e2-a.pdf";
        await mountScreen([{ id: "e2", type: "file", params: { path: COPY, linked: false, copiedAt: "t", name: "a.pdf", mimeType: "application/pdf" } }]);
        // The stored note is left as it was: the save failed
        stored = JSON.parse(JSON.stringify(screen.state.note));
        await screen.deleteEntry("e2");
        expect(screen.state.note.entries).toHaveLength(0);
        expect(cleanupCalls).toEqual([]);
    });

    it("copyNotice counts an entry's copy only when no other entry uses it", async () => {
        const COPY = "file:///storage/x/files/notes/n1/e2-a.pdf";
        const copied = { path: COPY, linked: false, copiedAt: "t", name: "a.pdf", mimeType: "application/pdf" };
        await mountScreen([{ id: "e2", type: "file", params: { ...copied } }, { id: "e4", type: "file", params: { path: OLD_URI, linked: true, name: "b", mimeType: "x" } }]);
        expect(await screen.copyNotice("e2")).toEqual({ count: 1, bytes: 2048 });
        expect(await screen.copyNotice("e4")).toEqual({ count: 0, bytes: 0 });
        screen.state.note.entries.push({ id: "e5", type: "file", params: { ...copied } });
        expect(await screen.copyNotice("e2")).toEqual({ count: 0, bytes: 0 });
    });

    it("relinking a copied entry asks before deleting its former copy, and releases the old link", async () => {
        const { Dialog } = await import("@capacitor/dialog");
        const COPY = "file:///storage/x/files/notes/n1/e1-a.pdf";
        vi.mocked(NoteFile.pick).mockResolvedValue({ file: picked({ name: "b.pdf", mimeType: "application/pdf" }) });

        vi.mocked(Dialog.confirm).mockReset().mockResolvedValue({ value: false });
        await mountScreen([{ id: "e1", type: "file", params: { path: COPY, linked: false, copiedAt: "t", originalUri: OLD_URI, name: "a.pdf", mimeType: "application/pdf" } }]);
        persistSaves();
        await screen.relinkEntry("e1");
        expect(vi.mocked(Dialog.confirm).mock.calls[0][0].message).toBe(t("note_file.relink_drop_copy", { size: formatBytes(2048, "fr") }));
        expect(cleanupCalls).toEqual([]);

        vi.mocked(Dialog.confirm).mockReset().mockResolvedValue({ value: true });
        stored = note([{ id: "e1", type: "file", params: { path: COPY, linked: false, copiedAt: "t", name: "a.pdf", mimeType: "application/pdf" } }]);
        screen.state.note = note([{ id: "e1", type: "file", params: { path: COPY, linked: false, copiedAt: "t", name: "a.pdf", mimeType: "application/pdf" } }]);
        await screen.relinkEntry("e1");
        expect(cleanupCalls).toEqual(["deleteFile " + COPY]);

        // A linked entry relinked: its former link is released, nothing asked
        vi.mocked(Dialog.confirm).mockReset();
        cleanupCalls.length = 0;
        screen.state.note = note([{ id: "e1", type: "file", params: { path: OLD_URI, linked: true, name: "a.pdf", mimeType: "application/pdf" } }]);
        stored = screen.state.note;
        await screen.relinkEntry("e1");
        expect(Dialog.confirm).not.toHaveBeenCalled();
        expect(cleanupCalls).toEqual(["release " + OLD_URI]);
    });

    it("a file picked while the note is loaded anew lands in the note shown", async () => {
        await mountScreen([]);
        vi.mocked(NoteFile.pick).mockImplementation(async () => {
            screen.state.note = note();
            return { file: picked({ name: "a.pdf", mimeType: "application/pdf" }) };
        });
        await screen.onFileKind("any");
        expect(screen.state.note.entries).toHaveLength(1);
        expect(screen.state.note.entries[0]).toMatchObject({ type: "file", params: { path: NEW_URI } });
    });

    it("the File sheet's kind adds a linked entry", async () => {
        await mountScreen([]);
        screen.addFile();
        expect(screen.state.fileSheet).toBe(true);
        await screen.onFileKind("any");
        expect(NoteFile.pick).toHaveBeenCalledWith({ kind: "any" });
        expect(screen.state.note.entries).toHaveLength(1);
        expect(screen.state.note.entries[0]).toMatchObject({ type: "file", params: { path: NEW_URI } });
    });

    it("off Android, Image adds a photo only once the picker gives a path", async () => {
        vi.mocked(noteFileAvailable).mockReturnValue(false);
        await mountScreen([]);
        expect(screen.fileSheetKinds).toEqual(["image"]);

        vi.mocked(Camera.getPhoto).mockRejectedValueOnce(new Error("User cancelled photos app"));
        await screen.onFileKind("image");
        expect(screen.state.note.entries).toHaveLength(0);

        vi.mocked(Camera.getPhoto).mockResolvedValueOnce({ path: "file:///storage/x/cache/IMG_2.jpg" } as any);
        await screen.onFileKind("image");
        expect(NoteFile.pick).not.toHaveBeenCalled();
        expect(screen.state.note.entries).toHaveLength(1);
        expect(screen.state.note.entries[0]).toMatchObject({
            type: "photo",
            params: { path: "file:///storage/x/cache/IMG_2.jpg", source: "gallery" },
        });
    });

    it("lists the root's recordings no note holds, the open note's entries included", async () => {
        await mountScreen([{ id: "e1", type: "video", params: { path: "file:///storage/x/files/VID_20260101120000.mp4", source: "camera" } }]);
        // An entry added on the screen and not saved yet holds its file too: the stored note does not have it
        stored = JSON.parse(JSON.stringify(stored));
        screen.state.note.entries.push({ id: "e2", type: "video", params: { path: "file:///storage/x/files/VID_20260103120000.mp4", source: "camera" } });
        const list = vi.fn(async () => ({
            files: ["VID_20260101120000.mp4", "VID_20260102120000.mp4", "VID_20260103120000.mp4", "thumb_e1.jpg"]
                .map((name) => ({ name, uri: "file:///storage/x/files/" + name, type: "file" }))
                .concat([{ name: "notes", uri: "file:///storage/x/files/notes", type: "directory" }]),
        }));
        readdir.fn = list;
        vi.mocked(NoteFile.probe).mockResolvedValue({ exists: true, readable: true, durationMs: 1_000, size: 10 });

        const orphans = await screen.loadOrphans();

        expect(list).toHaveBeenCalledWith({ path: "", directory: "EXTERNAL" });
        expect(orphans.map((o: any) => o.name)).toEqual(["VID_20260102120000.mp4"]);
        expect(NoteFile.probe).toHaveBeenCalledWith({ path: "file:///storage/x/files/VID_20260102120000.mp4" });
    });

    it("lists no orphan off Android", async () => {
        await mountScreen([]);
        vi.mocked(noteFileAvailable).mockReturnValue(false);
        const list = vi.fn();
        readdir.fn = list;
        expect(await screen.loadOrphans()).toEqual([]);
        expect(list).not.toHaveBeenCalled();
    });

    it("attachOrphan adds a camera video at the recording, saved, then its thumbnail", async () => {
        await mountScreen([]);
        const saved: Note[] = [];
        screen.env.noteService.crud.editSince.mockImplementation(async (_id: string, current: Note) => {
            const copy = JSON.parse(JSON.stringify(current));
            saved.push(copy);
            return { mine: copy, saved: copy };
        });
        const orphan = {
            name: "VID_20260102120000.mp4",
            uri: "file:///storage/x/files/VID_20260102120000.mp4",
            path: "http://localhost/_capacitor_file_/storage/x/files/VID_20260102120000.mp4",
            date: new Date(2026, 0, 2, 12, 0, 0),
            durationMs: 1_000,
            size: 10,
            readable: true,
        };

        await screen.attachOrphan(orphan);

        const [entry] = screen.state.note.entries;
        expect(entry.type).toBe("video");
        expect(entry.params).toMatchObject({ path: orphan.path, source: "camera", linked: false, name: orphan.name, size: 10 });
        expect(NoteFile.thumbnail).toHaveBeenCalledWith({ path: orphan.path, out: `thumb_${entry.id}.jpg`, maxEdge: 640 });
        expect(entry.params.thumbnailPath).toBe(`file:///storage/x/files/thumb_${entry.id}.jpg`);
        expect(typeof entry.params.thumbnailVersion).toBe("number");
        // Saved once with the entry, once more with its thumbnail
        expect(saved).toHaveLength(2);
        expect(saved[0].entries[0].params).not.toHaveProperty("thumbnailPath");
        expect((saved[1].entries[0].params as any).thumbnailPath).toBe(`file:///storage/x/files/thumb_${entry.id}.jpg`);
        expect(cleanupCalls).toEqual([]);
    });
});
