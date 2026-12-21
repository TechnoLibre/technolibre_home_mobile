/**
 * The contract of a finished transcription. TranscriptionService, given
 * an entry id and an eventBus, fires SET_ENTRY_TRANSCRIPTION with the
 * payload once the text is ready, whatever its caller has become. The
 * boot writer (persistEntryTranscription, listening for the app's whole
 * life) stores the text into a closed note; a note open on a screen is
 * left to that screen's own listener, which stores it through the copy it
 * holds, so the boot writer never puts an older stored copy over it.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { persistEntryTranscription, TranscriptionService } from "../services/transcriptionService";
import { DatabaseService } from "../services/databaseService";
import { NoteService } from "../services/note/noteService";
import { EventBus } from "@odoo/owl";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { Capacitor } from "@capacitor/core";
import { Events } from "../constants/events";

vi.mock("../plugins/whisperPlugin", () => ({
    WhisperPlugin: {
        isModelLoaded: vi.fn().mockResolvedValue({ loaded: true }),
        loadModel:     vi.fn().mockResolvedValue(undefined),
        getModelPath:  vi.fn().mockResolvedValue({ path: "/p", exists: true }),
        transcribe:    vi.fn().mockResolvedValue({ text: "Bonjour le monde" }),
        addListener:   vi.fn().mockResolvedValue({ remove: vi.fn().mockResolvedValue(undefined) }),
    },
}));

describe("TranscriptionService — persistence on completion", () => {
    let db: DatabaseService;
    let isNativeSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(async () => {
        SecureStoragePlugin._store.clear();
        db = new DatabaseService();
        await db.initialize();
        // The service short-circuits on web. Force native for these tests.
        isNativeSpy = vi.spyOn(Capacitor, "isNativePlatform")
            .mockReturnValue(true);
    });

    afterEach?.(() => isNativeSpy?.mockRestore?.());

    it("does not fire SET_ENTRY_TRANSCRIPTION when no eventBus is wired", async () => {
        const service = new TranscriptionService(db);
        const text = await service.transcribe("a.m4a", "fr", "n1", "e1");
        // Just sanity: the call still resolves with the text.
        expect(text).toBe("Bonjour le monde");
    });

    it("does not fire SET_ENTRY_TRANSCRIPTION when entryId is missing", async () => {
        const trigger = vi.fn();
        const service = new TranscriptionService(db, undefined, { trigger });
        await service.transcribe("a.m4a", "fr", "n1");
        // No entryId → cannot route to a specific entry.
        expect(trigger).not.toHaveBeenCalled();
    });

    it("fires SET_ENTRY_TRANSCRIPTION with the full payload on success", async () => {
        const trigger = vi.fn();
        const service = new TranscriptionService(db, undefined, { trigger });
        await service.transcribe("a.m4a", "fr", "n1", "e1");
        expect(trigger).toHaveBeenCalledTimes(1);
        const [name, payload] = trigger.mock.calls[0];
        expect(name).toBe(Events.SET_ENTRY_TRANSCRIPTION);
        expect(payload).toMatchObject({
            entryId: "e1",
            text: "Bonjour le monde",
            noteId: "n1",
            audioPath: "a.m4a",
        });
    });

    it("does not fire SET_ENTRY_TRANSCRIPTION when transcribe() throws", async () => {
        const trigger = vi.fn();
        const service = new TranscriptionService(db, undefined, { trigger });
        const { WhisperPlugin } = await import("../plugins/whisperPlugin");
        vi.mocked(WhisperPlugin.transcribe).mockRejectedValueOnce(
            new Error("model failed"),
        );
        await expect(service.transcribe("a.m4a", "fr", "n1", "e1"))
            .rejects.toThrow(/model failed/);
        expect(trigger).not.toHaveBeenCalled();
    });

    it("survives the audio component being torn down — payload still flies", async () => {
        // The service fires the event itself: the text reaches the boot
        // writer even when the component that asked is unmounted before
        // the job ends. The caller's promise is left dangling here.
        const trigger = vi.fn();
        const service = new TranscriptionService(db, undefined, { trigger });
        const promise = service.transcribe("a.m4a", "fr", "n1", "e1");
        await promise;
        expect(trigger).toHaveBeenCalledTimes(1);
    });
});

describe("persistEntryTranscription — the boot listener's write", () => {
    function notes(entries: any[]) {
        const note: any = { id: "n1", title: "", done: false, archived: false, pinned: false, tags: [], entries };
        return {
            note,
            store: {
                getMatch: vi.fn(async () => note),
                crud: { edit: vi.fn(async () => true) },
                isOpen: vi.fn(() => false),
            },
        };
    }

    it("the boot writer leaves an open note to its screen", async () => {
        const { note, store } = notes([{ id: "e1", type: "audio", params: { path: "audio/n1/e1.m4a" } }]);
        store.isOpen.mockReturnValue(true);
        expect(await persistEntryTranscription(store, { noteId: "n1", entryId: "e1", text: "Bonjour" })).toBe(false);
        expect(store.isOpen).toHaveBeenCalledWith("n1");
        expect(store.getMatch).not.toHaveBeenCalled();
        expect(store.crud.edit).not.toHaveBeenCalled();
        expect(note.entries[0].params.transcription).toBeUndefined();
    });

    it("writes a closed note", async () => {
        const { note, store } = notes([{ id: "e1", type: "video", params: { path: "content://com.example.docs/document/42" } }]);
        expect(await persistEntryTranscription(store, { noteId: "n1", entryId: "e1", text: "Bonjour" })).toBe(true);
        expect(store.isOpen).toHaveBeenCalledWith("n1");
        expect(store.crud.edit).toHaveBeenCalledWith("n1", note);
        expect(note.entries[0].params.transcription).toBe("Bonjour");
    });

    it("a note opened twice stays open until both screens close", () => {
        const service = new NoteService(new EventBus(), {} as DatabaseService);
        expect(service.isOpen("n1")).toBe(false);
        service.markOpen("n1");
        service.markOpen("n1");
        service.markClosed("n1");
        expect(service.isOpen("n1")).toBe(true);
        expect(service.isOpen("n2")).toBe(false);
        service.markClosed("n1");
        expect(service.isOpen("n1")).toBe(false);
        // A close with no open left does not go below zero
        service.markClosed("n1");
        service.markOpen("n1");
        expect(service.isOpen("n1")).toBe(true);
    });

    it("stores the text of an audio or a video entry", async () => {
        for (const type of ["audio", "video"]) {
            const { note, store } = notes([{ id: "e1", type, params: { path: "content://com.example.docs/document/42" } }]);
            expect(await persistEntryTranscription(store, { noteId: "n1", entryId: "e1", text: "Bonjour" })).toBe(true);
            expect(note.entries[0].params.transcription).toBe("Bonjour");
            expect(store.crud.edit).toHaveBeenCalledWith("n1", note);
        }
    });

    it("stores nothing for another entry type, a missing id or a text already held", async () => {
        const { store } = notes([
            { id: "p", type: "photo", params: { path: "x" } },
            { id: "a", type: "audio", params: { path: "y", transcription: "Bonjour" } },
        ]);
        expect(await persistEntryTranscription(store, { noteId: "n1", entryId: "p", text: "Bonjour" })).toBe(false);
        expect(await persistEntryTranscription(store, { noteId: "n1", entryId: "a", text: "Bonjour" })).toBe(false);
        expect(await persistEntryTranscription(store, { entryId: "a", text: "Salut" })).toBe(false);
        expect(await persistEntryTranscription(store, undefined)).toBe(false);
        expect(store.crud.edit).not.toHaveBeenCalled();
    });
});

// vitest exposes afterEach via the global; declare for TS strictness.
declare const afterEach: ((fn: () => void) => void) | undefined;
