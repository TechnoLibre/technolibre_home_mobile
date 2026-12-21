// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the panel and the top bar on the real Owl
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
import { formatDateTime } from "../services/note/noteFileEntry";
import { NoteInfoComponent } from "../components/note/note_info/note_info_component";
import { NoteTopControlsComponent } from "../components/note/top_controls/note_top_controls_component";

const URI = "content://com.example.docs/document/42";

let host: HTMLElement;
let apps: Array<{ destroy(): void }>;
let db: {
    getNoteDates: ReturnType<typeof vi.fn>;
    getNoteLinks: ReturnType<typeof vi.fn>;
    getNoteSyncInfo: ReturnType<typeof vi.fn>;
};

/** Owl renders on the next animation frame; the reads resolve before it. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

function note(entries: any[], extra: Record<string, any> = {}) {
    return { id: "n1", title: "n", done: false, archived: false, pinned: false, tags: [], entries, ...extra };
}

async function mountPanel(n: any) {
    const onClose = vi.fn();
    const c: any = await mount(NoteInfoComponent as any, host, {
        props: { note: n, onClose },
        env: { databaseService: db },
    } as any);
    apps.push({ destroy: () => c.__owl__.app.destroy() });
    await flush();
    await flush();
    return { onClose };
}

async function mountBar(editMode: boolean) {
    const onInfoClick = vi.fn();
    const noop = () => {};
    const props = {
        note: note([]), editMode, onInfoClick,
        toggleEditMode: noop, onTagsClick: noop, onShareClick: noop, onArchiveClick: noop, onPinClick: noop,
        toggleDone: noop, toggleOptionMode: noop, optionMode: false, syncStatus: "local", syncLabel: "",
        isSyncing: false, newNote: false, onSyncClick: noop, onSyncLongPress: noop, onOpenInAppClick: noop,
        openRecordLabel: "", onPriorityClick: noop,
    };
    const c: any = await mount(NoteTopControlsComponent as any, host, { props, env: {} } as any);
    apps.push({ destroy: () => c.__owl__.app.destroy() });
    await flush();
    return { onInfoClick };
}

const text = () => host.textContent ?? "";

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    vi.mocked(noteFileAvailable).mockReturnValue(true);
    vi.mocked(NoteFile.probe).mockReset().mockResolvedValue({ exists: true, readable: true } as any);
    db = {
        getNoteDates: vi.fn(async () => ({ createdAt: null, modifiedAt: null })),
        getNoteLinks: vi.fn(async () => []),
        getNoteSyncInfo: vi.fn(async () => ({ lastSyncedAt: null })),
    };
    host = document.createElement("div");
    document.body.appendChild(host);
    apps = [];
});

afterEach(() => {
    for (const app of apps) app.destroy();
    host.remove();
    vi.unstubAllGlobals();
});

describe("note information panel", () => {
    it("shows unknown dates for an old note", async () => {
        await mountPanel(note([]));
        expect(db.getNoteDates).toHaveBeenCalledWith("n1");
        expect(text()).toContain(t("note_info.created"));
        expect(text()).toContain(t("note_info.unknown"));
        expect(text()).toContain(t("note_info.modified") + " " + t("note_info.unknown"));
        expect(text()).toContain(t("note_info.odoo_never"));
    });

    it("shows the dates, the entries, the files and the Odoo state", async () => {
        db.getNoteDates.mockResolvedValue({ createdAt: "2026-01-01T10:00:00.000Z", modifiedAt: "2026-01-02T11:30:00.000Z" });
        db.getNoteSyncInfo.mockResolvedValue({ lastSyncedAt: "2026-01-03T09:00:00.000Z" });
        db.getNoteLinks.mockResolvedValue([
            { id: "l1", noteId: "n1", configId: "a", model: "project.task", resId: 1, kind: "create", remoteState: "ok",
              createdAt: "", lastSyncedAt: null, params: { attachmentsSkipped: { v: 1_550_000_000 } } },
        ]);
        vi.mocked(NoteFile.probe).mockImplementation(async ({ path }: any) =>
            (path === URI
                ? { exists: true, readable: true, size: 1_550_000_000, persisted: false }
                : { exists: false, readable: false }) as any);
        await mountPanel(note([
            { id: "v", type: "video", params: { path: URI, linked: true } },
            { id: "p", type: "photo", params: { path: "content://com.example.docs/document/77", linked: true } },
            { id: "t", type: "text", params: { text: "x", readonly: false } },
        ], { tags: ["a", "b"], priority: 2, pinned: true }));
        expect(NoteFile.probe).toHaveBeenCalledWith({ path: URI, light: true });
        expect(text()).toContain(formatDateTime("2026-01-01T10:00:00.000Z"));
        expect(text()).toContain(t("note_info.modified") + " " + formatDateTime("2026-01-02T11:30:00.000Z"));
        expect(text()).toContain(t("label.video"));
        expect(text()).toContain(t("label.photo"));
        expect(text()).toContain(t("label.text"));
        const size = formatBytes(1_550_000_000, getCurrentLocale());
        const zero = formatBytes(0, getCurrentLocale());
        expect(text()).toContain(t("note_info.files_detail", { count: 2, total: size, linked: size, app: zero }));
        expect(text()).toContain(t("note_info.missing", { count: 1 }));
        expect(text()).toContain(t("note_info.not_persisted", { count: 1 }));
        expect(text()).toContain(t("note_info.odoo_synced", { date: formatDateTime("2026-01-03T09:00:00.000Z"), servers: 1 }));
        expect(text()).toContain(t("note_info.odoo_skipped", { count: 1 }));
        expect(text()).toContain(t("note_info.tags"));
        expect(text()).toContain(t("note_info.priority"));
        expect(text()).toContain(t("note_info.pinned"));
    });

    it("reads no probe where the native plugin is absent", async () => {
        vi.mocked(noteFileAvailable).mockReturnValue(false);
        await mountPanel(note([{ id: "v", type: "video", params: { path: URI, linked: true, size: 10 } }]));
        expect(NoteFile.probe).not.toHaveBeenCalled();
        expect(text()).toContain(t("note_info.files"));
    });

    it("still opens when the reads fail", async () => {
        db.getNoteDates.mockRejectedValue(new Error("no column"));
        db.getNoteLinks.mockRejectedValue(new Error("no table"));
        db.getNoteSyncInfo.mockRejectedValue(new Error("no column"));
        await mountPanel(note([]));
        expect(text()).toContain(t("note_info.unknown"));
        expect(text()).toContain(t("note_info.odoo_never"));
    });

    it("Close and Escape call onClose", async () => {
        const { onClose } = await mountPanel(note([]));
        host.querySelector<HTMLElement>(".note-info__close")!.click();
        expect(onClose).toHaveBeenCalledTimes(1);
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        expect(onClose).toHaveBeenCalledTimes(2);
    });
});

describe("note top bar « i »", () => {
    it("the top bar shows i only in edit mode", async () => {
        const { onInfoClick } = await mountBar(true);
        const button = host.querySelector<HTMLElement>("#note__control__info");
        expect(button).not.toBeNull();
        expect(button!.getAttribute("aria-label")).toBe(t("aria.note_info"));
        button!.click();
        expect(onInfoClick).toHaveBeenCalledTimes(1);
    });

    it("hides i out of edit mode", async () => {
        await mountBar(false);
        expect(host.querySelector("#note__control__info")).toBeNull();
    });
});
