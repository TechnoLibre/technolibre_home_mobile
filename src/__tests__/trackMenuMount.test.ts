// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the menu on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("../services/map/trackExport", () => ({
    shareTrackFile: vi.fn(),
    shareTrackText: vi.fn(),
    openTrackInMapApp: vi.fn(),
}));
vi.mock("../services/dataMap", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../services/dataMap")>()),
    loadDataMapInput: vi.fn(),
}));
vi.mock("../services/networkService", () => ({ networkService: { isOnline: vi.fn(async () => true) } }));
vi.mock("../plugins/trackRecorderPlugin", () => ({
    TrackRecorder: {
        status: vi.fn(async () => ({ state: "idle", entryId: null, seq: 0, distanceM: 0 })),
        stop: vi.fn(),
        readJournal: vi.fn(async () => ({ points: [] })),
        ackJournal: vi.fn(),
    },
}));

import { mount } from "@odoo/owl";
import { Dialog } from "@capacitor/dialog";
import { TrackMenuComponent } from "../components/track_menu/track_menu_component";
import { Events } from "../constants/events";
import { t } from "../i18n";
import type { Note, NoteEntryTrackParams } from "../models/note";
import type { DataMapInput } from "../services/dataMap";
import type { NoteLink } from "../services/databaseService";
import { loadDataMapInput } from "../services/dataMap";
import { openTrackInMapApp, shareTrackFile, shareTrackText } from "../services/map/trackExport";
import { trackSignature } from "../services/map/trackOdoo";
import type { TrackPoint } from "../services/map/trackStats";

const T = Date.UTC(2026, 0, 2, 3, 0, 0);

/** Three invented points around lat 45, lon 0. */
const POINTS: TrackPoint[] = [0, 1, 2].map((seq) => ({
    seq, t: T + seq * 60000, lat: 45 + seq * 0.001, lon: seq * 0.001, alt: null, acc: 5, speed: null, segment: 0,
}));

const PARAMS: NoteEntryTrackParams = {
    name: "Tour", state: "done", startedAt: T, endedAt: T + 120000,
    distanceM: 2400, elapsedS: 120, movingS: 100, pointCount: 3, bbox: null,
};

let host: HTMLElement;
let app: { destroy(): void } | null;
let env: any;
let bus: { trigger: ReturnType<typeof vi.fn>; addEventListener: ReturnType<typeof vi.fn>; removeEventListener: ReturnType<typeof vi.fn> };
let notes: Note[];
let writeText: ReturnType<typeof vi.fn>;

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => {
    for (let i = 0; i < 4; i++) await flush();
};

