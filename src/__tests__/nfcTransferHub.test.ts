// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the hub on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<div class="heading-stub"/>`;
    }
    return { HeadingComponent };
});
// @capacitor/app has no alias in vitest.config.ts: the listeners are kept by event.
const app = vi.hoisted(() => ({ listeners: new Map<string, () => void>(), removed: [] as string[] }));
vi.mock("@capacitor/app", () => ({
    App: {
        addListener: vi.fn(async (event: string, fn: () => void) => {
            app.listeners.set(event, fn);
            return {
                remove: async () => {
                    app.listeners.delete(event);
                    app.removed.push(event);
                },
            };
        }),
    },
}));

import { EventBus, mount } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { NfcTransferHubComponent } from "../components/nfc_transfer/hub/nfc_transfer_hub_component";
import { OPTIONS_ROWS } from "../components/options/optionsRegistry";
import { routes } from "../js/routes";
import { Events } from "../constants/events";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { matchingRowIds } from "../services/options/optionsSearch";
import type { TransferStatus } from "../plugins/nfcTransferPlugin";
import { Dialog } from "@capacitor/dialog";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { NoteService } from "../services/note/noteService";
import { addNfcTransferHistoryTable } from "../services/migrations/addNfcTransferHistoryTable";
import { TransferHistoryStore, type NewTransferHistoryEntry } from "../services/nfcTransfer/transferHistory";
import { transferJournal } from "../services/nfcTransfer/transferJournal";
import { formatBytes } from "../utils/formatBytes";

let host: HTMLElement;
let destroy: (() => void) | null;
let urls: string[];
const getPlatform = Capacitor.getPlatform;

const flush = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
};

function setPlatform(platform: () => string): void {
    (Capacitor as { getPlatform: () => string }).getPlatform = platform;
}

const STATUS: TransferStatus = {
    removed: false, nfc: "on", hce: true, hceRouted: true, wifiDirect: false, deviceName: "Téléphone Exemple",
};

let getStatus: ReturnType<typeof vi.fn>;
let openNfcSettings: ReturnType<typeof vi.fn>;

function plugin(status: Partial<TransferStatus>): void {
    getStatus = vi.fn(async () => ({ ...STATUS, ...status }));
    openNfcSettings = vi.fn(async () => undefined);
    __setPluginMock("NfcTransferPlugin", { getStatus, openNfcSettings });
}

let reloads: number;

async function mountHub(extraEnv: Record<string, unknown> = {}): Promise<void> {
    const eventBus = new EventBus();
    eventBus.addEventListener(Events.ROUTER_NAVIGATION, (ev: Event) => {
        urls.push((ev as CustomEvent).detail.url);
    });
    eventBus.addEventListener(Events.RELOAD_NOTES, () => { reloads++; });
    const c = (await mount(NfcTransferHubComponent as never, host, { props: {}, env: { eventBus, ...extraEnv } } as never)) as {
        __owl__: { app: { destroy(): void } };
    };
    destroy = () => c.__owl__.app.destroy();
    await flush();
}

const el = <T extends HTMLElement = HTMLElement>(id: string) => host.querySelector<T>("#" + id);
const notes = () => [...host.querySelectorAll(".nfc-transfer-hub__note")].map((n) => n.textContent!.trim());

beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("app_lang", "fr");
    __clearPluginMocks();
    app.listeners.clear();
    app.removed.length = 0;
    setPlatform(() => "android");
    host = document.createElement("div");
    document.body.appendChild(host);
    destroy = null;
    urls = [];
    reloads = 0;
});

afterEach(() => {
    destroy?.();
    host.remove();
    setPlatform(getPlatform);
    __clearPluginMocks();
});

