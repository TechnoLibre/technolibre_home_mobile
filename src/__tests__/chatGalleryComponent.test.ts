// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the gallery on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("@capacitor/app", () => ({ App: { addListener: vi.fn() } }));
vi.mock("@capacitor/camera", () => ({ Camera: {} }));
vi.mock("@capacitor/filesystem", () => ({ Filesystem: {}, Directory: { Data: "DATA", External: "EXTERNAL" } }));
vi.mock("capacitor-voice-recorder", () => ({ VoiceRecorder: {} }));

import { mount } from "@odoo/owl";
import { ThreadAttachments } from "../components/chat/chat_attachments_component";
import { ChatGalleryComponent, type ThreadGallery } from "../components/chat/chat_gallery_component";
import type { ChatAttachment, ChatMessage } from "../models/chat";
import type { GalleryPage } from "../services/chat/chatGallery";

function stubStorage(lang = "fr") {
    const store: Record<string, string> = { app_lang: lang };
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => { store[k] = v; },
        removeItem: (k: string) => { delete store[k]; },
    });
}

/** Lets the awaited reads settle and Owl render (it renders on the next animation frame). */
const flush = async () => {
    for (let round = 0; round < 3; round++) {
        for (let i = 0; i < 40; i++) await Promise.resolve();
        await new Promise((r) => setTimeout(r, 20));
    }
};

const SRC: any = { configId: "a", label: "Srv", app: {}, creds: {} };

const row = (id: number, p: Partial<ChatAttachment> = {}): ChatAttachment => ({
    configId: "a", channelId: 5, messageId: 10, attachmentId: id, localUuid: null, postClientUuid: null, seq: 0,
    name: "f" + id + ".jpg", mimetype: "image/jpeg", size: 2048, checksum: "c" + id, voice: false,
    thumbPath: null, thumbBytes: 0, originalPath: null, originalBytes: 0, state: "posted", error: null,
    lastOpenedAt: null, createdAt: "2026-10-26T10:00:00Z", ...p,
});

const msg = (id: number, date: string): ChatMessage => ({
    configId: "a", channelId: 5, messageId: id, clientUuid: null, authorPartnerId: 7, body: "", date,
    messageType: "comment", status: "sent",
} as ChatMessage);

const empty: GalleryPage = { links: [], more: false, oldestId: null, offline: false };

