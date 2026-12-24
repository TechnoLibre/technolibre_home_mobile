// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the entry points on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<div class="heading-stub"/>`;
    }
    return { HeadingComponent };
});
vi.mock("@capacitor/camera", () => ({
    Camera: { getPhoto: vi.fn(), requestPermissions: vi.fn() },
    CameraResultType: { Uri: "uri" },
    CameraSource: { Camera: "CAMERA", Photos: "PHOTOS" },
}));

import { EventBus, mount } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { MediaAlbumComponent } from "../components/media/album/media_album_component";
import { NoteEntryPhotoComponent } from "../components/note_entry/photo/note_entry_photo_component";
import { Events } from "../constants/events";
import { t } from "../i18n";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { takeSendRequest } from "../services/nfcTransfer/sendRequest";
import type { PlayOutcome } from "../services/media/mediaPlayerService";
import type { ScanState } from "../services/media/mediaLibraryService";
import type { MediaAlbum, MediaRoot, MediaTrack } from "../services/media/mediaLibraryStore";

const NOW = "2026-01-01T00:00:00.000Z";
const IDLE: ScanState = { phase: "idle", rootName: null, folders: 0, files: 0, tagsDone: 0, tagsTotal: 0 };
const ALBUM_ID = "0123456789abcdef01234567";

const ROOT: MediaRoot = {
    id: "saf-aaaaaaaaaaaaaaaa",
    kind: "saf",
    uri: "content://com.example.docs/tree/R",
    name: "R",
    writable: true,
    addedAt: NOW,
    scannedAt: NOW,
    scanError: null,
};

const ALBUM: MediaAlbum = {
    id: ALBUM_ID,
    rootId: ROOT.id,
    relPath: "Album Exemple",
    name: "Album Exemple",
    trackCount: 2,
    audioCount: 1,
    videoCount: 1,
    durationMs: 0,
    artist: null,
    coverUri: null,
    signature: "s",
    searchText: "album exemple",
    updatedAt: NOW,
};

function track(fileName: string, over: Partial<MediaTrack> = {}): MediaTrack {
    return {
        albumId: ALBUM_ID,
        fileName,
        rootId: ROOT.id,
        uri: `content://com.example.docs/tree/R/document/${encodeURIComponent(fileName)}`,
        kind: "audio",
        mime: "audio/mpeg",
        size: 10,
        lastModified: 1,
        durationMs: 61_000,
        title: null,
        artist: null,
        album: null,
        tags: "done",
        ...over,
    };
}

const SONG = track("Chanson Exemple.mp3", { title: "Chanson Exemple" });
const FILM = track("Film Exemple.mp4", { kind: "video", mime: "video/mp4" });

let host: HTMLElement;
let destroy: (() => void) | null;
let navigations: string[];
let player: { playAlbum: ReturnType<typeof vi.fn> };

/** Owl renders on the next animation frame. */
const settle = async () => {
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
};

function eventBus(): EventBus {
    const bus = new EventBus();
    bus.addEventListener(Events.ROUTER_NAVIGATION, (e: Event) => {
        if (e instanceof CustomEvent) navigations.push(String(e.detail.url));
    });
    return bus;
}

async function mountAlbum(tracks: MediaTrack[]): Promise<void> {
    const store = {
        getAlbum: vi.fn(async (id: string) => (id === ALBUM_ID ? ALBUM : null)),
        listTracks: vi.fn(async () => [...tracks]),
        getRoot: vi.fn(async () => ROOT),
        getPosition: vi.fn(async () => null),
    };
    const library = {
        store,
        state: vi.fn((): ScanState => IDLE),
        subscribe: vi.fn(() => () => {}),
    };
    const env = {
        mediaLibrary: library,
        mediaLibraryStore: store,
        mediaPlayer: player,
        eventBus: eventBus(),
        router: { getRouteParams: () => new Map([["id", ALBUM_ID]]) },
    };
    const c = await mount(MediaAlbumComponent, host, { env, props: {} });
    destroy = () => c.__owl__.app.destroy();
    await settle();
}

async function mountPhoto(path: string): Promise<void> {
    const env = { eventBus: eventBus() };
    const c = await mount(NoteEntryPhotoComponent, host, {
        env,
        props: { id: "e1", editMode: false, params: { path } },
    } as never);
    destroy = () => c.__owl__.app.destroy();
    await settle();
}

async function openPhoto(): Promise<void> {
    host.querySelector<HTMLButtonElement>(".note-entry__photo__open-photo")!.click();
    await settle();
}

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    vi.spyOn(Capacitor, "getPlatform").mockReturnValue("android");
    host = document.createElement("div");
    document.body.appendChild(host);
    destroy = null;
    navigations = [];
    player = {
        playAlbum: vi.fn(async (): Promise<PlayOutcome> => ({ kind: "playing" })),
    };
    takeSendRequest();
});

