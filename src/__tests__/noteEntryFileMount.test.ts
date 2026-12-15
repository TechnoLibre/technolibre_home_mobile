// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the entries on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("@capacitor/camera", () => ({
    Camera: { getPhoto: vi.fn(), requestPermissions: vi.fn() },
    CameraResultType: { Uri: "uri" },
    CameraSource: { Camera: "CAMERA", Photos: "PHOTOS" },
}));
vi.mock("../plugins/noteFilePlugin", () => ({
    NoteFile: {
        pick: vi.fn(),
        probe: vi.fn(),
        thumbnail: vi.fn(),
        copyIn: vi.fn(),
        cancel: vi.fn(),
        freeSpace: vi.fn(),
        release: vi.fn(),
        open: vi.fn(),
        addListener: vi.fn(async () => ({ remove: vi.fn() })),
    },
    noteFileAvailable: vi.fn(() => true),
    NOTE_FILE_CANCELLED: "CANCELLED",
}));

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Component, EventBus, mount, useState, xml } from "@odoo/owl";
import { Dialog } from "@capacitor/dialog";
import { NoteFile, noteFileAvailable } from "../plugins/noteFilePlugin";
import { Events } from "../constants/events";
import { getCurrentLocale, t } from "../i18n";
import { formatBytes } from "../utils/formatBytes";
import { NoteEntryComponent } from "../components/note_entry/note_entry_component";
import { NoteEntryFileComponent } from "../components/note_entry/file/note_entry_file_component";
import { NoteEntryPhotoComponent } from "../components/note_entry/photo/note_entry_photo_component";
import { NoteEntryVideoComponent } from "../components/note_entry/video/note_entry_video_component";

const URI = "content://com.example.docs/document/42";
const OK = { exists: true, readable: true };
const MISSING = { exists: false, readable: false };

let host: HTMLElement;
let eventBus: EventBus;
let events: Array<{ type: string; detail: any }>;
/** The Owl apps mounted by a case, destroyed after it. */
let apps: Array<{ destroy(): void }>;

function env() {
    return {
        eventBus,
        transcriptionService: {
            isEnabled: async () => false,
            isTranscribing: () => false,
        },
    };
}

async function mountOwned(component: any, config: Record<string, any>): Promise<any> {
    const c: any = await mount(component, host, config as any);
    apps.push({ destroy: () => c.__owl__.app.destroy() });
    return c;
}

async function mountEntry(component: any, props: Record<string, any>) {
    return await mountOwned(component, { props: { id: "e1", editMode: false, ...props }, env: env() });
}

/** A parent whose state drives the entry's params and probe, as NoteContentComponent does. */
class VideoHost extends Component {
    static template = xml`<NoteEntryVideoComponent id="'e1'" params="state.params" editMode="false" fileInfo="state.fileInfo"/>`;
    static components = { NoteEntryVideoComponent };
    setup() {
        this.state = useState({ params: { path: URI, linked: true, source: "gallery" } as any, fileInfo: undefined as any });
    }
    state: any;
}

function newHost(): HTMLElement {
    const el = document.createElement("div");
    document.body.appendChild(el);
    return el;
}

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

async function click(selector: string) {
    const el = host.querySelector(selector) as HTMLElement | null;
    expect(el, selector).not.toBeNull();
    el!.click();
    await flush();
}

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    vi.mocked(noteFileAvailable).mockReturnValue(true);
    vi.mocked(NoteFile.open).mockReset().mockResolvedValue(undefined);
    host = newHost();
    eventBus = new EventBus();
    events = [];
    apps = [];
    for (const type of [Events.RELINK_ENTRY, Events.OPEN_CAMERA]) {
        eventBus.addEventListener(type, (ev: any) => events.push({ type, detail: ev.detail }));
    }
});

afterEach(() => {
    for (const app of apps) app.destroy();
    host.remove();
    vi.unstubAllGlobals();
});

