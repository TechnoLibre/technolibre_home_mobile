// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the dialog on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
// The rules stay real: only the read of the local tables is stubbed.
vi.mock("../services/dataMap", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../services/dataMap")>()),
    loadDataMapInput: vi.fn(),
}));
// The URL helpers stay real: only the opening of the in-app browser is recorded.
vi.mock("../utils/openRecordInApp", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../utils/openRecordInApp")>()),
    openRecordInApp: vi.fn(async () => {}),
}));
/** The Capacitor App listeners the components registered, by event name. */
const appListeners = vi.hoisted(() => new Map<string, () => void>());
vi.mock("@capacitor/app", () => ({
    App: {
        addListener: vi.fn(async (name: string, fn: () => void) => {
            appListeners.set(name, fn);
            return { remove: vi.fn(async () => { if (appListeners.get(name) === fn) appListeners.delete(name); }) };
        }),
    },
}));

import { EventBus, mount } from "@odoo/owl";
import { __resetNetwork, __setNetworkStatus } from "@capacitor/network";
import { Events } from "../constants/events";
import { t } from "../i18n";
import { NoteLink } from "../services/databaseService";
import { Note, NoteEntry, NoteEntryTrackParams } from "../models/note";
import { trackSignature } from "../services/map/trackOdoo";
import { TRACK_UNREACHABLE, TRACK_UPLOAD } from "../services/map/trackSync";
import { RECORD_UNLINK, type RemoteDeletion } from "../services/noteRemoteDelete";
import { DataMapInput, loadDataMapInput } from "../services/dataMap";
import type { Application } from "../models/application";
import { openRecordInApp } from "../utils/openRecordInApp";
import { DataWhereDialogComponent } from "../components/options/sync_data/data_where_dialog_component";
import { OptionsSyncDataComponent } from "../components/options/sync_data/options_sync_data_component";

const A = "https://odoo.example.com|admin|mydb";
const NOW = Date.parse("2026-01-02T12:00:00.000Z");
const T = "2026-01-02T09:00:00.000Z";

function stubStorage(lang = "fr") {
    const store: Record<string, string> = { app_lang: lang };
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => { store[k] = v; },
        removeItem: (k: string) => { delete store[k]; },
    });
}

const PARAMS: NoteEntryTrackParams = {
    name: "Tournée du matin", state: "done", startedAt: NOW - 3_600_000, endedAt: NOW,
    distanceM: 1234, elapsedS: 3600, movingS: 3000, pointCount: 5, bbox: null,
};

function note(entries: NoteEntry[] = []): Note {
    return { id: "n1", title: "Visite", done: false, archived: false, pinned: false, tags: [], entries };
}

const LINK: NoteLink = {
    id: "link-1", noteId: "n1", configId: A, model: "project.task", resId: 41, kind: "create",
    remoteState: "ok", createdAt: "2026-01-01T00:00:00.000Z", lastSyncedAt: T, params: {},
};

/** n1 synced on A with its task there, and the entries given. */
function synced(entries: NoteEntry[] = [], over: Partial<DataMapInput> = {}): DataMapInput {
    return {
        notes: [note(entries)], syncRows: [{ id: "n1", perServer: { [A]: "synced" } }], links: [LINK], ops: [],
        uploads: [], liveConfigIds: [A], geoTrackMissing: [], trackUploadEnabled: true, syncStopped: new Map(), now: NOW,
        ...over,
    };
}

/** The application of this phone whose sync config is A. */
const APP_A = { url: "https://odoo.example.com", username: "admin", password: "secret", database: "mydb" } as Application;

const ODOO: RemoteDeletion[] = [{
    configId: A, server: "odoo.example.com", records: [{ model: "project.task", resId: 41 }], tracks: 0,
}];

/** Owl renders on the next animation frame: waits until the DOM shows the change. */
const until = (fn: () => void) => vi.waitFor(fn, { timeout: 5_000 });

