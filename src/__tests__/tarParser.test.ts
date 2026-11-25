import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { parseTarBuffer, parseTarStream, TarEntry } from "../utils/tarParser";

/**
 * Helper: build a minimal ustar header block for a single file entry.
 * 512 bytes total. Octal-ASCII fields, NUL-terminated.
 */
function makeTarHeader(
    name: string,
    size: number,
    type: "0" | "5" = "0",
    opts: { prefix?: string; mode?: string } = {},
): Uint8Array {
    const block = new Uint8Array(512);
    const enc = new TextEncoder();
    block.set(enc.encode(name.slice(0, 100)), 0);
    // mode, octal (0644 by default)
    block.set(enc.encode(`${opts.mode ?? "000644"} \0`), 100);
    // uid/gid
    block.set(enc.encode("000000 \0"), 108);
    block.set(enc.encode("000000 \0"), 116);
    // size: octal, 11 chars + NUL
    block.set(enc.encode(size.toString(8).padStart(11, "0") + "\0"), 124);
    // mtime
    block.set(enc.encode("00000000000\0"), 136);
    // checksum placeholder (8 spaces during calculation)
    block.set(enc.encode("        "), 148);
    // type flag
    block[156] = enc.encode(type)[0];
    // ustar magic
    block.set(enc.encode("ustar\0"), 257);
    block.set(enc.encode("00"), 263);
    // ustar prefix field: the directory part of a path longer than 100 bytes
    if (opts.prefix) block.set(enc.encode(opts.prefix), 345);
    // checksum: sum of bytes
    let cksum = 0;
    for (let i = 0; i < 512; i++) cksum += block[i];
    block.set(enc.encode(cksum.toString(8).padStart(6, "0") + "\0 "), 148);
    return block;
}

function makeTarFile(
    name: string,
    content: Uint8Array,
    opts: { prefix?: string; mode?: string } = {},
): Uint8Array {
    const header = makeTarHeader(name, content.length, "0", opts);
    const padded = new Uint8Array(Math.ceil(content.length / 512) * 512);
    padded.set(content, 0);
    const out = new Uint8Array(header.length + padded.length);
    out.set(header, 0);
    out.set(padded, header.length);
    return out;
}

function endOfArchive(): Uint8Array {
    return new Uint8Array(1024); // two zero blocks
}

function concat(parts: Uint8Array[]): Uint8Array {
    const total = parts.reduce((n, p) => n + p.length, 0);
    const out = new Uint8Array(total);
    let off = 0;
    for (const p of parts) { out.set(p, off); off += p.length; }
    return out;
}

describe("tarParser", () => {
    it("parses a single file entry", async () => {
        const content = new TextEncoder().encode("hello tar");
        const tar = concat([makeTarFile("hello.txt", content), endOfArchive()]);
        const entries: TarEntry[] = [];
        for await (const e of parseTarBuffer(tar)) entries.push(e);
        expect(entries).toHaveLength(1);
        expect(entries[0].name).toBe("hello.txt");
        expect(entries[0].size).toBe(content.length);
        expect(entries[0].isFile).toBe(true);
        expect(new TextDecoder().decode(entries[0].content!)).toBe("hello tar");
    });

    it("parses multiple files with padding", async () => {
        const a = new TextEncoder().encode("a".repeat(513));  // forces padding
        const b = new TextEncoder().encode("bb");
        const tar = concat([makeTarFile("a.bin", a), makeTarFile("b.bin", b), endOfArchive()]);
        const entries: TarEntry[] = [];
        for await (const e of parseTarBuffer(tar)) entries.push(e);
        expect(entries.map((e) => e.name)).toEqual(["a.bin", "b.bin"]);
        expect(entries[0].content!.length).toBe(513);
        expect(entries[1].content!.length).toBe(2);
    });

    it("parses a directory entry without content", async () => {
        const dirHeader = makeTarHeader("subdir/", 0, "5");
        const tar = concat([dirHeader, endOfArchive()]);
        const entries: TarEntry[] = [];
        for await (const e of parseTarBuffer(tar)) entries.push(e);
        expect(entries[0].isDirectory).toBe(true);
        expect(entries[0].isFile).toBe(false);
    });

    it("ignores end-of-archive padding", async () => {
        const tar = concat([makeTarFile("only.txt", new Uint8Array([1, 2, 3])), endOfArchive()]);
        const entries: TarEntry[] = [];
        for await (const e of parseTarBuffer(tar)) entries.push(e);
        expect(entries).toHaveLength(1);
    });

    it("rejects truncated input", async () => {
        const tar = makeTarHeader("truncated.txt", 100, "0").slice(0, 256); // half a header
        await expect(async () => {
            const entries: TarEntry[] = [];
            for await (const e of parseTarBuffer(tar)) entries.push(e);
        }).rejects.toThrow();
    });

    it("joins the ustar prefix field and the name with a slash", async () => {
        const tar = concat([
            makeTarFile("leaf.txt", new TextEncoder().encode("x"), { prefix: "some/long/dir" }),
            endOfArchive(),
        ]);
        const entries = await collect(parseTarBuffer(tar));
        expect(entries[0].name).toBe("some/long/dir/leaf.txt");
    });

    it("reads the octal mode field", async () => {
        const tar = concat([
            makeTarFile("run.sh", new TextEncoder().encode("#!"), { mode: "000755" }),
            endOfArchive(),
        ]);
        const entries = await collect(parseTarBuffer(tar));
        expect(entries[0].mode).toBe(0o755);
    });

    it("yields a zero-byte file with no data block", async () => {
        const tar = concat([
            makeTarFile("empty.txt", new Uint8Array(0)),
            makeTarFile("after.txt", new TextEncoder().encode("ok")),
            endOfArchive(),
        ]);
        const entries = await collect(parseTarStream(streamOf(tar, 100)));
        expect(entries.map((e) => [e.name, e.size, e.isFile])).toEqual([
            ["empty.txt", 0, true],
            ["after.txt", 2, true],
        ]);
        expect(entries[0].content).toBeUndefined();
        expect(new TextDecoder().decode(entries[1].content!)).toBe("ok");
    });

    it("streams an entry over 512 bytes split across chunk boundaries", async () => {
        const big = new TextEncoder().encode("z".repeat(1500));
        const tar = concat([makeTarFile("big.bin", big), makeTarFile("next", new Uint8Array([7])), endOfArchive()]);
        const entries = await collect(parseTarStream(streamOf(tar, 333)));
        expect(entries.map((e) => e.name)).toEqual(["big.bin", "next"]);
        expect(entries[0].content).toEqual(big);
        expect(entries[1].content).toEqual(new Uint8Array([7]));
    });

    it("parseTarStream rejects a stream that ends inside a header", async () => {
        const tar = makeTarHeader("half.txt", 3).slice(0, 256);
        await expect(collect(parseTarStream(streamOf(tar, 64))))
            .rejects.toThrow(/middle of a header/);
    });

    it("parseTarStream rejects a stream that ends inside a file's content", async () => {
        const whole = makeTarFile("cut.txt", new TextEncoder().encode("y".repeat(900)));
        const tar = whole.slice(0, 512 + 400); // header + 400 of the 900 bytes
        await expect(collect(parseTarStream(streamOf(tar, 128))))
            .rejects.toThrow(/truncated mid-content for cut\.txt/);
    });

    it("parseTarStream rejects a stream with no end-of-archive marker", async () => {
        const tar = makeTarFile("open.txt", new TextEncoder().encode("abc"));
        await expect(collect(parseTarStream(streamOf(tar, 512)))).rejects.toThrow(/tar:/);
    });
});

