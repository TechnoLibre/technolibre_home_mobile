import { describe, it, expect, vi, beforeEach } from "vitest";
import { gzipSync } from "node:zlib";

const { mockFs, mockFetch } = vi.hoisted(() => ({
    mockFs: {
        readFile: vi.fn(),
        writeFile: vi.fn(),
        mkdir: vi.fn(),
        stat: vi.fn(),
        deleteFile: vi.fn(),
        readdir: vi.fn(),
        rmdir: vi.fn(),
    },
    mockFetch: vi.fn(),
}));

vi.mock("@capacitor/filesystem", () => ({
    Filesystem: mockFs,
    Directory: { Cache: "CACHE", Data: "DATA" },
    Encoding: { UTF8: "utf8" },
}));

global.fetch = mockFetch as unknown as typeof fetch;

function makeTarHeader(name: string, size: number, type: "0" | "5" = "0"): Uint8Array {
    const block = new Uint8Array(512);
    const enc = new TextEncoder();
    block.set(enc.encode(name.slice(0, 100)), 0);
    block.set(enc.encode("000644 \0"), 100);
    block.set(enc.encode("000000 \0"), 108);
    block.set(enc.encode("000000 \0"), 116);
    block.set(enc.encode(size.toString(8).padStart(11, "0") + "\0"), 124);
    block.set(enc.encode("00000000000\0"), 136);
    block.set(enc.encode("        "), 148);
    block[156] = enc.encode(type)[0];
    block.set(enc.encode("ustar\0"), 257);
    block.set(enc.encode("00"), 263);
    let cksum = 0;
    for (let i = 0; i < 512; i++) cksum += block[i];
    block.set(enc.encode(cksum.toString(8).padStart(6, "0") + "\0 "), 148);
    return block;
}

function makeTarFile(name: string, content: Uint8Array): Uint8Array {
    const header = makeTarHeader(name, content.length, "0");
    const padded = new Uint8Array(Math.ceil(content.length / 512) * 512);
    padded.set(content, 0);
    const out = new Uint8Array(header.length + padded.length);
    out.set(header, 0);
    out.set(padded, header.length);
    return out;
}

/** The entries of fixtureTarGz(), in archive order. */
const FIXTURE_FILES: [string, string][] = [
    ["README.md", "# Hello"],
    ["src/main.py", 'print("hi")'],
    ["index.json", '[{"path":"README.md","type":"file"}]'],
];

function fixtureTar(): Uint8Array {
    const enc = new TextEncoder();
    return new Uint8Array([
        ...FIXTURE_FILES.flatMap(([name, text]) => [...makeTarFile(name, enc.encode(text))]),
        ...new Uint8Array(1024),
    ]);
}

function fixtureTarGz(): Uint8Array {
    return new Uint8Array(gzipSync(fixtureTar()));
}

/** Bytes a Filesystem.writeFile call received, decoded from its base64 `data`. */
function writtenText(call: { data: string }): string {
    return new TextDecoder().decode(Uint8Array.from(atob(call.data), (c) => c.charCodeAt(0)));
}

import {
    RepoExtractorService,
    BundleCorruptError,
    BundleNotShippedError,
} from "../services/repoExtractorService";

/** The build id the running app ships, as /build_id.json would answer it. */
const SHIPPED = "build-2";

function makeSvc(shipped: string = SHIPPED): RepoExtractorService {
    return new RepoExtractorService(async () => shipped);
}

/** A Cache copy whose sentinel names `buildId` and whose directory lists `files`. */
function existingCopy(sentinel: string, files: string[]): void {
    mockFs.stat.mockResolvedValue({ type: "file", size: 12, mtime: 0 });
    mockFs.readFile.mockResolvedValue({ data: sentinel });
    mockFs.readdir.mockResolvedValue({
        files: files.map((name) => ({ name, type: "file" })),
    });
}

