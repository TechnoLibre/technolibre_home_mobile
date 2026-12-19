import { describe, expect, it } from "vitest";

import type { Note, NoteEntry, NoteEntryTrackParams } from "../models/note";
import type { DataMapInput } from "../services/dataMap";
import type { NoteLink } from "../services/databaseService";
import { moveCandidates, moveConfirmLines, noteRecency } from "../components/track_menu/trackMoveModel";

const A = "https://odoo.example.com|admin|mydb";
const B = "https://other.example.com|admin|otherdb";
const NOW = Date.parse("2026-01-02T12:00:00.000Z");
const P: NoteEntryTrackParams = {
    name: "Tour", state: "done", startedAt: Date.parse("2026-02-01T00:00:00.000Z"), endedAt: null,
    distanceM: 1, elapsedS: 1, movingS: 1, pointCount: 3, bbox: null,
};
const track = (id: string, over: Partial<NoteEntryTrackParams> = {}): NoteEntry => ({ id, type: "track", params: { ...P, ...over } });
const note = (id: string, title: string, over: Partial<Note> = {}): Note =>
    ({ id, title, done: false, archived: false, pinned: false, tags: [], entries: [], ...over });
const link = (noteId: string, configId: string, resId: number, params: Record<string, any> = {}): NoteLink => ({
    id: `l-${noteId}-${resId}`, noteId, configId, model: "project.task", resId, kind: "create",
    remoteState: "ok", createdAt: "2026-01-01T00:00:00.000Z", lastSyncedAt: null, params,
});
const input = (over: Partial<DataMapInput> = {}): DataMapInput => ({
    notes: [note("n1", "Visite", { entries: [track("e1")] }), note("n2", "Chantier")],
    syncRows: [], links: [], ops: [], uploads: [], liveConfigIds: [A], geoTrackMissing: [],
    trackUploadEnabled: true, syncStopped: new Map(), now: NOW, ...over,
});
const LAST = "Dans Odoo, tout change à la prochaine synchro des deux notes. Pour revenir en arrière, déplacez-la de nouveau.";

describe("moveCandidates", () => {
    const notes = [
        note("n1", "Visite"),
        note("n2", "Chantier", { date: "2026-01-01T00:00:00.000Z" }),
        note("n3", "Été au chalet", { date: "2026-03-01T00:00:00.000Z" }),
        note("n4", "Archivée", { archived: true, date: "2026-04-01T00:00:00.000Z" }),
        note("n5", "Sans date", { entries: [track("e5")] }),
        note("n6", "Vide"),
        note("n7", "Vide aussi"),
    ];

    it("most recent first, without the track's note nor archived notes; undated last, later rows first", () => {
        expect(moveCandidates(notes, "n1", "").map((n) => n.id)).toEqual(["n3", "n5", "n2", "n7", "n6"]);
    });

    it("the search ignores case and accents", () => {
        expect(moveCandidates(notes, "n1", "ete").map((n) => n.id)).toEqual(["n3"]);
        expect(moveCandidates(notes, "n1", "CHANT").map((n) => n.id)).toEqual(["n2"]);
    });

    it("at most max notes", () => {
        expect(moveCandidates(notes, "n1", "", 2)).toHaveLength(2);
    });

    it("recency reads the note's date and its tracks' times", () => {
        expect(noteRecency(note("x", "x"))).toBe(0);
        expect(noteRecency(note("x", "x", { entries: [track("e", { endedAt: Date.parse("2026-05-01T00:00:00.000Z") })] })))
            .toBe(Date.parse("2026-05-01T00:00:00.000Z"));
    });
});

