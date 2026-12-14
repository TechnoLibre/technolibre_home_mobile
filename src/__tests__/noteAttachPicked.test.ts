// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: the note screen's cases mount it on the real Owl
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

    it("a non-persisted pick creates no entry and tells why", async () => {
        const n = note();
        const d = deps({ pick: vi.fn(async () => picked({ persisted: false })) });
        expect(await attachFromPicker(() => n, "video", d)).toBeNull();
        expect(n.entries).toHaveLength(0);
        expect(d.alert).toHaveBeenCalledWith(t("note_file.not_persisted"));
        expect(d.save).not.toHaveBeenCalled();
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
        host = document.createElement("div");
        document.body.appendChild(host);
        eventBus = new EventBus();
        screen = null;
    });

    afterEach(() => {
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
});