describe("linked file entries", () => {
    it("file entry shows name, size and Open with", async () => {
        await mountEntry(NoteEntryFileComponent, {
            params: { path: URI, linked: true, name: "devis.pdf", mimeType: "application/pdf", size: 2048 },
        });
        expect(host.textContent).toContain("devis.pdf");
        expect(host.textContent).toContain(formatBytes(2048, getCurrentLocale()));
        await click(".note-entry__file__open");
        expect(NoteFile.open).toHaveBeenCalledWith({ path: URI, mimeType: "application/pdf" });
    });

    it("a failed Open with shows a translated alert, the plugin's message only in the log", async () => {
        vi.mocked(NoteFile.open).mockRejectedValue(new Error("no uri"));
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        vi.mocked(Dialog.alert).mockClear();
        await mountEntry(NoteEntryFileComponent, {
            params: { path: URI, linked: true, name: "devis.pdf", mimeType: "application/pdf" },
        });
        await click(".note-entry__file__open");
        expect(Dialog.alert).toHaveBeenCalledWith({ message: t("note_file.open_failed") });
        expect(warn).toHaveBeenCalledWith(expect.any(String), "no uri");
        warn.mockRestore();
    });

    it("hides Open with and Link again off Android", async () => {
        vi.mocked(noteFileAvailable).mockReturnValue(false);
        await mountEntry(NoteEntryFileComponent, {
            params: { path: URI, name: "devis.pdf", mimeType: "application/pdf", size: 2048 },
        });
        expect(host.querySelector(".note-entry__file__open")).toBeNull();
        host.remove();
        host = newHost();
        await mountEntry(NoteEntryPhotoComponent, {
            params: { path: URI, linked: true, name: "IMG_1.jpg", source: "gallery" },
            fileInfo: MISSING,
        });
        expect(host.querySelector(".note-entry__missing")).not.toBeNull();
        expect(host.querySelector(".note-entry__missing__relink")).toBeNull();
    });

    it("a missing linked photo shows File not found and Link again", async () => {
        await mountEntry(NoteEntryPhotoComponent, {
            params: { path: URI, linked: true, name: "IMG_1.jpg", source: "gallery" },
            fileInfo: MISSING,
        });
        const block = host.querySelector(".note-entry__missing")!;
        expect(block.textContent).toContain(t("note_file.missing"));
        expect(block.textContent).toContain("IMG_1.jpg");
        expect(host.querySelector("img.note-entry__photo__thumbnail")).toBeNull();
        await click(".note-entry__missing__relink");
        expect(events).toEqual([{ type: Events.RELINK_ENTRY, detail: { entryId: "e1" } }]);
    });

    it("access removed reads as such", async () => {
        await mountEntry(NoteEntryPhotoComponent, {
            params: { path: URI, linked: true, name: "IMG_1.jpg", source: "gallery" },
            fileInfo: { exists: true, readable: false },
        });
        const block = host.querySelector(".note-entry__missing")!;
        expect(block.textContent).toContain(t("note_file.access_removed"));
        expect(block.textContent).not.toContain(t("note_file.missing"));
    });

    it("no fileInfo renders the photo as today", async () => {
        await mountEntry(NoteEntryPhotoComponent, { params: { path: "file:///storage/x/files/p.jpg" } });
        const img = host.querySelector("img.note-entry__photo__thumbnail") as HTMLImageElement;
        expect(img.getAttribute("src")).toBe("file:///storage/x/files/p.jpg");
        expect(host.querySelector(".note-entry__missing")).toBeNull();
    });

    it("a linked gallery photo's edit button re-picks", async () => {
        await mountEntry(NoteEntryPhotoComponent, {
            params: { path: URI, linked: true, name: "IMG_1.jpg", source: "gallery" },
            fileInfo: OK,
        });
        await click(".note-entry__photo__open-gallery");
        expect(events).toEqual([{ type: Events.RELINK_ENTRY, detail: { entryId: "e1" } }]);
    });

    it("a linked gallery video's edit button re-picks, a camera one opens the camera", async () => {
        await mountEntry(NoteEntryVideoComponent, {
            params: { path: URI, linked: true, name: "VID_20260101120000.mp4", source: "gallery" },
        });
        expect(host.querySelector(".note-entry__video__open-camera")).toBeNull();
        await click(".note-entry__video__pick");
        host.remove();
        host = newHost();
        await mountEntry(NoteEntryVideoComponent, { params: { path: "file:///storage/x/files/v.mp4" } });
        expect(host.querySelector(".note-entry__video__pick")).toBeNull();
        await click(".note-entry__video__open-camera");
        expect(events.map((e) => e.type)).toEqual([Events.RELINK_ENTRY, Events.OPEN_CAMERA]);
        expect(events.every((e) => e.detail.entryId === "e1")).toBe(true);
    });

    it("labels the video's pick and camera buttons in the app's language", async () => {
        vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "app_lang" ? "en" : null), setItem: () => {}, removeItem: () => {} });
        await mountEntry(NoteEntryVideoComponent, { params: { path: URI, linked: true, source: "gallery" } });
        expect(host.querySelector(".note-entry__video__pick span")!.textContent).toBe(t("label.video"));
        host.remove();
        host = newHost();
        await mountEntry(NoteEntryVideoComponent, { params: { path: "file:///storage/x/files/v.mp4" } });
        expect(host.querySelector(".note-entry__video__open-camera span")!.textContent).toBe("Video");
    });

    it("the video play label is translated", async () => {
        const template = readFileSync(
            resolve(dirname(fileURLToPath(import.meta.url)), "../components/note_entry/video/note_entry_video_component.ts"),
            "utf8",
        );
        expect(template).toContain("t('button.play')");
        expect(template).not.toContain(">Lire<");
        vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "app_lang" ? "en" : null), setItem: () => {}, removeItem: () => {} });
        await mountEntry(NoteEntryVideoComponent, { params: { path: URI, linked: true, source: "gallery" } });
        expect(host.querySelector(".note-entry__video__open-video span")!.textContent).toBe("Play");
    });

    it("a failed transcription is told in the app's language", async () => {
        vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "app_lang" ? "en" : null), setItem: () => {}, removeItem: () => {} });
        const alert = vi.spyOn(Dialog, "alert").mockResolvedValue(undefined);
        window.history.pushState({}, "", "/note/n1");
        try {
            const video: any = await mountOwned(NoteEntryVideoComponent, {
                props: { id: "e1", editMode: false, params: { path: URI, linked: true, source: "gallery" } },
                env: {
                    eventBus,
                    transcriptionService: {
                        isEnabled: async () => false,
                        isTranscribing: () => false,
                        subscribeTranscriptionProgress: () => () => {},
                        transcribe: vi.fn(async () => { throw new Error("model failed"); }),
                    },
                },
            });
            await video.transcribeVideo();
        } finally {
            window.history.pushState({}, "", "/");
        }
        expect(alert).toHaveBeenCalledWith({ message: "Transcription failed: model failed" });
    });

    it("the poster URL changes with the thumbnail version", async () => {
        const params = { path: URI, linked: true, source: "gallery", thumbnailPath: "file:///storage/x/files/thumb_e1.jpg" };
        const versioned: any = await mountEntry(NoteEntryVideoComponent, { params: { ...params, thumbnailVersion: 1767268800000 } });
        expect(versioned.getThumbnailSrc()).toMatch(/\?v=1767268800000$/);
        host.remove();
        host = newHost();
        const plain: any = await mountEntry(NoteEntryVideoComponent, { params });
        expect(plain.getThumbnailSrc()).toBeDefined();
        expect(plain.getThumbnailSrc()).not.toContain("?");
    });

    it("an image that fails to decode while readable shows the file fallback", async () => {
        await mountEntry(NoteEntryPhotoComponent, {
            params: { path: URI, linked: true, name: "IMG_1.heic", mimeType: "image/heic", source: "gallery" },
            fileInfo: OK,
        });
        host.querySelector("img.note-entry__photo__thumbnail")!.dispatchEvent(new Event("error"));
        await flush();
        const fallback = host.querySelector(".note-entry__photo__fallback")!;
        expect(fallback.textContent).toContain(t("note_file.cannot_display"));
        expect(host.querySelector(".note-entry__missing")).toBeNull();
        expect(host.querySelector("img.note-entry__photo__thumbnail")).toBeNull();
        await click(".note-entry__photo__fallback .note-entry__open-with");
        expect(NoteFile.open).toHaveBeenCalledWith({ path: URI, mimeType: "image/heic" });
    });

    it("a video that fails to load shows the fallback, or the missing block", async () => {
        const video = await mountOwned(VideoHost, { env: env() });
        await click(".note-entry__video__open-video");
        video.state.fileInfo = OK;
        await flush();
        host.querySelector("video")!.dispatchEvent(new Event("error"));
        await flush();
        expect(host.querySelector(".note-entry__video__overlay")).toBeNull();
        const fallback = host.querySelector(".note-entry__video__fallback")!;
        expect(fallback.textContent).toContain(t("note_file.cannot_play"));
        expect(fallback.querySelector(".note-entry__open-with")).not.toBeNull();

        // The same error on a file the probe finds gone shows the missing block
        video.state.fileInfo = undefined;
        video.state.params = { path: URI + "0", linked: true, source: "gallery" };
        await flush();
        await click(".note-entry__video__open-video");
        video.state.fileInfo = MISSING;
        await flush();
        host.querySelector("video")!.dispatchEvent(new Event("error"));
        await flush();
        expect(host.querySelector(".note-entry__video__fallback")).toBeNull();
        expect(host.querySelector(".note-entry__missing")!.textContent).toContain(t("note_file.missing"));
    });

    it("a linked video over 2^31-1 bytes plays through Open with", async () => {
        await mountEntry(NoteEntryVideoComponent, {
            params: { path: URI, linked: true, mimeType: "video/mp4", source: "gallery" },
            fileInfo: { ...OK, size: 2 ** 31 },
        });
        await click(".note-entry__video__open-video");
        expect(NoteFile.open).toHaveBeenCalledWith({ path: URI, mimeType: "video/mp4" });
        expect(host.querySelector(".note-entry__video__overlay")).toBeNull();
        // A linked video also offers Open with beside Lire
        expect(host.querySelector(".note-entry__video__open-with")).not.toBeNull();
    });

    it("NoteEntryComponent renders NoteEntryFileComponent for type file", async () => {
        await mountEntry(NoteEntryComponent, {
            type: "file",
            params: { path: URI, linked: true, name: "devis.pdf", mimeType: "application/pdf" },
            fileInfo: MISSING,
            deleteEntry: () => {},
        });
        expect(host.querySelector(".note-entry-file-component .note-entry__file")).not.toBeNull();
        // The probe passed to the shell reaches the file entry
        expect(host.querySelector(".note-entry__missing")!.textContent).toContain("devis.pdf");
    });
});

describe("video transcription", () => {
    it("names the entry by its id, the service firing the transcription event", async () => {
        const transcribe = vi.fn(async () => "texte");
        const seen: any[] = [];
        eventBus.addEventListener(Events.SET_ENTRY_TRANSCRIPTION, (ev: any) => seen.push(ev.detail));
        window.history.pushState({}, "", "/note/n1");
        try {
            const video: any = await mountOwned(NoteEntryVideoComponent, {
                props: { id: "e1", editMode: false, params: { path: URI, linked: true, source: "gallery" } },
                env: {
                    eventBus,
                    transcriptionService: {
                        isEnabled: async () => false,
                        isTranscribing: () => false,
                        subscribeTranscriptionProgress: () => () => {},
                        transcribe,
                    },
                },
            });
            await video.transcribeVideo();
        } finally {
            window.history.pushState({}, "", "/");
        }
        expect(transcribe).toHaveBeenCalledWith(URI, "fr", "n1", "e1", URI);
        // The service, given the entry id, fires SET_ENTRY_TRANSCRIPTION; the entry does not repeat it
        expect(seen).toEqual([]);
    });
});