describe("NFC transfer hub", () => {
    it("says Android only off Android, and asks nothing", async () => {
        setPlatform(() => "web");
        plugin({});
        await mountHub();
        expect(notes()).toEqual([fr["nfc_transfer.android_only"]]);
        expect(getStatus).not.toHaveBeenCalled();
        expect(el("nfc-transfer-receive")).toBeNull();
    });

    it("says removed in a build without the transfer", async () => {
        plugin({ removed: true });
        await mountHub();
        expect(notes()).toEqual([fr["nfc_transfer.removed"]]);
        expect(el("nfc-transfer-receive")).toBeNull();
        expect(el("nfc-transfer-send")).toBeNull();
    });

    it("says a phone without NFC has none", async () => {
        plugin({ nfc: "unsupported", hce: false });
        await mountHub();
        expect(notes()).toEqual([fr["nfc_transfer.nfc_unsupported"]]);
        expect(el("nfc-transfer-receive")).toBeNull();
    });

    it("offers to turn NFC on when it is off", async () => {
        plugin({ nfc: "off" });
        await mountHub();
        expect(notes()).toEqual([fr["nfc_transfer.nfc_off"]]);
        const enable = el<HTMLButtonElement>("nfc-transfer-enable")!;
        expect(enable.textContent!.trim()).toBe(fr["nfc_transfer.enable"]);
        enable.click();
        await flush();
        expect(openNfcSettings).toHaveBeenCalledOnce();
    });

    it("reads the status again when the app comes back", async () => {
        plugin({ nfc: "off" });
        await mountHub();
        getStatus.mockImplementation(async () => STATUS);
        app.listeners.get("resume")!();
        await flush();
        expect(getStatus).toHaveBeenCalledTimes(2);
        expect(el("nfc-transfer-enable")).toBeNull();
        expect(el("nfc-transfer-receive")).not.toBeNull();
    });

    it("opens the receive, send and settings screens", async () => {
        plugin({});
        await mountHub();
        expect(notes()).toEqual([]);
        expect(el("nfc-transfer-receive")!.textContent!.trim()).toBe(fr["nfc_transfer.receive"]);
        expect(el("nfc-transfer-send")!.textContent!.trim()).toBe(fr["nfc_transfer.send"]);
        el<HTMLButtonElement>("nfc-transfer-receive")!.click();
        el<HTMLButtonElement>("nfc-transfer-send")!.click();
        el<HTMLButtonElement>("nfc-transfer-settings")!.click();
        expect(urls).toEqual(["/nfc_transfer/receive", "/nfc_transfer/send", "/options/nfc_transfer_settings"]);
    });

    it("keeps sending disabled without card emulation", async () => {
        plugin({ hce: false, hceRouted: false });
        await mountHub();
        const send = el<HTMLButtonElement>("nfc-transfer-send")!;
        expect(send.disabled).toBe(true);
        expect(notes()).toEqual([fr["nfc_transfer.no_hce"]]);
        send.click();
        expect(urls).toEqual([]);
        expect(el<HTMLButtonElement>("nfc-transfer-receive")!.disabled).toBe(false);
    });

    it("warns when the AID is routed elsewhere, sending still enabled", async () => {
        plugin({ hceRouted: false });
        await mountHub();
        expect(el<HTMLButtonElement>("nfc-transfer-send")!.disabled).toBe(false);
        expect(notes()).toEqual([fr["nfc_transfer.hce_not_routed"]]);
    });

    it("stops following the app once left", async () => {
        plugin({});
        await mountHub();
        destroy!();
        destroy = null;
        await flush();
        expect(app.removed).toContain("resume");
    });
});

