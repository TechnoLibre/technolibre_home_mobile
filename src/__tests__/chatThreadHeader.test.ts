// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the conversation screen on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("@capacitor/app", () => ({ App: { addListener: vi.fn(async () => ({ remove: async () => {} })) } }));
vi.mock("@capacitor/camera", () => ({ Camera: {} }));
vi.mock("@capacitor/filesystem", () => ({ Filesystem: {}, Directory: { Data: "DATA", External: "EXTERNAL" } }));
vi.mock("capacitor-voice-recorder", () => ({ VoiceRecorder: {} }));

import { HEADER_ACTIONS, WIDE_QUERY, headerActions, headerLayout, type HeaderContext } from "../components/chat/chatHeaderActions";
import type { CallKinds } from "../services/chat/call/callKinds";

function stubStorage(lang = "fr") {
    const store: Record<string, string> = { app_lang: lang };
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => { store[k] = v; },
        removeItem: (k: string) => { delete store[k]; },
    });
}

/** A matchMedia whose WIDE_QUERY answers `wide`; `set` changes it and tells the listeners, as a rotation does. */
function stubWidth(wide: boolean) {
    const listeners = new Set<(ev: any) => void>();
    const list = {
        get matches() { return wide; },
        media: WIDE_QUERY,
        addEventListener: (_: string, fn: (ev: any) => void) => listeners.add(fn),
        removeEventListener: (_: string, fn: (ev: any) => void) => listeners.delete(fn),
    };
    vi.stubGlobal("matchMedia", vi.fn((q: string) => {
        expect(q).toBe(WIDE_QUERY);
        return list;
    }));
    return {
        listeners,
        set(v: boolean) {
            wide = v;
            for (const fn of listeners) fn({ matches: v });
        },
    };
}

/** waitFor with a bound wide enough for a loaded machine; it returns as soon as the condition holds. */
const until = <T>(fn: () => T) => vi.waitFor(fn, { timeout: 10_000 });

const ids = (actions: { id: string }[]) => actions.map((a) => a.id);
const NONE: CallKinds = { voice: false, video: false };
const VOICE: CallKinds = { voice: true, video: false };
const BOTH: CallKinds = { voice: true, video: true };
const ctx = (p: Partial<HeaderContext> = {}): HeaderContext =>
    ({ callKinds: NONE, liveCall: false, found: true, member: true, direct: false, ...p });

describe("header actions", () => {
    it("are Odoo Discuss's, in its order, « Infos » last", () => {
        expect(ids([...HEADER_ACTIONS])).toEqual([
            "video_call", "voice_call", "notifications", "invite", "search", "attachments", "pinned", "call_settings", "profile", "info",
        ]);
    });

    it("the call actions follow the call kinds: none without a kind, both buttons and the settings with both", () => {
        expect(ids(headerActions(ctx()))).toEqual(["notifications", "invite", "search", "attachments", "pinned", "info"]);
        expect(ids(headerActions(ctx({ callKinds: BOTH, direct: true })))).toEqual([
            "video_call", "voice_call", "notifications", "invite", "search", "attachments", "pinned", "call_settings", "profile", "info",
        ]);
    });

    it("video_call is absent while callKinds.video is false, voice_call and the settings present", () => {
        expect(ids(headerActions(ctx({ callKinds: VOICE })))).toEqual([
            "voice_call", "notifications", "invite", "search", "attachments", "pinned", "call_settings", "info",
        ]);
        expect(ids(headerActions(ctx({ callKinds: { voice: false, video: true } })))).toEqual([
            "video_call", "notifications", "invite", "search", "attachments", "pinned", "call_settings", "info",
        ]);
    });

    it("follow the conversation: the profile for a direct chat, settings and invite for a member, « Infos » always", () => {
        expect(ids(headerActions(ctx({ direct: true })))).toEqual(["notifications", "invite", "search", "attachments", "pinned", "profile", "info"]);
        expect(ids(headerActions(ctx({ callKinds: BOTH, member: false })))).toEqual(["search", "attachments", "pinned", "info"]);
        expect(ids(headerActions(ctx({ callKinds: BOTH, found: false, member: false, direct: true })))).toEqual(["info"]);
    });

    it("a phone-width screen shows the two call buttons, the menu the rest in order; a wide screen shows them all", () => {
        const all = headerActions(ctx({ callKinds: BOTH, direct: true }));
        const narrow = headerLayout(all, false);
        expect(ids(narrow.bar)).toEqual(["video_call", "voice_call"]);
        expect(ids(narrow.menu)).toEqual(["notifications", "invite", "search", "attachments", "pinned", "call_settings", "profile", "info"]);
        const wide = headerLayout(all, true);
        expect(ids(wide.bar)).toEqual(ids(all));
        expect(wide.menu).toEqual([]);
        // No call kind: no icon on a phone, every action in the menu
        expect(headerLayout(headerActions(ctx()), false).bar).toEqual([]);
    });
});

