// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The suite's Owl stub renders nothing: this file mounts the view on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

import { Dialog } from "@capacitor/dialog";
import { EventBus, mount } from "@odoo/owl";
import { SyncHistoryComponent } from "../components/sync_history/sync_history_component";
import { Events } from "../constants/events";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import type { Note } from "../models/note";
import { historyHeadline, historyLines, historySummary } from "../services/syncHistory";
import type { SyncHistoryEntry } from "../services/syncHistory";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const C1 = "https://erp.example.com|admin|db1";
const C2 = "https://odoo.example.org|admin|db2";

const noteOf = (title: string): Note => ({
    id: "n1", title, done: false, archived: false, pinned: false, tags: [], entries: [],
});
const NOTE_N1 = noteOf("Plan v2");

function row(over: Partial<SyncHistoryEntry>): SyncHistoryEntry {
    return {
        id: "r", at: "2026-01-02T12:00:00.000Z", noteId: "n1", noteTitle: "Plan v2", noteDeleted: false,
        configId: C1, model: "project.task", resId: 5, kind: "pulled", action: null, changes: null,
        fields: [], reason: null, before: null, after: null, sourceId: null, ...over,
    };
}

const P = row({
    id: "p", at: "2026-01-03T12:00:00.000Z", kind: "pulled", before: noteOf("Plan"), after: noteOf("Plan v2"),
    changes: { entryIds: [], fields: ["title"], added: 0, changed: 0, moved: 0, removed: 0 },
});
const U = row({
    id: "u", at: "2026-01-02T12:00:00.000Z", configId: C2, kind: "pushed", action: "update", fields: ["title", "text"],
});
const E = row({
    id: "e", at: "2026-01-01T12:00:00.000Z", noteId: "n2", noteTitle: "Old", noteDeleted: true,
    kind: "error", action: "refused", reason: "nope",
});
let ROWS: SyncHistoryEntry[];

let host: HTMLElement;
let app: { destroy(): void } | null;
let env: any;
let bus: EventBus;
let editSince: ReturnType<typeof vi.fn>;

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => {
    for (let i = 0; i < 4; i++) await flush();
};

const rows = () => [...host.querySelectorAll<HTMLButtonElement>(".sync-history__row")];
const select = (name: string) => host.querySelector<HTMLSelectElement>(`select[data-filter="${name}"]`)!;

async function choose(name: string, value: string) {
    const el = select(name);
    el.value = value;
    el.dispatchEvent(new Event("change"));
    await settle();
}

