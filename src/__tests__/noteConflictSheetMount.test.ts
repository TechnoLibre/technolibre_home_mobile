// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the sheet on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("../services/dataMap", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../services/dataMap")>()),
    loadDataMapInput: vi.fn(),
}));

import { EventBus, mount } from "@odoo/owl";
import { NoteConflictSheetComponent } from "../components/note/conflict_sheet/note_conflict_sheet_component";
import { Events } from "../constants/events";
import { t } from "../i18n";
import type { Note } from "../models/note";
import type { NoteLink } from "../services/databaseService";
import type { DataMapInput } from "../services/dataMap";
import { loadDataMapInput } from "../services/dataMap";
import { ConflictChangedError } from "../services/syncService";
import type { NoteConflict } from "../services/syncService";

const URL_ = "https://erp.example.com";
const C1 = `${URL_}|admin|db1`;

let host: HTMLElement;
let app: { destroy(): void } | null;
let env: any;
let onClose: ReturnType<typeof vi.fn>;
let onResolved: ReturnType<typeof vi.fn>;
let conflicts: NoteConflict[];

const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => {
    for (let i = 0; i < 4; i++) await flush();
};

const note = (): Note => ({ id: "n1", title: "Visite", done: false, archived: false, pinned: false, tags: [], entries: [] });

function link(): NoteLink {
    return {
        id: "l1", noteId: "n1", configId: C1, model: "project.task", resId: 5, kind: "create",
        remoteState: "ok", createdAt: "2026-01-01T00:00:00.000Z", lastSyncedAt: null,
        params: { conflict: { fields: {} } },
    };
}

function input(): DataMapInput {
    return {
        notes: [note()], syncRows: [{ id: "n1", perServer: { [C1]: "conflict" } }],
        links: [link()], ops: [], uploads: [], liveConfigIds: [C1], geoTrackMissing: [], trackUploadEnabled: true,
        syncStopped: new Map(), now: Date.parse("2026-01-02T12:00:00.000Z"),
    };
}

const conflict = (title = "Theirs"): NoteConflict => ({
    linkId: "l1", configId: C1, model: "project.task", resId: 5,
    fields: { title: { mine: "Mine", theirs: title }, text: { mine: "a\nmine", theirs: "a\nb" } },
    base: { title: { mine: "Plan", theirs: "Plan" }, text: { mine: "a", theirs: "a" } },
});

const apply = () => host.querySelector<HTMLButtonElement>(".note-conflict-sheet__apply")!;
const radios = () => [...host.querySelectorAll<HTMLInputElement>(".note-conflict-sheet__radio")];
const radio = (field: string, side: string) =>
    host.querySelector<HTMLInputElement>(`.note-conflict-sheet__field[data-field="${field}"] .note-conflict-sheet__card[data-side="${side}"] input`)!;
const shortcut = (id: string) => host.querySelector<HTMLButtonElement>(`.note-conflict-sheet__shortcut[data-id="${id}"]`)!;
const notice = () => host.querySelector<HTMLElement>('.note-conflict-sheet__notice[role="status"]')!;

/** The popstate of the sheet's back over its own history entry. */
function popSheet() {
    const rest = { ...(window.history.state ?? {}) };
    delete rest.noteConflictSheet;
    window.history.replaceState(rest, "");
    window.dispatchEvent(new PopStateEvent("popstate", { state: rest }));
}