describe("NFC transfer history on the hub", () => {
    let db: DatabaseService;
    let store: TransferHistoryStore;
    let probe: ReturnType<typeof vi.fn>;
    let open: ReturnType<typeof vi.fn>;
    let copyIn: ReturnType<typeof vi.fn>;
    const PHOTO: NewTransferHistoryEntry = {
        direction: "received", name: "Photo Exemple.jpg", mime: "image/jpeg", size: 120_000, link: "nfc",
        outcome: "done", reason: null, uri: "content://media/external_primary/images/media/41",
    };
    const GONE = "content://media/external_primary/images/media/99";

    beforeEach(async () => {
        SecureStoragePlugin._store.clear();
        db = new DatabaseService();
        await db.initialize();
        await addNfcTransferHistoryTable(db);
        store = new TransferHistoryStore(db);
        plugin({});
        probe = vi.fn(async (o: { path: string }) => ({ exists: o.path !== GONE, readable: o.path !== GONE }));
        open = vi.fn(async () => undefined);
        copyIn = vi.fn(async (o: { to: string }) => ({ uri: "file:///storage/app/files/" + o.to, bytes: 120_000 }));
        __setPluginMock("NoteFile", { probe, open, copyIn });
        vi.mocked(Dialog.confirm).mockClear();
    });

    /** The hub with this database and a note service over it. */
    async function mountWithHistory(): Promise<void> {
        const noteService = new NoteService(new EventBus() as never, db as never);
        await mountHub({ databaseService: db, noteService });
    }

    const rows = () => [...host.querySelectorAll<HTMLElement>(".nfc-transfer-hub__row")];
    const button = (row: HTMLElement, cls: string) => row.querySelector<HTMLButtonElement>("." + cls);

    it("lists received and sent transfers, newest first, with size, link and how they ended", async () => {
        await store.add(PHOTO, new Date(Date.UTC(2026, 11, 25, 10, 0)));
        await store.add({ ...PHOTO, direction: "sent", name: "Chanson Exemple.mp3", mime: "audio/mpeg", size: 5_242_880,
            link: "wifi", outcome: "failed", reason: "link", uri: null }, new Date(Date.UTC(2026, 11, 25, 11, 0)));
        await store.add({ ...PHOTO, name: "Refusée.jpg", outcome: "refused", uri: null }, new Date(Date.UTC(2026, 11, 25, 12, 0)));
        await store.add({ ...PHOTO, name: "Annulée.jpg", outcome: "cancelled", reason: "peer", uri: null },
            new Date(Date.UTC(2026, 11, 25, 13, 0)));
        await mountWithHistory();
        expect(el("nfc-transfer-history-title")!.textContent).toBe(fr["nfc_transfer.history.title"]);
        const shown = rows();
        expect(shown.map((r) => r.dataset.outcome)).toEqual(["cancelled", "refused", "failed", "done"]);
        expect(shown[0].textContent).toContain(fr["nfc_transfer.history.cancelled_peer"]);
        expect(shown[1].textContent).toContain(fr["nfc_transfer.history.refused"]);
        expect(shown[2].textContent).toContain(fr["nfc_transfer.history.sent"]);
        expect(shown[2].textContent).toContain(formatBytes(5_242_880, "fr"));
        expect(shown[2].textContent).toContain(fr["nfc_transfer.history.link_wifi"]);
        expect(shown[2].textContent).toContain(fr["nfc_transfer.history.failed"].replace("{reason}", fr["nfc_transfer.failure.link"]));
        expect(shown[3].textContent).toContain(fr["nfc_transfer.history.received"]);
        expect(shown[3].textContent).toContain("Photo Exemple.jpg");
        expect(shown[3].textContent).toContain(fr["nfc_transfer.history.done"]);
        expect(shown[3].textContent).toContain(fr["nfc_transfer.history.link_nfc"]);
        // Only a received file saved offers Ouvrir and the gallery.
        expect(shown.slice(0, 3).map((r) => button(r, "nfc-transfer-history-open"))).toEqual([null, null, null]);
        expect(button(shown[3], "nfc-transfer-history-open")).not.toBeNull();
        expect(button(shown[3], "nfc-transfer-history-gallery")!.textContent!.trim()).toBe(fr["nfc_transfer.history.add_gallery"]);
    });

    it("opens a received file from its row", async () => {
        await store.add(PHOTO);
        await mountWithHistory();
        button(rows()[0], "nfc-transfer-history-open")!.click();
        await flush();
        expect(open).toHaveBeenCalledWith({ path: PHOTO.uri, mimeType: "image/jpeg" });
    });

    it("says a deleted file is gone and offers neither Ouvrir nor the gallery", async () => {
        await store.add({ ...PHOTO, uri: GONE });
        await mountWithHistory();
        const row = rows()[0];
        expect(row.textContent).toContain(fr["nfc_transfer.history.deleted"]);
        expect(button(row, "nfc-transfer-history-open")).toBeNull();
        expect(button(row, "nfc-transfer-history-gallery")).toBeNull();
        expect(button(row, "nfc-transfer-history-delete")).not.toBeNull();
    });

    it("adds a received picture to the ERPLibre gallery, then opens its note", async () => {
        const written = (await store.add(PHOTO))!;
        await mountWithHistory();
        button(rows()[0], "nfc-transfer-history-gallery")!.click();
        await flush();
        const noteId = (await store.list())[0].galleryNoteId!;
        const note = (await db.getNoteById(noteId))!;
        expect(note.title).toBe("Reçu par NFC — Photo Exemple.jpg");
        expect(note.entries[0]).toMatchObject({ type: "photo", params: { linked: false, source: "gallery", originalUri: PHOTO.uri } });
        expect(copyIn).toHaveBeenCalledWith(expect.objectContaining({ path: PHOTO.uri, to: expect.stringMatching(`^notes/${noteId}/`) }));
        expect(reloads).toBe(1);
        const inGallery = button(rows()[0], "nfc-transfer-history-in-gallery")!;
        expect(inGallery.textContent!.trim()).toBe(fr["nfc_transfer.history.in_gallery"]);
        expect(button(rows()[0], "nfc-transfer-history-gallery")).toBeNull();
        inGallery.click();
        expect(urls).toEqual([`/note/${noteId}`]);
        expect(written.id).toBe(rows()[0].dataset.id);
    });

    it("offers the gallery again once its note is deleted, never for a song", async () => {
        const a = (await store.add(PHOTO))!;
        await store.setGalleryNote(a.id, "00000000-0000-4000-8000-000000000000");
        await store.add({ ...PHOTO, name: "Chanson Exemple.mp3", mime: "audio/mpeg",
            uri: "content://media/external_primary/audio/media/7" });
        await mountWithHistory();
        expect(button(rows()[0], "nfc-transfer-history-gallery")).toBeNull();
        expect(button(rows()[0], "nfc-transfer-history-open")).not.toBeNull();
        expect(button(rows()[1], "nfc-transfer-history-gallery")).not.toBeNull();
    });

    it("says when the picture cannot be added", async () => {
        copyIn.mockRejectedValueOnce(new Error("gone"));
        await store.add(PHOTO);
        await mountWithHistory();
        button(rows()[0], "nfc-transfer-history-gallery")!.click();
        await flush();
        expect(host.textContent).toContain(fr["nfc_transfer.history.gallery_failed"]);
        expect((await store.list())[0].galleryNoteId).toBeNull();
    });

    it("deletes one row, then every row once confirmed, never a file", async () => {
        await store.add(PHOTO, new Date(1));
        await store.add({ ...PHOTO, name: "Deuxième.jpg" }, new Date(2));
        await store.add({ ...PHOTO, name: "Troisième.jpg" }, new Date(3));
        await mountWithHistory();
        const del = button(rows()[0], "nfc-transfer-history-delete")!;
        expect(del.getAttribute("aria-label")).toBe("Supprimer « Troisième.jpg » de l'historique");
        del.click();
        await flush();
        expect(rows().map((r) => r.textContent)).not.toContain(expect.stringContaining("Troisième.jpg"));
        expect(rows()).toHaveLength(2);
        vi.mocked(Dialog.confirm).mockResolvedValueOnce({ value: false });
        el<HTMLButtonElement>("nfc-transfer-history-clear")!.click();
        await flush();
        expect(rows()).toHaveLength(2);
        el<HTMLButtonElement>("nfc-transfer-history-clear")!.click();
        await flush();
        expect(Dialog.confirm).toHaveBeenCalledWith(expect.objectContaining({ message: fr["nfc_transfer.history.clear_confirm"] }));
        expect(rows()).toHaveLength(0);
        expect(el("nfc-transfer-history")).toBeNull();
        expect(await store.list()).toEqual([]);
        expect(open).not.toHaveBeenCalled();
    });

    it("reads the history again when the app comes back", async () => {
        await mountWithHistory();
        expect(el("nfc-transfer-history")).toBeNull();
        await store.add(PHOTO);
        app.listeners.get("resume")!();
        await flush();
        expect(rows()).toHaveLength(1);
    });

    it("reads the history again after each row the journal writes, and stops once left", async () => {
        await mountWithHistory();
        expect(el("nfc-transfer-history")).toBeNull();
        // A receive left on its screen ends while the hub is shown.
        transferJournal.use(db);
        await transferJournal.handle({ type: "offer", role: "receive", sessionId: "aa11", name: "Photo Exemple.jpg",
            mime: "image/jpeg", family: "image", size: 120_000, peerName: "", code: "0427", tooLarge: false,
            wifiOffered: false, suggestedLink: "nfc", wifiReason: null });
        await transferJournal.handle({ type: "done", role: "receive", name: "Photo Exemple.jpg", mime: "image/jpeg",
            uri: "content://media/external/images/media/12" });
        await flush();
        expect(rows()).toHaveLength(1);
        expect(button(rows()[0], "nfc-transfer-history-open")).not.toBeNull();
        destroy!();
        destroy = null;
        const reads = vi.spyOn(TransferHistoryStore.prototype, "list");
        await transferJournal.handle({ type: "offer", role: "receive", sessionId: "bb22", name: "Autre.jpg",
            mime: "image/jpeg", family: "image", size: 1_000, peerName: "", code: "0427", tooLarge: false,
            wifiOffered: false, suggestedLink: "nfc", wifiReason: null });
        await transferJournal.handle({ type: "cancelled", role: "receive", byPeer: true });
        await flush();
        expect(reads).not.toHaveBeenCalled();
        reads.mockRestore();
        transferJournal.use(undefined);
        transferJournal.reset();
    });

    it("shows no history without a database", async () => {
        await mountHub();
        expect(el("nfc-transfer-history")).toBeNull();
    });

    it("has every history text in French and in English", () => {
        const keys = Object.keys(fr).filter((k) => k.startsWith("nfc_transfer.history."));
        expect(keys.length).toBeGreaterThanOrEqual(19);
        for (const k of keys) {
            expect(en[k], k).toBeTruthy();
        }
        expect(fr["nfc_transfer.history.gallery_note"]).toBe("Reçu par NFC — {name}");
        expect(fr["nfc_transfer.history.add_gallery"]).toBe("Ajouter à la galerie ERPLibre");
        expect(fr["nfc_transfer.history.in_gallery"]).toBe("Dans la galerie");
    });
});

