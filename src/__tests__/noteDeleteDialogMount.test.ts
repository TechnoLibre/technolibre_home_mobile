// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the dialog on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("sortablejs", () => ({ Sortable: { create: vi.fn(() => ({})) } }));
const biometry = vi.hoisted(() => vi.fn(async () => true));
vi.mock("../utils/biometryUtils", () => ({ BiometryUtils: { authenticateIfAvailable: biometry } }));
// The inspector's rules stay real: only the read of the local tables is stubbed.
vi.mock("../services/dataMap", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../services/dataMap")>()),
    loadDataMapInput: vi.fn(),
}));

import { EventBus, mount } from "@odoo/owl";
import { Dialog } from "@capacitor/dialog";
import {
    NoteDeleteDialogComponent, deletionLines,
} from "../components/note_list/delete_dialog/note_delete_dialog_component";
import { NoteListComponent } from "../components/note_list/note_list_component";
import { TagNotesComponent } from "../components/tags/tag_notes_component";
import { Events } from "../constants/events";
import { getCurrentLocale, t } from "../i18n";
import { formatBytes } from "../utils/formatBytes";
import type { RemoteDeletion } from "../services/noteRemoteDelete";
import { loadDataMapInput } from "../services/dataMap";

function stubStorage(lang = "fr") {
    const store: Record<string, string> = { app_lang: lang };
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => { store[k] = v; },
        removeItem: (k: string) => { delete store[k]; },
    });
}

const NOTE = { id: "n1", title: "Tournée", done: false, archived: false, pinned: false, tags: ["t1"], entries: [] };

const ODOO: RemoteDeletion[] = [{
    configId: "c",
    server: "odoo.example.com",
    records: [{ model: "project.task", resId: 41 }, { model: "crm.lead", resId: 51 }],
    tracks: 2,
}];

/** Owl renders on the next animation frame: waits until the DOM shows the change. */
const until = (fn: () => void) => vi.waitFor(fn, { timeout: 5_000 });

