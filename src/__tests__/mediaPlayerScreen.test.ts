// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The suite's Owl stub renders nothing: this file mounts the player screen on the real Owl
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
import { MediaPlayerComponent, errorText, repeatLabel } from "../components/media/player/media_player_component";
import { Events } from "../constants/events";
import { t } from "../i18n";
import type { AlbumRef, CssRect, NowPlaying, VolumeLevel } from "../plugins/mediaPlayerPlugin";
import { POSITION_TICK_MS, type PlayOutcome, type PlayerSnapshot } from "../services/media/mediaPlayerService";
import type { MediaAlbum, MediaTrack } from "../services/media/mediaLibraryStore";

const NOW = "2026-01-01T00:00:00.000Z";
const DISC = "0123456789abcdef01234567";

const ALBUM: AlbumRef = {
    albumId: DISC,
    albumName: "Disc 2",
    rootId: "saf-4a60582223b3b711",
    rootKind: "saf",
    rootUri: "content://com.android.externalstorage.documents/tree/primary%3AMusic",
    relPath: "Disc 2",
};

const STORED_ALBUM: MediaAlbum = {
    id: DISC,
    rootId: ALBUM.rootId,
    relPath: "Disc 2",
    name: "Disc 2",
    trackCount: 2,
    audioCount: 2,
    videoCount: 0,
    durationMs: 0,
    artist: null,
    coverUri: `file:///x/media_covers/${DISC}.jpg`,
    signature: "s",
    searchText: "disc 2",
    updatedAt: NOW,
};