async function mountView(props: Record<string, unknown> = {}) {
    const c: any = await mount(SyncHistoryComponent as any, host, { env, props } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await settle();
}

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    ROWS = [P, U, E];
    bus = new EventBus();
    vi.spyOn(bus, "trigger");
    editSince = vi.fn(async (_id: string, mine: Note) => ({ mine, saved: mine }));
    env = {
        eventBus: bus,
        databaseService: {
            getSyncHistory: vi.fn(async (noteId?: string) => (noteId ? ROWS.filter((r) => r.noteId === noteId) : ROWS)),
            getNoteById: vi.fn(async () => NOTE_N1),
            addSyncHistory: vi.fn(async () => null),
            getAllTags: async () => [{ id: "a", name: "Travail", color: "#000000" }],
        },
        noteService: { getNotes: async () => [NOTE_N1], crud: { editSince } },
    };
    vi.mocked(Dialog.confirm).mockReset().mockResolvedValue({ value: true });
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

describe("Sync history view", () => {
    it("the global view lists every row, newest first, with its place", async () => {
        await mountView();
        const r = rows();
        expect(r).toHaveLength(3);
        expect(r[0].textContent).toContain("Ramené d'Odoo");
        expect(r[0].textContent).toContain("erp.example.com");
        expect(r[0].textContent).toContain("titre modifié");
        expect(r[0].textContent).toContain("Plan v2");
        expect(r[1].textContent).toContain("odoo.example.org");
        expect(r[2].textContent).toContain("Old");
        expect(r[2].textContent).toContain("note supprimée");
        expect(r[2].textContent).toContain("Refusé par le serveur : nope");
        expect(r.every((b) => b.getAttribute("aria-expanded") === "false")).toBe(true);
    });

    it("a chatter message's row names the message, not its model", async () => {
        ROWS = [row({ id: "m", kind: "pushed", action: "create", model: "mail.message", resId: 600 })];
        await mountView();
        expect(rows()[0].textContent).toContain("le message #600");
        expect(rows()[0].textContent).not.toContain("mail.message");
        expect(en["label.sync_date_record_mail_message"]).toBe("message #{id}");
    });

    it("filters by kind, note and server", async () => {
        await mountView();
        expect([...select("note").options].map((o) => o.textContent)).toEqual([
            "Toutes les notes", "Plan v2", "Old (note supprimée)",
        ]);
        expect([...select("server").options].map((o) => o.textContent)).toEqual([
            "Tous les serveurs", "erp.example.com", "odoo.example.org",
        ]);
        await choose("kind", "error");
        expect(rows()).toHaveLength(1);
        expect(rows()[0].textContent).toContain("Erreur de synchro");
        await choose("kind", "all");
        await choose("server", C2);
        expect(rows()).toHaveLength(1);
        expect(rows()[0].textContent).toContain("Envoyé à Odoo");
        await choose("server", "");
        await choose("note", "n2");
        expect(rows()).toHaveLength(1);
        expect(rows()[0].textContent).toContain("Old");
    });

    it("a tap shows before and after", async () => {
        await mountView();
        rows()[0].click(); await settle();
        expect(rows()[0].getAttribute("aria-expanded")).toBe("true");
        const detail = () => host.querySelector<HTMLElement>(".sync-history__detail")!;
        expect(detail().textContent).toContain("Titre : « Plan » → « Plan v2 »");
        expect(host.querySelector(".sync-history__restore")).not.toBeNull();

        rows()[1].click(); await settle();
        expect(rows()[0].getAttribute("aria-expanded")).toBe("false");
        expect(rows()[1].getAttribute("aria-expanded")).toBe("true");
        expect(host.querySelectorAll(".sync-history__detail")).toHaveLength(1);
        expect(detail().textContent).toContain("Champs envoyés : titre, texte");
        expect(host.querySelector(".sync-history__restore")).toBeNull();

        rows()[2].click(); await settle();
        expect(detail().textContent).toContain("nope");
        expect(host.querySelector(".sync-history__restore")).toBeNull();

        rows()[2].click(); await settle();
        expect(host.querySelector(".sync-history__detail")).toBeNull();
    });

    it("restore asks first, then restores and says so", async () => {
        await mountView();
        rows()[0].click(); await settle();
        vi.mocked(Dialog.confirm).mockResolvedValueOnce({ value: false });
        host.querySelector<HTMLButtonElement>(".sync-history__restore")!.click(); await settle();
        expect(Dialog.confirm).toHaveBeenCalledWith({
            title: fr["sync_history.restore_title"], message: fr["sync_history.restore_text"],
            okButtonTitle: fr["sync_history.restore"], cancelButtonTitle: fr["button.cancel"],
        });
        expect(editSince).not.toHaveBeenCalled();

        vi.mocked(Dialog.confirm).mockResolvedValueOnce({ value: true });
        host.querySelector<HTMLButtonElement>(".sync-history__restore")!.click(); await settle();
        expect(editSince).toHaveBeenCalledWith("n1", P.before, P.after);
        expect(env.databaseService.addSyncHistory).toHaveBeenCalledWith(
            expect.objectContaining({ kind: "restored", sourceId: "p" }), undefined,
        );
        expect(bus.trigger).toHaveBeenCalledWith(Events.NOTE_PULLED, { noteId: "n1" });
        expect(host.querySelector('[role="status"]')!.textContent)
            .toBe("Version d'avant restaurée : la prochaine synchro la renverra à Odoo.");
    });

    it("a failed restore says so in the user's language, the cause in the console", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const onRestored = vi.fn();
        editSince.mockRejectedValueOnce(new Error("note gone"));
        await mountView({ onRestored });
        rows()[0].click(); await settle();
        host.querySelector<HTMLButtonElement>(".sync-history__restore")!.click(); await settle();
        expect(host.querySelector('[role="status"]')!.textContent).toBe("La version d'avant n'a pas pu être restaurée.");
        expect(en["sync_history.restore_failed"]).toBe("The previous version could not be restored.");
        expect(warn).toHaveBeenCalledWith(expect.any(String), "note gone");
        expect(bus.trigger).not.toHaveBeenCalledWith(Events.NOTE_PULLED, expect.anything());
        expect(onRestored).not.toHaveBeenCalled();
    });

    it("the per-note view shows that note's rows without filters", async () => {
        await mountView({ noteId: "n1" });
        expect(env.databaseService.getSyncHistory).toHaveBeenCalledWith("n1");
        expect(rows()).toHaveLength(2);
        expect(host.querySelector("select")).toBeNull();
        expect(rows()[0].textContent).not.toContain("Plan v2");
        expect(rows()[0].textContent).toContain("erp.example.com");
    });

    it("an empty history says so, with no server", async () => {
        ROWS = [];
        await mountView();
        expect(host.querySelector(".sync-history__empty")!.textContent).toBe("Aucune synchro inscrite pour l'instant.");
        expect(rows()).toHaveLength(0);
    });

    it("a sync signal reads the history again", async () => {
        await mountView();
        const calls = () => env.databaseService.getSyncHistory.mock.calls.length;
        expect(calls()).toBe(1);
        bus.trigger(Events.OPTIONS_STATUS_CHANGED); await settle();
        expect(calls()).toBe(2);
        app!.destroy(); app = null;
        bus.trigger(Events.OPTIONS_STATUS_CHANGED); await settle();
        expect(calls()).toBe(2);
    });

    it("an open conflict row offers Résoudre while the conflict is still there", async () => {
        const C = row({ id: "c", kind: "error", action: "conflict", fields: ["title"] });
        const OLD = row({ id: "c2", at: "2026-01-01T00:00:00.000Z", kind: "error", action: "conflict", fields: ["title"], resId: 6 });
        ROWS = [C, OLD];
        env.syncService = {
            conflictsOf: vi.fn(async () => [{ linkId: "l1", configId: C1, model: "project.task", resId: 5, fields: {}, base: {} }]),
        };
        const onResolve = vi.fn();
        await mountView({ noteId: "n1", onResolve });
        rows()[0].click(); await settle();
        const resolve = host.querySelector<HTMLButtonElement>(".sync-history__resolve")!;
        expect(resolve.textContent).toBe(fr["label.conflict_resolve"]);
        resolve.click(); await settle();
        expect(onResolve).toHaveBeenCalledWith("n1");
        // The record 6 holds no conflict any more: its row offers nothing
        rows()[1].click(); await settle();
        expect(host.querySelector(".sync-history__resolve")).toBeNull();
    });

    it("without onResolve, Résoudre opens the conflict sheet over the global view", async () => {
        ROWS = [row({ id: "c", kind: "error", action: "conflict", fields: ["title"] })];
        env.syncService = {
            conflictsOf: vi.fn(async () => [{
                linkId: "l1", configId: C1, model: "project.task", resId: 5,
                fields: { title: { mine: "Mine", theirs: "Theirs" } }, base: {},
            }]),
            resolveConflict: vi.fn(async () => undefined),
        };
        await mountView();
        rows()[0].click(); await settle();
        host.querySelector<HTMLButtonElement>(".sync-history__resolve")!.click(); await settle();
        expect(host.querySelector(".note-conflict-sheet")).not.toBeNull();
    });

    it("hosts", () => {
        const sheet = readFileSync(resolve(SRC, "components/note/sync_sheet/note_sync_sheet_component.ts"), "utf-8");
        expect(sheet).toContain('<SyncHistoryComponent noteId="props.noteId"');
        expect(sheet).toContain("t('sync_history.title_note')");
        const data = readFileSync(resolve(SRC, "components/options/sync_data/options_sync_data_component.ts"), "utf-8");
        const tag = data.match(/<SyncHistoryComponent\b[^>]*>/);
        expect(tag).not.toBeNull();
        expect(tag![0]).not.toContain("noteId");
        expect(data).toContain("t('sync_history.title_all')");
    });

    it("a deleted note's pulled row shows its summary, no before and after", () => {
        const gone = { ...P, before: null, after: null, noteDeleted: true };
        expect(historyLines(gone, (id) => id)).toEqual([]);
        expect(historySummary(gone)).toContain("titre modifié");
    });

    it("every field and line key exists in both dictionaries", () => {
        const keys = [
            ...["title", "text", "order", "tags", "date", "done", "archived", "pinned", "media"].map((f) => `sync_history.field_${f}`),
            ...["conflict", "refused", "blocked", "deleted", "failed"].map((c) => `sync_history.error_${c}`),
            ...["title", "tags", "done_on", "done_off", "archived_on", "archived_off", "pinned_on", "pinned_off",
                "added", "removed", "changed", "moved", "moved_item"].map((l) => `sync_history.line_${l}`),
        ];
        for (const dict of [fr, en]) {
            expect(keys.filter((k) => typeof dict[k] !== "string" || !dict[k].trim())).toEqual([]);
        }
    });
});