const channel = (p: any = {}) => ({
    configId: "a", channelId: 5, channelType: "group", name: "Équipe", historyComplete: false, isMember: true,
    correspondentPartnerId: null, lastMessageId: 10, createFailed: false, leftUnsent: false, ...p,
});

function fakeChat(ch: any) {
    const message = {
        configId: "a", channelId: 5, messageId: 10, clientUuid: null, authorPartnerId: 7, body: "<p>Bonjour</p>",
        date: "2026-10-26 10:00:00", messageType: "comment", status: "sent", outboxOpId: null, writeDate: null,
    };
    return {
        sources: vi.fn(async () => [{ configId: "a", label: "Srv", creds: {}, app: { url: "https://odoo.example.com", username: "u", password: "p" } }]),
        isOnline: vi.fn(async () => true),
        serverMajor: vi.fn((_configId: string): number | null => 18),
        messages: vi.fn(async () => [message]),
        loadOlder: vi.fn(async () => 0),
        markRead: vi.fn(async () => {}),
        typing: vi.fn(async () => {}),
        realIdOf: vi.fn(async () => null),
        draft: vi.fn(async () => ({ text: "", files: [], lost: [] })),
        saveDraftText: vi.fn(async () => {}),
        saveDraftEdit: vi.fn(async () => {}),
        notices: vi.fn(async () => []),
        takeResume: vi.fn(async () => null),
        reactions: vi.fn(async () => new Map()),
        fileDirOf: vi.fn(async () => "d"),
        uploadLimit: vi.fn(async () => null),
        keepDraftFile: vi.fn(async () => {}),
        dropDraftFile: vi.fn(async () => {}),
        mentions: { local: vi.fn(async () => []), remote: vi.fn(async () => []) },
        queue: { files: { webUrl: async (rel: string) => "http://localhost/" + rel }, uploadProgress: vi.fn(() => null) },
        attachments: { waitingWifi: vi.fn(() => false), preview: vi.fn(async () => null), downloadProgress: vi.fn(() => null) },
        avatars: { fetch: vi.fn(async () => null) },
        profiles: {
            cached: vi.fn(async (_c: string, partnerId: number) => ({ partnerId, name: "Alice Roy", imStatus: "online", details: null })),
            read: vi.fn(async (_s: any, partnerId: number) => ({
                offline: false,
                profile: { partnerId, name: "Alice Roy", imStatus: "online", details: {
                    configId: "a", partnerId, email: "alice@example.com", phone: "", mobile: "", job: "", readAt: "x",
                } },
            })),
            avatarUrl: vi.fn(async () => null),
        },
        repo: {
            attachmentsOf: vi.fn(async () => new Map()),
            channel: vi.fn(async () => ch),
            messageOf: vi.fn(async () => null),
            members: vi.fn(async () => []),
            partners: vi.fn(async () => [{ partnerId: 7, name: "Alice Roy", imStatus: "online" }]),
            sourceState: vi.fn(async () => ({ selfPartnerId: 1, isInternalUser: true })),
            avatars: vi.fn(async () => []),
        },
    };
}

/** The conversation screen mounted over a channel, the screen `wide` or not; ops and the network are quiet. */
async function mountThread(ch: any, wide: boolean) {
    const owl = await import("@odoo/owl");
    const { ChatThreadComponent } = await import("../components/chat/chat_thread_component");
    stubStorage();
    const width = stubWidth(wide);
    window.history.replaceState({}, "", "/chat/a/5");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const chat = fakeChat(ch);
    const env = {
        eventBus: new owl.EventBus(),
        router: { getRouteParams: () => new Map([["source", "a"], ["channelId", "5"]]) },
        databaseService: { getOutboxOpsForConfig: vi.fn(async () => []) },
        syncService: { chat, outbox: { retry: vi.fn() } },
    };
    const c: any = await owl.mount(ChatThreadComponent as any, host, { env } as any);
    c.network = { onChange: async () => () => {} };
    await until(() => expect(host.querySelector(".chat-thread__menu-btn")).not.toBeNull());
    await until(() => expect(c.state.member).toBe(ch.isMember === true));
    return { c, host, width, chat };
}

