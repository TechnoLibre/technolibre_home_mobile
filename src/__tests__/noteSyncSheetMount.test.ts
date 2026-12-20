// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the sheet on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("../plugins/cardActionsPlugin", () => ({
    CardActions: { openUrl: vi.fn(async () => undefined) },
    cardActionsAvailable: vi.fn(() => true),
}));
vi.mock("../services/dataMap", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../services/dataMap")>()),
    loadDataMapInput: vi.fn(),
}));

import { EventBus, mount } from "@odoo/owl";
import { NoteSyncSheetComponent } from "../components/note/sync_sheet/note_sync_sheet_component";
import { Events } from "../constants/events";
import { t } from "../i18n";
import type { Note } from "../models/note";
import type { NoteLink, NoteSyncStop, PerServerSyncStatus } from "../services/databaseService";
import type { DataMapInput } from "../services/dataMap";
import { loadDataMapInput } from "../services/dataMap";
import { ServerUnreachableError } from "../services/odoo/odooRpcClient";
import { CardActions, cardActionsAvailable } from "../plugins/cardActionsPlugin";

const URL_ = "https://erp.example.com";
const C1 = `${URL_}|admin|db1`;
const NOW = Date.parse("2026-01-02T12:00:00.000Z");

let host: HTMLElement;
let app: { destroy(): void } | null;
let env: any;
let stop: NoteSyncStop | null;
let onClose: ReturnType<typeof vi.fn>;
let onChanged: ReturnType<typeof vi.fn>;

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => {
    for (let i = 0; i < 4; i++) await flush();
};

const note = (): Note => ({ id: "n1", title: "Visite", done: false, archived: false, pinned: false, tags: [], entries: [] });

function link(model: string, resId: number, over: Partial<NoteLink> = {}): NoteLink {
    return {
        id: `link-${model}-${resId}`, noteId: "n1", configId: C1, model, resId, kind: "create",
        remoteState: "ok", createdAt: "2026-01-01T00:00:00.000Z", lastSyncedAt: null, params: {}, ...over,
    };
}

/** The snapshot loadDataMapInput reads: n1 with a task 5 and a lead 9 on C1. */
function input(status: PerServerSyncStatus | null = "synced", links: NoteLink[] = [link("project.task", 5), link("crm.lead", 9)]): DataMapInput {
    return {
        notes: [note()], syncRows: [{ id: "n1", perServer: status ? { [C1]: status } : {} }],
        links, ops: [], uploads: [], liveConfigIds: [C1], geoTrackMissing: [], trackUploadEnabled: true, syncStopped: new Map(), now: NOW,
    };
}

/** The popstate of the choice sheet's back over its own history entry. */
function popSheet() {
    const rest = { ...(window.history.state ?? {}) };
    delete rest.actionSheet;
    window.history.replaceState(rest, "");
    window.dispatchEvent(new PopStateEvent("popstate", { state: rest }));
}

const action = (id: string) => host.querySelector<HTMLButtonElement>(`.note-sync-sheet__action[data-id="${id}"]`);
const item = (id: string) => host.querySelector<HTMLElement>(`[role="menuitem"][data-id="${id}"]`)!;
const status = () => host.querySelector<HTMLElement>('.note-sync-sheet__result[role="status"]')!;

