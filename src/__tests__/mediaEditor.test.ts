// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the editor on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));

import { mount, reactive } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { MediaWriterEditor } from "../components/options/nfc/writers/media_editor";
import { translations as en } from "../i18n/en";
import type { WriterContext } from "../services/card/writer";
import { mediaWriter } from "../services/card/writers/media";
import type { MediaDraft } from "../services/card/writers/media";
import type { MediaAlbum, MediaRoot, MediaTrack } from "../services/media/mediaLibraryStore";
import { getNfcSettings } from "../services/nfc/nfcSettings";

const NOW = "2026-01-01T00:00:00.000Z";
const ctx: WriterContext = { settings: getNfcSettings(), apps: [], lastTag: null, locale: "en", medium: "nfc" };

const USB: MediaRoot = {
    id: "saf-0123456789abcdef",
    kind: "saf",
    uri: "content://com.example.docs/tree/Music",
    name: "Music",
    writable: true,
    addedAt: NOW,
    scannedAt: NOW,
    scanError: null,
};
const PHONE: MediaRoot = { ...USB, id: "phone", kind: "mediastore", uri: "", name: "Phone", writable: false };

function album(id: string, root: MediaRoot, relPath: string, name: string, searchText: string): MediaAlbum {
    return {
        id,
        rootId: root.id,
        relPath,
        name,
        trackCount: 3,
        audioCount: 3,
        videoCount: 0,
        durationMs: 0,
        artist: null,
        coverUri: null,
        signature: "s",
        searchText,
        updatedAt: NOW,
    };
}

const ALBUM_A = album("aaaaaaaaaaaaaaaaaaaaaaaa", USB, "Kids/Album A", "Album A", "album a kids music");
const ALBUM_B = album("bbbbbbbbbbbbbbbbbbbbbbbb", USB, "Kids/Album B", "Album B", "album b kids music bedtime");
const DISC_2 = album("cccccccccccccccccccccccc", PHONE, "Music/Disc 2", "Disc 2", "disc 2 phone");

function track(fileName: string, title: string | null = null): MediaTrack {
    return {
        albumId: ALBUM_A.id,
        fileName,
        rootId: USB.id,
        uri: `content://com.example.docs/tree/Music/document/${encodeURIComponent(fileName)}`,
        kind: "audio",
        mime: "audio/mpeg",
        size: 10,
        lastModified: 1,
        durationMs: 61_000,
        title,
        artist: null,
        album: null,
        tags: "done",
    };
}

// In the store's order, which is file order.
const TRACKS = [track("01 Intro.mp3"), track("02 Song.mp3", "A Song"), track("10 Outro.mp3")];

function fakeStore(albums: MediaAlbum[]) {
    return {
        listRoots: vi.fn(async (): Promise<MediaRoot[]> => [USB, PHONE]),
        listAlbums: vi.fn(async (): Promise<MediaAlbum[]> => [...albums]),
        listTracks: vi.fn(async (id: string): Promise<MediaTrack[]> => (id === ALBUM_A.id ? [...TRACKS] : [])),
    };
}

type Store = ReturnType<typeof fakeStore>;

let host: HTMLElement;
let destroy: (() => void) | null;

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => {
    for (let i = 0; i < 3; i++) await flush();
};

async function mountEditor(store: Store, over: Partial<MediaDraft> = {}): Promise<MediaDraft> {
    const draft = reactive<MediaDraft>({ ...mediaWriter.newDraft(ctx), ...over });
    const c = await mount(MediaWriterEditor, host, { env: { mediaLibraryStore: store }, props: { draft, ctx } });
    destroy = () => c.__owl__.app.destroy();
    await settle();
    return draft;
}

const albumNames = () =>
    [...host.querySelectorAll("button.nfc-media-album .nfc-media-album__name")].map((el) => el.textContent);
const albumButton = (id: string) => host.querySelector<HTMLButtonElement>(`button.nfc-media-album[data-album="${id}"]`);
const trackSelect = () => host.querySelector<HTMLSelectElement>("select#nfc-media-track");

async function pick(id: string): Promise<void> {
    albumButton(id)!.click();
    await settle();
}

async function choose(value: string): Promise<void> {
    const select = trackSelect()!;
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
}

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "en" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    vi.spyOn(Capacitor, "getPlatform").mockReturnValue("android");
    host = document.createElement("div");
    document.body.appendChild(host);
    destroy = null;
});

