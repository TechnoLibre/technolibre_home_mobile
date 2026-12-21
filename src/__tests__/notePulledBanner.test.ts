// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

import type { Note, NoteEntry, NoteEntryTextParams } from "../models/note";
import type { PulledChanges } from "../services/note/pullChanges";
import { NoteComponent } from "../components/note/note_component";

const text = (id: string, value: string): NoteEntry => ({ id, type: "text", params: { text: value, readonly: false } });

const note = (entries: NoteEntry[], title = "Plan"): Note => ({
    id: "n1", title, done: false, archived: false, pinned: false, tags: [], entries,
});

const FOUR = () => [text("e1", "One"), text("e2", "Two"), text("e3", "Three"), text("e4", "Maman")];
const PULLED = () => [text("e4", "Maman"), text("e1", "One"), text("e2", "Two"), text("e3", "Three")];
const CHANGES: PulledChanges = { entryIds: ["e4"], fields: ["title"], added: 0, changed: 0, moved: 1, removed: 0 };

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const ids = (n: Note) => n.entries.map((e) => e.id);

/**
 * A note screen without Owl on note n1 holding FOUR, the stored note being
 * `stored` with `changes` kept for it.
 */
function screen(stored: Note, changes: PulledChanges | null) {
    const c = new (NoteComponent as any)();
    c.state = {
        noteId: "n1", note: note(FOUR()), newNote: false, syncStatus: "local",
        pulled: null, pulledGlow: [], pulledGlowTitle: false, pulledNotice: "",
    };
    // The note as the screen last read it (see getNote): a pull merges against it
    c._since = copy(c.state.note);
    const setNotePulledChanges = vi.fn(async () => undefined);
    const editSince = vi.fn(async (_id: string, current: Note) => ({ mine: copy(current), saved: copy(current) }));
    c.env = {
        databaseService: {
            getNoteById: vi.fn(async () => copy(stored)),
            getNotePulledChanges: vi.fn(async () => (changes ? copy(changes) : null)),
            setNotePulledChanges,
            getNoteSyncInfo: vi.fn(async () => ({ syncStatus: "pending", syncConfigId: null })),
            getNoteLinks: vi.fn(async () => []),
        },
        noteService: {
            getMatch: vi.fn(async () => copy(stored)),
            isValidId: () => true,
            crud: { editSince },
        },
    };
    return { c, setNotePulledChanges, editSince };
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    Element.prototype.scrollIntoView = vi.fn();
    vi.spyOn(NoteComponent.prototype as any, "loadSyncStatus").mockResolvedValue(undefined);
});

