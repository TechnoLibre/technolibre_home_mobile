// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The suite's Owl stub renders nothing: this file mounts the roots page on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<div class="heading-stub"/>`;
    }
    return { HeadingComponent };
});

import { mount } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { Dialog } from "@capacitor/dialog";
import {
    MediaRootsComponent,
    scanDoneText,
    scanPhaseText,
    scanStatusText,
} from "../components/media/roots/media_roots_component";
import { t } from "../i18n";
import type { AddRootResult, ScanState, ScanSummary } from "../services/media/mediaLibraryService";
import type { MediaAlbum, MediaRoot } from "../services/media/mediaLibraryStore";

const IDLE: ScanState = { phase: "idle", rootName: null, folders: 0, files: 0, tagsDone: 0, tagsTotal: 0 };
const SUMMARY: ScanSummary = { roots: 0, albums: 0, failed: [] };

function root(id: string, name: string, extra: Partial<MediaRoot> = {}): MediaRoot {
    return {
        id,
        kind: "saf",
        uri: `content://com.example.docs/tree/${name}`,
        name,
        writable: true,
        addedAt: "2026-01-01T00:00:00.000Z",
        scannedAt: "2026-01-01T00:00:00.000Z",
        scanError: null,
        ...extra,
    };
}

function album(id: string, rootId: string): MediaAlbum {
    return {
        id,
        rootId,
        relPath: id,
        name: id,
        trackCount: 1,
        audioCount: 1,
        videoCount: 0,
        durationMs: 0,
        artist: null,
        coverUri: null,
        signature: "",
        searchText: id,
        updatedAt: "2026-01-01T00:00:00.000Z",
    };
}

const A = root("saf-aaaaaaaaaaaaaaaa", "A");
const B = root("saf-bbbbbbbbbbbbbbbb", "B", { scanError: "denied", writable: false });
const C = root("saf-cccccccccccccccc", "C", { scannedAt: null });

/** The library the page reads: roots and albums held in memory, a subscriber kept. */
function fakeLibrary(roots: MediaRoot[], albums: MediaAlbum[]) {
    const held = { roots: [...roots], albums: [...albums] };
    const subscribers: ((s: ScanState) => void)[] = [];
    const unsubscribe = vi.fn((): void => {});
    const store = {
        listRoots: vi.fn(async (): Promise<MediaRoot[]> => [...held.roots]),
        listAlbums: vi.fn(async (): Promise<MediaAlbum[]> => [...held.albums]),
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
        addRoot: vi.fn(async (): Promise<AddRootResult> => ({ kind: "cancelled" })),
        removeRoot: vi.fn(async (_id: string): Promise<void> => {}),
    };
    const push = (s: ScanState): void => {
        for (const fn of subscribers) fn(s);
    };
    return { library, held, push, unsubscribe };
}

type Fake = ReturnType<typeof fakeLibrary>;

interface RootsEnv {
    mediaLibrary: Fake["library"];
    mediaLibraryStore: Fake["library"]["store"];
}

let host: HTMLElement;
let app: { destroy(): void } | null;

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => {
    for (let i = 0; i < 3; i++) await flush();
};

async function mountRoots(fake: Fake): Promise<void> {
    const env: RootsEnv = { mediaLibrary: fake.library, mediaLibraryStore: fake.library.store };
    const c = await mount(MediaRootsComponent, host, { env, props: {} });
    app = { destroy: () => c.__owl__.app.destroy() };
    await settle();
}

const rootItem = (id: string) => host.querySelector<HTMLElement>(`li[data-root-id="${id}"]`);
const statusText = () => host.querySelector("[role=status]")?.textContent ?? "";
const progressText = () => host.querySelector(".media-roots__progress")?.textContent ?? "";

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    vi.spyOn(Capacitor, "getPlatform").mockReturnValue("android");
    vi.mocked(Dialog.confirm).mockReset().mockResolvedValue({ value: true });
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