afterEach(() => {
    destroy?.();
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("Media writer editor", () => {
    it("offers the six actions as one radio group", async () => {
        const draft = await mountEditor(fakeStore([ALBUM_A]));
        const ids = ["toggle", "next", "previous", "volume_down", "volume_up", "album"];
        for (const id of ids) expect(host.querySelector(`#nfc-media-action-${id}`), id).not.toBeNull();
        expect(host.querySelector<HTMLInputElement>("#nfc-media-action-album")!.checked).toBe(true);
        expect(host.querySelector('[role="radiogroup"]')!.getAttribute("aria-label")).toBe(en["nfc.media.action_title"]);

        host.querySelector<HTMLInputElement>("#nfc-media-action-toggle")!.click();
        await settle();
        expect(draft.action).toBe("toggle");
        expect(host.querySelector("#nfc-media-search")).toBeNull();
    });

    it("picking an album fills the draft and lists its tracks in order", async () => {
        const store = fakeStore([ALBUM_A, ALBUM_B, DISC_2]);
        const draft = await mountEditor(store);
        expect(albumNames()).toEqual(["Album A", "Album B", "Disc 2"]);
        expect(albumButton(DISC_2.id)!.textContent).toContain("Phone");
        expect(trackSelect()).toBeNull();

        await pick(ALBUM_A.id);
        expect(draft.album).toEqual({ rootId: USB.id, relPath: "Kids/Album A", name: "Album A" });
        expect(draft.file).toBeNull();
        expect(store.listTracks).toHaveBeenCalledWith(ALBUM_A.id);
        expect(host.querySelector("#nfc-media-search")).toBeNull();
        expect(host.querySelector(".nfc-fill")!.textContent).toContain("Album A");

        const options = [...trackSelect()!.options];
        expect(options.map((o) => o.value)).toEqual(["", "01 Intro.mp3", "02 Song.mp3", "10 Outro.mp3"]);
        expect(options.map((o) => o.textContent)).toEqual([en["media.tag.first_track"], "01 Intro", "A Song", "10 Outro"]);

        host.querySelector<HTMLButtonElement>(".nfc-fill__change")!.click();
        await settle();
        expect(host.querySelector("#nfc-media-search")).not.toBeNull();
        await pick(DISC_2.id);
        expect(draft.album).toEqual({ rootId: "phone", relPath: "Music/Disc 2", name: "Disc 2" });
    });

    it("the search narrows the albums", async () => {
        await mountEditor(fakeStore([ALBUM_A, ALBUM_B, DISC_2]));
        const input = host.querySelector<HTMLInputElement>("#nfc-media-search")!;
        input.value = "disc";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await settle();
        expect(albumNames()).toEqual(["Disc 2"]);

        input.value = "kids bedtime";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await settle();
        expect(albumNames()).toEqual(["Album B"]);
    });

    it("the track select defaults to the first track", async () => {
        const draft = await mountEditor(fakeStore([ALBUM_A]));
        await pick(ALBUM_A.id);
        expect(trackSelect()!.value).toBe("");

        await choose("02 Song.mp3");
        expect(draft.file).toBe("02 Song.mp3");
        await choose("");
        expect(draft.file).toBeNull();
    });

    it("a draft read back keeps its album and track", async () => {
        const store = fakeStore([ALBUM_A]);
        const draft = await mountEditor(store, {
            album: { rootId: USB.id, relPath: "Kids/Album A", name: "Album A" },
            file: "10 Outro.mp3",
        });
        expect(host.querySelector("#nfc-media-search")).toBeNull();
        expect(store.listTracks).toHaveBeenCalledWith(ALBUM_A.id);
        expect(trackSelect()!.value).toBe("10 Outro.mp3");
        expect(draft.file).toBe("10 Outro.mp3");
    });

    it("choosing single sets the mode", async () => {
        const draft = await mountEditor(fakeStore([ALBUM_A]));
        await pick(ALBUM_A.id);
        expect(host.querySelector<HTMLInputElement>("#nfc-media-mode-continue")!.checked).toBe(true);
        host.querySelector<HTMLInputElement>("#nfc-media-mode-single")!.click();
        await settle();
        expect(draft.mode).toBe("single");
        host.querySelector<HTMLInputElement>("#nfc-media-mode-continue")!.click();
        await settle();
        expect(draft.mode).toBe("continue");
    });

    it("an empty library says so", async () => {
        await mountEditor(fakeStore([]));
        expect(host.querySelector("#nfc-media-note")!.textContent).toBe(en["nfc.media.empty"]);
        expect(host.querySelector("button.nfc-media-album")).toBeNull();
    });

    it("off Android the note shows and the store is not read", async () => {
        vi.spyOn(Capacitor, "getPlatform").mockReturnValue("web");
        const store = fakeStore([ALBUM_A]);
        await mountEditor(store);
        expect(host.querySelector("#nfc-media-note")!.textContent).toBe(en["media.android_only"]);
        expect(store.listRoots).not.toHaveBeenCalled();
        expect(store.listAlbums).not.toHaveBeenCalled();
        expect(store.listTracks).not.toHaveBeenCalled();
        expect(host.querySelector("#nfc-media-action-toggle")).not.toBeNull();
    });
});