function track(fileName: string, over: Partial<MediaTrack> = {}): MediaTrack {
    return {
        albumId: DISC,
        fileName,
        rootId: ALBUM.rootId,
        uri: `content://com.android.externalstorage.documents/tree/primary%3AMusic/document/${encodeURIComponent(fileName)}`,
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

const TRACKS = [track("2 b.flac", { title: "Deux", artist: "Example Artist" }), track("10 a.flac")];

function empty(over: Partial<PlayerSnapshot> = {}): PlayerSnapshot {
    return {
        phase: "empty",
        playing: false,
        buffering: false,
        album: null,
        index: 0,
        count: 0,
        item: null,
        positionMs: 0,
        at: 0,
        shuffle: false,
        repeat: "off",
        skipped: null,
        lastError: null,
        ...over,
    };
}

function restored(over: Partial<PlayerSnapshot> = {}): PlayerSnapshot {
    return empty({
        phase: "restored",
        album: ALBUM,
        index: 0,
        count: 0,
        item: { fileName: "10 a.flac", title: "Dix", artist: null, kind: "audio", durationMs: null },
        positionMs: 61_000,
        at: Date.now(),
        repeat: "all",
        ...over,
    });
}

function live(over: Partial<PlayerSnapshot> = {}): PlayerSnapshot {
    return empty({
        phase: "live",
        album: ALBUM,
        index: 0,
        count: 2,
        item: { fileName: "2 b.flac", title: "Deux", artist: "Example Artist", kind: "audio", durationMs: 200_000 },
        positionMs: 61_000,
        at: Date.now(),
        ...over,
    });
}

/** The player service as the screen reads it: a mutable snapshot, one kept listener, recorded commands. */
function fakePlayer(initial: PlayerSnapshot) {
    let current = initial;
    let listener: ((s: PlayerSnapshot) => void) | null = null;
    const unsubscribe = vi.fn((): void => {
        listener = null;
    });
    const player = {
        snapshot: vi.fn((): PlayerSnapshot => current),
        subscribe: vi.fn((fn: (s: PlayerSnapshot) => void): (() => void) => {
            listener = fn;
            return unsubscribe;
        }),
        playAlbum: vi.fn(
            async (_id: string, _opts?: { fromStart?: boolean; startFile?: string }): Promise<PlayOutcome> => ({
                kind: "playing",
            }),
        ),
        toggle: vi.fn(async (): Promise<void> => {}),
        next: vi.fn(async (): Promise<void> => {}),
        previous: vi.fn(async (): Promise<void> => {}),
        seekTo: vi.fn(async (_ms: number): Promise<void> => {}),
        setShuffle: vi.fn(async (_on: boolean): Promise<void> => {}),
        cycleRepeat: vi.fn(async (): Promise<void> => {}),
        stop: vi.fn(async (): Promise<void> => {}),
        volume: vi.fn(async (_d: "up" | "down"): Promise<VolumeLevel> => ({ level: 7, max: 15 })),
        enterPlayerScreen: vi.fn((): void => {}),
        showInline: vi.fn((_rect: CssRect): void => {}),
        leaveInline: vi.fn((): void => {}),
        enterFull: vi.fn(async (): Promise<void> => {}),
    };
    const push = (s: PlayerSnapshot): void => {
        current = s;
        listener?.(s);
    };
    return { player, push, unsubscribe };
}

type Fake = ReturnType<typeof fakePlayer>;

function fakeStore(tracks: MediaTrack[] = TRACKS) {
    return {
        listTracks: vi.fn(async (id: string): Promise<MediaTrack[]> => tracks.filter((x) => x.albumId === id)),
        getAlbum: vi.fn(async (id: string): Promise<MediaAlbum | null> => (id === DISC ? STORED_ALBUM : null)),
    };
}

/**
 * Watches the screen's POSITION_TICK_MS intervals through spies on the
 * real timers: fake timers would also stop the animation frames Owl
 * renders on. tick() runs the last interval's callback at once.
 */
function tickProbe() {
    const realSet = globalThis.setInterval;
    const realClear = globalThis.clearInterval;
    const ticks = new Map<unknown, () => void>();
    vi.spyOn(globalThis, "setInterval").mockImplementation(
        (handler: (...args: unknown[]) => void, timeout?: number, ...args: unknown[]) => {
            const id = realSet(handler, timeout, ...args);
            if (timeout === POSITION_TICK_MS) ticks.set(id, () => handler(...args));
            return id;
        },
    );
    vi.spyOn(globalThis, "clearInterval").mockImplementation((id?: Parameters<typeof clearInterval>[0]) => {
        ticks.delete(id);
        realClear(id);
    });
    return {
        running: (): number => ticks.size,
        tick: (): void => {
            [...ticks.values()].at(-1)?.();
        },
    };
}

let host: HTMLElement;
let app: { destroy(): void } | null;
let navigations: string[];

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => {
    for (let i = 0; i < 3; i++) await flush();
};

async function mountPlayer(fake: Fake, store = fakeStore()): Promise<void> {
    const eventBus = new EventBus();
    eventBus.addEventListener(Events.ROUTER_NAVIGATION, (e: Event) => {
        if (e instanceof CustomEvent) navigations.push(String(e.detail.url));
    });
    const env = { mediaPlayer: fake.player, mediaLibraryStore: store, eventBus };
    const c = await mount(MediaPlayerComponent, host, { env, props: {} });
    app = { destroy: () => c.__owl__.app.destroy() };
    await settle();
}

const el = (id: string) => host.querySelector<HTMLElement>(`#${id}`);
const button = (id: string) => host.querySelector<HTMLButtonElement>(`#${id}`)!;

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
});

