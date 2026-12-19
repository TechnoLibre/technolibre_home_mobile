import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Note, NoteEntryTrackParams } from "../models/note";
import type { DataMapInput } from "../services/dataMap";
import type { NoteLink, OutboxOp, OutboxStatus, ServerCapability } from "../services/databaseService";
import { TRACK_SERVER_REFUSED, TRACK_UNREACHABLE, TRACK_UPLOAD } from "../services/map/trackSync";
import { trackSignature } from "../services/map/trackOdoo";
import { trackWhy } from "../components/track_menu/trackWhy";

const A = "https://odoo.example.com|admin|mydb";
const NOW = Date.parse("2026-01-02T12:00:00.000Z");
const P: NoteEntryTrackParams = {
    name: "Tour", state: "done", startedAt: 1, endedAt: 2, distanceM: 1, elapsedS: 1, movingS: 1, pointCount: 3, bbox: null,
};
const NOTE: Note = { id: "n1", title: "Visite", done: false, archived: false, pinned: false, tags: [], entries: [{ id: "e1", type: "track", params: P }] };
const op = (status: OutboxStatus, over: Partial<OutboxOp> = {}): OutboxOp => ({
    id: "op-1", clientUuid: "u-1", noteId: "e1", configId: A, kind: TRACK_UPLOAD, params: { noteId: "n1" }, status,
    attempts: 0, nextAttemptAt: null, lastError: null, dependsOn: null,
    createdAt: "2026-01-02T11:40:00.000Z", updatedAt: "2026-01-02T11:40:00.000Z", ...over,
});
/** The note n1 linked to project.task 41 on A: its tracks go there. */
const TASK: NoteLink = {
    id: "l1", noteId: "n1", configId: A, model: "project.task", resId: 41, kind: "create",
    remoteState: "ok", createdAt: "2026-01-01T00:00:00.000Z", lastSyncedAt: null, params: {},
};
const input = (over: Partial<DataMapInput> = {}): DataMapInput => ({
    notes: [NOTE], syncRows: [], links: [TASK], ops: [], uploads: [], liveConfigIds: [A], geoTrackMissing: [],
    trackUploadEnabled: true, syncStopped: new Map(), now: NOW, ...over,
});
const why = (over: Partial<DataMapInput> = {}, online = true, probes = new Map<string, ServerCapability>()) =>
    trackWhy({ input: input(over), entryId: "e1", online, probes, time: (iso) => iso.slice(11, 16) });

beforeEach(() => {
    vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "app_lang" ? "fr" : null), setItem: () => {}, removeItem: () => {} });
});