afterEach(() => {
    document.body.innerHTML = "";
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("a pull that lands while the note saves", () => {
    it("is merged once the save has written, so the text typed is not put back", async () => {
        const typed = () => [text("e1", "One typed"), text("e2", "Two"), text("e3", "Three"), text("e4", "Maman")];
        // The pull wrote Odoo's title over what was stored before the save (S2); the save then wrote the typing (S3)
        const s2 = note(FOUR(), "Odoo");
        const s3 = note(typed(), "Odoo");
        const { c, editSince } = screen(s2, null);
        let saveDone = false;
        let release!: () => void;
        const gate = new Promise<void>((r) => { release = r; });
        editSince.mockImplementation(async (_id: string, current: Note) => {
            await gate;
            saveDone = true;
            return { mine: copy(current), saved: copy(current) };
        });
        c.refreshSyncStatusFromDb = vi.fn(async () => "pending");
        // Read when the reload runs; resolved once the save has ended, as a slow read would be
        c.env.databaseService.getNoteById = vi.fn(() => {
            const value = saveDone ? s3 : s2;
            return gate.then(() => copy(value));
        });
        c.state.note.entries = typed();
        const save = c.saveNoteData();
        const reload = c.queuePulledReload();
        await vi.advanceTimersByTimeAsync(0);
        // The reload waits for the save: it has not read the note yet
        expect(c.env.databaseService.getNoteById).not.toHaveBeenCalled();
        release();
        await save;
        await reload;
        expect((c.state.note.entries[0].params as any).text).toBe("One typed");
        expect(c.state.note.title).toBe("Odoo");
    });
});

describe("the open note after a pull", () => {
    it("a pull on the open note lights its changes 3 s and sums them up 10 s", async () => {
        const { c, setNotePulledChanges } = screen(note(PULLED(), "Plan 2"), CHANGES);
        await c.reloadPulledFields();
        expect(c.state.pulled.summary).toBe("Mis à jour depuis Odoo : 1 paragraphe déplacé, titre modifié");
        expect(c.state.pulled.ids).toEqual(["e4"]);
        expect(c.state.pulled.title).toBe(true);
        expect(c.state.pulledGlow).toEqual(["e4"]);
        expect(c.state.pulledGlowTitle).toBe(true);
        expect(setNotePulledChanges).toHaveBeenCalledWith("n1", null);
        vi.advanceTimersByTime(3000);
        expect(c.state.pulledGlow).toEqual([]);
        expect(c.state.pulledGlowTitle).toBe(false);
        expect(c.state.pulled).not.toBeNull();
        vi.advanceTimersByTime(7000);
        expect(c.state.pulled).toBeNull();
    });

    it("a pull that left no changes shows nothing", async () => {
        const { c, setNotePulledChanges } = screen(note(FOUR()), null);
        await c.reloadPulledFields();
        expect(c.state.pulled).toBeNull();
        expect(c.state.pulledGlow).toEqual([]);
        expect(setNotePulledChanges).not.toHaveBeenCalled();
    });

    it("Voir scrolls to the first change and lights it again", async () => {
        const { c } = screen(note(PULLED(), "Plan 2"), CHANGES);
        document.body.innerHTML = '<div class="note-entry-component" data-id="e1"></div>'
            + '<div class="note-entry-component" data-id="e4"></div>';
        const el = document.querySelector<HTMLElement>('.note-entry-component[data-id="e4"]')!;
        c.state.pulled = { summary: "", ids: ["e4"], title: false, undo: null };
        c.seePulled();
        expect(el.scrollIntoView).toHaveBeenCalledWith({ block: "center", behavior: "smooth" });
        expect(c.state.pulledGlow).toEqual(["e4"]);
        vi.advanceTimersByTime(3000);
        expect(c.state.pulledGlow).toEqual([]);
    });

    it("Voir on a title alone scrolls to the title", () => {
        const { c } = screen(note(FOUR()), null);
        document.body.innerHTML = '<textarea id="note__title"></textarea>';
        c.state.pulled = { summary: "", ids: [], title: true, undo: null };
        c.seePulled();
        expect(document.getElementById("note__title")!.scrollIntoView).toHaveBeenCalled();
        expect(c.state.pulledGlowTitle).toBe(true);
    });

    it("Annuler puts back the note as it was and saves it", async () => {
        const { c, editSince } = screen(note(PULLED(), "Plan 2"), CHANGES);
        await c.reloadPulledFields();
        expect(ids(c.state.note)).toEqual(["e4", "e1", "e2", "e3"]);
        await c.undoPull();
        expect(ids(c.state.note)).toEqual(["e1", "e2", "e3", "e4"]);
        expect(c.state.note.title).toBe("Plan");
        expect(ids(editSince.mock.lastCall![1])).toEqual(["e1", "e2", "e3", "e4"]);
        expect(editSince.mock.lastCall![1].title).toBe("Plan");
        expect(c.state.pulled).toBeNull();
        expect(c.state.pulledGlow).toEqual([]);
        expect(c.state.pulledNotice).toBe("Version d'avant la synchro rétablie : la prochaine synchro la renverra à Odoo.");
    });

    it("✕ closes the banner and ends the glow, keeping the pulled note unsaved", async () => {
        const { c, editSince } = screen(note(PULLED()), CHANGES);
        c.state.note = note(PULLED());
        c.showPulled(CHANGES, note(FOUR()));
        expect(c.state.pulled).not.toBeNull();
        expect(c.state.pulledGlow).toEqual(["e4"]);
        c.dismissPulled();
        expect(c.state.pulled).toBeNull();
        expect(c.state.pulledGlow).toEqual([]);
        expect(c.state.pulledGlowTitle).toBe(false);
        expect(ids(c.state.note)).toEqual(["e4", "e1", "e2", "e3"]);
        vi.advanceTimersByTime(10_000);
        expect(c.state.pulled).toBeNull();
        expect(editSince).not.toHaveBeenCalled();
        c.showPulled(CHANGES, null);
        expect(c.state.pulled).not.toBeNull();
    });

    it("the banner's ✕ is a button named Fermer", () => {
        const tpl = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../components/note/note_component.ts"), "utf-8");
        const start = tpl.indexOf('class="note-pulled-banner"');
        const banner = tpl.slice(start, tpl.indexOf("</div>", tpl.indexOf('class="note-pulled-banner__actions"', start)));
        const close = banner.match(/<button[^>]*class="note-pulled-banner__close"[^>]*>/);
        expect(close).not.toBeNull();
        expect(close![0]).toContain('type="button"');
        expect(close![0]).toContain(`t-att-aria-label="t('button.close')"`);
        expect(close![0]).toContain('t-on-click="dismissPulled"');
    });

    it("a save after the pull withdraws Annuler", async () => {
        const { c } = screen(note(PULLED(), "Plan 2"), CHANGES);
        await c.reloadPulledFields();
        expect(c.state.pulled.undo).not.toBeNull();
        await c.saveNoteData();
        expect(c.state.pulled.undo).toBeNull();
    });

    it("a keystroke while a save is under way withdraws Annuler at once", async () => {
        const { c, editSince } = screen(note(PULLED(), "Plan 2"), CHANGES);
        await c.reloadPulledFields();
        // A save started before the keystroke and not finished yet
        let finish!: () => void;
        c._saving = new Promise<void>((done) => { finish = done; });
        c.state.note.entries[0].params.text = "Maman, typed";
        const saved = c.saveNoteData();
        expect(c.state.pulled.undo).toBeNull();
        await c.undoPull();
        expect(c.state.note.entries[0].params.text).toBe("Maman, typed");
        finish();
        await saved;
        expect((editSince.mock.lastCall![1].entries[0].params as NoteEntryTextParams).text).toBe("Maman, typed");
    });

    it("tags the tag manager saved withdraw Annuler, other notes' do not", async () => {
        const { c } = screen(note(PULLED(), "Plan 2"), CHANGES);
        await c.reloadPulledFields();
        c.takeTagsSaved({ noteId: "n2", tagIds: ["t9"] });
        expect(c.state.pulled.undo).not.toBeNull();
        expect(c.state.note.tags).toEqual([]);
        c.takeTagsSaved({ noteId: "n1", tagIds: ["t1"] });
        expect(c.state.note.tags).toEqual(["t1"]);
        expect(c.state.pulled.undo).toBeNull();
        await c.undoPull();
        expect(c.state.note.tags).toEqual(["t1"]);
    });

    it("a note opened with pulled changes shows them without Annuler", async () => {
        const { c, setNotePulledChanges } = screen(note(PULLED(), "Plan 2"), CHANGES);
        await c.getNote();
        expect(c.state.pulled).toMatchObject({ ids: ["e4"], title: true, undo: null });
        expect(c.state.pulledGlow).toEqual(["e4"]);
        expect(setNotePulledChanges).toHaveBeenCalledWith("n1", null);
    });

    it("a failure to read the changes leaves the note as it is", async () => {
        const { c } = screen(note(PULLED(), "Plan 2"), CHANGES);
        c.env.databaseService.getNotePulledChanges = vi.fn(async () => { throw new Error("no column"); });
        await c.reloadPulledFields();
        expect(ids(c.state.note)).toEqual(["e4", "e1", "e2", "e3"]);
        expect(c.state.pulled).toBeNull();
    });

    it("leaving the screen stops the banner's timers", async () => {
        const { c } = screen(note(PULLED(), "Plan 2"), CHANGES);
        await c.reloadPulledFields();
        c.stopPulledTimers();
        expect(vi.getTimerCount()).toBe(0);
    });

    it("the banner sits in a status region the screen always renders", () => {
        // The suite's Owl stub keeps no template: the source holds it
        const tpl = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../components/note/note_component.ts"), "utf-8");
        const region = tpl.indexOf('class="note-pulled-region" role="status"');
        expect(region).toBeGreaterThan(tpl.indexOf('t-foreach="state.dateProposals"'));
        const banner = tpl.indexOf('t-if="state.pulled"', region);
        expect(banner).toBeGreaterThan(region);
        const block = tpl.slice(region, tpl.indexOf("<NoteContentComponent", region));
        expect(block).toContain("t('note_pulled.see')");
        expect(block).toMatch(/t-if="state\.pulled\.undo"[^>]*>|<t t-if="state\.pulled\.undo">/);
        expect(block.slice(block.indexOf('t-if="state.pulled.undo"'))).toContain("t('note_pulled.undo')");
        expect(block).toContain("state.pulledNotice");
        expect(tpl).toContain('pulledIds="state.pulledGlow"');
        expect(tpl).toContain('pulledTitle="state.pulledGlowTitle"');
    });
});
