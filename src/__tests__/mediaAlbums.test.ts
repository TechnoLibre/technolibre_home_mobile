// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The suite's Owl stub renders nothing: this file mounts the media pages on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<div class="heading-stub"/>`;
    }
    return { HeadingComponent };
});

import { EventBus, mount } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { MediaAlbumsComponent } from "../components/media/albums/media_albums_component";
import { MediaAlbumComponent } from "../components/media/album/media_album_component";
import { registerBuiltinWriters } from "../components/options/nfc/writers/builtin";
import { QrOutputComponent } from "../components/options/qr/qr_output_component";
import { Events } from "../constants/events";
import { t } from "../i18n";
import { takeHandoff } from "../services/card/handoff";
import type { CardHandoff } from "../services/card/handoff";
import { MEDIA_WRITER_ID, mediaWriter } from "../services/card/writers/media";
import type { MediaDraft } from "../services/card/writers/media";
import { mediaTagRecord, toWire } from "../services/nfc/ndef";
import type { ScanState, ScanSummary } from "../services/media/mediaLibraryService";
import type { PlayOutcome } from "../services/media/mediaPlayerService";
import type { MediaAlbum, MediaPosition, MediaRoot, MediaTrack } from "../services/media/mediaLibraryStore";

const NOW = "2026-01-01T00:00:00.000Z";
const IDLE: ScanState = { phase: "idle", rootName: null, folders: 0, files: 0, tagsDone: 0, tagsTotal: 0 };
const SUMMARY: ScanSummary = { roots: 0, albums: 0, failed: [] };

const DISC = "0123456789abcdef01234567";
const FILMS = "89abcdef0123456789abcdef";

const R: MediaRoot = {
    id: "saf-aaaaaaaaaaaaaaaa",
    kind: "saf",
    uri: "content://com.example.docs/tree/R",
    name: "R",
    writable: true,
    addedAt: NOW,
    scannedAt: NOW,
    scanError: null,
};
const PHONE: MediaRoot = { ...R, id: "phone", kind: "mediastore", uri: "", name: "Téléphone", writable: false };

function album(id: string, name: string, over: Partial<MediaAlbum> = {}): MediaAlbum {
    return {
        id,
        rootId: R.id,
        relPath: name,
        name,
        trackCount: 1,
        audioCount: 1,
        videoCount: 0,
        durationMs: 0,
        artist: null,
        coverUri: null,
        signature: "s",
        searchText: name.toLowerCase(),
        updatedAt: NOW,
        ...over,
    };
}