const btn = () => host.querySelector<HTMLButtonElement>(".track-menu__btn")!;
const sheet = () => host.querySelector<HTMLElement>(".action-sheet")!;
const item = (id: string) => host.querySelector<HTMLElement>(`[role="menuitem"][data-id="${id}"]`)!;
const ids = () => [...host.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((b) => b.dataset.id);

/** The popstate of the sheet's back over its own history entry. */
function popSheet() {
    const rest = { ...(window.history.state ?? {}) };
    delete rest.actionSheet;
    window.history.replaceState(rest, "");
    window.dispatchEvent(new PopStateEvent("popstate", { state: rest }));
}

/** The popstate of the picker's back over its own history entry. */
function popPicker() {
    const rest = { ...(window.history.state ?? {}) };
    delete rest.trackMovePicker;
    window.history.replaceState(rest, "");
    window.dispatchEvent(new PopStateEvent("popstate", { state: rest }));
}
const pickerRows = () => [...host.querySelectorAll<HTMLElement>(".track-move-picker [data-note-id]")].map((b) => b.dataset.noteId);

/** The note n1 linked to project.task 41 on c1: its tracks go there. */
const TASK_C1: NoteLink = {
    id: "l1", noteId: "n1", configId: "c1", model: "project.task", resId: 41, kind: "create",
    remoteState: "ok", createdAt: "2026-01-01T00:00:00.000Z", lastSyncedAt: null, params: {},
};

/** The snapshot loadDataMapInput reads: the note linked on server c1, and `over`. */
function input(over: Partial<DataMapInput> = {}): DataMapInput {
    return {
        notes, syncRows: [], links: [TASK_C1], ops: [], uploads: [], liveConfigIds: ["c1"],
        geoTrackMissing: [], trackUploadEnabled: true, syncStopped: new Map(), now: T, ...over,
    };
}

async function mountMenu(props: Record<string, unknown> = {}) {
    const c: any = await mount(TrackMenuComponent as any, host, {
        env,
        props: { noteId: "n1", entryId: "e1", params: PARAMS, noteTitle: "Visite", from: "note", ...props },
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
    writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    notes = [{
        id: "n1", title: "Visite", done: false, archived: false, pinned: false, tags: [],
        entries: [{ id: "e1", type: "track", params: { ...PARAMS } }],
    }, {
        id: "n2", title: "Chantier", done: false, archived: false, pinned: false, tags: [],
        entries: [],
    }];
    bus = { trigger: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() };
    env = {
        eventBus: bus,
        trackStore: { listPoints: vi.fn(async () => POINTS), deletePoints: vi.fn(async () => undefined) },
        noteService: {
            getNotes: vi.fn(async () => notes),
            getNewId: vi.fn(() => "n3"),
            crud: { edit: vi.fn(async () => true), add: vi.fn(async () => true), delete: vi.fn(async () => true) },
        },
        appService: { getApps: vi.fn(async () => []) },
        databaseService: {
            getLiveSyncConfigIds: vi.fn(async () => new Set(["c1"])),
            getServerCapability: vi.fn(async () => null),
            getNoteSyncStop: vi.fn(async () => null),
            getSyncHistory: vi.fn(async () => []),
            getAllTags: vi.fn(async () => []),
        },
        syncService: {
            tracks: { sendNow: vi.fn(async () => 1), releaseQueuedUploads: vi.fn(async () => 0) },
            recheckOptionalModels: vi.fn(),
        },
    };
    vi.mocked(loadDataMapInput).mockReset().mockImplementation(async () => input());
    vi.mocked(shareTrackFile).mockReset().mockResolvedValue("shared");
    vi.mocked(shareTrackText).mockReset().mockResolvedValue("shared");
    vi.mocked(openTrackInMapApp).mockReset().mockResolvedValue("opened");
    vi.mocked(Dialog.alert).mockClear();
    vi.mocked(Dialog.confirm).mockReset().mockResolvedValue({ value: true });
    vi.mocked(Dialog.prompt).mockReset().mockResolvedValue({ value: "", cancelled: true });
    host = document.createElement("div");
    document.body.appendChild(host);
    app = null;
});

afterEach(() => {
    app?.destroy();
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete (navigator as { clipboard?: unknown }).clipboard;
});

describe("Track ⋯ menu", () => {
    it("⋯ is a 44 px button named after the track", async () => {
        await mountMenu();
        expect(btn().getAttribute("aria-label")).toBe("Actions de la trace Tour");
        expect(btn().getAttribute("aria-haspopup")).toBe("menu");
        expect(btn().textContent!.trim()).toBe("⋯");
    });

    it("an unnamed track is named after its note", async () => {
        await mountMenu({ params: { ...PARAMS, name: "" } });
        expect(btn().getAttribute("aria-label")).toBe("Actions de la trace Visite");
    });

    it("tapping ⋯ opens the sheet titled with the track and its distance", async () => {
        await mountMenu();
        btn().click(); await settle();
        expect(sheet().querySelector("h2")!.textContent).toBe("Tour");
        expect(sheet().textContent).toContain("Tour");
        expect(sheet().textContent).toContain("2.40 km");
        expect(sheet().textContent).toContain("0:02:00");
        expect(ids()).toEqual(["export", "summary", "open_app", "copy", "stats", "where", "rename", "move", "why", "send_now", "hold", "note_sync", "delete"]);
        expect(env.trackStore.listPoints).toHaveBeenCalledWith("e1");
    });

    it("copy writes the clipboard within the tap", async () => {
        await mountMenu();
        btn().click(); await settle();
        item("copy").click();                                     // no await between the tap and the check
        expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringMatching(/^Départ : 45\.\d{5}, /));
        popSheet(); await settle();
        expect(host.querySelector('.track-menu__flash[role="status"]')!.textContent).toBe(t("track.menu.copied"));
    });

    it("a refused copy says so", async () => {
        writeText.mockRejectedValue(new Error("denied"));
        await mountMenu();
        btn().click(); await settle();
        item("copy").click(); popSheet(); await settle();
        expect(host.querySelector(".track-menu__flash")!.textContent).toBe(t("track.menu.copy_failed"));
    });

    it("Exporter… opens the format choice, KML shares a .kml", async () => {
        await mountMenu();
        btn().click(); await settle(); item("export").click(); popSheet(); await settle();
        expect(sheet().querySelector("h2")!.textContent).toBe(t("track.menu.export_title"));
        expect(ids()).toEqual(["gpx", "kml", "geojson"]);
        item("kml").click(); popSheet(); await settle();
        expect(shareTrackFile).toHaveBeenCalledWith("e1", "Tour", "kml", env.trackStore);
        expect(host.querySelector(".action-sheet")).toBeNull();
    });

    it("Partager un résumé shares the text summary under the track's name", async () => {
        await mountMenu();
        btn().click(); await settle(); item("summary").click(); popSheet(); await settle();
        expect(shareTrackText).toHaveBeenCalledWith("Tour", expect.stringMatching(/^Tour\n.+\nDistance : /));
    });

    it("no map app: a clear message offers Exporter…", async () => {
        vi.mocked(openTrackInMapApp).mockResolvedValue("no_app");
        vi.mocked(Dialog.confirm).mockResolvedValueOnce({ value: false });
        await mountMenu();
        btn().click(); await settle(); item("open_app").click(); popSheet(); await settle();
        expect(openTrackInMapApp).toHaveBeenCalledWith("e1", "Tour", env.trackStore);
        expect(Dialog.confirm).toHaveBeenCalledWith(expect.objectContaining({ message: t("track.menu.no_app"), okButtonTitle: t("track.menu.export") }));
        expect(host.querySelector(".action-sheet")).toBeNull();
    });

    it("no map app, Exporter… accepted: the format choice opens", async () => {
        vi.mocked(openTrackInMapApp).mockResolvedValue("no_app");
        await mountMenu();
        btn().click(); await settle(); item("open_app").click(); popSheet(); await settle();
        expect(ids()).toEqual(["gpx", "kml", "geojson"]);
    });

    it("Statistiques détaillées opens the note's stats page, or the map's from the map", async () => {
        await mountMenu();
        btn().click(); await settle(); item("stats").click(); popSheet(); await settle();
        expect(bus.trigger).toHaveBeenCalledWith(Events.ROUTER_NAVIGATION, { url: "/note/n1/track/e1/stats" });
        app!.destroy();
        host.replaceChildren();
        await mountMenu({ from: "map" });
        btn().click(); await settle(); item("stats").click(); popSheet(); await settle();
        expect(bus.trigger).toHaveBeenCalledWith(Events.ROUTER_NAVIGATION, { url: "/map/track/e1/stats" });
    });

    it("rename refuses an empty name", async () => {
        vi.mocked(Dialog.prompt).mockResolvedValueOnce({ value: "   ", cancelled: false });
        await mountMenu();
        btn().click(); await settle(); item("rename").click(); popSheet(); await settle();
        expect(Dialog.alert).toHaveBeenCalledWith({ message: t("track.menu.rename_empty") });
        expect(env.noteService.crud.edit).not.toHaveBeenCalled();
    });

    it("rename writes the trimmed name and flushes", async () => {
        vi.mocked(Dialog.prompt).mockResolvedValueOnce({ value: "  Boucle  ", cancelled: false });
        const onChanged = vi.fn();
        await mountMenu({ onChanged });
        btn().click(); await settle(); item("rename").click(); popSheet(); await settle();
        expect(Dialog.prompt).toHaveBeenCalledWith(expect.objectContaining({ title: t("track.menu.rename"), inputText: "Tour" }));
        expect(env.noteService.crud.edit).toHaveBeenCalledWith("n1", expect.objectContaining({
            entries: [expect.objectContaining({ params: expect.objectContaining({ name: "Boucle" }) })] }));
        expect(bus.trigger).toHaveBeenCalledWith(Events.OUTBOX_QUEUED, expect.anything());
        expect(onChanged).toHaveBeenCalled();
    });

    it("a cancelled rename writes nothing", async () => {
        await mountMenu();
        btn().click(); await settle(); item("rename").click(); popSheet(); await settle();
        expect(env.noteService.crud.edit).not.toHaveBeenCalled();
        expect(Dialog.alert).not.toHaveBeenCalled();
    });

    it("Envoyer maintenant asks the track sync and flushes", async () => {
        await mountMenu();
        btn().click(); await settle(); item("send_now").click(); popSheet(); await settle();
        expect(env.syncService.tracks.sendNow).toHaveBeenCalledWith("e1");
        expect(bus.trigger).toHaveBeenCalledWith(Events.OUTBOX_QUEUED, expect.anything());
        expect(host.querySelector(".track-menu__flash")!.textContent).toBe(t("track.menu.odoo_queued"));
    });

    it("Envoyer maintenant that queues nothing does not say it queued", async () => {
        env.syncService.tracks.sendNow.mockResolvedValue(0);
        await mountMenu();
        btn().click(); await settle(); item("send_now").click(); popSheet(); await settle();
        expect(env.syncService.tracks.sendNow).toHaveBeenCalledWith("e1");
        expect(host.querySelector(".track-menu__flash")!.textContent).toBe(t("track.menu.odoo_nothing"));
    });

    it("a track of a note whose sync is stopped: the Odoo line says so, no Odoo action", async () => {
        vi.mocked(loadDataMapInput).mockImplementation(async () => input({
            uploads: [{
                entryId: "e1", configId: "c1", remoteId: 7, sig: "older",
                refusedSig: null, error: null, updatedAt: new Date(T).toISOString(),
            }],
            syncStopped: new Map([["n1", "keep"]]),
        }));
        await mountMenu();
        btn().click(); await settle();
        expect(sheet().textContent).toContain(t("track.menu.odoo.note_stopped_keep"));
        expect(sheet().textContent).not.toContain(t("track.menu.odoo.pending"));
        for (const id of ["send_now", "hold", "send_again"]) expect(host.querySelector(`[data-id="${id}"]`)).toBeNull();
        expect(ids()).toEqual(["export", "summary", "open_app", "copy", "stats", "where", "rename", "move", "note_sync", "delete"]);
    });

    it("hold on a sent track asks Retirer / Garder; Garder writes odooHold keep and flushes", async () => {
        vi.mocked(loadDataMapInput).mockImplementation(async () => input({
            uploads: [{
                entryId: "e1", configId: "c1", remoteId: 7, sig: trackSignature(PARAMS),
                refusedSig: null, error: null, updatedAt: new Date(T).toISOString(),
            }],
        }));
        await mountMenu();
        btn().click(); await settle();
        expect(sheet().textContent).toContain(t("track.menu.odoo.sent"));
        item("hold").click(); popSheet(); await settle();
        expect(sheet().textContent).toContain(t("track.menu.hold_remove"));
        expect(sheet().querySelector("h2")!.textContent).toBe(t("track.menu.hold_title"));
        expect(sheet().textContent).toContain(t("track.menu.hold_text"));
        item("keep").click(); popSheet(); await settle();
        expect(env.noteService.crud.edit).toHaveBeenCalledWith("n1", expect.objectContaining({
            entries: [expect.objectContaining({ params: expect.objectContaining({ odooHold: "keep" }) })] }));
        expect(bus.trigger).toHaveBeenCalledWith(Events.OUTBOX_QUEUED, expect.anything());
    });

    it("hold on a track never sent keeps it on the phone without asking", async () => {
        await mountMenu();
        btn().click(); await settle(); item("hold").click(); popSheet(); await settle();
        expect(host.querySelector(".action-sheet")).toBeNull();
        expect(env.noteService.crud.edit).toHaveBeenCalledWith("n1", expect.objectContaining({
            entries: [expect.objectContaining({ params: expect.objectContaining({ odooHold: "keep" }) })] }));
    });

    it("a held track offers Envoyer à nouveau, which clears the hold", async () => {
        notes[0].entries[0].params = { ...PARAMS, odooHold: "keep" };
        await mountMenu({ params: { ...PARAMS, odooHold: "keep" } });
        btn().click(); await settle();
        expect(sheet().textContent).toContain(t("track.menu.odoo.held_keep"));
        expect(host.querySelector('[data-id="hold"]')).toBeNull();
        item("send_again").click(); popSheet(); await settle();
        const written = env.noteService.crud.edit.mock.calls[0][1] as Note;
        expect("odooHold" in written.entries[0].params).toBe(false);
        expect(bus.trigger).toHaveBeenCalledWith(Events.OUTBOX_QUEUED, expect.anything());
    });

    it("a server without geo.track: the Odoo line says so and there is no Envoyer maintenant", async () => {
        vi.mocked(loadDataMapInput).mockImplementation(async () => input({ geoTrackMissing: ["c1"] }));
        await mountMenu();
        btn().click(); await settle();
        expect(sheet().textContent).toContain(t("track.menu.odoo.no_module"));
        expect(host.querySelector('[data-id="send_now"]')).toBeNull();
    });

    it("a note synced with no server: the Odoo line says the track stays here, nothing to send", async () => {
        vi.mocked(loadDataMapInput).mockImplementation(async () => input({ links: [] }));
        await mountMenu();
        btn().click(); await settle();
        expect(sheet().textContent).toContain("Note non synchronisée : la trace reste sur ce téléphone");
        expect(host.querySelector('[data-id="send_now"]')).toBeNull();
        expect(host.querySelector('[data-id="why"]')).toBeNull();
        expect(ids()).toContain("note_sync");
    });

    it("no server: no Odoo group, and the snapshot is not read", async () => {
        env.databaseService.getLiveSyncConfigIds.mockResolvedValue(new Set());
        await mountMenu();
        btn().click(); await settle();
        expect(sheet().textContent).not.toContain("Odoo");
        expect(loadDataMapInput).not.toHaveBeenCalled();
        expect(ids()).toEqual(["export", "summary", "open_app", "copy", "stats", "where", "rename", "move", "delete"]);
    });

    it("delete asks first, then calls the host's deleteEntry", async () => {
        const deleteEntry = vi.fn(async () => undefined);
        await mountMenu({ deleteEntry });
        btn().click(); await settle(); item("delete").click(); popSheet(); await settle();
        expect(Dialog.confirm).toHaveBeenCalledWith(expect.objectContaining({
            title: t("track.menu.delete_title"),
            message: t("data_map.action.delete_track.text"),
            okButtonTitle: t("track.menu.delete"),
        }));
        expect(deleteEntry).toHaveBeenCalledWith("e1");
        expect(env.noteService.crud.edit).not.toHaveBeenCalled();
        expect(bus.trigger).toHaveBeenCalledWith(Events.OUTBOX_QUEUED, expect.anything());
    });

    it("delete refused at the question deletes nothing", async () => {
        vi.mocked(Dialog.confirm).mockResolvedValueOnce({ value: false });
        const deleteEntry = vi.fn(async () => undefined);
        await mountMenu({ deleteEntry });
        btn().click(); await settle(); item("delete").click(); popSheet(); await settle();
        expect(deleteEntry).not.toHaveBeenCalled();
    });

    it("delete from the map removes the entry from its note, discards its points and reloads the list", async () => {
        const onChanged = vi.fn();
        await mountMenu({ from: "map", onChanged });
        btn().click(); await settle(); item("delete").click(); popSheet(); await settle();
        expect(env.noteService.crud.edit).toHaveBeenCalledWith("n1", expect.objectContaining({ entries: [] }));
        expect(env.trackStore.deletePoints).toHaveBeenCalledWith("e1");
        expect(onChanged).toHaveBeenCalled();
        expect(bus.trigger).toHaveBeenCalledWith(Events.OUTBOX_QUEUED, expect.anything());
    });

    it("while recording the sheet shows only copy, stats, where and rename", async () => {
        await mountMenu({ params: { ...PARAMS, state: "recording", endedAt: null } });
        btn().click(); await settle();
        expect(ids()).toEqual(["copy", "stats", "where", "rename"]);
        expect(loadDataMapInput).not.toHaveBeenCalled();
    });

    it("from the map, « Dans la note » opens the note; in the note it is not offered", async () => {
        await mountMenu({ from: "map" });
        btn().click();
        await settle();
        expect(item("in_note").textContent).toContain("Dans la note « Visite »");
        item("in_note").click();
        popSheet();
        await settle();
        expect(bus.trigger).toHaveBeenCalledWith(Events.ROUTER_NAVIGATION, { url: "/note/n1" });
        app!.destroy();
        app = null;
        await mountMenu({ from: "note" });
        btn().click();
        await settle();
        expect(ids()).not.toContain("in_note");
    });

    it("Déplacer… lists the other notes, searches, confirms what changes, then moves", async () => {
        await mountMenu();
        btn().click();
        await settle();
        item("move").click();
        popSheet();
        await settle();
        expect(pickerRows()).toEqual(["", "n2"]);
        const search = host.querySelector<HTMLInputElement>(".track-move-picker__search")!;
        search.value = "zzz";
        search.dispatchEvent(new Event("input"));
        await settle();
        expect(pickerRows()).toEqual([""]);
        expect(host.querySelector(".track-move-picker__none")!.textContent).toBe("Aucune autre note ne correspond.");
        search.value = "chant";
        search.dispatchEvent(new Event("input"));
        await settle();
        host.querySelector<HTMLElement>('.track-move-picker [data-note-id="n2"]')!.click();
        popPicker();
        await settle();
        const asked = vi.mocked(Dialog.confirm).mock.calls[0][0];
        expect(asked.title).toBe("Déplacer la trace dans « Chantier » ?");
        expect(asked.message.split("\n\n")[0])
            .toBe("Elle quitte « Visite » et s'ajoute à la fin de « Chantier », avec la même identité : rien n'est copié.");
        expect(asked.okButtonTitle).toBe("Déplacer");
        expect(env.noteService.crud.edit.mock.calls.map((c: any[]) => [c[0], c[1].entries.map((e: any) => e.id)]))
            .toEqual([["n2", ["e1"]], ["n1", []]]);
        expect(bus.trigger).toHaveBeenCalledWith(Events.TRACK_ENTRY_MOVED, { fromNoteId: "n1", toNoteId: "n2", entryId: "e1" });
        expect(bus.trigger).toHaveBeenCalledWith(Events.OUTBOX_QUEUED, {});
    });

    it("« Nouvelle note » makes a note named after the track; a refused confirmation moves nothing", async () => {
        vi.mocked(Dialog.confirm).mockResolvedValueOnce({ value: false });
        await mountMenu();
        btn().click();
        await settle();
        item("move").click();
        popSheet();
        await settle();
        host.querySelector<HTMLElement>('.track-move-picker [data-note-id=""]')!.click();
        popPicker();
        await settle();
        expect(vi.mocked(Dialog.confirm).mock.calls[0][0].title).toBe("Déplacer la trace dans « Tour » ?");
        expect(env.noteService.crud.add).not.toHaveBeenCalled();
        expect(env.noteService.crud.edit).not.toHaveBeenCalled();
    });

    it("while recording, no Déplacer…", async () => {
        await mountMenu({ params: { ...PARAMS, state: "recording" } });
        btn().click();
        await settle();
        expect(ids()).not.toContain("move");
    });

    const A = "https://odoo.example.com|admin|mydb";
    const queued = (over: Record<string, any> = {}) => ({
        id: "op-1", clientUuid: "u-1", noteId: "e1", configId: "c1", kind: "track.upload", params: { noteId: "n1" },
        status: "queued", attempts: 0, nextAttemptAt: null, lastError: null, dependsOn: null,
        createdAt: new Date(T).toISOString(), updatedAt: new Date(T).toISOString(), ...over,
    });

    it("a pending Odoo line is a button that opens why the track waits and what to do", async () => {
        vi.mocked(loadDataMapInput).mockImplementation(async () => input({ ops: [queued()] as any }));
        await mountMenu();
        btn().click();
        await settle();
        const status = host.querySelector<HTMLElement>(".action-sheet__status--action")!;
        expect(status.textContent).toContain("En attente");
        status.click();
        popSheet();
        await settle();
        expect(host.querySelector(".action-sheet__title")!.textContent).toBe("Pourquoi cette trace attend");
        const lines = [...host.querySelectorAll(".action-sheet__lines li")].map((li) => li.textContent);
        expect(lines).toHaveLength(1);
        expect(lines[0]).toMatch(/^c1 : dans la file d'envoi depuis .+ ; elle part au prochain envoi\.$/);
        expect(ids()).toEqual(["send_now", "where"]);
    });

    it("Où est cette trace ? calls the host's openWhere, else asks the note screen", async () => {
        vi.mocked(loadDataMapInput).mockImplementation(async () => input({ ops: [queued()] as any }));
        const openWhere = vi.fn();
        await mountMenu({ from: "map", openWhere });
        btn().click();
        await settle();
        host.querySelector<HTMLElement>(".action-sheet__status--action")!.click();
        popSheet();
        await settle();
        item("where").click();
        popSheet();
        await settle();
        expect(openWhere).toHaveBeenCalledWith("e1");
        app!.destroy();
        app = null;
        await mountMenu();
        btn().click();
        await settle();
        host.querySelector<HTMLElement>(".action-sheet__status--action")!.click();
        popSheet();
        await settle();
        item("where").click();
        popSheet();
        await settle();
        expect(bus.trigger).toHaveBeenCalledWith(Events.OPEN_DATA_WHERE, { kind: "track", entryId: "e1" });
    });

    it("the ⋯ sheet's Où est cette trace ? asks the note screen once the sheet's back has landed", async () => {
        await mountMenu();
        btn().click(); await settle();
        expect(item("where").textContent).toContain("Où est cette trace ?");
        item("where").click();
        expect(bus.trigger).not.toHaveBeenCalledWith(Events.OPEN_DATA_WHERE, expect.anything());
        popSheet(); await settle();
        expect(bus.trigger).toHaveBeenCalledWith(Events.OPEN_DATA_WHERE, { kind: "track", entryId: "e1" });
        expect(host.querySelector(".action-sheet")).toBeNull();
    });

    it("the ⋯ sheet's Où est cette trace ? opens the Maps list's inspector there, recording too", async () => {
        const openWhere = vi.fn();
        await mountMenu({ from: "map", openWhere, params: { ...PARAMS, state: "recording", endedAt: null } });
        btn().click(); await settle();
        item("where").click();
        expect(openWhere).not.toHaveBeenCalled();
        popSheet(); await settle();
        expect(openWhere).toHaveBeenCalledWith("e1");
        expect(bus.trigger).not.toHaveBeenCalledWith(Events.OPEN_DATA_WHERE, expect.anything());
    });

    it("Revérifier le serveur rechecks the server of the cause, then shows its answer in the sheet", async () => {
        env.databaseService.getLiveSyncConfigIds = vi.fn(async () => new Set([A]));
        env.appService.getApps = vi.fn(async () => [{ url: "https://odoo.example.com", username: "admin", database: "mydb", password: "x" }]);
        env.syncService.recheckOptionalModels = vi.fn(async () => ({ reached: false, caps: {}, stopped: "unreachable", error: null }));
        vi.mocked(loadDataMapInput).mockImplementation(async () => input({
            liveConfigIds: [A],
            ops: [queued({ configId: A, status: "failed", attempts: 1, lastError: "Failed to fetch" })] as any,
        }));
        await mountMenu();
        btn().click();
        await settle();
        host.querySelector<HTMLElement>(".action-sheet__status--action")!.click();
        popSheet();
        await settle();
        item("recheck").click();
        popSheet();
        await settle();
        expect(env.syncService.recheckOptionalModels).toHaveBeenCalledWith(
            expect.objectContaining({ odooUrl: "https://odoo.example.com", database: "mydb" }), { online: true, clear: true });
        expect(bus.trigger).toHaveBeenCalledWith(Events.OUTBOX_QUEUED, {});
        expect(host.querySelector(".action-sheet__text")!.textContent)
            .toBe("odoo.example.com : Serveur injoignable : rien n'a été vérifié, les réponses précédentes sont gardées.");
    });

    it("Synchro de la note opens the note's sync sheet once the track sheet is gone", async () => {
        await mountMenu();
        btn().click();
        await settle();
        item("note_sync").click();
        popSheet();
        await settle();
        expect(host.querySelector(".action-sheet")).toBeNull();
        expect(host.querySelector(".note-sync-sheet")).not.toBeNull();
    });

    it("a failed share says its message", async () => {
        vi.mocked(shareTrackFile).mockRejectedValue(new Error("disque plein"));
        await mountMenu();
        btn().click(); await settle(); item("export").click(); popSheet(); await settle();
        item("gpx").click(); popSheet(); await settle();
        expect(host.querySelector(".track-menu__flash")!.textContent).toContain("disque plein");
    });

    it("one action at a time: ⋯ waits while a share is open", async () => {
        let finish!: (v: "shared") => void;
        vi.mocked(shareTrackText).mockImplementation(() => new Promise((r) => { finish = r; }));
        await mountMenu();
        btn().click(); await settle(); item("summary").click(); popSheet(); await settle();
        expect(btn().disabled).toBe(true);
        btn().click(); await settle();
        expect(host.querySelector(".action-sheet")).toBeNull();
        finish("shared"); await settle();
        expect(btn().disabled).toBe(false);
    });
});
