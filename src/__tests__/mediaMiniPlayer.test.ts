// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The suite's Owl stub renders nothing: this file mounts the mini-player on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));

import { EventBus, mount } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { MediaMiniPlayerComponent, miniShown } from "../components/media/mini_player/media_mini_player_component";
import { Events } from "../constants/events";
import { t } from "../i18n";
import type { AlbumRef } from "../plugins/mediaPlayerPlugin";
import type { PlayerSnapshot } from "../services/media/mediaPlayerService";
import type { MediaAlbum } from "../services/media/mediaLibraryStore";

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
    updatedAt: "2026-01-01T00:00:00.000Z",
};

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

/** The player service as the bar reads it: a mutable snapshot, one kept listener, recorded commands. */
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
        toggle: vi.fn(async (): Promise<void> => {}),
        next: vi.fn(async (): Promise<void> => {}),
        dismiss: vi.fn(async (): Promise<void> => {}),
    };
    const push = (s: PlayerSnapshot): void => {
        current = s;
        listener?.(s);
    };
    return { player, push, unsubscribe };
}

type Fake = ReturnType<typeof fakePlayer>;

function fakeStore() {
    return {
        getAlbum: vi.fn(async (id: string): Promise<MediaAlbum | null> => (id === DISC ? STORED_ALBUM : null)),
    };
}

let host: HTMLElement;
let app: { destroy(): void } | null;
let eventBus: EventBus;
let navigations: string[];

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => {
    for (let i = 0; i < 3; i++) await flush();
};

async function mountMini(fake: Fake, store = fakeStore()): Promise<void> {
    const env = { mediaPlayer: fake.player, mediaLibraryStore: store, eventBus };
    const c = await mount(MediaMiniPlayerComponent, host, { env, props: {} });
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
    window.history.pushState({}, "", "/");
    host = document.createElement("div");
    document.body.appendChild(host);
    app = null;
    eventBus = new EventBus();
    navigations = [];
    eventBus.addEventListener(Events.ROUTER_NAVIGATION, (e: Event) => {
        if (e instanceof CustomEvent) navigations.push(String(e.detail.url));
    });
});

