import { describe, it, expect, vi } from "vitest";
import type { MediaAlbum, MediaRoot } from "../services/media/mediaLibraryStore";
import type { MirrorAlbum, MirrorRoot, PlayerStringsMap } from "../plugins/mediaPlayerPlugin";
import { LibraryMirrorSync, MAX_MIRRORED_ALBUMS, mirrorPayload } from "../services/media/libraryMirror";
import { playerStrings } from "../services/media/mediaPlayerService";

// ── Helpers ──────────────────────────────────────────────────────────────────

const UPDATED = "2026-01-01T00:00:00.000Z";
const MUSIC = "saf-0123456789abcdef";
const TREE = "content://com.example.docs/tree/music";

const root = (id: string, over: Partial<MediaRoot> = {}): MediaRoot => ({
    id,
    kind: "saf",
    uri: TREE,
    name: "Music",
    writable: true,
    addedAt: UPDATED,
    scannedAt: UPDATED,
    scanError: null,
    ...over,
});

const album = (id: string, rootId: string, relPath: string, name: string): MediaAlbum => ({
    id,
    rootId,
    relPath,
    name,
    trackCount: 1,
    audioCount: 1,
    videoCount: 0,
    durationMs: 1000,
    artist: null,
    coverUri: "file:///covers/" + id + ".jpg",
    signature: "s",
    searchText: name.toLowerCase(),
    updatedAt: UPDATED,
});

interface Deferred {
    promise: Promise<void>;
    resolve(): void;
    reject(error: unknown): void;
}

function deferred(): Deferred {
    let resolve: () => void = () => undefined;
    let reject: (error: unknown) => void = () => undefined;
    const promise = new Promise<void>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

type Payload = { roots: MirrorRoot[]; albums: MirrorAlbum[]; strings: PlayerStringsMap };

function fakes(roots: MediaRoot[], albums: MediaAlbum[]) {
    const store = {
        listRoots: vi.fn(async (): Promise<MediaRoot[]> => roots),
        listAlbums: vi.fn(async (): Promise<MediaAlbum[]> => albums),
    };
    const pending: Deferred[] = [];
    const plugin = {
        mirrorLibrary: vi.fn((_o: Payload): Promise<void> => {
            const d = deferred();
            pending.push(d);
            return d.promise;
        }),
    };
    return { store, plugin, pending };
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe("mirrorPayload", () => {
    it("mirrorPayload keeps only albums of listed roots, in order, at most 20 000", () => {
        const strings = playerStrings();
        const phone = root("phone", { kind: "mediastore", uri: "mediastore:external", name: "Phone" });
        const albums = [
            album("a".repeat(24), MUSIC, "Kids/Album A", "Album A"),
            album("b".repeat(24), "saf-1111111111111111", "Gone", "Gone"),
            album("c".repeat(24), "phone", "Download", "Download"),
        ];
        expect(mirrorPayload([root(MUSIC), phone], albums, strings)).toEqual({
            roots: [
                { id: MUSIC, kind: "saf", uri: TREE, name: "Music" },
                { id: "phone", kind: "mediastore", uri: "mediastore:external", name: "Phone" },
            ],
            albums: [
                { id: "a".repeat(24), rootId: MUSIC, relPath: "Kids/Album A", name: "Album A" },
                { id: "c".repeat(24), rootId: "phone", relPath: "Download", name: "Download" },
            ],
            strings,
        });

        const many = Array.from({ length: MAX_MIRRORED_ALBUMS + 5 }, (_, i) => album(String(i), MUSIC, "a/" + i, "a"));
        const kept = mirrorPayload([root(MUSIC)], many, strings).albums;
        expect(MAX_MIRRORED_ALBUMS).toBe(20_000);
        expect(kept).toHaveLength(20_000);
        expect(kept[0].id).toBe("0");
        expect(kept[19_999].id).toBe("19999");
    });
});

describe("LibraryMirrorSync", () => {
    it("schedule coalesces bursts into at most two writes", async () => {
        const { store, plugin, pending } = fakes([root(MUSIC)], [album("a".repeat(24), MUSIC, "A", "A")]);
        const sync = new LibraryMirrorSync(store, plugin, playerStrings);
        const first = sync.schedule();
        await vi.waitFor(() => expect(plugin.mirrorLibrary).toHaveBeenCalledTimes(1));
        const a = sync.schedule();
        const b = sync.schedule();
        const c = sync.schedule();
        expect(b).toBe(a);
        expect(c).toBe(a);
        pending[0].resolve();
        await first;
        await vi.waitFor(() => expect(plugin.mirrorLibrary).toHaveBeenCalledTimes(2));
        pending[1].resolve();
        await a;
        expect(plugin.mirrorLibrary).toHaveBeenCalledTimes(2);
        expect(store.listAlbums).toHaveBeenCalledTimes(2);
        expect(plugin.mirrorLibrary.mock.calls[1][0].albums).toEqual([
            { id: "a".repeat(24), rootId: MUSIC, relPath: "A", name: "A" },
        ]);
    });

    it("a failed write is logged and the next one still runs", async () => {
        const { store, plugin, pending } = fakes([root(MUSIC)], []);
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const sync = new LibraryMirrorSync(store, plugin, playerStrings);
        const first = sync.schedule();
        await vi.waitFor(() => expect(plugin.mirrorLibrary).toHaveBeenCalledTimes(1));
        pending[0].reject(new Error(TREE));
        await expect(first).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalledWith("[media] mirror library failed:", "Error");
        expect(warn.mock.calls.flat().join(" ")).not.toContain("content://");

        const second = sync.schedule();
        await vi.waitFor(() => expect(plugin.mirrorLibrary).toHaveBeenCalledTimes(2));
        pending[1].resolve();
        await expect(second).resolves.toBeUndefined();

        store.listRoots.mockRejectedValueOnce({ code: "failed" });
        await expect(sync.schedule()).resolves.toBeUndefined();
        expect(plugin.mirrorLibrary).toHaveBeenCalledTimes(2);
        warn.mockRestore();
    });
});