describe("RepoExtractorService", () => {
    beforeEach(() => {
        Object.values(mockFs).forEach((fn) => fn.mockReset());
        mockFetch.mockReset();
    });

    it("extracts an archive on first call", async () => {
        // First call: sentinel doesn't exist.
        mockFs.stat.mockRejectedValueOnce(new Error("ENOENT"));
        mockFs.mkdir.mockResolvedValue(undefined);
        mockFs.writeFile.mockResolvedValue(undefined);
        mockFetch.mockResolvedValue(new Response(fixtureTarGz()));

        const svc = makeSvc();
        const dir = await svc.ensureExtracted("test-slug", "/repos/test-slug.tar.gz");

        expect(dir).toContain("test-slug");
        // README.md, src/main.py, index.json, .extracted sentinel
        expect(mockFs.writeFile).toHaveBeenCalledTimes(4);
        const writeCalls = mockFs.writeFile.mock.calls.map((c) => c[0].path);
        expect(writeCalls).toContain("repos/test-slug/README.md");
        expect(writeCalls).toContain("repos/test-slug/src/main.py");
        expect(writeCalls.some((p: string) => p.endsWith("/.extracted"))).toBe(true);

        // Everything lands in the Capacitor Cache, under repos/{slug}/.
        const under = (p: string) => p === "repos/test-slug" || p.startsWith("repos/test-slug/");
        for (const [arg] of [...mockFs.writeFile.mock.calls, ...mockFs.mkdir.mock.calls]) {
            expect(arg.directory).toBe("CACHE");
            expect(under(arg.path), arg.path).toBe(true);
        }

        // Each entry's bytes reach writeFile intact, as base64.
        for (const [name, text] of FIXTURE_FILES) {
            const call = mockFs.writeFile.mock.calls
                .map((c) => c[0])
                .find((a) => a.path === `repos/test-slug/${name}`);
            expect(writtenText(call)).toBe(text);
        }

        // The sentinel is the very last write.
        const last = mockFs.writeFile.mock.calls.at(-1)![0];
        expect(last.path).toBe("repos/test-slug/.extracted");
        expect(writtenText(last)).toMatch(new RegExp(`^extracted_at=\\d+\nbuild_id=${SHIPPED}$`));
    });

    it("is idempotent on second call (sentinel hit)", async () => {
        existingCopy(`extracted_at=1\nbuild_id=${SHIPPED}`, [".extracted", "README.md"]);
        const svc = makeSvc();
        expect(await svc.ensureExtracted("cached", "/repos/cached.tar.gz")).toBe("repos/cached");
        expect(mockFetch).not.toHaveBeenCalled();
        expect(mockFs.writeFile).not.toHaveBeenCalled();
        expect(mockFs.rmdir).not.toHaveBeenCalled();
        expect(mockFs.readFile).toHaveBeenCalledWith(expect.objectContaining({
            path: "repos/cached/.extracted", directory: "CACHE",
        }));
    });

    describe("a sentinel that no longer matches the Cache copy", () => {
        beforeEach(() => {
            mockFs.mkdir.mockResolvedValue(undefined);
            mockFs.writeFile.mockResolvedValue(undefined);
            mockFs.rmdir.mockResolvedValue(undefined);
            mockFetch.mockResolvedValue(new Response(fixtureTarGz()));
        });

        async function expectReextracted(slug: string): Promise<void> {
            await makeSvc().ensureExtracted(slug, `/repos/${slug}.tar.gz`);
            expect(mockFs.rmdir).toHaveBeenCalledWith({
                path: `repos/${slug}`, directory: "CACHE", recursive: true,
            });
            expect(mockFetch).toHaveBeenCalledWith(`/repos/${slug}.tar.gz`);
            expect(mockFs.rmdir.mock.invocationCallOrder[0])
                .toBeLessThan(mockFetch.mock.invocationCallOrder[0]);
            const last = mockFs.writeFile.mock.calls.at(-1)![0];
            expect(last.path).toBe(`repos/${slug}/.extracted`);
            expect(writtenText(last)).toContain(`build_id=${SHIPPED}`);
        }

        it("a sentinel over an otherwise empty directory counts as an eviction", async () => {
            existingCopy(`extracted_at=1\nbuild_id=${SHIPPED}`, [".extracted"]);
            await expectReextracted("evicted");
        });

        it("a sentinel from another build re-extracts the newly shipped archive", async () => {
            existingCopy("extracted_at=1\nbuild_id=build-1", [".extracted", "README.md"]);
            await expectReextracted("rebuilt");
        });

        it("a sentinel written before build ids were recorded re-extracts", async () => {
            existingCopy("extracted_at=1", [".extracted", "README.md"]);
            await expectReextracted("legacy");
        });

        it("keeps the copy when the shipped build id is unknown", async () => {
            existingCopy("extracted_at=1\nbuild_id=build-1", [".extracted", "README.md"]);
            await makeSvc("unknown").ensureExtracted("dev", "/repos/dev.tar.gz");
            expect(mockFetch).not.toHaveBeenCalled();
            expect(mockFs.rmdir).not.toHaveBeenCalled();
        });
    });

    it("forceReextract removes the Cache copy, then fetches the archive again", async () => {
        mockFs.rmdir.mockResolvedValue(undefined);
        mockFs.stat.mockRejectedValue(new Error("ENOENT"));
        mockFs.mkdir.mockResolvedValue(undefined);
        mockFs.writeFile.mockResolvedValue(undefined);
        mockFetch.mockResolvedValue(new Response(fixtureTarGz()));

        const svc = makeSvc();
        const totals: (number | undefined)[] = [];
        svc.onProgress((p) => totals.push(p.total));
        expect(await svc.forceReextract("redo", "/repos/redo.tar.gz", { total: 3 })).toBe("repos/redo");
        expect(totals).toEqual([3, 3, 3]);
        expect(mockFs.rmdir).toHaveBeenCalledWith({
            path: "repos/redo", directory: "CACHE", recursive: true,
        });
        expect(mockFs.rmdir.mock.invocationCallOrder[0])
            .toBeLessThan(mockFetch.mock.invocationCallOrder[0]);
        expect(mockFs.writeFile.mock.calls.at(-1)![0].path).toBe("repos/redo/.extracted");
    });

    it("dedupes concurrent extractions for the same slug", async () => {
        mockFs.stat.mockRejectedValue(new Error("ENOENT"));
        mockFs.mkdir.mockResolvedValue(undefined);
        mockFs.writeFile.mockResolvedValue(undefined);
        mockFetch.mockResolvedValue(new Response(fixtureTarGz()));

        const svc = makeSvc();
        const [a, b] = await Promise.all([
            svc.ensureExtracted("dup", "/repos/dup.tar.gz"),
            svc.ensureExtracted("dup", "/repos/dup.tar.gz"),
        ]);
        expect(a).toBe(b);
        expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("rejects when archive download fails", async () => {
        mockFs.stat.mockRejectedValue(new Error("ENOENT"));
        mockFetch.mockResolvedValue(new Response(null, { status: 404 }));
        const svc = makeSvc();
        await expect(svc.ensureExtracted("missing", "/repos/missing.tar.gz"))
            .rejects.toThrow(/BundleNotShipped|404/);
    });

    it("a missing archive tells the user to rebuild the app", async () => {
        mockFs.stat.mockRejectedValue(new Error("ENOENT"));
        mockFetch.mockResolvedValue(new Response(null, { status: 404 }));
        const err = await makeSvc().ensureExtracted("gone", "/repos/gone.tar.gz").catch((e) => e);
        expect(err).toBeInstanceOf(BundleNotShippedError);
        expect(err.message).toContain("gone (HTTP 404)");
        expect(err.message).toContain("Recompilez l'app (npm run build).");
    });

    describe("a failure mid-extraction never writes the sentinel", () => {
        const sentinelWrites = () => mockFs.writeFile.mock.calls
            .filter((c) => c[0].path.endsWith("/.extracted"));

        beforeEach(() => {
            mockFs.stat.mockRejectedValue(new Error("ENOENT"));
            mockFs.mkdir.mockResolvedValue(undefined);
            mockFs.writeFile.mockResolvedValue(undefined);
        });

        it("a truncated gzip rejects with BundleCorruptError", async () => {
            const gz = fixtureTarGz();
            mockFetch.mockResolvedValue(new Response(gz.slice(0, gz.length - 30)));
            await expect(makeSvc().ensureExtracted("cut", "/repos/cut.tar.gz"))
                .rejects.toBeInstanceOf(BundleCorruptError);
            expect(sentinelWrites()).toEqual([]);
        });

        it("a valid gzip of a corrupt tar rejects with BundleCorruptError", async () => {
            const tar = fixtureTar();
            // Second header's size field: not octal.
            tar.set(new TextEncoder().encode("zzzzzzzzzzz\0"), 1024 + 124);
            mockFetch.mockResolvedValue(new Response(new Uint8Array(gzipSync(tar))));
            await expect(makeSvc().ensureExtracted("bad", "/repos/bad.tar.gz"))
                .rejects.toBeInstanceOf(BundleCorruptError);
            expect(sentinelWrites()).toEqual([]);
        });

        it("a writeFile failure (disk full) rejects with BundleCorruptError", async () => {
            mockFetch.mockResolvedValue(new Response(fixtureTarGz()));
            mockFs.writeFile.mockReset();
            mockFs.writeFile
                .mockResolvedValueOnce(undefined)
                .mockRejectedValueOnce(new Error("ENOSPC"))
                .mockResolvedValue(undefined);
            await expect(makeSvc().ensureExtracted("full", "/repos/full.tar.gz"))
                .rejects.toBeInstanceOf(BundleCorruptError);
            expect(sentinelWrites()).toEqual([]);
        });
    });

    it("emits one progress event per file with {slug, written, total, currentPath}", async () => {
        mockFs.stat.mockRejectedValue(new Error("ENOENT"));
        mockFs.mkdir.mockResolvedValue(undefined);
        mockFs.writeFile.mockResolvedValue(undefined);
        mockFetch.mockResolvedValue(new Response(fixtureTarGz()));
        const svc = makeSvc();
        const events: unknown[] = [];
        const off = svc.onProgress((p) => events.push(p));

        await svc.ensureExtracted("prog", "/repos/prog.tar.gz", { total: 3 });
        off();

        expect(events).toEqual(FIXTURE_FILES.map(([name], i) => ({
            slug: "prog", written: i + 1, total: 3, currentPath: name,
        })));
    });

    it("writes a zero-byte entry as an empty file", async () => {
        mockFs.stat.mockRejectedValue(new Error("ENOENT"));
        mockFs.mkdir.mockResolvedValue(undefined);
        mockFs.writeFile.mockResolvedValue(undefined);
        const tar = new Uint8Array([
            ...makeTarFile("pkg/__init__.py", new Uint8Array(0)),
            ...new Uint8Array(1024),
        ]);
        mockFetch.mockResolvedValue(new Response(new Uint8Array(gzipSync(tar))));
        await makeSvc().ensureExtracted("z", "/repos/z.tar.gz");
        expect(mockFs.writeFile).toHaveBeenCalledWith({
            path: "repos/z/pkg/__init__.py", directory: "CACHE", data: "",
        });
    });

    describe("aapt .gz fallback (Android strips .gz from asset names)", () => {
        beforeEach(() => {
            mockFs.stat.mockRejectedValue(new Error("ENOENT"));
            mockFs.mkdir.mockResolvedValue(undefined);
            mockFs.writeFile.mockResolvedValue(undefined);
        });

        it("fetches plain .tar when .gz returns 404 and extracts it", async () => {
            // First fetch (.tar.gz) → 404; second fetch (.tar) → plain tar bytes.
            mockFetch
                .mockResolvedValueOnce(new Response(null, { status: 404 }))
                .mockResolvedValueOnce(new Response(fixtureTar()));

            await makeSvc().ensureExtracted("apk-slug", "/repos/apk-slug.tar.gz");

            expect(mockFetch).toHaveBeenNthCalledWith(1, "/repos/apk-slug.tar.gz");
            expect(mockFetch).toHaveBeenNthCalledWith(2, "/repos/apk-slug.tar");
            const writtenPaths = mockFs.writeFile.mock.calls.map((c) => c[0].path);
            expect(writtenPaths).toContain("repos/apk-slug/README.md");
            expect(writtenPaths.some((p: string) => p.endsWith("/.extracted"))).toBe(true);
        });

        it("still gunzips when .tar.gz returns 200", async () => {
            mockFetch.mockResolvedValueOnce(new Response(fixtureTarGz()));

            await makeSvc().ensureExtracted("gz-ok", "/repos/gz-ok.tar.gz");

            // Only one fetch, and the files are extracted correctly.
            expect(mockFetch).toHaveBeenCalledTimes(1);
            const writtenPaths = mockFs.writeFile.mock.calls.map((c) => c[0].path);
            expect(writtenPaths).toContain("repos/gz-ok/README.md");
        });

        it("throws BundleNotShippedError when both .gz and .tar return 404", async () => {
            mockFetch
                .mockResolvedValueOnce(new Response(null, { status: 404 }))
                .mockResolvedValueOnce(new Response(null, { status: 404 }));

            const err = await makeSvc()
                .ensureExtracted("gone2", "/repos/gone2.tar.gz")
                .catch((e) => e);
            expect(err).toBeInstanceOf(BundleNotShippedError);
            expect(err.message).toContain("gone2");
        });
    });

    it("creates each directory once and writes in parallel batches of 16", async () => {
        const enc = new TextEncoder();
        const names = Array.from({ length: 40 }, (_, i) => `d${i % 3}/sub/f${i}.txt`);
        const tar = new Uint8Array([
            ...makeTarHeader("d0/", 0, "5"),
            ...names.flatMap((n) => [...makeTarFile(n, enc.encode(n))]),
            ...new Uint8Array(1024),
        ]);
        mockFs.stat.mockRejectedValue(new Error("ENOENT"));
        mockFs.mkdir.mockResolvedValue(undefined);
        let inFlight = 0;
        let peak = 0;
        const batches: number[] = [];
        mockFs.writeFile.mockImplementation(async (o: { path: string }) => {
            if (o.path.endsWith("/.extracted")) return;
            if (inFlight === 0) batches.push(0);
            inFlight++;
            batches[batches.length - 1]++;
            peak = Math.max(peak, inFlight);
            await new Promise((r) => setTimeout(r, 1));
            inFlight--;
        });
        mockFetch.mockResolvedValue(new Response(new Uint8Array(gzipSync(tar))));

        await makeSvc().ensureExtracted("many", "/repos/many.tar.gz");

        expect(peak).toBe(16);
        expect(batches).toEqual([16, 16, 8]);
        const dirs = mockFs.mkdir.mock.calls.map((c) => c[0].path);
        expect(new Set(dirs).size).toBe(dirs.length);
        for (const n of names) {
            const parent = `repos/many/${n.slice(0, n.lastIndexOf("/"))}`;
            const mk = mockFs.mkdir.mock.calls.findIndex((c) => c[0].path === parent);
            const wr = mockFs.writeFile.mock.calls.findIndex((c) => c[0].path === `repos/many/${n}`);
            expect(mk, parent).toBeGreaterThanOrEqual(0);
            expect(mockFs.mkdir.mock.invocationCallOrder[mk])
                .toBeLessThan(mockFs.writeFile.mock.invocationCallOrder[wr]);
        }
        expect(mockFs.writeFile.mock.calls.length).toBe(41);
        expect(mockFs.writeFile.mock.calls.at(-1)![0].path).toBe("repos/many/.extracted");
    });
});