describe("DataWhereDialogComponent mounted", () => {
    let apps: Array<{ destroy(): void }>;
    let preview: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        stubStorage();
        apps = [];
        preview = vi.fn(async () => ODOO);
        vi.mocked(loadDataMapInput).mockReset();
        vi.mocked(openRecordInApp).mockClear();
    });

    afterEach(() => {
        for (const app of apps) app.destroy();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        __resetNetwork();
        appListeners.clear();
        document.body.innerHTML = "";
    });

    async function mountDialog(
        data: DataMapInput, phoneApps: Application[] = [APP_A],
        target: { kind: "note"; noteId: string } | { kind: "track"; entryId: string } = { kind: "note", noteId: "n1" },
    ) {
        vi.mocked(loadDataMapInput).mockResolvedValue(data);
        const host = document.createElement("div");
        document.body.appendChild(host);
        const onClose = vi.fn();
        const eventBus = new EventBus();
        const urls: string[] = [];
        eventBus.addEventListener(Events.ROUTER_NAVIGATION, (e: any) => urls.push(e.detail.url));
        const dialog: any = await mount(DataWhereDialogComponent as any, host, {
            props: { target, onClose },
            env: {
                databaseService: {}, syncService: { remoteDelete: { preview } }, eventBus,
                appService: { getApps: vi.fn(async () => phoneApps) },
            },
        } as any);
        let destroyed = false;
        const destroy = () => {
            if (destroyed) return;
            destroyed = true;
            dialog.__owl__.app.destroy();
        };
        apps.push({ destroy });
        return { host, onClose, urls, eventBus, destroy };
    }

    const text = (host: HTMLElement) => host.querySelector(".data-where-dialog")!.textContent!;

    it("shows where a synced note lives and closes on Fermer", async () => {
        const { host, onClose } = await mountDialog(synced());
        await until(() => expect(text(host)).toContain("la tâche #41"));
        const body = text(host);
        expect(body).toContain("Où est cette note ?");
        expect(body).toContain("Sur ce téléphone");
        expect(body).toContain("odoo.example.com");
        const box = host.querySelector("[role=dialog]")!;
        expect(box.getAttribute("aria-modal")).toBe("true");
        const title = host.querySelector(`#${box.getAttribute("aria-labelledby")}`)!;
        expect(title.textContent).toBe("Où est cette note ?");
        const close = host.querySelector<HTMLButtonElement>(".data-where-dialog__close")!;
        expect(close.textContent!.trim()).toBe("Fermer");
        close.click();
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it.each([
        ["fr", "Où est cette note ?", /dans Odoo/],
        ["en", "Where is this note?", /in Odoo/],
    ])("%s: a note only queued for a server is not said to be in Odoo", async (lang, title, claim) => {
        stubStorage(lang);
        const { host } = await mountDialog(synced([], {
            syncRows: [{ id: "n1", perServer: { [A]: "pending" } }], links: [],
        }));
        await until(() => expect(text(host)).toContain(t("data_map.where.state.pending")));
        expect(text(host)).toContain(title);
        const phone = host.querySelector<HTMLElement>(".data-where-dialog__phone")!.textContent!;
        expect(phone).toContain(t("data_map.where.phone_also"));
        expect(phone).not.toMatch(claim);
    });

    it("lists the note's tracks with their server and state", async () => {
        const data = synced([{ id: "e1", type: "track", params: { ...PARAMS } }], {
            uploads: [{
                entryId: "e1", configId: A, remoteId: 7, sig: trackSignature(PARAMS), refusedSig: null,
                error: null, updatedAt: T,
            }],
        });
        const { host } = await mountDialog(data);
        await until(() => expect(text(host)).toContain("Traces de cette note"));
        const tracks = host.querySelector<HTMLElement>(".data-where-dialog__tracks")!;
        const body = tracks.textContent!;
        expect(body).toContain("Tournée du matin");
        const after = body.slice(body.indexOf("Tournée du matin"));
        expect(after).toContain("odoo.example.com");
        expect(after).toContain(t("data_map.where.state.synced"));
    });

    it("a track of a note synced with no server: the reason says it stays on the phone", async () => {
        const data = synced([{ id: "e1", type: "track", params: { ...PARAMS } }], { links: [], syncRows: [] });
        const { host } = await mountDialog(data);
        await until(() => expect(text(host)).toContain("Traces de cette note"));
        expect(host.querySelector(".data-where-dialog__tracks")!.textContent)
            .toContain("Sa note n'est synchronisée avec aucun serveur : la trace reste sur ce téléphone.");
    });

    it("a track row whose server was out of reach reads « Serveur injoignable »", async () => {
        const failed = {
            id: "op-1", clientUuid: "u-1", noteId: "e1", configId: A, kind: TRACK_UPLOAD, params: { noteId: "n1" },
            status: "failed" as const, attempts: 3, nextAttemptAt: null, lastError: TRACK_UNREACHABLE, dependsOn: null,
            createdAt: T, updatedAt: T,
        };
        const data = synced([{ id: "e1", type: "track", params: { ...PARAMS } }], { ops: [failed] });
        const { host } = await mountDialog(data, [APP_A], { kind: "track", entryId: "e1" });
        await until(() => expect(host.querySelector(".data-where-dialog__op-error")).not.toBeNull());
        expect(host.querySelector(".data-where-dialog__op-error")!.textContent).toBe("Serveur injoignable");
    });

    it("on the data page: → buttons with a hidden sign, ↗ with its browser label", async () => {
        window.history.pushState({}, "", "/options/sync_data");
        const { host } = await mountDialog(synced());
        await until(() => expect(host.querySelector(".data-where-dialog__go")).not.toBeNull());
        const go = [...host.querySelectorAll<HTMLButtonElement>(".data-where-dialog__go button")];
        expect(go.map((b) => b.textContent!.replace("→", "").trim())).toEqual(["Ouvrir la note", "Liste des notes"]);
        expect(go[0].querySelector("[aria-hidden=true]")!.textContent).toBe("→");
        const odoo = host.querySelector<HTMLButtonElement>(".data-where-dialog__place .data-where-dialog__external")!;
        expect(odoo.getAttribute("aria-label")).toBe("Fiche Odoo : la tâche #41, sur odoo.example.com (ouvre le navigateur)");
        expect(odoo.querySelector("[aria-hidden=true]")!.textContent).toBe("↗");
        const open = vi.spyOn(window, "open").mockReturnValue(null);
        odoo.click();
        expect(open).toHaveBeenCalledWith("https://odoo.example.com/web#id=41&model=project.task&view_type=form", "_blank", "noopener");
    });

    it("a track Odoo holds gets its ↗ under the note's track list", async () => {
        window.history.pushState({}, "", "/options/sync_data");
        const data = synced([{ id: "e1", type: "track", params: { ...PARAMS } }], {
            uploads: [{
                entryId: "e1", configId: A, remoteId: 7, sig: trackSignature(PARAMS), refusedSig: null,
                error: null, updatedAt: T,
            }],
        });
        const { host } = await mountDialog(data);
        await until(() => expect(host.querySelector(".data-where-dialog__tracks .data-where-dialog__external")).not.toBeNull());
        const odoo = host.querySelector<HTMLButtonElement>(".data-where-dialog__tracks .data-where-dialog__external")!;
        expect(odoo.getAttribute("aria-label")).toBe("Fiche Odoo : la trace GPS #7, sur odoo.example.com (ouvre le navigateur)");
        const go = [...host.querySelectorAll<HTMLButtonElement>(".data-where-dialog__go button")];
        expect(go.map((b) => b.textContent!.replace("→", "").trim()))
            .toEqual(["Ouvrir la note", "Voir « Tournée du matin » sur la carte", "Liste des notes"]);
    });

    it("on the note's own page the note button is hidden; « Liste des notes » closes then navigates", async () => {
        window.history.pushState({}, "", "/note/n1");
        const { host, onClose, urls } = await mountDialog(synced());
        await until(() => expect(host.querySelector(".data-where-dialog__go")).not.toBeNull());
        const go = [...host.querySelectorAll<HTMLButtonElement>(".data-where-dialog__go button")];
        expect(go.map((b) => b.textContent!.replace("→", "").trim())).toEqual(["Liste des notes"]);
        go[0].click();
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(urls).toEqual(["/notes?highlight=n1"]);
    });

    it("each Odoo record: its label, « Ouvrir dans l'appli » with the application's login, then ↗", async () => {
        window.history.pushState({}, "", "/options/sync_data");
        const other = { ...APP_A, database: "otherdb", password: "other" } as Application;
        const { host, onClose } = await mountDialog(synced(), [other, APP_A]);
        await until(() => expect(host.querySelector(".data-where-dialog__in-app")).not.toBeNull());
        const row = host.querySelector<HTMLElement>(".data-where-dialog__place .data-where-dialog__odoo-row")!;
        expect(row.querySelector(".data-where-dialog__odoo-label")!.textContent).toBe("Fiche Odoo : la tâche #41");
        const buttons = [...row.querySelectorAll<HTMLButtonElement>("button")];
        expect(buttons.map((b) => b.className)).toEqual([
            "data-where-dialog__go-btn data-where-dialog__in-app",
            "data-where-dialog__go-btn data-where-dialog__external",
        ]);
        const inApp = buttons[0];
        expect(inApp.textContent!.replace("🔑", "").trim()).toBe("Ouvrir dans l'appli");
        expect(inApp.querySelector("[aria-hidden=true]")!.textContent).toBe("🔑");
        expect(inApp.getAttribute("aria-label"))
            .toBe("Fiche Odoo : la tâche #41, sur odoo.example.com : ouvrir dans l'application, connexion automatique");
        inApp.click();
        await until(() => expect(openRecordInApp).toHaveBeenCalledTimes(1));
        expect(openRecordInApp).toHaveBeenCalledWith({
            label: "Fiche Odoo : la tâche #41",
            appUrl: "https://odoo.example.com", username: "admin", password: "secret",
            model: "project.task", resId: 41,
        });
        expect(onClose).not.toHaveBeenCalled();
        expect(host.querySelector(".data-where-dialog")).not.toBeNull();
    });

    it("a track Odoo holds opens its geo.track in the app", async () => {
        window.history.pushState({}, "", "/options/sync_data");
        const data = synced([{ id: "e1", type: "track", params: { ...PARAMS } }], {
            uploads: [{
                entryId: "e1", configId: A, remoteId: 7, sig: trackSignature(PARAMS), refusedSig: null,
                error: null, updatedAt: T,
            }],
        });
        const { host } = await mountDialog(data);
        await until(() => expect(host.querySelector(".data-where-dialog__tracks .data-where-dialog__in-app")).not.toBeNull());
        host.querySelector<HTMLButtonElement>(".data-where-dialog__tracks .data-where-dialog__in-app")!.click();
        await until(() => expect(openRecordInApp).toHaveBeenCalledTimes(1));
        expect(openRecordInApp).toHaveBeenCalledWith(expect.objectContaining({ model: "geo.track", resId: 7, password: "secret" }));
    });

    it("no « Ouvrir dans l'appli » when no application of this phone is on the server; ↗ stays", async () => {
        window.history.pushState({}, "", "/options/sync_data");
        const { host } = await mountDialog(synced(), [{ ...APP_A, database: "otherdb" } as Application]);
        await until(() => expect(host.querySelector(".data-where-dialog__external")).not.toBeNull());
        expect(host.querySelector(".data-where-dialog__in-app")).toBeNull();
        expect(host.querySelector(".data-where-dialog__odoo-label")!.textContent).toBe("Fiche Odoo : la tâche #41");
    });

    it("a note not stored yet gets no → button", async () => {
        window.history.pushState({}, "", "/options/sync_data");
        const { host } = await mountDialog(synced([], { notes: [] }));
        await until(() => expect(text(host)).toContain("Sur ce téléphone"));
        expect(host.querySelector(".data-where-dialog__go")).toBeNull();
    });

    it("a failed ↗ shows its error line above the actions", async () => {
        window.history.pushState({}, "", "/options/sync_data");
        const { host } = await mountDialog(synced());
        await until(() => expect(host.querySelector(".data-where-dialog__external")).not.toBeNull());
        vi.spyOn(console, "warn").mockImplementation(() => {});
        vi.spyOn(window, "open").mockImplementation(() => { throw new Error("blocked"); });
        host.querySelector<HTMLButtonElement>(".data-where-dialog__external")!.click();
        await until(() => expect(host.querySelector(".data-where-dialog__open-error")).not.toBeNull());
        const error = host.querySelector<HTMLElement>(".data-where-dialog__open-error")!;
        expect(error.textContent).toBe("Le lien n'a pas pu s'ouvrir");
        expect(error.nextElementSibling!.classList.contains("error-dialog__actions")).toBe(true);
    });

    /** n1 queued for A, nothing in Odoo yet. */
    const pending = () => synced([], { syncRows: [{ id: "n1", perServer: { [A]: "pending" } }], links: [] });

    it("the inspector reads again on each signal and stops once closed", async () => {
        vi.mocked(loadDataMapInput).mockResolvedValueOnce(pending());
        const { host, eventBus, destroy } = await mountDialog(synced());
        await until(() => expect(text(host)).toContain(t("data_map.where.state.pending")));
        eventBus.trigger(Events.OPTIONS_STATUS_CHANGED, {});
        await until(() => expect(text(host)).toContain(t("data_map.where.state.synced")));
        expect(text(host)).toContain("la tâche #41");
        const signals: Array<[number, () => void]> = [
            [3, () => eventBus.trigger(Events.RELOAD_NOTES)],
            [4, () => eventBus.trigger(Events.NOTE_PULLED, { noteId: "n1" })],
            [5, () => appListeners.get("resume")!()],
            [6, () => __setNetworkStatus({ connected: false, connectionType: "none" })],
        ];
        for (const [n, fire] of signals) {
            await until(() => expect(appListeners.has("resume")).toBe(true));
            fire();
            await until(() => expect(loadDataMapInput).toHaveBeenCalledTimes(n));
        }
        destroy();
        eventBus.trigger(Events.RELOAD_NOTES);
        __setNetworkStatus({ connected: true, connectionType: "wifi" });
        await new Promise((r) => setTimeout(r, 50));
        expect(loadDataMapInput).toHaveBeenCalledTimes(6);
        expect(appListeners.has("resume")).toBe(false);
    });

    it("a refresh keeps the shown content until the new read lands", async () => {
        let landSecond!: (data: DataMapInput) => void;
        vi.mocked(loadDataMapInput)
            .mockResolvedValueOnce(synced())
            .mockImplementationOnce(() => new Promise<DataMapInput>((r) => { landSecond = r; }));
        const { host, eventBus } = await mountDialog(synced());
        await until(() => expect(text(host)).toContain("la tâche #41"));
        eventBus.trigger(Events.RELOAD_NOTES);
        await until(() => expect(loadDataMapInput).toHaveBeenCalledTimes(2));
        await new Promise((r) => setTimeout(r, 50));
        expect(text(host)).toContain("la tâche #41");
        expect(text(host)).not.toContain("Lecture…");
        landSecond(synced([], { links: [{ ...LINK, resId: 52 }] }));
        await until(() => expect(text(host)).toContain("la tâche #52"));
        const place = host.querySelector<HTMLElement>(".data-where-dialog__place .data-where-dialog__records")!;
        expect(place.textContent).not.toContain("la tâche #41");
    });

    it("a read that succeeds after a failure clears the error", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        vi.mocked(loadDataMapInput).mockRejectedValueOnce(new Error("database locked"));
        const { host, eventBus } = await mountDialog(synced());
        await until(() => expect(text(host)).toContain(t("data_map.where.load_error")));
        eventBus.trigger(Events.RELOAD_NOTES);
        await until(() => expect(text(host)).toContain("la tâche #41"));
        expect(text(host)).not.toContain(t("data_map.where.load_error"));
    });
});

