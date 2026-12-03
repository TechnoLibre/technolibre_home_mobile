import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

vi.mock("../services/repoFsFactory", () => ({ getRepoFs: vi.fn() }));

import { OptionsCodeComponent } from "../components/options/code/options_code_component";
import { singleLine } from "../components/options/code/lineEdit";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(resolve(SRC, p), "utf-8");

/**
 * A Code component with "a.txt" open in a promoted repo and line 1 in the
 * editor. The Owl mock leaves lifecycle hooks inert, so setup() runs by hand.
 */
async function editing(value: string) {
    const store: Record<string, string> = { app_lang: "en" };
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => { store[k] = v; },
    });
    vi.stubGlobal("window", { location: { search: "" } });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    const files: Record<string, string> = { "a.txt": "one\ntwo\n" };
    const c = new (OptionsCodeComponent as any)();
    c.env = { serverService: { getServers: async () => [] }, repoEditService: {} };
    await c.setup();
    c._repoFs = {
        listDir: vi.fn(async () => []),
        readFile: vi.fn(async (p: string) => files[p]),
        writeFile: vi.fn(async (p: string, v: string) => { files[p] = v; }),
        status: vi.fn(),
    };
    Object.assign(c.state, {
        phase: "browser", mode: "ssh-url", tab: "files", isEditable: true,
        currentFilePath: "a.txt", currentFileName: "a.txt",
        fileLines: ["one", "two"], editingLineIndex: 0, editLineValue: value,
    });
    return { c, files };
}

function key(k: string, shiftKey = false) {
    return { key: k, shiftKey, preventDefault: vi.fn() } as unknown as KeyboardEvent & {
        preventDefault: ReturnType<typeof vi.fn>;
    };
}

afterEach(() => vi.unstubAllGlobals());

describe("singleLine", () => {
    it("drops line breaks the way a single-line input does", () => {
        expect(singleLine("a\nb\r\nc\r")).toBe("abc");
        expect(singleLine("plain")).toBe("plain");
    });
});

describe("Code line editor", () => {
    it("saves on Enter, with or without Shift, without inserting a newline", async () => {
        for (const shift of [false, true]) {
            const { c, files } = await editing("ONE");
            const e = key("Enter", shift);
            c.onEditKeyDown(e, 0);
            await vi.waitFor(() => expect(c.state.editingLineIndex).toBe(-1));
            expect(e.preventDefault).toHaveBeenCalled();
            expect(files["a.txt"]).toBe("ONE\ntwo\n");
        }
    });

    it("cancels on Escape and writes nothing", async () => {
        const { c, files } = await editing("ONE");
        c.onEditKeyDown(key("Escape"), 0);
        expect(c.state.editingLineIndex).toBe(-1);
        expect(c._repoFs.writeFile).not.toHaveBeenCalled();
        expect(files["a.txt"]).toBe("one\ntwo\n");
    });

    it("saves a pasted multi-line value as the one line it edits", async () => {
        const { c, files } = await editing("O\nN\r\nE");
        await c.onSaveLine(0);
        expect(files["a.txt"]).toBe("ONE\ntwo\n");
        expect(c.state.fileLines).toEqual(["ONE", "two"]);
    });

    it("edits in a wrapping textarea that keeps the input's id and handlers", () => {
        const component = read("components/options/code/options_code_component.ts");
        const start = component.indexOf('class="code-line__input"');
        const field = component.slice(component.lastIndexOf("<", start), component.indexOf("/>", start));
        expect(field.startsWith("<textarea")).toBe(true);
        expect(field).toMatch(/t-att-id="'code-line-input-' \+ line_index"/);
        expect(field).toMatch(/t-model="state\.editLineValue"/);
        expect(field).toMatch(/t-on-keydown="\(e\) => this\.onEditKeyDown\(e, line_index\)"/);
        expect(field).toMatch(/t-on-input="\(e\) => this\.fitLineEditor\(e\.target\)"/);

        const scss = read("components/options/code/options_code_component.scss");
        const rule = scss.match(/\.code-line \{[\s\S]*?&__input \{([^}]*)\}/)?.[1] ?? "";
        expect(rule).toMatch(/white-space: pre-wrap;/);
        expect(rule).toMatch(/resize: none;/);
    });
});