describe("Sync history texts", () => {
    beforeEach(() => {
        vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "app_lang" ? "fr" : null), setItem: () => {}, removeItem: () => {} });
    });
    afterEach(() => vi.unstubAllGlobals());

    it("names each kind and push action", () => {
        expect(historyHeadline(P)).toBe("Ramené d'Odoo");
        expect(historyHeadline(row({ kind: "pushed", action: "create" }))).toBe("Créé dans Odoo");
        expect(historyHeadline(U)).toBe("Envoyé à Odoo");
        expect(historyHeadline(row({ kind: "pushed", action: "delete" }))).toBe("Supprimé dans Odoo");
        expect(historyHeadline(row({ kind: "restored" }))).toBe("Version d'avant restaurée");
        expect(historyHeadline(E)).toBe("Erreur de synchro");
    });

    it("sums up a push, a deletion already done and an error without reason", () => {
        expect(historySummary(row({ kind: "pushed", action: "update", fields: ["title", "custom"] })))
            .toBe("Champs envoyés : titre, custom");
        expect(historySummary(row({ kind: "pushed", action: "delete", reason: "gone" }))).toBe("Déjà absent d'Odoo");
        expect(historySummary(row({ kind: "pushed", action: "create" }))).toBe("");
        expect(historySummary(row({ kind: "error", action: "blocked" }))).toBe("En attente de votre choix");
    });

    it("joins an error's code and reason with each language's colon", () => {
        expect(historySummary(E)).toBe("Refusé par le serveur : nope");
        vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "app_lang" ? "en" : null), setItem: () => {}, removeItem: () => {} });
        expect(historySummary(E)).toBe(`${en["sync_history.error_refused"]}: nope`);
    });

    it("names a conflict's fields in the user's language, a row written before them too", () => {
        const conflict = row({ kind: "error", action: "conflict", fields: ["title", "text", "custom"] });
        expect(historySummary(conflict)).toBe("Conflit : titre, texte, custom");
        expect(historyLines(conflict, (id) => id)).toEqual(["Conflit : titre, texte, custom"]);
        // Rows kept from before the fields were written name them in reason
        const older = row({ kind: "error", action: "conflict", reason: "text, tags" });
        expect(historySummary(older)).toBe("Conflit : texte, étiquettes");
        expect(historyLines(older, (id) => id)).toEqual(["Conflit : texte, étiquettes"]);
        expect(historySummary(row({ kind: "error", action: "conflict" }))).toBe("Conflit");
        vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "app_lang" ? "en" : null), setItem: () => {}, removeItem: () => {} });
        expect(historySummary(conflict)).toBe("Conflict: title, text, custom");
    });

    it("writes each line of the detail", () => {
        const text = (id: string, t: string) => ({ id, type: "text", params: { text: t } }) as any;
        const before: Note = { ...noteOf("A"), tags: [], entries: [text("1", "un"), text("2", "deux"), text("3", "trois")] };
        const after: Note = { ...noteOf("A"), done: true, tags: ["a"], entries: [text("1", "un!"), text("2", "deux"), text("4", "quatre")] };
        const lines = historyLines(row({ before, after }), (id) => (id === "a" ? "Travail" : id));
        expect(lines).toEqual([
            "Étiquettes : aucune → Travail",
            "Marquée faite",
            "Paragraphe modifié : « un » → « un! »",
            "Paragraphe modifié : « trois » → « quatre »",
        ]);
        expect(historyLines(E, (id) => id)).toEqual(["nope"]);
        expect(historyLines(U, (id) => id)).toEqual(["Champs envoyés : titre, texte"]);
        expect(historyLines(row({ kind: "pushed", action: "create" }), (id) => id)).toEqual([]);
        const moved = (id: string, name: string) => ({ id, type: "date", params: { name } }) as any;
        expect(historyLines(row({
            before: { ...noteOf("A"), entries: [text("1", "un"), moved("9", "")] },
            after: { ...noteOf("A"), entries: [moved("9", ""), text("1", "un")] },
        }), (id) => id)).toHaveLength(1);
        expect(historyLines(row({
            before: { ...noteOf("A"), entries: [text("1", "un"), moved("9", "")] },
            after: { ...noteOf("A"), entries: [moved("9", ""), text("1", "un")] },
        }), (id) => id)[0]).toMatch(/^(Élément de l'appli déplacé|Paragraphe déplacé : « un »)$/);
    });
});