/**
 * The screen computes its call kinds with `build` in place of CALL_BUILD,
 * the WebView offering RTCPeerConnection unless `peerConnection` is false.
 */
function withCallBuild(build: CallKinds, opts: { peerConnection?: boolean } = {}) {
    vi.stubGlobal("RTCPeerConnection", opts.peerConnection === false ? undefined : function RTCPeerConnection() {});
    vi.doMock("../services/chat/call/callKinds", async (orig) => {
        const m = await orig<typeof import("../services/chat/call/callKinds")>();
        return { ...m, chatCallKinds: (env: Parameters<typeof m.chatCallKinds>[0]) => m.chatCallKinds(env, build) };
    });
}

const barOf = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>(".chat-thread__bar-btn")].map((b) => b.getAttribute("aria-label"));
/** The ⋮ menu's items as they read, the icon of an action apart: « icon label », or the label of an item with none. */
const menuOf = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>(".chat-thread__menu [role=menuitem]")].map((b) => {
    const icon = b.querySelector(".chat-thread__menu-icon");
    expect(icon?.getAttribute("aria-hidden") ?? "true").toBe("true");
    const label = [...b.childNodes].filter((n) => n !== icon).map((n) => n.textContent).join("").trim();
    return icon ? icon.textContent + " " + label : label;
});

async function openMenu(host: HTMLElement) {
    host.querySelector<HTMLElement>(".chat-thread__menu-btn")!.click();
    await until(() => expect(host.querySelector(".chat-thread__menu")).not.toBeNull());
}