async function mountSheet(extra: Record<string, unknown> = {}) {
    const c: any = await mount(NoteSyncSheetComponent as any, host, {
        env, props: { noteId: "n1", onClose, onChanged, ...extra },
    } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await settle();
}

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    vi.spyOn(window.history, "back").mockImplementation(() => {});
    window.history.replaceState({}, "");
    stop = null;
    onClose = vi.fn();
    onChanged = vi.fn();
    const bus = new EventBus();
    vi.spyOn(bus, "trigger");
    env = {
        eventBus: bus,
        databaseService: {
            getNoteSyncStop: vi.fn(async () => stop),
            getSyncHistory: vi.fn(async () => []),
            getAllTags: vi.fn(async () => []),
            getNotePerServerStatus: vi.fn(async () => ({ [C1]: "pending" })),
            setNotePerServerStatus: vi.fn(async () => undefined),
            refreshNoteSyncStatus: vi.fn(async () => undefined),
        },
        noteService: { getNotes: vi.fn(async () => [note()]) },
        appService: {
            getApps: vi.fn(async () => [{
                url: URL_, username: "admin", password: "pw", database: "db1", authMode: "password", odooVersion: "18.0",
            }]),
        },
        syncService: {
            stopNoteSync: vi.fn(async () => undefined),
            resumeNoteSync: vi.fn(async () => undefined),
            pullNote: vi.fn(async () => ({ changed: true, read: 2, conflicts: 0 })),
            conflictsOf: vi.fn(async () => [{
                linkId: "link-project.task-5", configId: C1, model: "project.task", resId: 5,
                fields: { title: { mine: "Mine", theirs: "Theirs" } }, base: {},
            }]),
            resolveConflict: vi.fn(async () => undefined),
            pushNoteQueued: vi.fn(async () => undefined),
        },
    };
    vi.mocked(loadDataMapInput).mockReset().mockImplementation(async () => input());
    vi.mocked(CardActions.openUrl).mockClear();
    vi.mocked(cardActionsAvailable).mockReturnValue(true);
    host = document.createElement("div");
    document.body.appendChild(host);
    app = null;
});