afterEach(() => {
    app?.destroy();
    host.remove();
    window.history.pushState({}, "", "/");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("miniShown", () => {
    it("miniShown hides on empty and on the player screen", () => {
        expect(miniShown("empty", "/")).toBe(false);
        expect(miniShown("live", "/")).toBe(true);
        expect(miniShown("live", "/media/player")).toBe(false);
        expect(miniShown("live", "/media/album/x")).toBe(true);
        expect(miniShown("restored", "/")).toBe(true);
        expect(miniShown("restored", "/media/player")).toBe(false);
    });
});

describe("media mini-player", () => {
    it("shows the playing track and opens the player", async () => {
        await mountMini(fakePlayer(live()));
        const region = el("media-mini")!;
        expect(region.getAttribute("role")).toBe("region");
        expect(region.getAttribute("aria-label")).toBe(t("media.mini.label"));
        const open = button("media-mini-open");
        expect(open.textContent).toContain("Deux");
        expect(open.textContent).toContain("Disc 2");
        expect(open.getAttribute("aria-label")).toBe(t("media.mini.open", { title: "Deux" }));
        const cover = open.querySelector<HTMLImageElement>("img")!;
        expect(cover.getAttribute("alt")).toBe("");
        expect(cover.getAttribute("src")).toContain(`${DISC}.jpg`);
        open.click();
        expect(navigations).toEqual(["/media/player"]);
    });

    it("play, pause and next act at once", async () => {
        const fake = fakePlayer(live({ playing: true }));
        await mountMini(fake);
        expect(button("media-mini-toggle").getAttribute("aria-label")).toBe(t("media.player.pause"));
        expect(button("media-mini-next").getAttribute("aria-label")).toBe(t("media.player.next"));
        button("media-mini-toggle").click();
        expect(fake.player.toggle).toHaveBeenCalledTimes(1);
        button("media-mini-next").click();
        expect(fake.player.next).toHaveBeenCalledTimes(1);
        fake.push(live({ playing: false }));
        await settle();
        expect(button("media-mini-toggle").getAttribute("aria-label")).toBe(t("media.player.play"));
    });

    it("a restored queue shows paused with a close button", async () => {
        const fake = fakePlayer(restored());
        await mountMini(fake);
        expect(el("media-mini")).not.toBeNull();
        expect(button("media-mini-open").textContent).toContain("Dix");
        expect(button("media-mini-toggle").getAttribute("aria-label")).toBe(t("media.player.play"));
        expect(button("media-mini-next").disabled).toBe(true);
        const close = button("media-mini-close");
        expect(close.getAttribute("aria-label")).toBe(t("media.mini.close"));
        close.click();
        expect(fake.player.dismiss).toHaveBeenCalledTimes(1);
        button("media-mini-toggle").click();
        expect(fake.player.toggle).toHaveBeenCalledTimes(1);
    });

    it("a live queue has no close button and next is enabled", async () => {
        await mountMini(fakePlayer(live()));
        expect(el("media-mini-close")).toBeNull();
        expect(button("media-mini-next").disabled).toBe(false);
    });

    it("follows the route", async () => {
        await mountMini(fakePlayer(live()));
        expect(el("media-mini")).not.toBeNull();
        window.history.pushState({}, "", "/media/player");
        eventBus.trigger(Events.ROUTER_NAVIGATION, { url: "/media/player" });
        await settle();
        expect(el("media-mini")).toBeNull();
        window.history.pushState({}, "", "/");
        window.dispatchEvent(new PopStateEvent("popstate"));
        await settle();
        expect(el("media-mini")).not.toBeNull();
    });

    it("hides when the player empties and comes back when it plays", async () => {
        const fake = fakePlayer(live());
        await mountMini(fake);
        fake.push(empty());
        await settle();
        expect(el("media-mini")).toBeNull();
        fake.push(live());
        await settle();
        expect(el("media-mini")).not.toBeNull();
    });

    it("renders nothing off Android", async () => {
        vi.spyOn(Capacitor, "getPlatform").mockReturnValue("web");
        const fake = fakePlayer(live());
        await mountMini(fake);
        expect(el("media-mini")).toBeNull();
        expect(fake.player.subscribe).not.toHaveBeenCalled();
        expect(fake.player.snapshot).not.toHaveBeenCalled();
    });

    it("leaving unsubscribes and stops following the route", async () => {
        const fake = fakePlayer(live());
        const removeBus = vi.spyOn(eventBus, "removeEventListener");
        const removeWindow = vi.spyOn(window, "removeEventListener");
        await mountMini(fake);
        app!.destroy();
        app = null;
        expect(fake.unsubscribe).toHaveBeenCalledTimes(1);
        expect(removeBus).toHaveBeenCalledWith(Events.ROUTER_NAVIGATION, expect.any(Function));
        expect(removeWindow).toHaveBeenCalledWith("popstate", expect.any(Function));
    });
});

describe("mini-player in the app shell", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const read = (...parts: string[]) => readFileSync(resolve(here, "..", ...parts), "utf-8");

    it("the root puts it between the pages and the navigation", () => {
        const root = read("components", "root", "root_component.ts");
        const content = root.indexOf("<ContentComponent />");
        const mini = root.indexOf("<MediaMiniPlayerComponent />");
        const nav = root.indexOf("<NavbarComponent />");
        expect(content).toBeGreaterThan(-1);
        expect(content).toBeLessThan(mini);
        expect(mini).toBeLessThan(nav);
        expect(read("components", "root", "root_component.scss")).toContain('"router" "mini" "nav"');
    });

    it("a long title never widens the shell past the screen", () => {
        // The shell grid's single column is capped at the viewport: an auto column grows to the
        // min-content of its widest item, and the bar's nowrap title would push the pages, the bar
        // and the navigation off the right edge.
        expect(read("components", "root", "root_component.scss")).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)/);
        const scss = read("components", "media", "mini_player", "media_mini_player_component.scss");
        expect(scss).toMatch(/\.media-mini \{[^}]*min-width:\s*0;/);
    });

    it("targets are 48 px", () => {
        const scss = read("components", "media", "mini_player", "media_mini_player_component.scss");
        expect(scss).toMatch(/min-height:\s*48px/);
        expect(scss).toMatch(/min-width:\s*48px/);
    });
});
