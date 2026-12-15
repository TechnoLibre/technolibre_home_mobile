import { describe, expect, it } from "vitest";

import type { NoteLink, OutboxOp, OutboxStatus, PerServerSyncStatus } from "../services/databaseService";
import type { Note } from "../models/note";
import type { DataMapInput } from "../services/dataMap";
import { noteWhere } from "../services/dataMap";
import { ACTIVITY_CREATE, INVOICE_CREATE, LEAD_CREATE } from "../services/syncService";
import { noteSyncServers, odooRecordWebUrl, targetKindOfModel } from "../services/noteSyncSheet";

const C1 = "https://erp.example.com|admin|db1";
const NOW = Date.parse("2026-01-02T12:00:00.000Z");

const note = (): Note => ({ id: "n1", title: "Visite", done: false, archived: false, pinned: false, tags: [], entries: [] });

let seq = 0;

/** An ok "create" link of n1 on C1 to `model` `resId`. */
function link(model: string, resId: number, over: Partial<NoteLink> = {}): NoteLink {
    seq++;
    return {
        id: `link-${seq}`, noteId: "n1", configId: C1, model, resId, kind: "create",
        remoteState: "ok", createdAt: "2026-01-01T00:00:00.000Z", lastSyncedAt: null, params: {},
        ...over,
    };
}

/** An outbox row of n1 on C1. */
function op(kind: string, status: OutboxStatus, params: Record<string, any> = {}): OutboxOp {
    seq++;
    const at = new Date(Date.parse("2026-01-01T00:00:00.000Z") + seq * 1000).toISOString();
    return {
        id: `op-${seq}`, clientUuid: `uuid-${seq}`, noteId: "n1", configId: C1, kind, params, status,
        attempts: 1, nextAttemptAt: null, lastError: null, dependsOn: null, createdAt: at, updatedAt: at,
    };
}

/** The snapshot: n1, server C1 live, its per-server status there, its links and rows. */
function input(links: NoteLink[], status: PerServerSyncStatus | null, ops: OutboxOp[] = []): DataMapInput {
    return {
        notes: [note()],
        syncRows: [{ id: "n1", perServer: status ? { [C1]: status } : {} }],
        links, ops, uploads: [], liveConfigIds: [C1], geoTrackMissing: [], trackUploadEnabled: true, syncStopped: new Map(), now: NOW,
    };
}

const TASK = () => link("project.task", 5);
const LEAD = () => link("crm.lead", 9);

describe("odooRecordWebUrl", () => {
    it("odooRecordWebUrl: /odoo/<model>/<id> from 18, /web# before or unknown", () => {
        expect(odooRecordWebUrl("https://erp.example.com/", "project.task", 12, "18.0")).toBe("https://erp.example.com/odoo/project.task/12");
        expect(odooRecordWebUrl("erp.example.com", "crm.lead", 3, "17.0")).toBe("https://erp.example.com/web#id=3&model=crm.lead&view_type=form");
        expect(odooRecordWebUrl("https://erp.example.com", "crm.lead", 3, "")).toBe("https://erp.example.com/web#id=3&model=crm.lead&view_type=form");
    });
});

describe("targetKindOfModel", () => {
    it("targetKindOfModel maps each target model to its kind", () => {
        expect([targetKindOfModel("project.task"), targetKindOfModel("crm.lead"), targetKindOfModel("account.move"), targetKindOfModel("res.partner")])
            .toEqual(["task", "lead", "invoice", null]);
    });
});