describe("media roots page", () => {
    it("shows Android's folder limits and the add button", async () => {
        await mountRoots(fakeLibrary([], []));
        expect(host.querySelector("#media-roots")).not.toBeNull();
        expect(host.querySelector("#media-roots-limits")!.textContent).toContain(t("media.roots.limits"));
        expect(host.querySelector("#media-root-add")!.textContent!.trim()).toBe(t("media.roots.add"));
        expect(host.textContent).toContain(t("media.roots.empty"));
    });

    it("rescans at mount only when stale", async () => {
        const fake = fakeLibrary([A], []);
        await mountRoots(fake);
        expect(fake.library.rescanIfStale).toHaveBeenCalledTimes(1);
        expect(fake.library.rescanAll).not.toHaveBeenCalled();
    });

    it("lists the roots with their album count, error and read-only state", async () => {
        const fake = fakeLibrary([A, B, C], [album("a1", A.id), album("a2", A.id), album("b1", B.id)]);
        await mountRoots(fake);
        const a = rootItem(A.id)!;
        expect(a.textContent).toContain(t("media.roots.albums_other", { count: 2 }));
        expect(a.textContent).not.toContain(t("media.roots.read_only"));
        expect(a.querySelector(".media-roots__again")).toBeNull();
        const b = rootItem(B.id)!;
        expect(b.textContent).toContain(t("media.roots.error.denied"));
        expect(b.textContent).toContain(t("media.roots.read_only"));
        expect(b.querySelector(".media-roots__again")!.textContent!.trim()).toBe(t("media.roots.choose_again"));
        expect(rootItem(C.id)!.textContent).toContain(t("media.roots.never_scanned"));
        const remove = a.querySelector<HTMLButtonElement>(".media-roots__remove")!;
        expect(remove.textContent!.trim()).toBe(t("media.roots.remove"));
        expect(remove.getAttribute("aria-label")).toBe(t("media.roots.remove_aria", { name: "A" }));
    });

    it("counts one album in the singular", async () => {
        await mountRoots(fakeLibrary([A], [album("a1", A.id)]));
        expect(rootItem(A.id)!.textContent).toContain(t("media.roots.albums_one", { count: 1 }));
    });

    it("adding a folder already there says so", async () => {
        const fake = fakeLibrary([A], []);
        fake.library.addRoot.mockResolvedValue({ kind: "already", root: A });
        await mountRoots(fake);
        host.querySelector<HTMLButtonElement>("#media-root-add")!.click();
        await settle();
        expect(fake.library.addRoot).toHaveBeenCalledTimes(1);
        expect(statusText()).toContain(t("media.roots.already", { name: "A" }));
    });

    it("an added folder is listed", async () => {
        const fake = fakeLibrary([A], []);
        fake.library.addRoot.mockImplementation(async (): Promise<AddRootResult> => {
            fake.held.roots.push(C);
            return { kind: "added", root: C };
        });
        await mountRoots(fake);
        host.querySelector<HTMLButtonElement>("#media-root-add")!.click();
        await settle();
        expect(rootItem(C.id)).not.toBeNull();
        expect(host.textContent).not.toContain(t("media.roots.empty"));
    });

    it("choose again picks the folder anew", async () => {
        const fake = fakeLibrary([A, B], []);
        fake.library.addRoot.mockResolvedValue({ kind: "already", root: B });
        await mountRoots(fake);
        rootItem(B.id)!.querySelector<HTMLButtonElement>(".media-roots__again")!.click();
        await settle();
        expect(fake.library.addRoot).toHaveBeenCalledTimes(1);
        expect(statusText()).toContain(t("media.roots.retaken", { name: "B" }));

        fake.library.addRoot.mockImplementation(async (): Promise<AddRootResult> => {
            fake.held.roots.push(C);
            return { kind: "added", root: C };
        });
        rootItem(B.id)!.querySelector<HTMLButtonElement>(".media-roots__again")!.click();
        await settle();
        expect(fake.library.addRoot).toHaveBeenCalledTimes(2);
        expect(rootItem(C.id)).not.toBeNull();
        expect(rootItem(B.id)!.textContent).toContain(t("media.roots.error.denied"));
    });

    it("a folder that cannot be kept says so", async () => {
        const fake = fakeLibrary([], []);
        fake.library.addRoot.mockResolvedValue({ kind: "failed", code: "not_persisted" });
        await mountRoots(fake);
        host.querySelector<HTMLButtonElement>("#media-root-add")!.click();
        await settle();
        expect(statusText()).toContain(t("media.roots.add_failed"));

        fake.library.addRoot.mockResolvedValue({ kind: "failed", code: "no_picker" });
        host.querySelector<HTMLButtonElement>("#media-root-add")!.click();
        await settle();
        expect(statusText()).toContain(t("media.roots.no_picker"));
        expect(statusText()).not.toContain(t("media.roots.add_failed"));
    });

    it("removing asks first, then removes and lists again", async () => {
        const fake = fakeLibrary([A], []);
        fake.library.removeRoot.mockImplementation(async (id: string): Promise<void> => {
            fake.held.roots = fake.held.roots.filter((r) => r.id !== id);
        });
        await mountRoots(fake);
        const readsBefore = fake.library.store.listRoots.mock.calls.length;
        vi.mocked(Dialog.confirm).mockResolvedValue({ value: false });
        rootItem(A.id)!.querySelector<HTMLButtonElement>(".media-roots__remove")!.click();
        await settle();
        expect(fake.library.removeRoot).not.toHaveBeenCalled();

        vi.mocked(Dialog.confirm).mockResolvedValue({ value: true });
        rootItem(A.id)!.querySelector<HTMLButtonElement>(".media-roots__remove")!.click();
        await settle();
        expect(Dialog.confirm).toHaveBeenLastCalledWith(
            expect.objectContaining({ message: t("media.roots.remove_confirm", { name: "A" }) }),
        );
        expect(fake.library.removeRoot).toHaveBeenCalledTimes(1);
        expect(fake.library.removeRoot).toHaveBeenCalledWith(A.id);
        expect(fake.library.store.listRoots.mock.calls.length).toBeGreaterThan(readsBefore);
        expect(rootItem(A.id)).toBeNull();
    });

    it("the rescan button runs a scan and is disabled while one runs", async () => {
        const fake = fakeLibrary([A], []);
        await mountRoots(fake);
        const rescan = host.querySelector<HTMLButtonElement>("#media-rescan")!;
        expect(rescan.textContent!.trim()).toBe(t("media.rescan"));
        rescan.click();
        await settle();
        expect(fake.library.rescanAll).toHaveBeenCalledTimes(1);

        fake.push({ ...IDLE, phase: "listing", rootName: "A", folders: 3, files: 7 });
        await settle();
        expect(host.querySelector<HTMLButtonElement>("#media-rescan")!.disabled).toBe(true);
        expect(progressText()).toBe(t("media.scan.listing", { folders: 3, files: 7 }));
    });

    it("the live region says the run's phases and its end, never its counters", async () => {
        const fake = fakeLibrary([A], []);
        await mountRoots(fake);
        fake.push({ ...IDLE, phase: "listing", rootName: "A", folders: 3, files: 7 });
        await settle();
        expect(statusText()).toBe(t("media.scan.phase_listing"));
        fake.push({ ...IDLE, phase: "listing", rootName: "A", folders: 40, files: 312 });
        await settle();
        expect(statusText()).toBe(t("media.scan.phase_listing"));
        expect(progressText()).toBe(t("media.scan.listing", { folders: 40, files: 312 }));
        fake.push({ ...IDLE, phase: "tags", rootName: "A", tagsDone: 16, tagsTotal: 64 });
        await settle();
        expect(statusText()).toBe(t("media.scan.phase_tags"));
        expect(statusText()).not.toContain("16");

        fake.held.albums.push(album("a1", A.id), album("a2", A.id));
        fake.push(IDLE);
        await settle();
        expect(statusText()).toBe(t("media.scan.done_other", { count: 2 }));
        expect(progressText()).toBe("");
        fake.push({ ...IDLE, phase: "listing", rootName: "A" });
        await settle();
        expect(statusText()).toBe(t("media.scan.phase_listing"));
    });

    it("lists the roots again when a run ends", async () => {
        const fake = fakeLibrary([A], []);
        await mountRoots(fake);
        fake.push({ ...IDLE, phase: "listing", folders: 1, files: 1 });
        await settle();
        fake.held.albums.push(album("a1", A.id), album("a2", A.id));
        fake.push(IDLE);
        await settle();
        expect(rootItem(A.id)!.textContent).toContain(t("media.roots.albums_other", { count: 2 }));
        expect(host.querySelector<HTMLButtonElement>("#media-rescan")!.disabled).toBe(false);
        expect(progressText()).not.toContain(t("media.scan.listing", { folders: 1, files: 1 }));
    });

    it("off Android it says so and calls no plugin", async () => {
        vi.spyOn(Capacitor, "getPlatform").mockReturnValue("web");
        const fake = fakeLibrary([A], []);
        await mountRoots(fake);
        expect(host.textContent).toContain(t("media.android_only"));
        expect(fake.library.rescanIfStale).not.toHaveBeenCalled();
        expect(fake.library.subscribe).not.toHaveBeenCalled();
        expect(fake.library.store.listRoots).not.toHaveBeenCalled();
        expect(host.querySelector("#media-root-add")).toBeNull();
    });

    it("leaving the page unsubscribes", async () => {
        const fake = fakeLibrary([A], []);
        await mountRoots(fake);
        expect(fake.unsubscribe).not.toHaveBeenCalled();
        app!.destroy();
        app = null;
        expect(fake.unsubscribe).toHaveBeenCalledTimes(1);
    });

    it("buttons are 48 px targets", () => {
        const scss = readFileSync(
            resolve(dirname(fileURLToPath(import.meta.url)), "..", "components", "media", "roots", "media_roots_component.scss"),
            "utf-8",
        );
        expect(scss).toMatch(/min-height:\s*48px/);
        expect(scss).toMatch(/min-width:\s*48px/);
    });
});