describe("ChatGalleryComponent", () => {
    let back: ReturnType<typeof vi.spyOn>;

    async function mounted(opts: {
        rows: ChatAttachment[];
        messages?: ChatMessage[];
        page?: (before: number | null) => Promise<GalleryPage> | null;
    }) {
        stubStorage();
        back = vi.spyOn(window.history, "back").mockImplementation(() => {});
        const host = document.createElement("div");
        document.body.appendChild(host);
        const db = { rows: opts.rows, messages: opts.messages ?? [msg(10, "2026-10-26 10:00:00")] };
        const cache = {
            preview: vi.fn(async (_s: any, a: ChatAttachment): Promise<string | null> => "chat/d/thumbs/" + a.attachmentId),
            retryPreview: vi.fn(async () => null),
            previewFailed: vi.fn(() => false),
            open: vi.fn(async (_s: any, a: ChatAttachment, _o?: any): Promise<any> => ({ kind: "ready", path: "chat/d/files/" + a.attachmentId + "/" + a.name })),
            downloadProgress: vi.fn(() => null),
            cancel: vi.fn(async () => {}),
            waitingWifi: vi.fn(() => false),
        };
        const openWith = vi.fn(async (_uri: string, _mimetype: string) => {});
        const gallery: ThreadGallery = {
            cached: vi.fn(async () => ({ rows: db.rows, messages: db.messages })),
            page: vi.fn(opts.page ?? (async () => empty)),
            attachments: (hooks) => {
                const ta = new ThreadAttachments({
                    cache: () => cache as any,
                    files: () => ({
                        webUrl: async (rel: string) => "http://localhost/_capacitor_file_/data/" + rel,
                        uri: async (rel: string) => "file:///data/" + rel,
                    }),
                    uploadProgress: () => null,
                    openWith,
                    ...hooks,
                });
                ta.source = SRC;
                return ta;
            },
        };
        const props = {
            gallery,
            author: (id: number | null) => (id === 7 ? "Alice Roy" : id === 8 ? "Bob Démo" : "Quelqu'un"),
            onJump: vi.fn(),
            onClose: vi.fn(),
        };
        const component = await mount(ChatGalleryComponent as any, host, { props, env: {} } as any);
        await flush();
        const app = { destroy: () => (component as any).__owl__.app.destroy() };
        return { host, props, gallery, cache, openWith, db, app, component: component as any };
    }

    const tiles = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>(".chat-gallery__tile")];
    const names = (host: HTMLElement) => [...host.querySelectorAll(".chat-gallery__name")].map((n) => n.textContent);
    const filters = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>(".chat-gallery__filter")];

    afterEach(() => {
        back.mockRestore();
        document.body.innerHTML = "";
        window.history.replaceState({}, "");
        vi.unstubAllGlobals();
    });

    it("lists the phone's files by group, under filters that count them; a filter keeps one group", async () => {
        const { host, app } = await mounted({
            rows: [
                row(1), row(2, { name: "clip.mp4", mimetype: "video/mp4" }), row(3, { name: "note.mp3", mimetype: "audio/mpeg", voice: true }),
                row(4, { name: "plan.pdf", mimetype: "application/pdf" }), row(5, { name: "photo.png", mimetype: "image/png", seq: 1 }),
            ],
        });
        const panel = host.querySelector(".chat-gallery")!;
        expect(panel.getAttribute("role")).toBe("dialog");
        expect(panel.getAttribute("aria-label")).toBe("Pièces jointes");
        expect(filters(host).map((f) => [f.textContent, f.getAttribute("aria-pressed")])).toEqual([
            ["Tout (5)", "true"], ["Photos (2)", "false"], ["Vidéos (1)", "false"], ["Audio (1)", "false"], ["Documents (1)", "false"],
        ]);
        expect([...host.querySelectorAll(".chat-gallery__heading")].map((h) => h.textContent)).toEqual(["Photos", "Vidéos", "Audio", "Documents"]);
        expect(names(host)).toEqual(["f1.jpg", "photo.png", "clip.mp4", "note.mp3", "plan.pdf"]);
        // The photos show their preview once on screen (no IntersectionObserver here: at once)
        const imgs = [...host.querySelectorAll<HTMLImageElement>(".chat-gallery__img")].map((i) => i.getAttribute("src"));
        expect(imgs).toEqual(["http://localhost/_capacitor_file_/data/chat/d/thumbs/1", "http://localhost/_capacitor_file_/data/chat/d/thumbs/5"]);
        // A tile's label: name, group, size, sender and date
        expect(tiles(host)[3].getAttribute("aria-label")).toMatch(/^le message vocal, Audio, 2\s?Ko, Alice Roy, \S/);
        filters(host)[4].click();
        await flush();
        expect(names(host)).toEqual(["plan.pdf"]);
        expect(host.querySelector(".chat-gallery__heading")).toBeNull();
        expect(filters(host)[4].getAttribute("aria-pressed")).toBe("true");
        app.destroy();
    });

    it("asks the server's first page, lists what it wrote, and « Charger plus » asks below the oldest file", async () => {
        let resolveFirst!: (p: GalleryPage) => void;
        const pages: (Promise<GalleryPage>)[] = [
            new Promise((r) => { resolveFirst = r; }),
            Promise.resolve({ ...empty, more: false, oldestId: 3 }),
        ];
        let asked = 0;
        const { host, gallery, db, app } = await mounted({ rows: [row(9, { name: "local.pdf", mimetype: "application/pdf" })], page: () => pages[asked++] });
        // The phone's files at once, the page on its way
        expect(names(host)).toEqual(["local.pdf"]);
        expect(host.querySelector(".chat-gallery__note")!.textContent).toBe("Chargement…");
        expect(gallery.page).toHaveBeenCalledWith(null);
        db.rows = [...db.rows, row(4, { messageId: null }), row(5, { messageId: null })];
        resolveFirst({ links: [{ attachmentId: 5, messageId: 30, date: "2026-10-27 08:00:00", authorPartnerId: 8 }], more: true, oldestId: 4, offline: false });
        await flush();
        // Linked to a newer message than the phone's: first; an unlinked file last, without « Aller au message »
        expect(names(host)).toEqual(["f5.jpg", "f4.jpg", "local.pdf"]);
        const cells = [...host.querySelectorAll(".chat-gallery__cell")];
        expect(cells.map((c) => !!c.querySelector(".chat-gallery__goto"))).toEqual([true, false, true]);
        const more = host.querySelector<HTMLElement>(".chat-gallery__more")!;
        expect(more.textContent).toBe("Charger plus");
        more.click();
        await flush();
        expect(gallery.page).toHaveBeenLastCalledWith(4);
        expect(host.querySelector(".chat-gallery__more")).toBeNull();
        app.destroy();
    });

    it("offline, it lists the phone's files and says so; a server error says so too", async () => {
        const offline = await mounted({ rows: [row(1)], page: async () => ({ ...empty, offline: true }) });
        expect(names(offline.host)).toEqual(["f1.jpg"]);
        expect(offline.host.querySelector(".chat-gallery__note")!.textContent).toBe(
            "Hors ligne : seules les pièces jointes gardées sur le téléphone sont affichées.");
        expect(offline.host.querySelector(".chat-gallery__more")).toBeNull();
        offline.app.destroy();
        back.mockRestore();
        document.body.innerHTML = "";
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const failed = await mounted({ rows: [], page: async () => { throw new Error("refused"); } });
        warn.mockRestore();
        expect(failed.host.querySelector(".chat-gallery__note")!.textContent).toBe("Le serveur n'a pas pu donner les pièces jointes.");
        expect(failed.host.querySelector(".chat-gallery__none")!.textContent).toBe("Aucune pièce jointe dans cette conversation.");
        failed.app.destroy();
    });

    it("a conversation without a server asks nothing", async () => {
        const { host, gallery, app } = await mounted({ rows: [], page: () => null });
        expect(gallery.page).toHaveBeenCalledTimes(1);
        expect(host.querySelector(".chat-gallery__note")).toBeNull();
        app.destroy();
    });

    it("a photo, a video or an audio file opens the viewer; a document goes to « Ouvrir avec »", async () => {
        const { host, openWith, app } = await mounted({
            rows: [row(1), row(2, { name: "clip.mp4", mimetype: "video/mp4" }), row(4, { name: "plan.pdf", mimetype: "application/pdf" })],
        });
        tiles(host)[0].click();
        await flush();
        expect(host.querySelector(".chat-viewer__img")!.getAttribute("src")).toBe("http://localhost/_capacitor_file_/data/chat/d/files/1/f1.jpg");
        expect(host.querySelector(".chat-viewer")!.getAttribute("aria-label")).toBe("f1.jpg");
        // A second tile while the viewer shows: nothing
        tiles(host)[1].click();
        await flush();
        expect(host.querySelectorAll(".chat-viewer")).toHaveLength(1);
        app.destroy();
        back.mockRestore();
        document.body.innerHTML = "";
        const video = await mounted({ rows: [row(2, { name: "clip.mp4", mimetype: "video/mp4" }), row(4, { name: "plan.pdf", mimetype: "application/pdf" })] });
        tiles(video.host)[0].click();
        await flush();
        const player = video.host.querySelector<HTMLVideoElement>(".chat-viewer__video")!;
        expect(player.getAttribute("src")).toBe("http://localhost/_capacitor_file_/data/chat/d/files/2/clip.mp4");
        expect(player.hasAttribute("controls")).toBe(true);
        expect(video.host.querySelector(".chat-viewer__img")).toBeNull();
        // A video the web view cannot play offers « Ouvrir avec »
        player.dispatchEvent(new Event("error"));
        await flush();
        const openOther = video.host.querySelector<HTMLElement>(".chat-viewer__status .chat-viewer__anyway")!;
        expect(openOther.textContent).toBe("Ouvrir avec");
        openOther.click();
        await flush();
        expect(video.openWith).toHaveBeenCalledWith("file:///data/chat/d/files/2/clip.mp4", "video/mp4");
        video.component.closeViewer();
        await flush();
        tiles(video.host)[1].click();
        await flush();
        expect(video.host.querySelector(".chat-viewer")).toBeNull();
        expect(video.openWith).toHaveBeenLastCalledWith("file:///data/chat/d/files/4/plan.pdf", "application/pdf");
        expect(openWith).not.toHaveBeenCalled();
        video.app.destroy();
    });

    it("an audio file plays in the viewer under its name", async () => {
        const { host, app } = await mounted({ rows: [row(3, { name: "memo.ogg", mimetype: "audio/ogg" })] });
        tiles(host)[0].click();
        await flush();
        expect(host.querySelector(".chat-viewer__name")!.textContent).toBe("🎵 memo.ogg");
        expect(host.querySelector(".chat-viewer__audio")!.getAttribute("src")).toBe("http://localhost/_capacitor_file_/data/chat/d/files/3/memo.ogg");
        app.destroy();
    });

    it("« Aller au message », on a tile or in the viewer, goes to the file's message, then the gallery closes", async () => {
        const { host, props, app } = await mounted({ rows: [row(1), row(2, { messageId: null, postClientUuid: null })] });
        const goto = host.querySelector<HTMLElement>(".chat-gallery__goto")!;
        expect(goto.getAttribute("aria-label")).toBe("Aller au message de f1.jpg");
        goto.click();
        expect(props.onJump).toHaveBeenCalledWith({ messageId: 10, clientUuid: null });
        expect(back).toHaveBeenCalledTimes(1);
        // Android's back: the gallery's entry gone, it is closed
        const rest = { ...(window.history.state ?? {}) };
        delete rest.chatGallery;
        window.history.replaceState(rest, "");
        window.dispatchEvent(new PopStateEvent("popstate", { state: rest }));
        expect(props.onClose).toHaveBeenCalledTimes(1);
        app.destroy();
        back.mockRestore();
        document.body.innerHTML = "";
        const again = await mounted({ rows: [row(1), row(2, { messageId: null })] });
        tiles(again.host)[0].click();
        await flush();
        const jump = again.host.querySelector<HTMLElement>(".chat-viewer__jump")!;
        expect(jump.textContent).toBe("Aller au message");
        jump.click();
        expect(again.props.onJump).toHaveBeenCalledWith({ messageId: 10, clientUuid: null });
        // A file without a known message: no « Aller au message » in the viewer
        again.component.closeViewer();
        await flush();
        tiles(again.host)[1].click();
        await flush();
        expect(again.host.querySelector(".chat-viewer__jump")).toBeNull();
        again.app.destroy();
    });

    it("Escape closes it", async () => {
        const { props, app } = await mounted({ rows: [] });
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        expect(back).toHaveBeenCalledTimes(1);
        app.destroy();
        expect(props.onClose).not.toHaveBeenCalled();
    });
});