describe("moveConfirmLines", () => {
    it("detached from the old note's task, tied to the new note's task", () => {
        const data = input({ links: [link("n1", A, 41, { trackLinks: { e1: 7 } }), link("n2", A, 42)] });
        expect(moveConfirmLines(data, "e1", { noteId: "n2", title: "Chantier" })).toEqual([
            "Elle quitte « Visite » et s'ajoute à la fin de « Chantier », avec la même identité : rien n'est copié.",
            "odoo.example.com : détachée de la tâche #41.",
            "odoo.example.com : rattachée à la tâche #42.",
            LAST,
        ]);
    });

    it("to a new note: tied to nothing, a copy on a server it will not send to stays", () => {
        const data = input({
            liveConfigIds: [A, B],
            uploads: [{ entryId: "e1", configId: B, remoteId: 7, sig: "s", refusedSig: null, error: null, updatedAt: "2026-01-01T00:00:00.000Z" }],
        });
        expect(moveConfirmLines(data, "e1", { noteId: null, title: "Tour" })).toEqual([
            "Elle quitte « Visite » et s'ajoute à la fin de « Tour », avec la même identité : rien n'est copié.",
            "« Tour » n'est liée à aucune tâche ni opportunité : la trace n'y est rattachée à rien.",
            "other.example.com : la copie reste dans Odoo, détachée.",
            LAST,
        ]);
    });

    it("to a note synced with no server, a copy stays; « Synchroniser toutes les notes » keeps sending there", () => {
        const copy = { entryId: "e1", configId: A, remoteId: 7, sig: "s", refusedSig: null, error: null, updatedAt: "2026-01-01T00:00:00.000Z" };
        const stays = "odoo.example.com : la copie reste dans Odoo, détachée.";
        expect(moveConfirmLines(input({ uploads: [copy] }), "e1", { noteId: "n2", title: "Chantier" })).toContain(stays);
        expect(moveConfirmLines(input({ uploads: [copy], syncAllTarget: A }), "e1", { noteId: "n2", title: "Chantier" }))
            .not.toContain(stays);
        expect(moveConfirmLines(input({ uploads: [copy], syncAllTarget: A }), "e1", { noteId: null, title: "Tour" }))
            .not.toContain(stays);
    });

    it("the old note's sync is stopped: its task keeps the track; the new note's is: not sent", () => {
        const stopped = input({
            links: [link("n1", A, 41, { trackLinks: { e1: 7 } })],
            syncStopped: new Map([["n1", "keep"]]),
        });
        expect(moveConfirmLines(stopped, "e1", { noteId: "n2", title: "Chantier" })[1])
            .toBe("odoo.example.com : reste rattachée à la tâche #41, la synchro de « Visite » étant arrêtée.");
        const target = input({ syncStopped: new Map([["n2", "keep"]]) });
        expect(moveConfirmLines(target, "e1", { noteId: "n2", title: "Chantier" })[1])
            .toBe("La synchro de « Chantier » est arrêtée : la trace n'est plus envoyée.");
    });

    const COPY_A = { entryId: "e1", configId: A, remoteId: 7, sig: "s", refusedSig: null, error: null, updatedAt: "2026-01-01T00:00:00.000Z" };
    const HELD = "La trace est retenue hors d'Odoo : elle n'est rattachée à rien dans « Chantier » et n'est plus envoyée.";
    const tied = (lines: string[]) => lines.filter((l) => l.includes("rattachée à la tâche"));

    it("the new note's sync is stopped with « remove »: the copy is announced as removed, not kept", () => {
        const data = input({ links: [link("n2", A, 42)], uploads: [COPY_A], syncStopped: new Map([["n2", "remove"]]) });
        expect(moveConfirmLines(data, "e1", { noteId: "n2", title: "Chantier" })).toEqual([
            "Elle quitte « Visite » et s'ajoute à la fin de « Chantier », avec la même identité : rien n'est copié.",
            "La synchro de « Chantier » est arrêtée : la trace n'est plus envoyée.",
            "odoo.example.com : la copie sera retirée d'Odoo.",
            LAST,
        ]);
    });

    it("a track held « keep » is tied to nothing in a note linked to a task; its copy stays", () => {
        const data = input({
            notes: [note("n1", "Visite", { entries: [track("e1", { odooHold: "keep" })] }), note("n2", "Chantier")],
            links: [link("n2", A, 42)], uploads: [COPY_A],
        });
        const lines = moveConfirmLines(data, "e1", { noteId: "n2", title: "Chantier" });
        expect(lines).toEqual([
            "Elle quitte « Visite » et s'ajoute à la fin de « Chantier », avec la même identité : rien n'est copié.",
            HELD,
            "odoo.example.com : la copie reste dans Odoo, détachée.",
            LAST,
        ]);
        expect(tied(lines)).toEqual([]);
    });

    it("a track held « remove » is tied to nothing; its copy is announced as removed", () => {
        const data = input({
            notes: [note("n1", "Visite", { entries: [track("e1", { odooHold: "remove" })] }), note("n2", "Chantier")],
            links: [link("n2", A, 42)], uploads: [COPY_A],
        });
        const lines = moveConfirmLines(data, "e1", { noteId: "n2", title: "Chantier" });
        expect(lines).toEqual([
            "Elle quitte « Visite » et s'ajoute à la fin de « Chantier », avec la même identité : rien n'est copié.",
            HELD,
            "odoo.example.com : la copie sera retirée d'Odoo.",
            LAST,
        ]);
        expect(tied(lines)).toEqual([]);
    });

    it("without a server, only the move itself", () => {
        expect(moveConfirmLines(input({ liveConfigIds: [] }), "e1", { noteId: "n2", title: "Chantier" })).toEqual([
            "Elle quitte « Visite » et s'ajoute à la fin de « Chantier », avec la même identité : rien n'est copié.",
        ]);
    });
});