describe("scanStatusText", () => {
    it("says what the run is doing, nothing when idle", () => {
        expect(scanStatusText(IDLE)).toBe("");
        expect(scanStatusText({ ...IDLE, phase: "listing", folders: 3, files: 7 }))
            .toBe(t("media.scan.listing", { folders: 3, files: 7 }));
        expect(scanStatusText({ ...IDLE, phase: "tags", tagsDone: 4, tagsTotal: 20 }))
            .toBe(t("media.scan.tags", { done: 4, total: 20 }));
        expect(scanStatusText({ ...IDLE, phase: "covers" })).toBe(t("media.scan.covers"));
    });
});

describe("scanPhaseText and scanDoneText", () => {
    it("say the phase without its counters, then the album count", () => {
        expect(scanPhaseText(IDLE)).toBe("");
        expect(scanPhaseText({ ...IDLE, phase: "listing", folders: 3, files: 7 })).toBe(t("media.scan.phase_listing"));
        expect(scanPhaseText({ ...IDLE, phase: "tags", tagsDone: 4, tagsTotal: 20 })).toBe(t("media.scan.phase_tags"));
        expect(scanPhaseText({ ...IDLE, phase: "covers" })).toBe(t("media.scan.covers"));
        expect(scanDoneText(1)).toBe(t("media.scan.done_one", { count: 1 }));
        expect(scanDoneText(0)).toBe(t("media.scan.done_other", { count: 0 }));
        expect(scanDoneText(12)).toBe(t("media.scan.done_other", { count: 12 }));
    });
});