describe("NFC transfer routes and Options row", () => {
    it("is a route at /nfc_transfer and /nfc_transfer/receive", () => {
        const paths = routes.map((r) => r.pathname);
        expect(paths).toContain("/nfc_transfer");
        expect(paths).toContain("/nfc_transfer/receive");
        expect(routes.find((r) => r.pathname === "/nfc_transfer")!.component).toBe(NfcTransferHubComponent);
    });

    it("has an Options row right after NFC, opening the hub", () => {
        const at = OPTIONS_ROWS.findIndex((r) => r.id === "nfc-transfer");
        expect(at).toBe(OPTIONS_ROWS.findIndex((r) => r.id === "nfc") + 1);
        const row = OPTIONS_ROWS[at];
        expect(row).toMatchObject({ section: "tools", titleKey: "options.nfc_transfer", kind: "route", url: "/nfc_transfer" });
        expect(fr["options.nfc_transfer"]).toBe("Transfert NFC");
        expect(en["options.nfc_transfer"]).toBe("NFC transfer");
    });

    it.each([
        ["fr", fr, ["transfert", "musique", "photo", "recevoir"]],
        ["en", en, ["transfer", "song", "picture", "receive"]],
    ] as Array<[string, Record<string, string>, string[]]>)("is found by its words in %s", (_lang, dict, words) => {
        const read = {
            title: (r: { titleKey: string }) => dict[r.titleKey],
            keywords: (r: { keywordsKey: string }) => dict[r.keywordsKey],
            isShown: () => true,
        };
        for (const w of words) expect(matchingRowIds(OPTIONS_ROWS, w, read), w).toContain("nfc-transfer");
    });
});