/**
 * fixtures/roundtrip.tar is the output of GNU tar itself, so the parser is
 * checked against the real format rather than against the helpers above:
 *
 *   tar --format=ustar --owner=0 --group=0 --numeric-owner --mtime=@0 \
 *       --sort=name -cf roundtrip.tar big.txt deep empty.txt exec.sh nested
 *
 * big.txt is `line 0001\n` .. `line 0130\n` (1300 bytes), the deep/ path is
 * 130 bytes long so tar stores it through the prefix field, empty.txt is
 * empty and exec.sh is mode 0755.
 */
describe("tarParser round-trip on a tar -cf archive", () => {
    const fixture = new Uint8Array(
        readFileSync(new URL("./fixtures/roundtrip.tar", import.meta.url)),
    );
    const longPath = `deep/${"a".repeat(60)}/${"b".repeat(60)}.txt`;
    const bigText = Array.from({ length: 130 }, (_, i) =>
        `line ${String(i + 1).padStart(4, "0")}\n`).join("");
    const expectedFiles: Record<string, { text: string; mode: number }> = {
        "big.txt": { text: bigText, mode: 0o644 },
        [longPath]: { text: "long path\n", mode: 0o644 },
        "empty.txt": { text: "", mode: 0o644 },
        "exec.sh": { text: "#!/bin/sh\necho ok\n", mode: 0o755 },
        "nested/dir/hello.py": { text: 'print("hello")\n', mode: 0o644 },
    };

    for (const [label, read] of [
        ["parseTarBuffer", () => parseTarBuffer(fixture)],
        ["parseTarStream", () => parseTarStream(streamOf(fixture, 700))],
    ] as const) {
        it(`${label} returns every file with its bytes and mode`, async () => {
            const entries = await collect(read());
            const files = entries.filter((e) => e.isFile);
            expect(files.map((e) => e.name).sort()).toEqual(Object.keys(expectedFiles).sort());
            for (const f of files) {
                const want = expectedFiles[f.name];
                expect(f.size).toBe(new TextEncoder().encode(want.text).length);
                expect(new TextDecoder().decode(f.content ?? new Uint8Array(0))).toBe(want.text);
                expect(f.mode).toBe(want.mode);
            }
            const dirs = entries.filter((e) => e.isDirectory).map((e) => e.name);
            expect(dirs).toEqual(["deep/", `deep/${"a".repeat(60)}/`, "nested/", "nested/dir/"]);
        });
    }
});

async function collect(it: AsyncGenerator<TarEntry>): Promise<TarEntry[]> {
    const out: TarEntry[] = [];
    for await (const e of it) out.push(e);
    return out;
}

/** A ReadableStream that hands `bytes` out in `chunk`-sized pieces. */
function streamOf(bytes: Uint8Array, chunk: number): ReadableStream<Uint8Array> {
    let off = 0;
    return new ReadableStream<Uint8Array>({
        pull(ctrl) {
            if (off >= bytes.length) { ctrl.close(); return; }
            ctrl.enqueue(bytes.slice(off, off + chunk));
            off += chunk;
        },
    });
}