describe("OptionsSyncDataComponent mounted", () => {
    let apps: Array<{ destroy(): void }>;

    beforeEach(() => {
        stubStorage();
        apps = [];
        vi.mocked(loadDataMapInput).mockReset();
    });

    afterEach(() => {
        for (const app of apps) app.destroy();
        vi.useRealTimers();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        __resetNetwork();
        appListeners.clear();
        document.body.innerHTML = "";
    });

    /** Mounts the page on the eventBus given; the dialog it opens shares that env. */
    async function mountPage(eventBus: EventBus) {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const page: any = await mount(OptionsSyncDataComponent as any, host, {
            props: {},
            env: { databaseService: {}, syncService: { remoteDelete: { preview: vi.fn(async () => ODOO) } }, eventBus },
        } as any);
        apps.push({ destroy: () => page.__owl__.app.destroy() });
        return host;
    }

    it("the page reads again, keeps its open list and its dialog, and says when", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date(2026, 0, 2, 14, 5));
        const pendingData = synced([], { syncRows: [{ id: "n1", perServer: { [A]: "pending" } }], links: [] });
        const syncedData = synced();
        // The page and its open dialog both read: one current value rather than a queue of answers
        let current = pendingData;
        vi.mocked(loadDataMapInput).mockImplementation(async () => current);
        const eventBus = new EventBus();
        const host = await mountPage(eventBus);
        await until(() => expect(host.querySelector(".sync-data__count--pending")).not.toBeNull());
        host.querySelector<HTMLButtonElement>(".sync-data__count--pending")!.click();
        await until(() => expect(host.querySelector(".sync-data__list .sync-data__item")).not.toBeNull());
        host.querySelector<HTMLButtonElement>(".sync-data__list .sync-data__item")!.click();
        await until(() => expect(host.querySelector(".data-where-dialog")).not.toBeNull());
        expect(host.querySelector(".sync-data__updated")!.textContent).toBe("Mis à jour à 14:05");
        expect(host.querySelector(".sync-data__state-title")!.nextElementSibling!.classList.contains("sync-data__updated")).toBe(true);

        vi.setSystemTime(new Date(2026, 0, 2, 14, 7));
        current = syncedData;
        eventBus.trigger(Events.OPTIONS_STATUS_CHANGED, {});
        await until(() => expect(host.querySelector(".sync-data__updated")!.textContent).toBe("Mis à jour à 14:07"));
        expect(host.querySelector(".sync-data__list")).toBeNull();
        expect(host.querySelector(".data-where-dialog")).not.toBeNull();

        current = pendingData;
        eventBus.trigger(Events.RELOAD_NOTES);
        await until(() => expect(host.querySelector(".sync-data__list .sync-data__item")).not.toBeNull());
        expect(host.querySelector(".data-where-dialog")).not.toBeNull();
    });

    it("a listed note opens the inspector; a pending deletion stays plain text", async () => {
        vi.mocked(loadDataMapInput).mockResolvedValue(synced([], {
            ops: [{
                id: "op-1", clientUuid: "uuid-op-1", noteId: "unlink:n9", configId: A, kind: RECORD_UNLINK,
                params: { model: "project.task", resId: 42 }, status: "queued", attempts: 0, nextAttemptAt: null,
                lastError: null, dependsOn: null, createdAt: T, updatedAt: T,
            }],
        }));
        const host = document.createElement("div");
        document.body.appendChild(host);
        const page: any = await mount(OptionsSyncDataComponent as any, host, {
            props: {},
            env: { databaseService: {}, syncService: { remoteDelete: { preview: vi.fn(async () => ODOO) } }, eventBus: new EventBus() },
        } as any);
        apps.push({ destroy: () => page.__owl__.app.destroy() });
        await until(() => expect(host.querySelector(".sync-data__count--deletions")).not.toBeNull());

        host.querySelector<HTMLButtonElement>(".sync-data__count--deletions")!.click();
        await until(() => expect(host.querySelector(".sync-data__list li")).not.toBeNull());
        expect(host.querySelector(".sync-data__list .sync-data__item")).toBeNull();

        const tasks = [...host.querySelectorAll<HTMLButtonElement>(".sync-data__count--synced")];
        tasks[1].click();
        await until(() => expect(host.querySelector(".sync-data__item")).not.toBeNull());
        const item = host.querySelector<HTMLButtonElement>(".sync-data__item")!;
        expect(item.textContent!.trim()).toBe("Visite");
        item.click();
        await until(() => expect(host.querySelector(".data-where-dialog")).not.toBeNull());
        expect(host.querySelector("#data-where-dialog-title")!.textContent).toBe("Où est cette note ?");
        host.querySelector<HTMLButtonElement>(".data-where-dialog__close")!.click();
        await until(() => expect(host.querySelector(".data-where-dialog")).toBeNull());
    });
});