describe("ChatThreadComponent header mounted", { timeout: 30_000 }, () => {
    // The screen's module graph is transformed once here, outside any test's timeout; resetModules re-runs it, cheaply
    beforeAll(async () => {
        await import("../components/chat/chat_thread_component");
    }, 120_000);

    afterEach(async () => {
        // A test stopped before its destroy leaves no screen mounted over the next one
        const { App } = await import("@odoo/owl");
        for (const app of [...(App as any).apps]) app.destroy();
        document.body.innerHTML = "";
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        vi.doUnmock("../services/chat/call/callKinds");
        vi.resetModules();
    });

    it("a phone-width screen lists every action in the ⋮ menu, in Odoo's order, and no call", async () => {
        const { c, host } = await mountThread(channel(), false);
        expect(host.querySelector(".chat-thread__bar")).toBeNull();
        await openMenu(host);
        expect(menuOf(host)).toEqual([
            "🔔 Paramètres de notification", "➕ Inviter des gens", "🔍 Rechercher des messages", "📎 Pièces jointes",
            "📌 Messages épinglés", "ℹ️ Infos de la conversation", "Épingler la conversation", "Tout télécharger",
        ]);
        c.__owl__.app.destroy();
    });

    it("a direct chat adds « Ouvrir le profil » before « Infos »", async () => {
        const { c, host } = await mountThread(channel({ channelType: "chat", correspondentPartnerId: 7 }), false);
        await openMenu(host);
        const items = menuOf(host);
        expect(items.indexOf("👤 Ouvrir le profil")).toBe(items.indexOf("ℹ️ Infos de la conversation") - 1);
        c.__owl__.app.destroy();
    });

    it("a wide screen shows every action as an icon, in order, and follows a change of width", async () => {
        const { c, host, width } = await mountThread(channel({ channelType: "chat", correspondentPartnerId: 7 }), true);
        await until(() => expect(barOf(host)).toEqual([
            "Paramètres de notification", "Inviter des gens", "Rechercher des messages", "Pièces jointes",
            "Messages épinglés", "Ouvrir le profil", "Infos de la conversation",
        ]));
        expect(host.querySelector(".chat-thread__bar")!.getAttribute("role")).toBe("toolbar");
        await openMenu(host);
        expect(host.querySelectorAll(".chat-thread__menu .chat-thread__menu-sep")).toHaveLength(0);
        expect(menuOf(host)).toEqual(["Épingler la conversation", "Tout télécharger"]);
        // Turned to portrait: back to the menu
        width.set(false);
        await until(() => expect(host.querySelector(".chat-thread__bar")).toBeNull());
        await until(() => expect(menuOf(host)[0]).toBe("🔔 Paramètres de notification"));
        c.__owl__.app.destroy();
        expect(width.listeners.size).toBe(0);
    });

    it("a build with both kinds on an Odoo 18 server shows the call buttons on a phone and « Paramètres de l'appel » in the menu", async () => {
        withCallBuild(BOTH);
        const { c, host, chat } = await mountThread(channel(), false);
        expect(chat.serverMajor).toHaveBeenCalledWith("a");
        expect(barOf(host)).toEqual(["Démarrer un appel vidéo", "Démarrer un appel"]);
        await openMenu(host);
        expect(menuOf(host).slice(0, 7)).toEqual([
            "🔔 Paramètres de notification", "➕ Inviter des gens", "🔍 Rechercher des messages", "📎 Pièces jointes",
            "📌 Messages épinglés", "⚙️ Paramètres de l'appel", "ℹ️ Infos de la conversation",
        ]);
        c.__owl__.app.destroy();
    });

    it("an author's name or avatar opens their card, read through the thread's source", async () => {
        const { c, host, chat } = await mountThread(channel(), false);
        const name = await until(() => {
            const b = host.querySelector<HTMLButtonElement>("button.chat-thread__author-name");
            expect(b).not.toBeNull();
            return b!;
        });
        expect(name.getAttribute("aria-label")).toBe("Ouvrir le profil de Alice Roy");
        name.click();
        await until(() => expect(host.querySelector(".chat-profile__link")?.getAttribute("href")).toBe("mailto:alice@example.com"));
        expect(chat.profiles.read).toHaveBeenCalledWith(expect.objectContaining({ configId: "a" }), 7);
        expect(host.querySelector(".chat-profile__call")).toBeNull();
        host.querySelector<HTMLElement>(".chat-profile .chat-menu__close")!.click();
        await until(() => expect(host.querySelector(".chat-profile")).toBeNull());
        host.querySelector<HTMLElement>(".chat-thread__author-avatar")!.click();
        await until(() => expect(host.querySelector(".chat-profile__name")?.textContent?.trim()).toBe("Alice Roy"));
        c.__owl__.app.destroy();
    });

    it("a voice-only build shows « Démarrer un appel » alone on a phone", async () => {
        withCallBuild(VOICE);
        const { c, host } = await mountThread(channel(), false);
        expect(barOf(host)).toEqual(["Démarrer un appel"]);
        c.__owl__.app.destroy();
    });

    it("a server that stops reporting 18 takes the call buttons away at the next render", async () => {
        withCallBuild(BOTH);
        const { c, host, chat } = await mountThread(channel(), false);
        expect(barOf(host)).toEqual(["Démarrer un appel vidéo", "Démarrer un appel"]);
        chat.serverMajor.mockReturnValue(null);
        c.render();
        await until(() => expect(host.querySelector(".chat-thread__bar")).toBeNull());
        c.__owl__.app.destroy();
    });

    it("a WebView without RTCPeerConnection shows no call button", async () => {
        withCallBuild(BOTH, { peerConnection: false });
        const { c, host } = await mountThread(channel(), false);
        expect(host.querySelector(".chat-thread__bar")).toBeNull();
        await openMenu(host);
        expect(menuOf(host)).not.toContain("⚙️ Paramètres de l'appel");
        c.__owl__.app.destroy();
    });

    it("« Ouvrir le profil » of a direct chat shows the card, « Appeler » with voice calls", async () => {
        withCallBuild(VOICE);
        const { c, host } = await mountThread(channel({ channelType: "chat", correspondentPartnerId: 7 }), false);
        await openMenu(host);
        host.querySelector<HTMLElement>(".chat-thread__action--profile")!.click();
        await until(() => expect(host.querySelector(".chat-profile")).not.toBeNull());
        expect([...host.querySelectorAll(".chat-profile__btn")].map((b) => b.textContent)).toEqual([
            "Écrire un message", "Appeler", "Ouvrir dans Odoo",
        ]);
        c.__owl__.app.destroy();
    });

    it("a menu action closes the menu; « Rechercher des messages » opens its sheet", async () => {
        const { c, host } = await mountThread(channel(), false);
        await openMenu(host);
        host.querySelector<HTMLElement>(".chat-thread__action--search")!.click();
        await until(() => expect(host.querySelector(".chat-thread-search")).not.toBeNull());
        expect(host.querySelector(".chat-thread__menu")).toBeNull();
        expect(host.querySelector<HTMLInputElement>(".chat-thread-search__input")!.placeholder).toBe("Rechercher dans cette conversation");
        c.__owl__.app.destroy();
    });
});