async function mountSheet() {
    const c: any = await mount(NoteConflictSheetComponent as any, host, {
        env, props: { noteId: "n1", onClose, onResolved },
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
    onClose = vi.fn();
    onResolved = vi.fn();
    conflicts = [conflict()];
    env = {
        eventBus: new EventBus(),
        databaseService: {},
        syncService: {
            conflictsOf: vi.fn(async () => conflicts),
            resolveConflict: vi.fn(async () => undefined),
        },
    };
    vi.mocked(loadDataMapInput).mockReset().mockImplementation(async () => input());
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

describe("Note conflict sheet", () => {
    it("names the record by server, kind and name, and each field by its label", async () => {
        await mountSheet();
        expect(host.querySelector("h2")!.textContent).toBe(t("label.conflict_title"));
        expect(host.querySelector(".note-conflict-sheet__record")!.textContent).toBe("erp.example.com · Tâche · #5");
        expect([...host.querySelectorAll(".note-conflict-sheet__legend")].map((l) => l.textContent))
            .toEqual([t("label.conflict_field_title"), t("label.conflict_field_text")]);
        expect(radio("title", "mine").closest("label")!.textContent).toContain(t("label.conflict_mine"));
        expect(radio("title", "theirs").closest("label")!.textContent).toContain("Theirs");
    });

    it("preselects nothing: Apply stays off until every field has a choice", async () => {
        await mountSheet();
        expect(radios()).toHaveLength(4);
        expect(radios().some((r) => r.checked)).toBe(false);
        expect(apply().disabled).toBe(true);
        expect(host.textContent).toContain(t("label.conflict_choose_each"));
        radio("title", "theirs").click(); await settle();
        expect(apply().disabled).toBe(true);
        radio("text", "mine").click(); await settle();
        expect(apply().disabled).toBe(false);
        expect(host.textContent).not.toContain(t("label.conflict_choose_each"));
    });

    it("marks the lines of the text changed since the last exchange", async () => {
        await mountSheet();
        const mine = radio("text", "mine").closest("label")!;
        const changed = [...mine.querySelectorAll(".note-conflict-sheet__line--changed")].map((l) => l.firstChild!.textContent);
        expect(changed).toEqual(["mine"]);
        expect(mine.querySelectorAll(".note-conflict-sheet__line")).toHaveLength(2);
    });

    it("« Tout prendre d'Odoo » chooses the server's side everywhere, then applies with the values shown", async () => {
        await mountSheet();
        shortcut("theirs").click(); await settle();
        expect(radios().filter((r) => r.checked).map((r) => r.value)).toEqual(["theirs", "theirs"]);
        apply().click(); await settle();
        expect(env.syncService.resolveConflict).toHaveBeenCalledWith(
            "n1", "l1", { title: "theirs", text: "theirs" }, { title: "Theirs", text: "a\nb" },
        );
        // Resolved: the sheet goes back over its entry, then tells the host
        expect(window.history.back).toHaveBeenCalled();
        expect(onResolved).not.toHaveBeenCalled();
        popSheet(); await settle();
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(onResolved).toHaveBeenCalledTimes(1);
    });

    it("« Tout garder de l'app » chooses the app's side everywhere", async () => {
        await mountSheet();
        shortcut("mine").click(); await settle();
        apply().click(); await settle();
        expect(env.syncService.resolveConflict).toHaveBeenCalledWith(
            "n1", "l1", { title: "mine", text: "mine" }, { title: "Theirs", text: "a\nb" },
        );
    });

    it("reads again and says so when Odoo changed the conflict meanwhile, keeping the choices still valid", async () => {
        await mountSheet();
        radio("title", "theirs").click();
        radio("text", "mine").click(); await settle();
        conflicts = [conflict("Theirs again")];
        env.syncService.resolveConflict.mockRejectedValueOnce(new ConflictChangedError("changed"));
        apply().click(); await settle();
        expect(env.syncService.conflictsOf).toHaveBeenCalledTimes(2);
        expect(notice().textContent).toBe(t("label.conflict_changed"));
        expect(radio("title", "theirs").closest("label")!.textContent).toContain("Theirs again");
        expect(radio("title", "theirs").checked).toBe(false);
        expect(radio("text", "mine").checked).toBe(true);
        expect(apply().disabled).toBe(true);
        expect(onResolved).not.toHaveBeenCalled();
        expect(window.history.back).not.toHaveBeenCalled();
    });

    it("reads again on a pull of its note only", async () => {
        await mountSheet();
        env.eventBus.trigger(Events.NOTE_PULLED, { noteId: "other" }); await settle();
        expect(env.syncService.conflictsOf).toHaveBeenCalledTimes(1);
        conflicts = [];
        env.eventBus.trigger(Events.NOTE_PULLED, { noteId: "n1" }); await settle();
        expect(env.syncService.conflictsOf).toHaveBeenCalledTimes(2);
        expect(notice().textContent).toBe(t("label.conflict_changed"));
        expect(host.textContent).toContain(t("label.conflict_none"));
        expect(apply().disabled).toBe(true);
    });

    it("shows another failure and stays open", async () => {
        await mountSheet();
        shortcut("mine").click(); await settle();
        env.syncService.resolveConflict.mockRejectedValueOnce(new Error("disk full"));
        apply().click(); await settle();
        expect(host.querySelector(".note-conflict-sheet__error")!.textContent).toBe("disk full");
        expect(onResolved).not.toHaveBeenCalled();
    });

    it("Escape and « Annuler » close it over its history entry, resolving nothing", async () => {
        await mountSheet();
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        expect(window.history.back).toHaveBeenCalledTimes(1);
        popSheet(); await settle();
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(onResolved).not.toHaveBeenCalled();
        expect(env.syncService.resolveConflict).not.toHaveBeenCalled();
    });
});