describe("noteSyncServers", () => {
    it("kindLabel names the record by its target kind, an activity as Activité", () => {
        const data = input([
            TASK(), LEAD(), link("account.move", 4),
            link("mail.activity", 11, { kind: "activity", params: { resModel: "project.task", resId: 5, resName: "Visite" } }),
        ], "synced");
        expect(noteSyncServers(data, "n1")[0].records.map((r) => r.kindLabel))
            .toEqual(["Tâche", "Opportunité", "Brouillon de facture", "Activité"]);
    });

    it("a message link is not listed, nor a dismissed one", () => {
        const data = input([
            TASK(), link("mail.message", 30, { kind: "message" }), link("crm.lead", 8, { remoteState: "dismissed" }),
        ], "synced");
        expect(noteSyncServers(data, "n1")[0].records.map((r) => r.resId)).toEqual([5]);
    });

    it("noteSyncServers: one row per live server, conflict read from the per-server status", () => {
        expect(noteSyncServers(input([TASK(), LEAD()], "conflict"), "n1")).toEqual([{
            configId: C1, server: "erp.example.com", state: "conflict",
            records: [
                expect.objectContaining({ model: "project.task", resId: 5, kindLabel: "Tâche", open: true }),
                expect.objectContaining({ model: "crm.lead", resId: 9, kindLabel: "Opportunité", open: true }),
            ],
        }]);
    });

    it("a server where the note has nothing is not listed", () => {
        const data = { ...input([TASK()], "synced"), liveConfigIds: [C1, "https://other.example.com|admin|db2"] };
        expect(noteSyncServers(data, "n1").map((s) => s.configId)).toEqual([C1]);
    });

    it("each record carries its own state", () => {
        const conflicted = link("project.task", 5, { params: { conflict: [{ field: "name" }] } });
        expect(noteSyncServers(input([conflicted, LEAD()], "pending"), "n1")[0].records.map((r) => [r.resId, r.state]))
            .toEqual([[5, "conflict"], [9, "pending"]]);
        // a blocked outbox row of the note naming lead 9 on C1 → lead 9 "error"
        const blocked = input([TASK(), LEAD()], "pending", [op(LEAD_CREATE, "blocked")]);
        expect(noteSyncServers(blocked, "n1")[0].records.map((r) => [r.resId, r.state])).toEqual([[5, "pending"], [9, "error"]]);
        const named = input([TASK(), LEAD()], "synced", [op("record.write", "failed", { model: "crm.lead", resId: 9 })]);
        expect(noteSyncServers(named, "n1")[0].records.map((r) => [r.resId, r.state])).toEqual([[5, "synced"], [9, "error"]]);
    });

    it("an activity's row names the record it goes on, not that record: the task stays synced", () => {
        const data = input([TASK(), link("mail.activity", 11, { kind: "activity" })], "synced",
            [op(ACTIVITY_CREATE, "blocked", { resModel: "project.task", resId: 5 })]);
        expect(noteSyncServers(data, "n1")[0].records.map((r) => [r.resId, r.state])).toEqual([[5, "synced"], [11, "error"]]);
    });

    it("a waiting row of another record leaves this one synced", () => {
        const data = input([TASK(), link("account.move", 4)], null, [op(INVOICE_CREATE, "queued")]);
        expect(noteSyncServers(data, "n1")[0].records.map((r) => [r.resId, r.state])).toEqual([[5, "synced"], [4, "pending"]]);
    });

    it("a record deleted in Odoo is listed in error, without an Odoo ↗ button", () => {
        const data = input([TASK(), link("crm.lead", 9, { remoteState: "deleted" })], "synced");
        expect(noteSyncServers(data, "n1")[0].records.map((r) => [r.resId, r.state, r.open]))
            .toEqual([[5, "synced", true], [9, "error", false]]);
    });

    it("name and last sync come from the link", () => {
        const data = input([link("project.task", 5, {
            params: { base: { remote: { title: "Tournée" } } }, lastSyncedAt: "2026-01-01T10:00:00.000Z",
        })], "synced");
        expect(noteSyncServers(data, "n1")[0].records[0]).toMatchObject({ name: "Tournée", lastSyncedAt: "2026-01-01T10:00:00.000Z" });
    });

    it("an edit after stop leaves noteWhere/noteSyncServers without pending", () => {
        // a stopped note edited after the stop: perServer {} (markNotePendingForConfigs skipped it)
        const data = input([TASK(), LEAD()], null);
        expect(noteWhere(data, "n1").places.map((p) => p.state)).not.toContain("pending");
        expect(noteSyncServers(data, "n1").flatMap((s) => [s.state, ...s.records.map((r) => r.state)])).not.toContain("pending");
    });
});