describe("NoteDeleteDialogComponent", () => {
    let apps: Array<{ destroy(): void }>;
    let preview: ReturnType<typeof vi.fn>;
    let crudDelete: ReturnType<typeof vi.fn>;
    let eventBus: EventBus;
    let trigger: ReturnType<typeof vi.spyOn>;
    let confirmSpy: ReturnType<typeof vi.spyOn>;
    let copiesFreedBy: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        stubStorage();
        apps = [];
        biometry.mockReset();
        biometry.mockResolvedValue(true);
        (Dialog.alert as any).mockClear();
        preview = vi.fn(async () => [] as RemoteDeletion[]);
        crudDelete = vi.fn(async () => true);
        copiesFreedBy = vi.fn(async () => ({ count: 0, bytes: 0 }));
        eventBus = new EventBus();
        trigger = vi.spyOn(eventBus, "trigger");
        confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    });

    afterEach(() => {
        for (const app of apps) app.destroy();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        document.body.innerHTML = "";
    });

    function env(extra: Record<string, unknown> = {}) {
        return {
            eventBus,
            syncService: { remoteDelete: { preview } },
            noteService: { crud: { delete: crudDelete }, getNotes: async () => [{ ...NOTE }], copiesFreedBy },
            tagService: { getAllTags: async () => [] },
            databaseService: { getNoteSyncCounts: async () => ({}) },
            ...extra,
        };
    }

    async function mountDialog() {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const onDone = vi.fn();
        const dialog: any = await mount(NoteDeleteDialogComponent as any, host, {
            props: { note: { ...NOTE }, onDone }, env: env(),
        } as any);
        apps.push({ destroy: () => dialog.__owl__.app.destroy() });
        return { host, onDone };
    }

    const buttons = (host: HTMLElement) =>
        [...host.querySelectorAll<HTMLButtonElement>(".note-delete-dialog button")];
    const texts = (host: HTMLElement) => buttons(host).map((b) => b.textContent!.trim());
    const button = (host: HTMLElement, text: string) => buttons(host).find((b) => b.textContent!.trim() === text)!;

    /** Waits until the preview is read: a button other than « Annuler » shows. */
    async function choices(host: HTMLElement, expected: string[]) {
        await until(() => expect(texts(host)).toEqual(expected));
    }

    it("offers Supprimer and Annuler for a note Odoo never saw", async () => {
        const { host, onDone } = await mountDialog();
        await choices(host, ["Supprimer", "Annuler"]);
        expect(host.querySelector(".note-delete-dialog__delete")).not.toBeNull();
        button(host, "Supprimer").click();
        await until(() => expect(onDone).toHaveBeenCalledWith(true));
        expect(crudDelete).toHaveBeenCalledWith("n1", "everywhere");
    });

    it("names the app copies the deletion frees, in both layouts", async () => {
        copiesFreedBy.mockResolvedValue({ count: 2, bytes: 4096 });
        const { host } = await mountDialog();
        await choices(host, ["Supprimer", "Annuler"]);
        expect(copiesFreedBy).toHaveBeenCalledWith("n1");
        expect(host.querySelector(".note-delete-dialog__copies")!.textContent).toBe(
            t("note_file.delete_note_copies", { count: 2, size: formatBytes(4096, getCurrentLocale()) }),
        );
        preview.mockResolvedValue(ODOO);
        const second = await mountDialog();
        await choices(second.host, ["Supprimer partout", "Oublier sur ce téléphone", "Annuler"]);
        expect(second.host.querySelector(".note-delete-dialog__copies")).not.toBeNull();
    });

    it("shows no copy line when nothing is freed", async () => {
        const { host } = await mountDialog();
        await choices(host, ["Supprimer", "Annuler"]);
        expect(host.querySelector(".note-delete-dialog__copies")).toBeNull();
    });

    it("offers three choices and names what Odoo loses", async () => {
        preview.mockResolvedValue(ODOO);
        const { host } = await mountDialog();
        await choices(host, ["Supprimer partout", "Oublier sur ce téléphone", "Annuler"]);
        const text = host.querySelector(".note-delete-dialog")!.textContent!;
        expect(text).toContain("odoo.example.com : la tâche #41, l'opportunité #51, 2 trace(s) GPS");
        expect(text).toContain("Supprimer « Tournée » ?");
        expect(host.querySelector("[role=alertdialog]")).not.toBeNull();
    });

    it("Oublier deletes on this phone only", async () => {
        preview.mockResolvedValue(ODOO);
        const { host, onDone } = await mountDialog();
        await choices(host, ["Supprimer partout", "Oublier sur ce téléphone", "Annuler"]);
        button(host, "Oublier sur ce téléphone").click();
        await until(() => expect(onDone).toHaveBeenCalledWith(true));
        expect(crudDelete).toHaveBeenCalledWith("n1", "local");
        expect(trigger.mock.calls.filter((c: any[]) => c[0] === Events.OUTBOX_QUEUED)).toEqual([]);
    });

    it("Supprimer partout starts a flush", async () => {
        preview.mockResolvedValue(ODOO);
        const { host, onDone } = await mountDialog();
        await choices(host, ["Supprimer partout", "Oublier sur ce téléphone", "Annuler"]);
        button(host, "Supprimer partout").click();
        await until(() => expect(onDone).toHaveBeenCalledWith(true));
        expect(crudDelete).toHaveBeenCalledWith("n1", "everywhere");
        expect(trigger).toHaveBeenCalledTimes(1);
        expect(trigger).toHaveBeenCalledWith(Events.OUTBOX_QUEUED, {});
        expect(crudDelete.mock.invocationCallOrder[0]).toBeLessThan(trigger.mock.invocationCallOrder[0]);
    });

    it("Annuler deletes nothing", async () => {
        preview.mockResolvedValue(ODOO);
        const { host, onDone } = await mountDialog();
        await choices(host, ["Supprimer partout", "Oublier sur ce téléphone", "Annuler"]);
        button(host, "Annuler").click();
        await until(() => expect(onDone).toHaveBeenCalledWith(false));
        expect(crudDelete).not.toHaveBeenCalled();
        expect(biometry).not.toHaveBeenCalled();
    });

    it("a refused fingerprint deletes nothing", async () => {
        biometry.mockResolvedValue(false);
        const { host, onDone } = await mountDialog();
        await choices(host, ["Supprimer", "Annuler"]);
        button(host, "Supprimer").click();
        await until(() => expect(onDone).toHaveBeenCalledWith(false));
        expect(crudDelete).not.toHaveBeenCalled();
        expect(Dialog.alert).toHaveBeenCalledTimes(1);
    });

    it("a refused deletion alerts and reports nothing deleted", async () => {
        crudDelete.mockResolvedValue(false);
        const { host, onDone } = await mountDialog();
        await choices(host, ["Supprimer", "Annuler"]);
        button(host, "Supprimer").click();
        await until(() => expect(onDone).toHaveBeenCalledWith(false));
        expect(Dialog.alert).toHaveBeenCalledTimes(1);
        expect(trigger.mock.calls.filter((c: any[]) => c[0] === Events.OUTBOX_QUEUED)).toEqual([]);
    });

    it("an unreadable Odoo state still offers forgetting", async () => {
        preview.mockRejectedValue(new Error("database locked"));
        const { host } = await mountDialog();
        await choices(host, ["Supprimer partout", "Oublier sur ce téléphone", "Annuler"]);
        expect(host.querySelector(".note-delete-dialog")!.textContent).toContain(
            "Ce qu'Odoo garde de cette note n'a pu être lu : « Supprimer partout » supprime ce qui y sera trouvé.");
    });

    it("only « Annuler » shows while the preview runs", async () => {
        preview.mockReturnValue(new Promise(() => {}));
        const { host } = await mountDialog();
        await until(() => expect(texts(host)).toEqual(["Annuler"]));
    });

    it("the note list opens the dialog, never a native confirm", async () => {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const list: any = await mount(NoteListComponent as any, host, { props: {}, env: env() } as any);
        apps.push({ destroy: () => list.__owl__.app.destroy() });
        await until(() => expect(host.querySelectorAll(".notes-item")).toHaveLength(1));
        list.onToggleEditModeClick();
        await until(() => expect(host.querySelector(".notes-item__delete")).not.toBeNull());
        host.querySelector<HTMLElement>(".notes-item__delete")!.click();
        await until(() => expect(host.querySelector(".note-delete-dialog")).not.toBeNull());
        expect(confirmSpy).not.toHaveBeenCalled();

        // « Annuler » closes it; the list stays as it was
        await choices(host, ["Supprimer", "Annuler"]);
        button(host, "Annuler").click();
        await until(() => expect(host.querySelector(".note-delete-dialog")).toBeNull());
        expect(crudDelete).not.toHaveBeenCalled();
    });

    it("the note list opens the inspector of where a note lives", async () => {
        vi.mocked(loadDataMapInput).mockResolvedValue({
            notes: [{ ...NOTE }], syncRows: [], links: [], ops: [], uploads: [],
            liveConfigIds: [], geoTrackMissing: [], trackUploadEnabled: true, syncStopped: new Map(), now: Date.now(),
        });
        const host = document.createElement("div");
        document.body.appendChild(host);
        const list: any = await mount(NoteListComponent as any, host, { props: {}, env: env() } as any);
        apps.push({ destroy: () => list.__owl__.app.destroy() });
        await until(() => expect(host.querySelectorAll(".notes-item")).toHaveLength(1));
        list.onToggleEditModeClick();
        await until(() => expect(host.querySelector(".notes-item__actions.active")).not.toBeNull());
        const where = host.querySelector<HTMLButtonElement>("button[aria-label=\"Où est « Tournée » ?\"]")!;
        expect(where.classList.contains("notes-item__where")).toBe(true);
        where.click();
        await until(() => expect(host.querySelector(".data-where-dialog")).not.toBeNull());
        expect(host.querySelector("#data-where-dialog-title")!.textContent).toBe("Où est cette note ?");
        expect(host.querySelector(".note-delete-dialog")).toBeNull();
        await until(() => expect(host.querySelector(".data-where-dialog")!.textContent)
            .toContain("Seulement sur ce téléphone."));

        // « Fermer » closes it
        host.querySelector<HTMLButtonElement>(".data-where-dialog__close")!.click();
        await until(() => expect(host.querySelector(".data-where-dialog")).toBeNull());
    });

    it("the tag's note list opens the same dialog", async () => {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const tag = { id: "t1", name: "Tag", color: "#000000" };
        const tags: any = await mount(TagNotesComponent as any, host, {
            props: {},
            env: env({
                router: { getRouteParams: () => new Map([["id", "t1"]]) },
                tagService: {
                    getAllTags: async () => [tag],
                    getTagById: async () => tag,
                    getChildTags: async () => [],
                    getAllDescendantIds: async () => [],
                },
            }),
        } as any);
        apps.push({ destroy: () => tags.__owl__.app.destroy() });
        await until(() => expect(host.querySelectorAll(".notes-item")).toHaveLength(1));
        tags.deleteNote("n1");
        await until(() => expect(host.querySelector(".note-delete-dialog")).not.toBeNull());
        expect(confirmSpy).not.toHaveBeenCalled();

        // A deletion takes the row out of the list
        await choices(host, ["Supprimer", "Annuler"]);
        button(host, "Supprimer").click();
        await until(() => expect(host.querySelector(".note-delete-dialog")).toBeNull());
        await until(() => expect(host.querySelectorAll(".notes-item")).toHaveLength(0));
        expect(crudDelete).toHaveBeenCalledWith("n1", "everywhere");
    });
});

describe("deletionLines", () => {
    beforeEach(() => stubStorage());
    afterEach(() => vi.unstubAllGlobals());

    it("names a creation still pending and adds no tracks at 0", () => {
        expect(deletionLines([{
            configId: "c",
            server: "odoo.example.com",
            records: [{ model: "project.task", resId: null }],
            tracks: 0,
        }])).toEqual(["odoo.example.com : la tâche en cours de création"]);
    });

    it("gives one line per server, records then tracks", () => {
        expect(deletionLines([
            ...ODOO,
            { configId: "d", server: "other.example.com", records: [{ model: "crm.lead", resId: null }], tracks: 1 },
        ])).toEqual([
            "odoo.example.com : la tâche #41, l'opportunité #51, 2 trace(s) GPS",
            "other.example.com : l'opportunité en cours de création, 1 trace(s) GPS",
        ]);
    });
});