describe("trackWhy", () => {
    it("a queued row: since when, and Envoyer maintenant", () => {
        expect(why({ ops: [op("queued")] })).toEqual({
            lines: ["odoo.example.com : dans la file d'envoi depuis 11:40 ; elle part au prochain envoi."],
            steps: ["send_now"], servers: [],
        });
    });

    it("a failed row: its tries, its error, its next try; Envoyer maintenant and Revérifier", () => {
        const failed = op("failed", { attempts: 2, lastError: "Failed to fetch", nextAttemptAt: "2026-01-02T12:05:00.000Z" });
        expect(why({ ops: [failed] })).toEqual({
            lines: [
                "odoo.example.com : le dernier essai a échoué (2 essais) : Failed to fetch",
                "Prochaine tentative à 12:05.",
            ],
            steps: ["send_now", "recheck"], servers: [A],
        });
    });

    it("a failed row whose retry time is past goes at the next send", () => {
        const failed = op("failed", { attempts: 1, lastError: "Failed to fetch", nextAttemptAt: "2026-01-02T11:00:00.000Z" });
        expect(why({ ops: [failed] }).lines[1]).toBe("Elle repart au prochain envoi.");
    });

    it("a row failed once says one try, in both languages", () => {
        const failed = op("failed", { attempts: 1, lastError: "Failed to fetch" });
        expect(why({ ops: [failed] }).lines[0]).toBe("odoo.example.com : le dernier essai a échoué (1 essai) : Failed to fetch");
        vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "app_lang" ? "en" : null), setItem: () => {}, removeItem: () => {} });
        expect(why({ ops: [failed] }).lines[0]).toBe("odoo.example.com: the last try failed (1 try): Failed to fetch");
    });

    it("a signature Odoo refused: its message; Envoyer maintenant, Revérifier, Réglages du serveur", () => {
        const refused = { entryId: "e1", configId: A, remoteId: null, sig: null, refusedSig: trackSignature(P), error: "Accès refusé", updatedAt: "2026-01-02T11:00:00.000Z" };
        expect(why({ uploads: [refused] })).toEqual({
            lines: ["odoo.example.com : Odoo a refusé la trace : Accès refusé"],
            steps: ["send_now", "recheck", "server_settings"], servers: [A],
        });
    });

    it("upload off, the note's task pending: it waits for the note's sync", () => {
        expect(why({ trackUploadEnabled: false, syncRows: [{ id: "n1", perServer: { [A]: "pending" } }] })).toEqual({
            lines: [
                "L'envoi des traces est coupé dans Réglages de la carte.",
                "odoo.example.com : elle part avec la synchro de sa note « Visite », pas encore faite.",
            ],
            steps: ["note_sync", "map_settings"], servers: [],
        });
    });

    it("offline, not queued yet: both said", () => {
        expect(why({}, false)).toEqual({
            lines: [
                "Le téléphone est hors ligne : rien ne part avant le retour du réseau.",
                "odoo.example.com : pas encore dans la file d'envoi ; elle y entre au prochain envoi.",
            ],
            steps: ["send_now"], servers: [],
        });
    });

    it("a failed probe of the server is a cause of its own", () => {
        const probe: ServerCapability = {
            configId: A, model: "geo.track", exists: true, canRead: null, canCreate: null, canWrite: null,
            hasActivities: false, hasChatter: false, fields: {}, odooVersion: 18, probedAt: "2026-01-02T11:00:00.000Z",
            error: "Session expirée",
        };
        const w = why({ ops: [op("queued")] }, true, new Map([[A, probe]]));
        expect(w.lines).toContain("odoo.example.com : la dernière vérification du serveur a échoué : Session expirée");
        expect(w.steps).toEqual(["send_now", "recheck"]);
        expect(w.servers).toEqual([A]);
    });

    it("a note synced with no server: the track stays on the phone, the note's sync is what to do", () => {
        expect(why({ links: [] })).toEqual({
            lines: ["Sa note « Visite » n'est synchronisée avec aucun serveur : la trace reste sur ce téléphone. Synchronisez la note pour l'envoyer."],
            steps: ["note_sync"], servers: [],
        });
        vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "app_lang" ? "en" : null), setItem: () => {}, removeItem: () => {} });
        expect(why({ links: [] }, false).lines).toEqual([
            "Its note « Visite » syncs with no server: the track stays on this phone. Sync the note to send it.",
        ]);
    });

    it("a note chosen for the server, its sync pending there with no link yet: the track waits for that sync", () => {
        const notePush = op("failed", {
            id: "op-n", noteId: "n1", kind: "task.create", attempts: 32, lastError: "Failed to fetch", params: {},
        });
        const pending = { links: [], syncRows: [{ id: "n1", perServer: { [A]: "pending" as const } }], ops: [notePush] };
        expect(why(pending)).toEqual({
            lines: ["odoo.example.com : elle part avec la synchro de sa note « Visite », pas encore faite."],
            steps: ["note_sync"], servers: [],
        });
        vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "app_lang" ? "en" : null), setItem: () => {}, removeItem: () => {} });
        expect(why(pending).lines).toEqual(["odoo.example.com: it goes with the sync of its note « Visite », not done yet."]);
    });

    it("a note in error or in conflict there, or with only a queued push, waits the same way", () => {
        const line = "odoo.example.com : elle part avec la synchro de sa note « Visite », pas encore faite.";
        expect(why({ links: [], syncRows: [{ id: "n1", perServer: { [A]: "error" } }] }).lines).toEqual([line]);
        expect(why({ links: [], syncRows: [{ id: "n1", perServer: { [A]: "conflict" } }] }).lines).toEqual([line]);
        const push = op("queued", { id: "op-n", noteId: "n1", kind: "task.create", params: {} });
        expect(why({ links: [], ops: [push] }).lines).toEqual([line]);
    });

    it("« Synchroniser toutes les notes » sends an unlinked note's track: it is no longer local", () => {
        expect(why({ links: [], syncAllTarget: A }).lines).toEqual([
            "odoo.example.com : pas encore dans la file d'envoi ; elle y entre au prochain envoi.",
        ]);
    });

    it("a server out of reach reads « Serveur injoignable », retried as usual", () => {
        const failed = op("failed", { attempts: 32, lastError: TRACK_UNREACHABLE, nextAttemptAt: "2026-01-02T12:30:00.000Z" });
        expect(why({ ops: [failed] })).toEqual({
            lines: [
                "odoo.example.com : le dernier essai a échoué (32 essais) : Serveur injoignable",
                "Prochaine tentative à 12:30.",
            ],
            steps: ["send_now", "recheck"], servers: [A],
        });
    });

    it("a connection the server refused: its reason; Revérifier and Réglages du serveur, no retry", () => {
        const blocked = op("blocked", {
            attempts: 1, lastError: "Access Denied", params: { noteId: "n1", blockedReason: TRACK_SERVER_REFUSED },
        });
        expect(why({ ops: [blocked] })).toEqual({
            lines: ["odoo.example.com : le serveur a refusé la connexion : Access Denied"],
            steps: ["recheck", "server_settings"], servers: [A],
        });
    });

    it("no cause in the data: the sheet says the cause is unknown", () => {
        const sent = { entryId: "e1", configId: A, remoteId: 7, sig: trackSignature(P), refusedSig: null, error: null, updatedAt: "2026-01-02T11:00:00.000Z" };
        expect(why({ uploads: [sent] })).toEqual({
            lines: ["Cause inconnue : ni la file d'envoi, ni les réglages, ni les vérifications du serveur ne l'expliquent."],
            steps: ["send_now"], servers: [],
        });
    });
});