afterEach(() => {
    destroy?.();
    host.remove();
    takeSendRequest();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("NFC send entry points", () => {
    it("has the texts in French and in English", () => {
        for (const key of ["nfc_transfer.send_by_nfc", "nfc_transfer.send_track"]) {
            expect(fr[key], key).toBeTruthy();
            expect(en[key], key).toBeTruthy();
        }
        expect(fr["nfc_transfer.send_by_nfc"]).toBe("Envoyer à un téléphone");
        expect(en["nfc_transfer.send_track"]).toBe("Send « {title} » to a phone");
    });

    it("album page: an audio track offers Send by NFC, a video track does not", async () => {
        await mountAlbum([SONG, FILM]);
        const rows = host.querySelectorAll(".media-album__tracks > li");
        expect(rows).toHaveLength(2);
        const send = rows[0].querySelector<HTMLButtonElement>("button.media-album__send");
        expect(send).not.toBeNull();
        expect(send!.id).toBe("media-track-send-0");
        expect(send!.getAttribute("type")).toBe("button");
        expect(send!.getAttribute("aria-label")).toBe(t("nfc_transfer.send_track", { title: "Chanson Exemple" }));
        expect(send!.previousElementSibling!.classList.contains("media-album__track")).toBe(true);
        expect(rows[1].querySelector(".media-album__send")).toBeNull();
        expect(host.querySelector("#media-track-send-1")).toBeNull();
    });

    it("album page: Send by NFC hands the track's uri over and opens the send screen", async () => {
        await mountAlbum([SONG, FILM]);
        host.querySelector<HTMLButtonElement>("#media-track-send-0")!.click();
        await settle();
        expect(takeSendRequest()).toEqual({ uri: SONG.uri, origin: "media" });
        expect(navigations).toEqual(["/nfc_transfer/send"]);
        expect(player.playAlbum).not.toHaveBeenCalled();
    });

    it("album page: off Android no track offers Send by NFC", async () => {
        vi.spyOn(Capacitor, "getPlatform").mockReturnValue("web");
        await mountAlbum([SONG]);
        expect(host.querySelector(".media-album__send")).toBeNull();
    });

    it("note photo: the full-screen view of a file:// photo offers Send by NFC", async () => {
        await mountPhoto("file:///storage/emulated/0/Android/data/x/files/Photo Exemple.jpg");
        expect(host.querySelector(".note-entry__photo__overlay__send")).toBeNull();
        await openPhoto();
        const send = host.querySelector<HTMLButtonElement>(".note-entry__photo__overlay__send");
        expect(send).not.toBeNull();
        expect(send!.textContent).toBe(t("nfc_transfer.send_by_nfc"));
        expect(send!.getAttribute("type")).toBe("button");
    });

    it("note photo: a content:// photo offers it too", async () => {
        await mountPhoto("content://com.example.docs/document/42");
        await openPhoto();
        expect(host.querySelector(".note-entry__photo__overlay__send")).not.toBeNull();
    });

    it("note photo: a relative path offers nothing", async () => {
        await mountPhoto("photos/Photo Exemple.jpg");
        await openPhoto();
        expect(host.querySelector(".note-entry__photo__overlay")).not.toBeNull();
        expect(host.querySelector(".note-entry__photo__overlay__send")).toBeNull();
    });

    it("note photo: off Android the view offers nothing", async () => {
        vi.spyOn(Capacitor, "getPlatform").mockReturnValue("web");
        await mountPhoto("file:///storage/emulated/0/Android/data/x/files/Photo Exemple.jpg");
        await openPhoto();
        expect(host.querySelector(".note-entry__photo__overlay")).not.toBeNull();
        expect(host.querySelector(".note-entry__photo__overlay__send")).toBeNull();
    });

    it("note photo: Send by NFC hands the uri over, closes the view and opens the send screen", async () => {
        await mountPhoto("http://localhost/_capacitor_file_/storage/emulated/0/x/Photo%20Exemple.jpg");
        await openPhoto();
        host.querySelector<HTMLButtonElement>(".note-entry__photo__overlay__send")!.click();
        await settle();
        expect(takeSendRequest()).toEqual({
            uri: "file:///storage/emulated/0/x/Photo%20Exemple.jpg",
            origin: "note",
        });
        expect(host.querySelector(".note-entry__photo__overlay")).toBeNull();
        expect(navigations).toEqual(["/nfc_transfer/send"]);
    });
});