afterEach(() => {
    app?.destroy();
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("media player screen", () => {
    it("nothing playing says so and opens the albums", async () => {
        await mountPlayer(fakePlayer(empty()));
        expect(el("media-player")).not.toBeNull();
        expect(el("media-player-empty")!.textContent).toBe(t("media.player.empty"));
        expect(el("media-player-toggle")).toBeNull();
        const open = host.querySelector<HTMLButtonElement>(".media-player__empty button")!;
        expect(open.textContent).toBe(t("media.player.open_albums"));
        open.click();
        expect(navigations).toEqual(["/media"]);
    });

    it("shows the playing track, its album and its place", async () => {
        await mountPlayer(fakePlayer(live()));
        expect(el("media-player-empty")).toBeNull();
        expect(el("media-player-title")!.textContent).toBe("Deux");
        expect(el("media-player-artist")!.textContent).toBe("Example Artist");
        expect(el("media-player-album")!.textContent).toBe("Disc 2");
        expect(host.textContent).toContain(t("media.player.track_of", { index: 1, count: 2 }));
        expect(el("media-player-elapsed")!.textContent).toBe("1:01");
        expect(el("media-player-duration")!.textContent).toBe("3:20");
        const seek = host.querySelector<HTMLInputElement>("#media-player-seek")!;
        expect(seek.type).toBe("range");
        expect(seek.getAttribute("max")).toBe("200000");
        expect(seek.getAttribute("aria-valuetext")).toBe("1:01");
        expect(seek.getAttribute("aria-label")).toBe(t("media.player.seek"));
        const cover = host.querySelector<HTMLImageElement>("#media-player-cover")!;
        expect(cover.getAttribute("alt")).toBe("");
        expect(cover.getAttribute("src")).toContain(`${DISC}.jpg`);
    });

    it("the queue lists the album in the store's order and marks the playing file", async () => {
        const fake = fakePlayer(
            live({
                index: 1,
                item: { fileName: "10 a.flac", title: "10 a", artist: null, kind: "audio", durationMs: 1_000 },
            }),
        );
        const store = fakeStore();
        await mountPlayer(fake, store);
        expect(store.listTracks).toHaveBeenCalledWith(DISC);
        const rows = [...host.querySelectorAll<HTMLButtonElement>("#media-player-queue > li > button[data-file]")];
        expect(rows.map((b) => b.dataset.file)).toEqual(["2 b.flac", "10 a.flac"]);
        expect(rows.map((b) => b.getAttribute("aria-current"))).toEqual([null, "true"]);
        expect(rows[0].textContent).toContain("Deux");
        expect(el("media-player-artist")).toBeNull();
        rows[0].click();
        await settle();
        expect(fake.player.playAlbum).toHaveBeenCalledWith(DISC, { startFile: "2 b.flac" });
    });

    it("the buttons drive the player", async () => {
        const fake = fakePlayer(live());
        await mountPlayer(fake);
        button("media-player-toggle").click();
        expect(fake.player.toggle).toHaveBeenCalledTimes(1);
        button("media-player-next").click();
        expect(fake.player.next).toHaveBeenCalledTimes(1);
        button("media-player-prev").click();
        expect(fake.player.previous).toHaveBeenCalledTimes(1);
        const shuffle = button("media-player-shuffle");
        expect(shuffle.getAttribute("aria-pressed")).toBe("false");
        shuffle.click();
        expect(fake.player.setShuffle).toHaveBeenCalledWith(true);
        const repeat = button("media-player-repeat");
        expect(repeat.getAttribute("aria-label")).toBe(t("media.player.repeat_off"));
        repeat.click();
        expect(fake.player.cycleRepeat).toHaveBeenCalledTimes(1);
        const seek = host.querySelector<HTMLInputElement>("#media-player-seek")!;
        seek.value = "30000";
        seek.dispatchEvent(new Event("change", { bubbles: true }));
        expect(fake.player.seekTo).toHaveBeenCalledWith(30000);
        button("media-player-stop").click();
        expect(fake.player.stop).toHaveBeenCalledTimes(1);
        button("media-player-volume-up").click();
        await settle();
        expect(fake.player.volume).toHaveBeenCalledWith("up");
        expect(el("media-player-volume")!.textContent).toBe(t("media.player.volume_level", { level: 7, max: 15 }));
        expect(el("media-player-volume")!.getAttribute("role")).toBe("status");
        button("media-player-volume-down").click();
        expect(fake.player.volume).toHaveBeenLastCalledWith("down");
    });

    it("shuffle and repeat follow the snapshot", async () => {
        const fake = fakePlayer(live({ shuffle: true, repeat: "one" }));
        await mountPlayer(fake);
        expect(button("media-player-shuffle").getAttribute("aria-pressed")).toBe("true");
        expect(button("media-player-repeat").getAttribute("aria-label")).toBe(t("media.player.repeat_one"));
        button("media-player-shuffle").click();
        expect(fake.player.setShuffle).toHaveBeenCalledWith(false);
        fake.push(live({ repeat: "all" }));
        await settle();
        expect(button("media-player-repeat").getAttribute("aria-label")).toBe(t("media.player.repeat_all"));
    });

    it("the toggle names what it does", async () => {
        const fake = fakePlayer(live({ playing: true }));
        await mountPlayer(fake);
        expect(button("media-player-toggle").getAttribute("aria-label")).toBe(t("media.player.pause"));
        fake.push(live({ playing: false }));
        await settle();
        expect(button("media-player-toggle").getAttribute("aria-label")).toBe(t("media.player.play"));
    });

    it("a skipped file is said", async () => {
        const fake = fakePlayer(live({ skipped: { fileName: "10 a.flac", code: "denied" } }));
        await mountPlayer(fake);
        const status = el("media-player-status")!;
        expect(status.getAttribute("role")).toBe("status");
        expect(status.textContent).toBe(t("media.player.skipped", { name: "10 a.flac" }));
        fake.push(empty({ skipped: { fileName: null, code: "all_unreadable" } }));
        await settle();
        expect(el("media-player-status")!.textContent).toBe(t("media.player.error.empty"));
    });

    it("a refused queue track is said, a superseded one is not", async () => {
        const fake = fakePlayer(live());
        fake.player.playAlbum.mockResolvedValueOnce({ kind: "failed", code: "not_found" });
        await mountPlayer(fake);
        host.querySelector<HTMLButtonElement>('button[data-file="10 a.flac"]')!.click();
        await settle();
        expect(el("media-player-status")!.textContent).toBe(t("media.player.error.not_found"));
        fake.player.playAlbum.mockResolvedValueOnce({ kind: "failed", code: "superseded" });
        host.querySelector<HTMLButtonElement>('button[data-file="2 b.flac"]')!.click();
        await settle();
        expect(el("media-player-status")!.textContent).toBe("");
    });

    it("a failed queue read is read again at the next snapshot", async () => {
        const fake = fakePlayer(live());
        const store = fakeStore();
        store.listTracks.mockRejectedValueOnce(new Error("closed"));
        vi.spyOn(console, "warn").mockImplementation(() => {});
        await mountPlayer(fake, store);
        expect(host.querySelectorAll("#media-player-queue button[data-file]")).toHaveLength(0);
        fake.push(live());
        await settle();
        expect(store.listTracks).toHaveBeenCalledTimes(2);
        expect(host.querySelectorAll("#media-player-queue button[data-file]")).toHaveLength(2);
        fake.push(live());
        await settle();
        expect(store.listTracks).toHaveBeenCalledTimes(2);
    });

    it("the seek bar follows the player again after a cancelled drag or another item", async () => {
        const fake = fakePlayer(live());
        await mountPlayer(fake);
        const seek = host.querySelector<HTMLInputElement>("#media-player-seek")!;
        const drag = async (value: string) => {
            seek.value = value;
            seek.dispatchEvent(new Event("input", { bubbles: true }));
            await settle();
        };
        await drag("30000");
        expect(el("media-player-elapsed")!.textContent).toBe("0:30");
        seek.dispatchEvent(new Event("pointercancel", { bubbles: true }));
        await settle();
        expect(el("media-player-elapsed")!.textContent).toBe("1:01");
        await drag("30000");
        seek.dispatchEvent(new Event("blur"));
        await settle();
        expect(el("media-player-elapsed")!.textContent).toBe("1:01");
        await drag("30000");
        fake.push(live({ positionMs: 61_000 }));
        await settle();
        expect(el("media-player-elapsed")!.textContent).toBe("0:30");
        fake.push(
            live({
                index: 1,
                positionMs: 2_000,
                item: { fileName: "10 a.flac", title: "10 a", artist: null, kind: "audio", durationMs: 100_000 },
            }),
        );
        await settle();
        expect(el("media-player-elapsed")!.textContent).toBe("0:02");
        expect(fake.player.seekTo).not.toHaveBeenCalled();
    });

    it("a restored queue offers play and nothing that needs the player", async () => {
        const fake = fakePlayer(restored());
        await mountPlayer(fake);
        expect(el("media-player-title")!.textContent).toBe("Dix");
        expect(el("media-player-elapsed")!.textContent).toBe("1:01");
        expect(host.textContent).not.toContain(t("media.player.track_of", { index: 1, count: 0 }));
        for (const id of ["prev", "next", "seek", "shuffle", "repeat", "stop"]) {
            expect(host.querySelector(`#media-player-${id}`)!.hasAttribute("disabled"), id).toBe(true);
        }
        for (const id of ["toggle", "volume-up", "volume-down"]) {
            expect(button(`media-player-${id}`).hasAttribute("disabled"), id).toBe(false);
        }
        expect(button("media-player-toggle").getAttribute("aria-label")).toBe(t("media.player.play"));
        button("media-player-toggle").click();
        expect(fake.player.toggle).toHaveBeenCalledTimes(1);
        host.querySelector<HTMLButtonElement>('#media-player-queue button[data-file="2 b.flac"]')!.click();
        await settle();
        expect(fake.player.playAlbum).toHaveBeenCalledWith(DISC, { startFile: "2 b.flac" });
    });

    it("a resume that failed is said, a superseded one is not", async () => {
        const fake = fakePlayer(restored({ lastError: "not_found" }));
        await mountPlayer(fake);
        expect(el("media-player-status")!.textContent).toBe(t("media.player.error.not_found"));
        fake.push(restored({ lastError: "superseded" }));
        await settle();
        expect(el("media-player-status")!.textContent).toBe("");
    });

    it("a lost permission names what gives it back", () => {
        expect(errorText("denied", "saf")).toBe(t("media.player.error.denied"));
        expect(errorText("denied", "mediastore")).toBe(t("media.player.error.denied_phone"));
        expect(errorText("uri_not_allowed", "saf")).toBe(t("media.player.error.denied"));
        expect(errorText("uri_not_allowed", "mediastore")).toBe(t("media.player.error.denied_phone"));
        expect(errorText("denied", "received")).toBe(t("media.received_root.denied"));
        expect(errorText("uri_not_allowed", "received")).toBe(t("media.received_root.denied"));
        expect(errorText("not_found", "mediastore")).toBe(t("media.player.error.not_found"));
        expect(errorText("empty", null)).toBe(t("media.player.error.empty"));
        expect(errorText("x", null)).toBe(t("media.player.error.failed"));
    });

    it("repeatLabel names each mode", () => {
        expect(repeatLabel("off")).toBe(t("media.player.repeat_off"));
        expect(repeatLabel("all")).toBe(t("media.player.repeat_all"));
        expect(repeatLabel("one")).toBe(t("media.player.repeat_one"));
    });

    it("off Android it says so and reads nothing", async () => {
        vi.spyOn(Capacitor, "getPlatform").mockReturnValue("web");
        const fake = fakePlayer(live());
        await mountPlayer(fake);
        expect(host.textContent).toContain(t("media.android_only"));
        expect(fake.player.snapshot).not.toHaveBeenCalled();
        expect(fake.player.subscribe).not.toHaveBeenCalled();
    });

    it("leaving the page unsubscribes and stops the clock", async () => {
        const clock = tickProbe();
        const fake = fakePlayer(live({ playing: true }));
        await mountPlayer(fake);
        expect(clock.running()).toBe(1);
        app?.destroy();
        app = null;
        expect(fake.unsubscribe).toHaveBeenCalledTimes(1);
        expect(clock.running()).toBe(0);
    });

    it("the clock runs only while playing and moves the elapsed time", async () => {
        const clock = tickProbe();
        let now = 1_000_000;
        vi.spyOn(Date, "now").mockImplementation(() => now);
        const fake = fakePlayer(live({ playing: true, positionMs: 5_000, at: now }));
        await mountPlayer(fake);
        expect(el("media-player-elapsed")!.textContent).toBe("0:05");
        now += 2_000;
        clock.tick();
        await settle();
        expect(el("media-player-elapsed")!.textContent).toBe("0:07");
        fake.push(live({ playing: false, positionMs: 7_000, at: now }));
        await settle();
        expect(clock.running()).toBe(0);
        fake.push(live({ playing: true, positionMs: 7_000, at: now }));
        await settle();
        expect(clock.running()).toBe(1);
    });
});

describe("media player screen's video", () => {
    const VIDEO: NowPlaying = { fileName: "v.mp4", title: "v", artist: null, kind: "video", durationMs: 60_000 };

    /** requestAnimationFrame held in a queue, run by frame(). */
    function frames() {
        const queue: FrameRequestCallback[] = [];
        vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback): number => queue.push(fn));
        vi.stubGlobal("cancelAnimationFrame", (id: number): void => {
            queue[id - 1] = () => {};
        });
        return {
            frame: (): void => {
                for (const fn of queue.splice(0)) fn(0);
            },
        };
    }

    it("a video track shows its box and the full-screen button", async () => {
        vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 56, 360, 202.5));
        const fake = fakePlayer(live({ item: VIDEO }));
        await mountPlayer(fake);
        const box = el("media-player-video")!;
        expect(box.getAttribute("role")).toBe("img");
        expect(box.getAttribute("aria-label")).toBe(t("media.player.video"));
        expect(fake.player.enterPlayerScreen).toHaveBeenCalledTimes(1);
        expect(fake.player.showInline).toHaveBeenCalledWith({ x: 0, y: 56, width: 360, height: 202.5 });
        const full = button("media-player-full");
        expect(full.textContent).toBe(t("media.player.full_screen"));
        full.click();
        expect(fake.player.enterFull).toHaveBeenCalledTimes(1);
        expect(fake.player.leaveInline).not.toHaveBeenCalled();
        app?.destroy();
        app = null;
        expect(fake.player.leaveInline).toHaveBeenCalledTimes(1);
    });

    it("an audio track has no video box", async () => {
        const fake = fakePlayer(live());
        await mountPlayer(fake);
        expect(el("media-player-video")).toBeNull();
        expect(el("media-player-full")).toBeNull();
        expect(fake.player.showInline).not.toHaveBeenCalled();
        fake.push(live({ item: VIDEO }));
        await settle();
        expect(el("media-player-video")).not.toBeNull();
        expect(fake.player.showInline).toHaveBeenCalled();
    });

    it("the native video follows the box when the page scrolls", async () => {
        const fake = fakePlayer(live({ item: VIDEO }));
        await mountPlayer(fake);
        const raf = frames();
        fake.player.showInline.mockClear();
        const page = document.scrollingElement ?? document.documentElement;
        page.dispatchEvent(new Event("scroll"));
        raf.frame();
        expect(fake.player.showInline).toHaveBeenCalledTimes(1);
        page.dispatchEvent(new Event("scroll"));
        host.dispatchEvent(new Event("scroll"));
        raf.frame();
        expect(fake.player.showInline).toHaveBeenCalledTimes(2);
        window.dispatchEvent(new Event("resize"));
        raf.frame();
        expect(fake.player.showInline).toHaveBeenCalledTimes(3);
        app?.destroy();
        app = null;
        page.dispatchEvent(new Event("scroll"));
        window.dispatchEvent(new Event("resize"));
        raf.frame();
        expect(fake.player.showInline).toHaveBeenCalledTimes(3);
    });

    it("off Android the player screen asks no video", async () => {
        vi.spyOn(Capacitor, "getPlatform").mockReturnValue("web");
        const fake = fakePlayer(live({ item: VIDEO }));
        await mountPlayer(fake);
        app?.destroy();
        app = null;
        expect(fake.player.enterPlayerScreen).not.toHaveBeenCalled();
        expect(fake.player.showInline).not.toHaveBeenCalled();
        expect(fake.player.leaveInline).not.toHaveBeenCalled();
    });
});

describe("media player screen's styles", () => {
    it("targets are 48 px", () => {
        const here = dirname(fileURLToPath(import.meta.url));
        const scss = readFileSync(
            resolve(here, "..", "components", "media", "player", "media_player_component.scss"),
            "utf-8",
        );
        expect(scss).toMatch(/min-height:\s*48px/);
        expect(scss).toMatch(/min-width:\s*48px/);
    });
});