afterEach(() => {
    app?.destroy();
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("Note sync ⋯ sheet", () => {
    it("is titled Synchro de cette note, lists the server and its records", async () => {
        await mountSheet();
        expect(host.querySelector("h2")!.textContent).toBe(t("note_sync.title"));
        expect(host.textContent).toContain("erp.example.com");
        expect([...host.querySelectorAll(".note-sync-sheet__record")]).toHaveLength(2);
        expect(env.databaseService.getNoteSyncStop).toHaveBeenCalledWith("n1");
    });

    it("each linked record has an Odoo ↗ button that opens it in the browser", async () => {
        await mountSheet();
        const open = host.querySelector<HTMLButtonElement>(".note-sync-sheet__open")!;
        expect(open.getAttribute("aria-label")).toBe(t("note_sync.open_record", { kind: "Tâche", id: 5 }));
        open.click(); await settle();
        expect(CardActions.openUrl).toHaveBeenCalledWith({ url: "https://erp.example.com/odoo/project.task/5" });
    });

    it("off Android, Odoo ↗ opens a new window", async () => {
        vi.mocked(cardActionsAvailable).mockReturnValue(false);
        const winOpen = vi.spyOn(window, "open").mockImplementation(() => null);
        await mountSheet();
        host.querySelector<HTMLButtonElement>(".note-sync-sheet__open")!.click(); await settle();
        expect(winOpen).toHaveBeenCalledWith("https://erp.example.com/odoo/project.task/5", "_blank");
        expect(CardActions.openUrl).not.toHaveBeenCalled();
    });

    it("each record row shows its own state", async () => {
        vi.mocked(loadDataMapInput).mockImplementation(async () => input("pending", [
            link("project.task", 5, { params: { conflict: [{ field: "name" }] } }), link("crm.lead", 9),
        ]));
        await mountSheet();
        const rows = [...host.querySelectorAll<HTMLElement>(".note-sync-sheet__record")];
        expect(rows.map((r) => r.querySelector(".note-sync-sheet__state")!.textContent)).toEqual(["En conflit", "En attente"]);
    });

    it("a deleted record has no Odoo ↗ button", async () => {
        vi.mocked(loadDataMapInput).mockImplementation(async () => input("synced", [
            link("project.task", 5, { remoteState: "deleted" }),
        ]));
        await mountSheet();
        expect(host.querySelector(".note-sync-sheet__open")).toBeNull();
        expect(host.querySelector(".note-sync-sheet__state")!.textContent).toBe("En erreur");
    });

    it("Ne plus synchroniser asks Garder / Retirer, Garder stops with keep", async () => {
        await mountSheet();
        action("stop")!.click(); await settle();
        expect(host.querySelector(".action-sheet h2")!.textContent).toBe(t("note_sync.stop_title"));
        expect(host.querySelector(".action-sheet__text")!.textContent).toBe(t("note_sync.stop_text"));
        expect(item("keep").textContent).toContain(t("note_sync.keep"));
        expect(item("remove").textContent).toContain(t("note_sync.remove"));
        stop = { at: "2026-01-02T12:00:00.000Z", mode: "keep", removed: [] };
        item("keep").click(); popSheet(); await settle();
        expect(env.syncService.stopNoteSync).toHaveBeenCalledWith("n1", "keep");
        expect(onChanged).toHaveBeenCalled();
        expect(host.querySelector(".action-sheet h2")).toBeNull();
        expect(action("resume")).not.toBeNull();
    });

    it("Retirer d'Odoo stops with remove and flushes the outbox", async () => {
        await mountSheet();
        action("stop")!.click(); await settle();
        stop = { at: "2026-01-02T12:00:00.000Z", mode: "remove", removed: [] };
        item("remove").click(); popSheet(); await settle();
        expect(env.syncService.stopNoteSync).toHaveBeenCalledWith("n1", "remove");
        expect(env.eventBus.trigger).toHaveBeenCalledWith(Events.OUTBOX_QUEUED, {});
        const order = (env.syncService.stopNoteSync as any).mock.invocationCallOrder[0];
        expect((env.eventBus.trigger as any).mock.invocationCallOrder.some((n: number) => n > order)).toBe(true);
        expect(action("resume")).not.toBeNull();
    });

    it("the stop choice closed without a choice stops nothing", async () => {
        await mountSheet();
        action("stop")!.click(); await settle();
        popSheet(); await settle();
        expect(env.syncService.stopNoteSync).not.toHaveBeenCalled();
        expect(env.eventBus.trigger).not.toHaveBeenCalledWith(Events.OUTBOX_QUEUED, {});
        expect(onClose).not.toHaveBeenCalled();
        expect(action("stop")).not.toBeNull();
    });

    it("a stopped note offers Synchroniser à nouveau and no Ramener", async () => {
        stop = { at: "2026-01-02T12:00:00.000Z", mode: "keep", removed: [] };
        await mountSheet();
        expect(action("resume")).not.toBeNull();
        expect(action("pull")).toBeNull();
        expect(action("stop")).toBeNull();
        expect(host.querySelector(".note-sync-sheet__stopped")!.textContent).toContain("Synchro arrêtée le");
    });

    it("Synchroniser à nouveau resumes and flushes the outbox", async () => {
        stop = { at: "2026-01-02T12:00:00.000Z", mode: "remove", removed: [] };
        await mountSheet();
        stop = null;
        action("resume")!.click(); await settle();
        expect(env.syncService.resumeNoteSync).toHaveBeenCalledWith("n1");
        expect(env.eventBus.trigger).toHaveBeenCalledWith(Events.OUTBOX_QUEUED, {});
        expect(onChanged).toHaveBeenCalled();
        expect(action("pull")).not.toBeNull();
    });

    it("Ramener pulls the note from its server and says how many records", async () => {
        await mountSheet();
        action("pull")!.click(); await settle();
        expect(env.syncService.pullNote).toHaveBeenCalledWith(expect.objectContaining({ odooUrl: URL_, database: "db1" }), "n1");
        expect(status().textContent).toBe(t("note_sync.pulled", { n: 2 }));
    });

    it("Ramener that leaves a conflict says it is to resolve, not that nothing is new", async () => {
        env.syncService.pullNote.mockResolvedValue({ changed: false, read: 2, conflicts: 1 });
        await mountSheet();
        action("pull")!.click(); await settle();
        expect(status().textContent).toBe(t("note_sync.pull_conflict_one"));
        env.syncService.pullNote.mockResolvedValue({ changed: true, read: 2, conflicts: 2 });
        action("pull")!.click(); await settle();
        expect(status().textContent).toBe(`${t("note_sync.pulled", { n: 2 })} · ${t("note_sync.pull_conflict_other", { count: 2 })}`);
    });

    it("a record in conflict offers Résoudre on its row and in the actions", async () => {
        vi.mocked(loadDataMapInput).mockImplementation(async () => input("conflict", [
            link("project.task", 5, { params: { conflict: { fields: { title: {} } } } }), link("crm.lead", 9),
        ]));
        await mountSheet();
        const rows = [...host.querySelectorAll<HTMLElement>(".note-sync-sheet__record")];
        expect(rows.map((r) => !!r.querySelector(".note-sync-sheet__resolve"))).toEqual([true, false]);
        expect(rows[0].querySelector(".note-sync-sheet__resolve")!.textContent).toBe(t("label.conflict_resolve"));
        expect(action("resolve")!.textContent).toContain(t("note_sync.resolve"));
    });

    it("no conflict, no Résoudre", async () => {
        await mountSheet();
        expect(host.querySelector(".note-sync-sheet__resolve")).toBeNull();
        expect(action("resolve")).toBeNull();
    });

    it("Résoudre opens the conflict sheet above; once resolved, the note is pushed and read again", async () => {
        vi.mocked(loadDataMapInput).mockImplementation(async () => input("conflict", [
            link("project.task", 5, { params: { conflict: { fields: { title: {} } } } }),
        ]));
        await mountSheet();
        action("resolve")!.click(); await settle();
        expect(host.querySelector(".note-conflict-sheet")).not.toBeNull();
        host.querySelector<HTMLButtonElement>('.note-conflict-sheet__shortcut[data-id="mine"]')!.click(); await settle();
        host.querySelector<HTMLButtonElement>(".note-conflict-sheet__apply")!.click(); await settle();
        expect(env.syncService.resolveConflict).toHaveBeenCalledWith("n1", "link-project.task-5", { title: "mine" }, { title: "Theirs" });
        const rest = { ...(window.history.state ?? {}) };
        delete rest.noteConflictSheet;
        window.history.replaceState(rest, "");
        window.dispatchEvent(new PopStateEvent("popstate", { state: rest }));
        await settle();
        expect(host.querySelector(".note-conflict-sheet")).toBeNull();
        // Pushed to the server it is pending on, whether that app syncs by itself or by hand
        expect(env.syncService.pushNoteQueued).toHaveBeenCalledTimes(1);
        expect(env.syncService.pushNoteQueued.mock.calls[0][0]).toMatchObject({ odooUrl: URL_, database: "db1" });
        expect(env.syncService.pushNoteQueued.mock.calls[0][1]).toBe("n1");
        expect(env.eventBus.trigger).toHaveBeenCalledWith(Events.NOTE_PULLED, { noteId: "n1" });
        expect(onChanged).toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
    });

    it("a refusal of the push after a resolution marks the server in error and is said", async () => {
        vi.mocked(loadDataMapInput).mockImplementation(async () => input("conflict", [
            link("project.task", 5, { params: { conflict: { fields: { title: {} } } } }),
        ]));
        env.syncService.pushNoteQueued.mockRejectedValueOnce(new Error("Access denied"));
        await mountSheet();
        action("resolve")!.click(); await settle();
        host.querySelector<HTMLButtonElement>('.note-conflict-sheet__shortcut[data-id="mine"]')!.click(); await settle();
        host.querySelector<HTMLButtonElement>(".note-conflict-sheet__apply")!.click(); await settle();
        const rest = { ...(window.history.state ?? {}) };
        delete rest.noteConflictSheet;
        window.history.replaceState(rest, "");
        window.dispatchEvent(new PopStateEvent("popstate", { state: rest }));
        await settle();
        expect(env.databaseService.setNotePerServerStatus).toHaveBeenCalledWith("n1", C1, "error");
        expect(status().textContent).toContain("Access denied");
        expect(env.eventBus.trigger).toHaveBeenCalledWith(Events.NOTE_PULLED, { noteId: "n1" });
        expect(onChanged).toHaveBeenCalled();
    });

    it("with onResolve, Résoudre hands the conflict to the host and closes", async () => {
        vi.mocked(loadDataMapInput).mockImplementation(async () => input("conflict", [
            link("project.task", 5, { params: { conflict: { fields: { title: {} } } } }),
        ]));
        const onResolve = vi.fn();
        await mountSheet({ onResolve });
        host.querySelector<HTMLButtonElement>(".note-sync-sheet__resolve")!.click(); await settle();
        expect(onResolve).toHaveBeenCalledTimes(1);
        expect(window.history.back).toHaveBeenCalled();
        expect(host.querySelector(".note-conflict-sheet")).toBeNull();
    });

    it("Ramener with nothing new says so", async () => {
        env.syncService.pullNote.mockResolvedValue({ changed: false, read: 2, conflicts: 0 });
        await mountSheet();
        action("pull")!.click(); await settle();
        expect(status().textContent).toBe(t("note_sync.pull_nothing"));
    });

    it("Ramener offline says nothing was brought back", async () => {
        env.syncService.pullNote.mockRejectedValue(new ServerUnreachableError("offline"));
        await mountSheet();
        action("pull")!.click(); await settle();
        expect(status().textContent).toBe(t("note_sync.pull_offline"));
    });

    it("shows the note's history under its actions", async () => {
        env.databaseService.getSyncHistory.mockResolvedValue([{
            id: "h1", at: "2026-01-02T11:00:00.000Z", noteId: "n1", noteTitle: "Visite", noteDeleted: false,
            configId: C1, model: "project.task", resId: 5, kind: "pushed", action: "update", changes: null,
            fields: ["title"], reason: null, before: null, after: null, sourceId: null,
        }]);
        await mountSheet();
        expect(env.databaseService.getSyncHistory).toHaveBeenCalledWith("n1");
        expect(host.textContent).toContain("Historique de cette note");
        expect(host.textContent).toContain("Envoyé à Odoo");
        const groups = [...host.querySelectorAll<HTMLElement>(".action-sheet__group")];
        expect(groups[groups.length - 1].getAttribute("aria-label")).toBe("Historique de cette note");
    });

    it("a restore from the note's history reads the sheet again and tells the host", async () => {
        const before = note();
        const after = { ...note(), title: "Visite v2" };
        env.databaseService.getSyncHistory.mockResolvedValue([{
            id: "h1", at: "2026-01-02T11:00:00.000Z", noteId: "n1", noteTitle: "Visite v2", noteDeleted: false,
            configId: C1, model: "project.task", resId: 5, kind: "pulled", action: null,
            changes: { entryIds: [], fields: ["title"], added: 0, changed: 0, moved: 0, removed: 0 },
            fields: [], reason: null, before, after, sourceId: null,
        }]);
        env.databaseService.getNoteById = vi.fn(async () => after);
        env.databaseService.addSyncHistory = vi.fn(async () => null);
        // The restore leaves the note pending on its server
        env.noteService.crud = {
            editSince: vi.fn(async () => {
                vi.mocked(loadDataMapInput).mockImplementation(async () => input("pending"));
                return { mine: before, saved: before };
            }),
        };
        await mountSheet();
        const serverState = () => host.querySelector(".note-sync-sheet__server .action-sheet__status-detail")!.textContent;
        expect(serverState()).toBe(t("note_sync.state_synced"));

        host.querySelector<HTMLButtonElement>(".sync-history__row")!.click(); await settle();
        host.querySelector<HTMLButtonElement>(".sync-history__restore")!.click(); await settle();
        expect(env.noteService.crud.editSince).toHaveBeenCalledWith("n1", before, after);
        expect(serverState()).toBe(t("note_sync.state_pending"));
        expect(onChanged).toHaveBeenCalledTimes(1);
    });

    it("Annuler closes the sheet over its history entry", async () => {
        await mountSheet();
        host.querySelector<HTMLButtonElement>(".action-sheet__cancel")!.click();
        expect(window.history.back).toHaveBeenCalled();
        const rest = { ...(window.history.state ?? {}) };
        delete rest.noteSyncSheet;
        window.history.replaceState(rest, "");
        window.dispatchEvent(new PopStateEvent("popstate", { state: rest }));
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});