function track(fileName: string, over: Partial<MediaTrack> = {}): MediaTrack {
    return {
        albumId: DISC,
        fileName,
        rootId: R.id,
        uri: `content://com.example.docs/tree/R/document/${encodeURIComponent(fileName)}`,
        kind: "audio",
        mime: "audio/flac",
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

const DISC_2 = album(DISC, "Disc 2", {
    trackCount: 2,
    audioCount: 2,
    artist: "Example Artist",
    searchText: "disc 2 r example artist",
});
const FILMS_ALBUM = album(FILMS, "Films", {
    audioCount: 0,
    videoCount: 1,
    coverUri: `file:///x/media_covers/${FILMS}.jpg`,
    searchText: "films r",
});

/** The library the pages read: roots, albums and tracks held in memory, a subscriber kept. */
function fakeLibrary(
    roots: MediaRoot[],
    albums: MediaAlbum[],
    tracks: MediaTrack[] = [],
    positions: MediaPosition[] = [],
) {
    const subscribers: ((s: ScanState) => void)[] = [];
    const unsubscribe = vi.fn((): void => {});
    const store = {
        listRoots: vi.fn(async (): Promise<MediaRoot[]> => [...roots]),
        listAlbums: vi.fn(async (): Promise<MediaAlbum[]> => [...albums]),
        getAlbum: vi.fn(async (id: string): Promise<MediaAlbum | null> => albums.find((a) => a.id === id) ?? null),
        listTracks: vi.fn(async (id: string): Promise<MediaTrack[]> => tracks.filter((x) => x.albumId === id)),
        getRoot: vi.fn(async (id: string): Promise<MediaRoot | null> => roots.find((r) => r.id === id) ?? null),
        getPosition: vi.fn(async (id: string): Promise<MediaPosition | null> =>
            positions.find((p) => p.albumId === id) ?? null),
    };
    const library = {
        store,
        state: vi.fn((): ScanState => IDLE),
        subscribe: vi.fn((fn: (s: ScanState) => void): (() => void) => {
            subscribers.push(fn);
            return unsubscribe;
        }),
        rescanAll: vi.fn(async (): Promise<ScanSummary> => SUMMARY),
        rescanIfStale: vi.fn(async (): Promise<ScanSummary | null> => null),
    };
    const push = (s: ScanState): void => {
        for (const fn of subscribers) fn(s);
    };
    return { library, push, unsubscribe };
}

type Fake = ReturnType<typeof fakeLibrary>;

/** The player service as the album page uses it: playAlbum only. */
function fakePlayer() {
    return {
        playAlbum: vi.fn(
            async (_id: string, _opts?: { fromStart?: boolean; startFile?: string }): Promise<PlayOutcome> => ({
                kind: "playing",
            }),
        ),
    };
}

interface FakeRouter {
    getRouteParams(path: string): Map<string, string>;
}

interface MediaEnv {
    mediaLibrary: Fake["library"];
    mediaLibraryStore: Fake["library"]["store"];
    mediaPlayer: ReturnType<typeof fakePlayer>;
    eventBus: EventBus;
    router: FakeRouter;
}

let host: HTMLElement;
let app: { destroy(): void } | null;
let navigations: string[];
let router: { getRouteParams: ReturnType<typeof vi.fn<(path: string) => Map<string, string>>> };
let player: ReturnType<typeof fakePlayer>;

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => {
    for (let i = 0; i < 3; i++) await flush();
};

function envOf(fake: Fake): MediaEnv {
    const eventBus = new EventBus();
    eventBus.addEventListener(Events.ROUTER_NAVIGATION, (e: Event) => {
        if (e instanceof CustomEvent) navigations.push(String(e.detail.url));
    });
    return { mediaLibrary: fake.library, mediaLibraryStore: fake.library.store, mediaPlayer: player, eventBus, router };
}

async function mountAlbums(fake: Fake): Promise<void> {
    const c = await mount(MediaAlbumsComponent, host, { env: envOf(fake), props: {} });
    app = { destroy: () => c.__owl__.app.destroy() };
    await settle();
}

async function mountAlbum(fake: Fake): Promise<void> {
    const c = await mount(MediaAlbumComponent, host, { env: envOf(fake), props: {} });
    app = { destroy: () => c.__owl__.app.destroy() };
    await settle();
}

const itemNames = () =>
    [...host.querySelectorAll(".media-albums__item .media-albums__name")].map((el) => el.textContent);
const item = (id: string) => host.querySelector<HTMLButtonElement>(`[data-album-id="${id}"]`);

async function search(term: string): Promise<void> {
    const input = host.querySelector<HTMLInputElement>("#media-search")!;
    input.value = term;
    input.dispatchEvent(new Event("input", { bubbles: true }));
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
    app = null;
    navigations = [];
    router = { getRouteParams: vi.fn((_path: string) => new Map([["id", DISC]])) };
    player = fakePlayer();
});

afterEach(() => {
    app?.destroy();
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("media albums page", () => {
    it("lists the albums in the store's order with their meta and kind", async () => {
        await mountAlbums(fakeLibrary([R], [DISC_2, FILMS_ALBUM]));
        expect(host.querySelector("#media-albums")).not.toBeNull();
        expect(itemNames()).toEqual(["Disc 2", "Films"]);
        const films = item(FILMS)!;
        const cover = films.querySelector<HTMLImageElement>("img.media-albums__cover")!;
        expect(cover.getAttribute("src")).toBe(`file:///x/media_covers/${FILMS}.jpg`);
        expect(cover.getAttribute("alt")).toBe("");
        expect(films.querySelector(".media-albums__badge")!.textContent).toBe(t("media.albums.video"));
        const disc = item(DISC)!;
        expect(disc.querySelector("img")).toBeNull();
        expect(disc.querySelector(".media-albums__icon")!.getAttribute("aria-hidden")).toBe("true");
        expect(disc.querySelector(".media-albums__badge")).toBeNull();
        expect(disc.textContent).toContain(t("media.albums.tracks_other", { count: 2 }));
        expect(disc.textContent).toContain("Example Artist");
    });

    it("search filters as you type, words in any order, accents folded", async () => {
        await mountAlbums(fakeLibrary([R], [DISC_2, FILMS_ALBUM]));
        const input = host.querySelector<HTMLInputElement>("#media-search")!;
        expect(input.type).toBe("search");
        expect(input.getAttribute("aria-label")).toBe(t("media.search"));
        expect(input.getAttribute("placeholder")).toBe(t("media.search"));
        await search("ÉXAMPLE disc");
        expect(itemNames()).toEqual(["Disc 2"]);
        await search("zzz");
        expect(itemNames()).toEqual([]);
        expect(host.textContent).toContain(t("media.albums.no_match", { term: "zzz" }));
        await search("");
        expect(itemNames()).toEqual(["Disc 2", "Films"]);
    });

    it("no root: says so and opens the folders page", async () => {
        await mountAlbums(fakeLibrary([], []));
        expect(host.textContent).toContain(t("media.albums.empty_roots"));
        expect(host.textContent).not.toContain(t("media.albums.empty"));
        host.querySelector<HTMLButtonElement>("#media-open-roots")!.click();
        expect(navigations).toEqual(["/options/media"]);
    });

    it("roots without media say that no album was found", async () => {
        await mountAlbums(fakeLibrary([R], []));
        expect(host.textContent).toContain(t("media.albums.empty"));
    });

    it("a touch on an album opens its page", async () => {
        await mountAlbums(fakeLibrary([R], [DISC_2, FILMS_ALBUM]));
        item(DISC)!.click();
        expect(navigations).toEqual([`/media/album/${DISC}`]);
    });

    it("rescans at mount when stale, and reads the albums again when a run ends", async () => {
        const fake = fakeLibrary([R], [DISC_2]);
        await mountAlbums(fake);
        expect(fake.library.rescanIfStale).toHaveBeenCalledTimes(1);
        expect(fake.library.rescanAll).not.toHaveBeenCalled();
        fake.push({ ...IDLE, phase: "listing", rootName: "R", folders: 3, files: 7 });
        await settle();
        expect(host.querySelector(".media-albums__status")!.textContent)
            .toBe(t("media.scan.listing", { folders: 3, files: 7 }));
        expect(host.querySelector("[role=status]")!.textContent).toBe(t("media.scan.phase_listing"));
        expect(host.querySelector<HTMLButtonElement>("#media-rescan")!.disabled).toBe(true);
        fake.push({ ...IDLE, phase: "listing", rootName: "R", folders: 9, files: 40 });
        await settle();
        expect(host.querySelector("[role=status]")!.textContent).toBe(t("media.scan.phase_listing"));
        fake.push(IDLE);
        await settle();
        expect(host.querySelector("[role=status]")!.textContent).toBe(t("media.scan.done_one", { count: 1 }));
        expect(fake.library.store.listAlbums).toHaveBeenCalledTimes(2);
        expect(host.querySelector<HTMLButtonElement>("#media-rescan")!.disabled).toBe(false);
        host.querySelector<HTMLButtonElement>("#media-rescan")!.click();
        expect(fake.library.rescanAll).toHaveBeenCalledTimes(1);
        app?.destroy();
        app = null;
        expect(fake.unsubscribe).toHaveBeenCalledTimes(1);
    });

    it("off Android says so and calls nothing", async () => {
        vi.spyOn(Capacitor, "getPlatform").mockReturnValue("web");
        const fake = fakeLibrary([R], [DISC_2]);
        await mountAlbums(fake);
        expect(host.textContent).toContain(t("media.android_only"));
        expect(fake.library.rescanIfStale).not.toHaveBeenCalled();
        expect(fake.library.store.listAlbums).not.toHaveBeenCalled();
    });
});

describe("media album page", () => {
    it("album page: Play starts the album and opens the player", async () => {
        window.history.pushState({}, "", `/media/album/${DISC}`);
        const tracks = [
            track("2 b.flac"),
            track("10 a.flac", { title: "Dix", tags: "failed", durationMs: null, kind: "video" }),
        ];
        await mountAlbum(fakeLibrary([R], [DISC_2], tracks));
        expect(router.getRouteParams).toHaveBeenCalledWith(`/media/album/${DISC}`);
        expect(host.querySelector("#media-album")).not.toBeNull();
        expect(host.querySelector("#media-track-0")!.textContent).toBe("2 b");
        expect(host.querySelector("#media-track-1")!.textContent).toBe("Dix");
        const rows = host.querySelectorAll(".media-album__tracks > li");
        expect(rows).toHaveLength(2);
        expect(rows[0].textContent).toContain("1:01");
        expect(rows[0].textContent).not.toContain(t("media.album.unreadable"));
        expect(rows[1].textContent).toContain(t("media.album.unreadable"));
        expect(rows[0].querySelector("[aria-label]")!.getAttribute("aria-label")).toBe(t("media.album.kind_audio"));
        expect(rows[1].querySelector("[aria-label]")!.getAttribute("aria-label")).toBe(t("media.album.kind_video"));
        const play = host.querySelector<HTMLButtonElement>("#media-play")!;
        expect(play.disabled).toBe(false);
        expect(play.hasAttribute("aria-describedby")).toBe(false);
        expect(play.textContent).toBe(t("media.album.play"));
        expect(host.querySelector("#media-play-soon")).toBeNull();
        play.click();
        await settle();
        expect(player.playAlbum).toHaveBeenCalledWith(DISC);
        expect(navigations).toEqual(["/media/player"]);
    });

    it("album page: a track starts there", async () => {
        window.history.pushState({}, "", `/media/album/${DISC}`);
        await mountAlbum(fakeLibrary([R], [DISC_2], [track("2 b.flac"), track("10 a.flac")]));
        const buttons = [...host.querySelectorAll<HTMLButtonElement>("button.media-album__track[data-file]")];
        expect(buttons.map((b) => b.dataset.file)).toEqual(["2 b.flac", "10 a.flac"]);
        expect(buttons[1].querySelector("#media-track-1")).not.toBeNull();
        buttons[1].click();
        await settle();
        expect(player.playAlbum).toHaveBeenCalledWith(DISC, { startFile: "10 a.flac" });
        expect(navigations).toEqual(["/media/player"]);
    });

    it("album page: each track button is named by its title and described by its details", async () => {
        window.history.pushState({}, "", `/media/album/${DISC}`);
        const tracks = [
            track("2 b.flac", { artist: "Example Artist" }),
            track("10 a.flac", { title: "Dix", tags: "failed" }),
        ];
        await mountAlbum(fakeLibrary([R], [DISC_2], tracks));
        const buttons = [...host.querySelectorAll<HTMLButtonElement>("button.media-album__track")];
        expect(buttons.map((b) => b.id)).toEqual(["media-track-btn-0", "media-track-btn-1"]);
        expect(buttons.map((b) => b.getAttribute("aria-labelledby"))).toEqual(["media-track-0", "media-track-1"]);
        const described = (b: HTMLButtonElement) =>
            (b.getAttribute("aria-describedby") ?? "").split(" ").map((id) => host.querySelector(`#${id}`)?.textContent);
        expect(described(buttons[0])).toEqual(["🎵", "Example Artist", "1:01"]);
        expect(described(buttons[1])).toEqual(["🎵", t("media.album.unreadable"), "1:01"]);
    });

    it("album page: a start that resolves after the page left opens nothing", async () => {
        window.history.pushState({}, "", `/media/album/${DISC}`);
        let resolve: (o: PlayOutcome) => void = () => {};
        player.playAlbum.mockImplementation(() => new Promise<PlayOutcome>((r) => (resolve = r)));
        await mountAlbum(fakeLibrary([R], [DISC_2], [track("2 b.flac")]));
        host.querySelector<HTMLButtonElement>("#media-play")!.click();
        app?.destroy();
        app = null;
        resolve({ kind: "playing" });
        await settle();
        expect(navigations).toEqual([]);
    });

    it("album page: a second touch while a start is pending starts nothing more", async () => {
        window.history.pushState({}, "", `/media/album/${DISC}`);
        let resolve: (o: PlayOutcome) => void = () => {};
        player.playAlbum.mockImplementation(() => new Promise<PlayOutcome>((r) => (resolve = r)));
        await mountAlbum(fakeLibrary([R], [DISC_2], [track("2 b.flac")]));
        host.querySelector<HTMLButtonElement>("#media-play")!.click();
        host.querySelector<HTMLButtonElement>('button[data-file="2 b.flac"]')!.click();
        expect(player.playAlbum).toHaveBeenCalledTimes(1);
        resolve({ kind: "playing" });
        await settle();
        expect(navigations).toEqual(["/media/player"]);
    });

    it("album page: a refusal is said and keeps the page", async () => {
        window.history.pushState({}, "", `/media/album/${DISC}`);
        player.playAlbum.mockResolvedValue({ kind: "failed", code: "denied" });
        await mountAlbum(fakeLibrary([R], [DISC_2], [track("2 b.flac")]));
        const status = host.querySelector("#media-album-status")!;
        expect(status.getAttribute("role")).toBe("status");
        expect(status.textContent).toBe("");
        host.querySelector<HTMLButtonElement>("#media-play")!.click();
        await settle();
        expect(host.querySelector("#media-album-status")!.textContent).toBe(t("media.player.error.denied"));
        expect(navigations).toEqual([]);
    });

    it("album page: a chosen folder whose grant the guard refuses says to choose it again", async () => {
        window.history.pushState({}, "", `/media/album/${DISC}`);
        player.playAlbum.mockResolvedValue({ kind: "failed", code: "uri_not_allowed" });
        await mountAlbum(fakeLibrary([R], [DISC_2], [track("2 b.flac")]));
        host.querySelector<HTMLButtonElement>("#media-play")!.click();
        await settle();
        expect(host.querySelector("#media-album-status")!.textContent).toBe(t("media.player.error.denied"));
        expect(navigations).toEqual([]);
    });

    it("album page: a superseded start says nothing and keeps the page", async () => {
        window.history.pushState({}, "", `/media/album/${DISC}`);
        player.playAlbum.mockResolvedValue({ kind: "failed", code: "superseded" });
        await mountAlbum(fakeLibrary([R], [DISC_2], [track("2 b.flac")]));
        host.querySelector<HTMLButtonElement>("#media-play")!.click();
        await settle();
        expect(host.querySelector("#media-album-status")!.textContent).toBe("");
        expect(navigations).toEqual([]);
    });

    it("album page: a phone album that lost its access says to turn the source back on", async () => {
        window.history.pushState({}, "", `/media/album/${DISC}`);
        player.playAlbum.mockResolvedValue({ kind: "failed", code: "denied" });
        const phoneAlbum = { ...DISC_2, rootId: PHONE.id };
        await mountAlbum(fakeLibrary([PHONE], [phoneAlbum], [track("2 b.flac", { rootId: PHONE.id })]));
        host.querySelector<HTMLButtonElement>("#media-play")!.click();
        await settle();
        expect(host.querySelector("#media-album-status")!.textContent).toBe(t("media.player.error.denied_phone"));
        expect(navigations).toEqual([]);
    });

    it("album page: a stored position offers resume and from the start", async () => {
        window.history.pushState({}, "", `/media/album/${DISC}`);
        const tracks = [track("2 b.flac"), track("10 a.flac", { title: "Dix" })];
        const position: MediaPosition = {
            albumId: DISC,
            rootId: R.id,
            fileName: "10 a.flac",
            positionMs: 61_000,
            updatedAt: NOW,
        };
        await mountAlbum(fakeLibrary([R], [DISC_2], tracks, [position]));
        const hint = host.querySelector("#media-resume-hint")!;
        expect(hint.textContent).toBe(t("media.album.resume_at", { track: "Dix", time: "1:01" }));
        const play = host.querySelector<HTMLButtonElement>("#media-play")!;
        expect(play.getAttribute("aria-describedby")).toBe("media-resume-hint");
        play.click();
        await settle();
        expect(player.playAlbum).toHaveBeenLastCalledWith(DISC);
        app?.destroy();
        app = null;
        await mountAlbum(fakeLibrary([R], [DISC_2], tracks, [position]));
        const fromStart = host.querySelector<HTMLButtonElement>("#media-play-start")!;
        expect(fromStart.textContent).toBe(t("media.album.play_from_start"));
        fromStart.click();
        await settle();
        expect(player.playAlbum).toHaveBeenLastCalledWith(DISC, { fromStart: true });
        expect(navigations).toEqual(["/media/player", "/media/player"]);
    });

    it("album page: without a position neither resume nor from the start shows", async () => {
        window.history.pushState({}, "", `/media/album/${DISC}`);
        await mountAlbum(fakeLibrary([R], [DISC_2], [track("2 b.flac")]));
        expect(host.querySelector("#media-resume-hint")).toBeNull();
        expect(host.querySelector("#media-play-start")).toBeNull();
    });

    it("album page: a position on a file no longer in the album shows no resume", async () => {
        window.history.pushState({}, "", `/media/album/${DISC}`);
        const position: MediaPosition = {
            albumId: DISC,
            rootId: R.id,
            fileName: "gone.flac",
            positionMs: 61_000,
            updatedAt: NOW,
        };
        await mountAlbum(fakeLibrary([R], [DISC_2], [track("2 b.flac")], [position]));
        expect(host.querySelector("#media-resume-hint")).toBeNull();
        expect(host.querySelector("#media-play-start")).toBeNull();
    });

    it("album page: an unknown id says so", async () => {
        window.history.pushState({}, "", "/media/album/ffffffffffffffffffffffff");
        router.getRouteParams.mockReturnValue(new Map([["id", "ffffffffffffffffffffffff"]]));
        await mountAlbum(fakeLibrary([R], [DISC_2]));
        expect(host.textContent).toContain(t("media.album.not_found"));
        expect(host.querySelector("#media-play")).toBeNull();
    });
});

describe("album page cards", () => {
    /** The handoff kept for `target`, which must hold one media item; the call clears it. */
    function mediaItem(target: "qr" | "nfc"): MediaDraft {
        const h: CardHandoff | null = takeHandoff(target);
        expect(h).not.toBeNull();
        expect(h!.masked).toBe(false);
        expect(h!.items).toHaveLength(1);
        expect(h!.items[0].writerId).toBe(MEDIA_WRITER_ID);
        return h!.items[0].draft as MediaDraft;
    }

    const DISC_DRAFT: MediaDraft = {
        action: "album",
        album: { rootId: R.id, relPath: "Disc 2", name: "Disc 2" },
        file: null,
        mode: "continue",
    };

    afterEach(() => {
        takeHandoff("qr");
        takeHandoff("nfc");
    });

    it("the QR button hands the album to the QR generator", async () => {
        window.history.pushState({}, "", `/media/album/${DISC}`);
        await mountAlbum(fakeLibrary([R], [DISC_2], [track("2 b.flac"), track("10 a.flac")]));
        const qr = host.querySelector<HTMLButtonElement>("#media-album-qr")!;
        expect(qr.textContent).toBe(t("media.album.card_qr"));
        qr.click();
        await settle();
        expect(mediaItem("qr")).toEqual(DISC_DRAFT);
        expect(takeHandoff("nfc")).toBeNull();
        expect(navigations).toEqual(["/options/qr"]);
        expect(player.playAlbum).not.toHaveBeenCalled();
    });

    it("the NFC button exists only on a native platform", async () => {
        window.history.pushState({}, "", `/media/album/${DISC}`);
        await mountAlbum(fakeLibrary([R], [DISC_2], [track("2 b.flac")]));
        expect(host.querySelector("#media-album-nfc")).toBeNull();
        expect(host.querySelector("#media-album-qr")).not.toBeNull();
        app?.destroy();
        app = null;
        vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
        await mountAlbum(fakeLibrary([R], [DISC_2], [track("2 b.flac")]));
        const nfc = host.querySelector<HTMLButtonElement>("#media-album-nfc")!;
        expect(nfc.textContent).toBe(t("media.album.card_nfc"));
        nfc.click();
        await settle();
        expect(mediaItem("nfc")).toEqual(DISC_DRAFT);
        expect(takeHandoff("qr")).toBeNull();
        expect(navigations).toEqual(["/options/nfc"]);
    });

    it("the outward labels of its QR name the album", async () => {
        window.history.pushState({}, "", `/media/album/${DISC}`);
        await mountAlbum(fakeLibrary([R], [DISC_2], [track("2 b.flac")]));
        host.querySelector<HTMLButtonElement>("#media-album-qr")!.click();
        await settle();
        const draft = mediaItem("qr");
        const composed = mediaWriter.compose(draft);
        if (!composed.ok) throw new Error(`compose failed: ${composed.error}`);
        const [content] = composed.contents;
        if (content.kind !== "media") throw new Error(`not a media content: ${content.kind}`);
        app?.destroy();
        app = null;
        registerBuiltinWriters();
        const output = await mount(QrOutputComponent, host, {
            env: {},
            props: {
                dataUrl: "data:image/png;base64,iVBORw0KGgo=",
                summary: {
                    label: t("nfc.writer.media.label"),
                    size: content.text.length,
                    text: content.text,
                    items: [{ writerId: MEDIA_WRITER_ID, draft }],
                },
                reach: "erplibre",
                records: [toWire(mediaTagRecord(content.text))],
                settings: { templates: false },
                onEdit: () => {},
                onToNfc: () => {},
            },
        });
        app = { destroy: () => output.__owl__.app.destroy() };
        expect(output.outward).toEqual({ heading: "Média", caption: "Disc 2", label: "Média · Disc 2" });
    });
});

describe("media pages' styles", () => {
    it("targets are 48 px", () => {
        const here = dirname(fileURLToPath(import.meta.url));
        for (const [dir, file] of [["albums", "media_albums_component.scss"], ["album", "media_album_component.scss"]]) {
            const scss = readFileSync(resolve(here, "..", "components", "media", dir, file), "utf-8");
            expect(scss).toMatch(/min-height:\s*48px/);
        }
    });
});
