// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the dialog on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("../plugins/noteFilePlugin", () => ({
    NoteFile: {
        pick: vi.fn(),
        probe: vi.fn(),
        thumbnail: vi.fn(),
        copyIn: vi.fn(),
        cancel: vi.fn(),
        freeSpace: vi.fn(),
        release: vi.fn(),
        persisted: vi.fn(async () => ({ uris: [] })),
        open: vi.fn(),
        addListener: vi.fn(async () => ({ remove: vi.fn() })),
    },
    noteFileAvailable: vi.fn(() => true),
    NOTE_FILE_CANCELLED: "CANCELLED",
}));

import { mount } from "@odoo/owl";
import { NoteFile, noteFileAvailable } from "../plugins/noteFilePlugin";
import { getCurrentLocale, t } from "../i18n";
import { formatBytes } from "../utils/formatBytes";
import { COPY_MARGIN_BYTES } from "../services/note/noteFileCopy";
import { NoteFileCopyComponent } from "../components/note/file_copy/note_file_copy_component";

const NAME = "VID_20260101120000.mp4";
const COPY = "file:///storage/x/files/notes/n1/e1-VID_20260101120000.mp4";

let host: HTMLElement;
let apps: Array<{ destroy(): void }>;
/** The copyProgress listener the dialog registered, and its handle's remove. */
let progress: ((ev: { id: string; done: number; total: number }) => void) | null;
let removeListener: ReturnType<typeof vi.fn>;

/** Owl renders on the next animation frame; the free space is a promise. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const fmt = (n: number) => formatBytes(n, getCurrentLocale());
const text = () => host.textContent ?? "";

async function mountDialog(props: { size: number | null; run?: (id: string) => Promise<any> }) {
    const onDone = vi.fn();
    const onClose = vi.fn();
    const run = vi.fn(props.run ?? (async () => ({ path: COPY })));
    const c: any = await mount(NoteFileCopyComponent as any, host, {
        props: { name: NAME, size: props.size, run, onDone, onClose },
        env: {},
    } as any);
    apps.push({ destroy: () => c.__owl__.app.destroy() });
    await flush();
    return { onDone, onClose, run };
}

function click(selector: string) {
    const el = host.querySelector<HTMLElement>(selector);
    if (!el) throw new Error(`no ${selector}`);
    el.click();
}

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    vi.mocked(noteFileAvailable).mockReturnValue(true);
    vi.mocked(NoteFile.freeSpace).mockReset().mockResolvedValue({ bytes: 8e9 });
    vi.mocked(NoteFile.cancel).mockReset().mockResolvedValue(undefined);
    progress = null;
    removeListener = vi.fn();
    vi.mocked(NoteFile.addListener).mockReset().mockImplementation((async (_event: string, fn: any) => {
        progress = fn;
        return { remove: removeListener };
    }) as any);
    host = document.createElement("div");
    document.body.appendChild(host);
    apps = [];
});

afterEach(() => {
    for (const app of apps) app.destroy();
    host.remove();
    vi.unstubAllGlobals();
});

describe("copy into the app dialog", () => {
    it("refuses a copy without room, with no Copy button", async () => {
        const size = 1_632_000_000;
        vi.mocked(NoteFile.freeSpace).mockResolvedValue({ bytes: size + COPY_MARGIN_BYTES - 1 });
        const { onClose } = await mountDialog({ size });
        expect(text()).toContain(t("note_file.copy_refused", { size: fmt(size), free: fmt(size + COPY_MARGIN_BYTES - 1) }));
        expect(host.querySelector(".note-file-copy__confirm")).toBeNull();
        click(".note-file-copy__cancel");
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("the confirmation names the file, its size and free space before → after", async () => {
        const size = 1_632_000_000;
        await mountDialog({ size });
        expect(text()).toContain(t("note_file.copy_title"));
        expect(text()).toContain(NAME);
        expect(text()).toContain(fmt(size));
        expect(text()).toContain(fmt(8e9));
        expect(text()).toContain(fmt(8e9 - size));
        expect(host.querySelector(".note-file-copy__confirm")).not.toBeNull();
    });

    it("an unknown size reads as such and stays copyable", async () => {
        await mountDialog({ size: null });
        expect(text()).toContain(t("note_file.copy_body_unknown", { name: NAME, free: fmt(8e9) }));
        expect(host.querySelector(".note-file-copy__confirm")).not.toBeNull();
    });

    it("shows progress, and a cancel calls onClose only", async () => {
        let reject!: (e: unknown) => void;
        const { onDone, onClose, run } = await mountDialog({
            size: 100,
            run: () => new Promise((_r, rej) => { reject = rej; }),
        });
        click(".note-file-copy__confirm");
        await flush();
        expect(run).toHaveBeenCalledTimes(1);
        const id = run.mock.calls[0][0];
        expect(typeof id).toBe("string");
        expect(id).not.toBe("");
        expect(NoteFile.addListener).toHaveBeenCalledWith("copyProgress", expect.any(Function));
        // Another copy's progress is not this one's
        progress!({ id: "other", done: 90, total: 100 });
        progress!({ id, done: 50, total: 100 });
        await flush();
        expect(text()).toContain(t("note_file.copy_progress", { percent: 50 }));
        expect(text()).not.toContain(t("note_file.copy_progress", { percent: 90 }));
        progress!({ id, done: 4096, total: -1 });
        await flush();
        expect(text()).toContain(t("note_file.copy_progress_bytes", { done: fmt(4096) }));
        click(".note-file-copy__cancel");
        expect(NoteFile.cancel).toHaveBeenCalledWith({ id });
        expect(onClose).not.toHaveBeenCalled();
        reject({ code: "CANCELLED" });
        await flush();
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(onDone).not.toHaveBeenCalled();
        expect(removeListener).toHaveBeenCalled();
    });

    it("a failure shows the error", async () => {
        const { onDone, onClose } = await mountDialog({ size: 100, run: async () => { throw new Error("disk"); } });
        click(".note-file-copy__confirm");
        await flush();
        expect(text()).toContain(t("note_file.copy_failed", { error: "disk" }));
        expect(onDone).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
        click(".note-file-copy__cancel");
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("a success reports the new params", async () => {
        const params = { path: COPY, linked: false, copiedAt: "2026-01-01T12:00:00.000Z" };
        const { onDone, onClose } = await mountDialog({ size: 100, run: async () => params });
        click(".note-file-copy__confirm");
        await flush();
        expect(onDone).toHaveBeenCalledWith(params);
        expect(onClose).not.toHaveBeenCalled();
    });

    it("a confirm tapped twice starts one copy", async () => {
        const { run } = await mountDialog({ size: 100, run: () => new Promise(() => {}) });
        click(".note-file-copy__confirm");
        host.querySelector<HTMLElement>(".note-file-copy__confirm")?.click();
        await flush();
        expect(run).toHaveBeenCalledTimes(1);
    });

    it("free space that cannot be read shows the error, no Copy button", async () => {
        vi.mocked(NoteFile.freeSpace).mockRejectedValue(new Error("statfs"));
        await mountDialog({ size: 100 });
        expect(text()).toContain(t("note_file.copy_failed", { error: "statfs" }));
        expect(host.querySelector(".note-file-copy__confirm")).toBeNull();
    });

    it("off Android it reads no free space and offers no copy", async () => {
        vi.mocked(noteFileAvailable).mockReturnValue(false);
        const { onClose } = await mountDialog({ size: 100 });
        expect(NoteFile.freeSpace).not.toHaveBeenCalled();
        expect(host.querySelector(".note-file-copy__confirm")).toBeNull();
        click(".note-file-copy__cancel");
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});
