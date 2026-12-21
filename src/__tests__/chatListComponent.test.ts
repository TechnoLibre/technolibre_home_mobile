// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// vitest.config.ts aliases @odoo/owl to src/__mocks__: hooks are no-ops, so
// setup() then the loaders are called by hand.
import { ChatListComponent } from "../components/chat/chat_list_component";
import { HomeComponent } from "../components/home/home_component";
import { EventBus } from "@odoo/owl";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Events } from "../constants/events";
import { fakeChatPushNative } from "../__mocks__/chatPushNative";
import type { ChatAttachment } from "../models/chat";

function stubLocale() {
    const store: Record<string, string> = { app_lang: "en" };
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => { store[k] = v; },
        removeItem: (k: string) => { delete store[k]; },
    });
}

const src = (id: string) => ({ configId: id, label: id, app: {}, creds: {} });
const chan = (configId: string, channelId: number, p: any = {}) => ({
    configId, channelId, channelType: "channel", name: "c" + channelId,
    unreadCounter: 0, needactionCounter: 0, lastInterestDt: "2020-01-01 10:00:00",
    correspondentPartnerId: null, lastMessageId: null, ...p,
});

// The list preview reads only these fields of a file.
type AttachmentSummary = Pick<ChatAttachment, "name" | "mimetype" | "voice">;

function fakeChat(ids: string[], channels: any[], unread: Record<string, number> = {}) {
    return {
        sources: vi.fn().mockResolvedValue(ids.map(src)),
        load: vi.fn().mockResolvedValue(undefined),
        conversations: vi.fn(async (cfg?: string[]) =>
            channels.filter((c) => !cfg || cfg.includes(c.configId))),
        unreadTotal: vi.fn(async (cfg?: string[]) =>
            (cfg ?? ids).reduce((s, id) => s + (unread[id] ?? 0), 0)),
        notices: vi.fn().mockResolvedValue([]),
        passwordNeeded: vi.fn().mockResolvedValue([]),
        draftSummaries: vi.fn(async (_c: string) => new Map<number, { text: string; files: number }>()),
        repo: {
            partners: vi.fn().mockResolvedValue([{ partnerId: 7, name: "Alice Roy" }]),
            messages: vi.fn().mockResolvedValue([]),
            lastMessages: vi.fn().mockResolvedValue(new Map()),
            attachmentsOf: vi.fn(async (_c: string, _channelId: number, _messageIds: number[], _postClientUuids: string[]): Promise<Map<string, AttachmentSummary[]>> => new Map()),
            pendingMessages: vi.fn().mockResolvedValue(new Map()),
            membersBySource: vi.fn().mockResolvedValue(new Map()),
            sourceState: vi.fn().mockResolvedValue({ selfPartnerId: 3 }),
        },
    };
}

function make(chat: any) {
    stubLocale();
    const c = new (ChatListComponent as any)();
    c.env = { chatService: { ...chat }, eventBus: new EventBus(), databaseService: { getOutboxOpsForConfig: vi.fn().mockResolvedValue([]) } };
    Object.defineProperty(c, "chatService", { value: chat });
    c.setup();
    return c;
}

afterEach(() => vi.unstubAllGlobals());

describe("ChatListComponent", () => {
    it("mode follows the number of sources", async () => {
        const modes: string[] = [];
        for (const n of [0, 1, 3, 6]) {
            const ids = Array.from({ length: n }, (_, i) => "s" + i);
            const c = make(fakeChat(ids, []));
            await c.loadCache();
            modes.push(c.state.mode);
        }
        expect(modes).toEqual(["unavailable", "none", "chips", "dropdown"]);
    });

    it("names each paired server left out for want of a password", async () => {
        const chat: any = fakeChat([], []);
        chat.passwordNeeded = vi.fn().mockResolvedValue(["saas"]);
        const c = make(chat);
        await c.loadCache();
        expect(c.state.mode).toBe("unavailable");
        expect(c.state.passwordNeeded).toEqual(["saas"]);
        expect(c.t("chat.password_required", { server: "saas" })).toBe(
            "saas: paired without a password. Sign in with a password to use chat on this server.");
    });

    it("a refused conversation is listed as such and can be dismissed", async () => {
        const chat: any = fakeChat(["a"], [
            chan("a", -7, { name: "Secret", createFailed: true }), chan("a", 30, { createFailed: true }),
            chan("a", 31, { leftUnsent: true }), chan("a", 2),
        ]);
        chat.discardCreate = vi.fn().mockResolvedValue(undefined);
        const c = make(chat);
        await c.loadCache();
        expect(c.state.rows.map((r: any) => r.failed)).toEqual(["create", "join", "left", ""]);
        expect(c.failedText(c.state.rows[2])).toBe("Conversation left");
        await c.onDismiss(c.state.rows[0]);
        expect(chat.discardCreate).toHaveBeenCalledWith("a", -7);
        expect(chat.conversations).toHaveBeenCalledTimes(2);
    });

    it("a file not sent is named in its notice, with the server's limit when known", async () => {
        const chat: any = fakeChat(["a"], [chan("a", 5, { name: "Team" })]);
        const file = (name: string, reason: string, limit: number | null) => ({
            id: name, configId: "a", kind: "chat.file_refused", channelId: 5, reason: "refused", error: "", count: 1, label: "",
            file: { name, reason, limit },
        });
        chat.notices = vi.fn().mockResolvedValue([
            file("a.jpg", "too_big", 134217728), file("b.jpg", "too_big", null), file("c.jpg", "missing", null),
            file("d.jpg", "refused", null), file("e.jpg", "not_found", null),
        ]);
        const c = make(chat);
        await c.loadCache();
        expect(c.state.notices.map((n: any) => n.text)).toEqual([
            "Team — file “a.jpg” not sent: over the server's limit of 128\u00a0MB.",
            "Team — file “b.jpg” not sent: the server found it too big.",
            "Team — file “c.jpg” not sent: it is no longer on the phone.",
            "Team — file “d.jpg” not sent: refused by the server.",
            "Team — file “e.jpg” not sent: the server cannot find the conversation.",
        ]);
    });

    it("a reply a record refused names the record and its text, or its files without text", async () => {
        const chat: any = fakeChat(["a"], [chan("a", 5, { name: "Team" })]);
        const reply = (id: string, text: string, files: string[]) => ({
            id, configId: "a", kind: "chat.record_post", channelId: null, reason: "refused", error: "AccessError", count: 1, label: "",
            reply: { thread: { model: "project.task", resId: 5, recordName: "Tâche démo" }, text, note: true, files },
        });
        chat.notices = vi.fn().mockResolvedValue([
            reply("r1", "Bonjour", []), reply("r2", "", ["u1", "u2"]), reply("r3", "", ["u1"]), reply("r4", "  ", []),
        ]);
        const c = make(chat);
        await c.loadCache();
        expect(c.state.notices.map((n: any) => n.text)).toEqual([
            "Reply not sent to Tâche démo: Bonjour",
            "Reply not sent to Tâche démo: 2 files",
            "Reply not sent to Tâche démo: 1 file",
            // Neither text nor files: no colon left hanging
            "Reply not sent to Tâche démo",
        ]);
    });

    it("a file a record refused names the record its reply goes to", async () => {
        const chat: any = fakeChat(["a"], [chan("a", 5, { name: "Team" })]);
        chat.notices = vi.fn().mockResolvedValue([{
            id: "n", configId: "a", kind: "chat.file_refused", channelId: null, reason: "refused", error: "", count: 1, label: "Tâche démo",
            file: { name: "plan.pdf", reason: "missing", limit: null },
        }]);
        const c = make(chat);
        await c.loadCache();
        expect(c.state.notices.map((n: any) => n.text)).toEqual(["Tâche démo — file “plan.pdf” not sent: it is no longer on the phone."]);
    });

    it("a file's notice formats the limit as the composer does, in the user's language", async () => {
        const chat: any = fakeChat(["a"], [chan("a", 5, { name: "Team" })]);
        chat.notices = vi.fn().mockResolvedValue([{
            id: "n", configId: "a", kind: "chat.file_refused", channelId: 5, reason: "refused", error: "", count: 1, label: "",
            file: { name: "a.jpg", reason: "too_big", limit: 2.5 * 1024 * 1024 },
        }]);
        const c = make(chat);
        localStorage.setItem("app_lang", "fr");
        await c.loadCache();
        expect(c.state.notices.map((n: any) => n.text)).toEqual([
            "Team — fichier « a.jpg » non envoyé : dépasse la limite du serveur (2,5\u00a0Mo).",
        ]);
    });

    it("the cache warning is a button for screen readers, announced by a status region beside it", () => {
        const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "..", "components", "chat", "chat_list_component.ts"), "utf8");
        const tag = source.slice(source.indexOf('class="chat-list__cache-warning"'));
        expect(tag.slice(0, tag.indexOf("/>"))).not.toMatch(/role=/);
        const region = source.slice(0, source.indexOf('class="chat-list__cache-warning"'));
        expect(region.slice(region.lastIndexOf("<div"))).toMatch(/role="status"/);
    });

    it("an action the outbox gave up on is shown until dismissed", async () => {
        const chat: any = fakeChat(["a", "b"], [chan("a", 5, { name: "Team" })]);
        chat.notices = vi.fn().mockResolvedValue([
            { id: "op1", configId: "a", kind: "chat.rename", channelId: 5, reason: "refused", error: "no", count: 1, label: "" },
            { id: "op2", configId: "b", kind: "chat.dropped", channelId: 9, reason: "vanished", error: "", count: 3, label: "Gone" },
        ]);
        chat.dismissNotice = vi.fn().mockResolvedValue(undefined);
        const c = make(chat);
        await c.loadCache();
        expect(chat.notices).toHaveBeenCalledWith(["a", "b"]);
        expect(c.state.notices.map((n: any) => [n.serverLabel, n.text])).toEqual([
            ["a", "Team — Renaming: refused by the server."],
            ["b", "Gone — conversation removed — 3 actions cancelled"],
        ]);
        await c.onDismissNotice(c.state.notices[0]);
        expect(chat.dismissNotice).toHaveBeenCalledWith("a", "op1");
        // Filtered on one server, every server's notices still show
        await c.onFilter("a");
        expect(chat.notices).toHaveBeenLastCalledWith(["a", "b"]);
        expect(c.state.notices).toHaveLength(2);
    });

    it("a reaction's notice says the message no longer exists, or that the server refused it", async () => {
        const chat: any = fakeChat(["a"], [chan("a", 5, { name: "Team" })]);
        const message = { messageId: 9, clientUuid: null };
        chat.notices = vi.fn().mockResolvedValue([
            { id: "op1", configId: "a", kind: "chat.reaction", channelId: 5, reason: "vanished", error: "", count: 1, label: "", message },
            { id: "op2", configId: "a", kind: "chat.reaction", channelId: 5, reason: "refused", error: "no", count: 1, label: "", message },
        ]);
        const c = make(chat);
        await c.loadCache();
        expect(c.state.notices.map((n: any) => n.text)).toEqual([
            "Team — Reaction: not sent, the message no longer exists.",
            "Team — Reaction: refused by the server.",
        ]);
    });

    it("a refused edit says the message changed or was deleted; a delete names its action", async () => {
        const chat: any = fakeChat(["a"], [chan("a", 5, { name: "Team" })]);
        const message = { messageId: 9, clientUuid: null };
        const edit = (deleted: boolean) => ({ target: message, text: "late", mentions: { partners: [], channels: [] }, deleted });
        chat.notices = vi.fn().mockResolvedValue([
            { id: "op1", configId: "a", kind: "chat.edit", channelId: 5, reason: "changed", error: "", count: 1, label: "", message, edit: edit(false) },
            { id: "op2", configId: "a", kind: "chat.edit", channelId: 5, reason: "changed", error: "", count: 1, label: "", message, edit: edit(true) },
            { id: "op3", configId: "a", kind: "chat.delete", channelId: 5, reason: "refused", error: "no", count: 1, label: "", message },
        ]);
        const c = make(chat);
        await c.loadCache();
        expect(c.state.notices.map((n: any) => n.text)).toEqual([
            "Team — Edit not sent: the message changed meanwhile.",
            "Team — Edit not sent: the message was deleted meanwhile.",
            "Team — Delete: refused by the server.",
        ]);
        // « Reprendre » on a refused edit only: the thread of its conversation takes it
        expect(c.state.notices.map((n: any) => n.resume)).toEqual([5, 5, null]);
        chat.requestResume = vi.fn();
        c.navigate = vi.fn();
        c.onResume(c.state.notices[1]);
        expect(chat.requestResume).toHaveBeenCalledWith("a", "op2");
        expect(c.navigate).toHaveBeenCalledWith("/chat/a/5");
        const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "..", "components", "chat", "chat_list_component.ts"), "utf8");
        expect(source).toMatch(/<button t-if="n\.resume !== null" class="chat-list__resume" t-on-click="\(\) => this\.onResume\(n\)" t-esc="t\('chat\.resume'\)"\/>/);
    });

    it("a dropped notice says one action or several, capitalised without a name", async () => {
        const chat: any = fakeChat(["a"], []);
        chat.notices = vi.fn().mockResolvedValue([
            { id: "op1", configId: "a", kind: "chat.dropped", channelId: 9, reason: "vanished", error: "", count: 1, label: "" },
            { id: "op2", configId: "a", kind: "chat.dropped", channelId: 8, reason: "vanished", error: "", count: 2, label: "" },
        ]);
        const c = make(chat);
        await c.loadCache();
        expect(c.state.notices.map((n: any) => n.text)).toEqual([
            "Conversation removed — 1 action cancelled",
            "Conversation removed — 2 actions cancelled",
        ]);
    });

    it("a failed dismissal shows a notice and does not reject", async () => {
        const chat: any = fakeChat(["a"], [chan("a", -7, { createFailed: true })]);
        chat.discardCreate = vi.fn().mockRejectedValue(new Error("db"));
        chat.dismissNotice = vi.fn().mockRejectedValue(new Error("db"));
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const c = make(chat);
        await c.loadCache();
        await expect(c.onDismiss(c.state.rows[0])).resolves.toBeUndefined();
        expect(c.state.error).toBe("Could not do it. Try again.");
        c.state.error = "";
        await expect(c.onDismissNotice({ id: "x", configId: "a", serverLabel: "a", text: "" })).resolves.toBeUndefined();
        expect(c.state.error).toBe("Could not do it. Try again.");
    });

    it("the new conversation button is offered to an internal user, or before the first read", async () => {
        const cases: [any, boolean][] = [
            [{ selfPartnerId: 3, loadedAt: null, isInternalUser: false }, true],
            [{ selfPartnerId: 3, loadedAt: "2026-10-25T10:00:00Z", isInternalUser: true }, true],
            [{ selfPartnerId: 3, loadedAt: "2026-10-25T10:00:00Z", isInternalUser: false }, false],
        ];
        for (const [st, shown] of cases) {
            const chat: any = fakeChat(["a"], []);
            chat.repo.sourceState = vi.fn().mockResolvedValue(st);
            const c = make(chat);
            await c.loadCache();
            expect(c.state.canCreate, JSON.stringify(st)).toBe(shown);
        }
    });

    it("a create a lost answer left undecided is marked in its row", async () => {
        const chat: any = fakeChat(["a"], [chan("a", -4, { createOpId: "op1" }), chan("a", -5, { createOpId: "op2" })]);
        const c = make(chat);
        c.env.databaseService = { getOutboxOpsForConfig: vi.fn().mockResolvedValue([
            { id: "op1", status: "blocked", params: { blockedReason: "ambiguous" } },
            { id: "op2", status: "pending", params: {} },
        ]) };
        await c.loadCache();
        expect(c.state.rows.map((r: any) => [r.channelId, r.ambiguous])).toEqual([[-4, true], [-5, false]]);
    });

    it("rows keep the service order (unread first) and flag bold", async () => {
        const chat = fakeChat(["a"], [
            chan("a", 1, { unreadCounter: 2, needactionCounter: 2 }),
            chan("a", 2),
        ]);
        const c = make(chat);
        await c.loadCache();
        expect(c.state.rows.map((r: any) => r.channelId)).toEqual([1, 2]);
        expect(c.state.rows[0].unread).toBe(2);
        expect(c.state.rows[0].bold).toBe(true);
        expect(c.state.rows[1].bold).toBe(false);
    });

    it("a conversation kept on top shows the mark, the others do not", async () => {
        const chat = fakeChat(["a"], [chan("a", 1, { onTop: true }), chan("a", 2)]);
        const c = make(chat);
        await c.loadCache();
        expect(c.state.rows.map((r: any) => r.onTop)).toEqual([true, false]);
        const tpl = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../components/chat/chat_list_component.ts"), "utf8");
        expect(tpl).toContain('class="chat-list__on-top"');
        expect(tpl).toContain("t('chat.on_top')");
    });

    it("chip filter keeps one server", async () => {
        const chat = fakeChat(["a", "b"], [chan("a", 1), chan("b", 2)]);
        const c = make(chat);
        await c.loadCache();
        expect(c.state.rows.length).toBe(2);
        await c.onFilter("b");
        expect(c.state.rows.map((r: any) => r.configId)).toEqual(["b"]);
        expect(localStorage.getItem("chat.filter")).toBe("b");
        await c.onFilter(null);
        expect(c.state.rows.length).toBe(2);
    });

    it("unavailable mode offers adding a server", async () => {
        const c = make(fakeChat([], []));
        await c.loadCache();
        expect(c.state.mode).toBe("unavailable");
        const nav = vi.fn();
        c.navigate = nav;
        c.onAddServer();
        expect(nav).toHaveBeenCalledWith("/applications/add");
    });

    it("a chat takes the correspondent name and a pending preview", async () => {
        const chat = fakeChat(["a"], [
            chan("a", 1, { channelType: "chat", name: "x", correspondentPartnerId: 7 }),
        ]);
        chat.repo.lastMessages.mockResolvedValue(
            new Map([[1, { status: "sent", body: "<p>old</p>", date: "2020-01-01 09:00:00" }]]),
        );
        chat.repo.pendingMessages.mockResolvedValue(
            new Map([[1, [{ status: "pending", body: "<p>hello</p>", date: "2020-01-01 10:00:00" }]]]),
        );
        const c = make(chat);
        await c.loadCache();
        expect(chat.repo.messages).not.toHaveBeenCalled();
        expect(c.state.rows[0].title).toBe("Alice Roy");
        expect(c.state.rows[0].typeIcon).toBe("👤");
        expect(c.state.rows[0].preview).toBe("⏳ hello");
    });

    it("the list skips an emptied last message", async () => {
        const chat = fakeChat(["a"], [chan("a", 1, { name: "Team", lastMessageId: 41 }), chan("a", 2, { name: "Pair" })]);
        // Their delete is queued: the bodies are emptied at once, the photo of 41 stays until the server answers
        const photo = { messageId: 41, clientUuid: null, messageType: "comment", status: "sent", body: "", date: "2020-01-01 09:00:00" };
        chat.repo.lastMessages.mockImplementation(async (_c: string, chans: any[], skip?: Set<number>) => skip
            ? new Map([[1, { messageId: 40, clientUuid: null, messageType: "comment", status: "sent", body: "<p>older</p>", date: "2020-01-01 08:00:00" }]])
            : new Map<number, any>([[1, photo], [2, { messageId: 50, clientUuid: null, messageType: "comment", status: "sent", body: "<p>sent</p>", date: "2020-01-01 09:00:00" }]]));
        chat.repo.pendingMessages.mockResolvedValue(new Map([[2, [
            { messageId: null, clientUuid: "Q1", messageType: "comment", status: "pending", body: "", date: "2020-01-01 10:00:00" },
        ]]]));
        chat.repo.attachmentsOf.mockResolvedValue(new Map([["m41", [{ name: "IMG_1.jpg", mimetype: "image/jpeg", voice: false }]]]));
        const c = make(chat);
        c.env.databaseService.getOutboxOpsForConfig.mockResolvedValue([
            { id: "d1", kind: "chat.delete", status: "pending", params: { channelId: 1, messageId: 41, clientUuid: null } },
            { id: "d2", kind: "chat.delete", status: "running", params: { channelId: 2, messageId: null, clientUuid: "Q1" } },
        ]);
        await c.loadCache();
        expect(c.state.rows.map((r: any) => r.preview)).toEqual(["older", "sent"]);
        expect(chat.repo.lastMessages).toHaveBeenLastCalledWith("a", [expect.objectContaining({ channelId: 1 })], new Set([41]));
    });

    it("a message with only files previews them by icon and name", async () => {
        const chat = fakeChat(["a"], [chan("a", 1, { name: "Team" }), chan("a", 2, { name: "Pair" }), chan("a", 3)]);
        chat.repo.lastMessages.mockResolvedValue(new Map([
            [1, { messageId: 40, clientUuid: null, messageType: "comment", status: "sent", body: "", date: "2020-01-01 09:00:00" }],
            [3, { messageId: 41, clientUuid: null, messageType: "comment", status: "sent", body: "<p>words</p>", date: "2020-01-01 09:00:00" }],
        ]));
        chat.repo.pendingMessages.mockResolvedValue(new Map([[2, [{
            messageId: null, clientUuid: "P1", messageType: "comment", status: "pending", body: "<!-- erplibre-mobile:P1 -->", date: "2020-01-01 10:00:00",
        }]]]));
        chat.repo.attachmentsOf.mockImplementation(async (_c: string, channelId: number) => channelId === 1
            ? new Map([["m40", [{ name: "IMG_1.jpg", mimetype: "image/jpeg", voice: false }, { name: "b.pdf", mimetype: "application/pdf", voice: false }]]])
            : new Map([["uP1", [{ name: "Voice-2026-10-26-1.mp3", mimetype: "audio/mpeg", voice: true }]]]));
        const c = make(chat);
        await c.loadCache();
        expect(c.state.rows.map((r: any) => r.preview)).toEqual(["🖼️ IMG_1.jpg, 📎 b.pdf", "⏳ 🎤 Voice message", "words"]);
        expect(chat.repo.attachmentsOf.mock.calls).toEqual([["a", 1, [40], []], ["a", 2, [], ["P1"]]]);
    });

    it("a conversation with a draft shows it in place of its last message; unread and order stay", async () => {
        const chat = fakeChat(["a"], [
            chan("a", 1, { name: "Team", channelType: "group", unreadCounter: 2 }), chan("a", 2, { name: "Pair" }), chan("a", 3, { name: "Other" }),
        ]);
        chat.repo.lastMessages.mockResolvedValue(new Map([
            [1, { messageId: 40, clientUuid: null, messageType: "comment", status: "sent", body: "<p>last</p>", date: "2020-01-01 09:00:00" }],
            [2, { messageId: 41, clientUuid: null, messageType: "comment", status: "sent", body: "", date: "2020-01-01 09:00:00" }],
            [3, { messageId: 42, clientUuid: null, messageType: "comment", status: "sent", body: "<p>words</p>", date: "2020-01-01 09:00:00" }],
        ]));
        chat.repo.pendingMessages.mockResolvedValue(new Map([[3, [{
            messageId: null, clientUuid: "P3", messageType: "comment", status: "pending", body: "<p>on its way</p>", date: "2020-01-01 10:00:00",
        }]]]));
        chat.draftSummaries.mockResolvedValue(new Map([
            [1, { text: "see you\n  at " + "noon ".repeat(20), files: 1 }],
            [2, { text: "", files: 2 }],
            [3, { text: "and one more", files: 0 }],
        ]));
        const c = make(chat);
        await c.loadCache();
        expect(chat.draftSummaries).toHaveBeenCalledWith("a");
        const [team, pair, other] = c.state.rows;
        expect(team.preview.startsWith("Draft: see you at noon noon")).toBe(true);
        expect(team.preview.endsWith("…")).toBe(true);
        expect(team.preview.length).toBe("Draft: ".length + 80);
        expect(pair.preview).toBe("Draft: 📎 2");
        // A last message still on its way keeps its mark before the draft
        expect(other.preview).toBe("⏳ Draft: and one more");
        expect(c.state.rows.map((r: any) => [r.title, r.unread])).toEqual([["Team", 2], ["Pair", 0], ["Other", 0]]);
        // The draft stands for the files of a text-less last message: none are read
        expect(chat.repo.attachmentsOf).not.toHaveBeenCalled();
    });

    it("a conversation with an edit in progress reads « Editing » in place of its last message", async () => {
        const chat: any = fakeChat(["a"], [chan("a", 1, { name: "Team" })]);
        chat.draftSummaries.mockResolvedValue(new Map([[1, { text: "a new one", files: 0, editing: true }]]));
        const c = make(chat);
        await c.loadCache();
        expect(c.state.rows[0].preview).toBe("Editing");
    });

    it("the files of several conversations are read side by side, none for a message that is not a post", async () => {
        const chat = fakeChat(["a"], [chan("a", 1), chan("a", 2), chan("a", 3)]);
        chat.repo.lastMessages.mockResolvedValue(new Map([
            [1, { messageId: 40, clientUuid: null, status: "sent", messageType: "comment", body: "", date: "2020-01-01 09:00:00" }],
            [2, { messageId: 41, clientUuid: null, status: "sent", messageType: "comment", body: "", date: "2020-01-01 09:00:00" }],
            [3, { messageId: 42, clientUuid: null, status: "sent", messageType: "notification", body: "", date: "2020-01-01 09:00:00" }],
        ]));
        let started = 0;
        let release!: () => void;
        const gate = new Promise<void>((r) => { release = r; });
        chat.repo.attachmentsOf.mockImplementation(async (_c: string, channelId: number) => {
            started += 1;
            await gate;
            return new Map([["m" + (39 + channelId), [{ name: "f" + channelId + ".pdf", mimetype: "application/pdf", voice: false }]]]);
        });
        const c = make(chat);
        const loading = c.loadCache();
        for (let i = 0; i < 20; i++) await Promise.resolve();
        expect(started).toBe(2);
        release();
        await loading;
        expect(c.state.rows.map((r: any) => r.preview)).toEqual(["📎 f1.pdf", "📎 f2.pdf", ""]);
        expect(chat.repo.attachmentsOf).toHaveBeenCalledTimes(2);
    });

    it("a stale build for All never overwrites the chip B rows", async () => {
        const chat = fakeChat(["a", "b"], [chan("a", 1), chan("b", 2)]);
        let release!: () => void;
        const gate = new Promise<void>((r) => { release = r; });
        const orig = chat.conversations.getMockImplementation()!;
        chat.conversations.mockImplementationOnce(async (cfg?: string[]) => {
            await gate;
            return orig(cfg);
        });
        const c = make(chat);
        const first = c.loadCache();
        const second = c.onFilter("b");
        release();
        await Promise.all([first, second]);
        expect(c.state.rows.map((r: any) => r.configId)).toEqual(["b"]);
    });

    it("search filters title and preview", async () => {
        const chat = fakeChat(["a"], [chan("a", 1, { name: "Sales" }), chan("a", 2, { name: "Ops" })]);
        const c = make(chat);
        await c.loadCache();
        c.state.query = "sal";
        expect(c.visibleRows().map((r: any) => r.channelId)).toEqual([1]);
    });

    it("the list entry shows the counter", async () => {
        const chat: any = fakeChat(["a", "b"], [chan("a", 5), chan("b", 6)]);
        chat.repo.sourceState = vi.fn(async (id: string) => ({ selfPartnerId: 3, starredCounter: id === "a" ? 2 : 5 }));
        const c = make(chat);
        await c.loadCache();
        expect(c.starredTotal()).toBe(7);
        // The accounts shown: a filter keeps one
        await c.onFilter("b");
        expect(c.starredTotal()).toBe(5);
        const nav = vi.fn();
        c.navigate = nav;
        // The box opens on the accounts the counter counts
        c.onStarred();
        expect(nav).toHaveBeenLastCalledWith("/chat/starred?s=b");
        localStorage.setItem("app_lang", "fr");
        expect(c.starredLabel()).toBe("Favoris, 5");
        await c.onFilter(null);
        c.onStarred();
        expect(nav).toHaveBeenLastCalledWith("/chat/starred");
        const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "..", "components", "chat", "chat_list_component.ts"), "utf8");
        expect(source).toMatch(/class="chat-list__starred"/);
        expect(source).toMatch(/t-if="starredTotal\(\) > 0"/);
    });

    it("the inbox entry shows the counter", async () => {
        const chat: any = fakeChat(["a", "b"], [chan("a", 5), chan("b", 6)]);
        chat.repo.sourceState = vi.fn(async (id: string) => ({ selfPartnerId: 3, inboxCounter: id === "a" ? 3 : 4 }));
        const c = make(chat);
        await c.loadCache();
        expect(c.inboxTotal()).toBe(7);
        await c.onFilter("a");
        expect(c.inboxTotal()).toBe(3);
        const nav = vi.fn();
        c.navigate = nav;
        c.onInbox();
        expect(nav).toHaveBeenLastCalledWith("/chat/inbox?s=a");
        // The button says its count, the pill being hidden from the reader
        localStorage.setItem("app_lang", "fr");
        expect(c.inboxLabel()).toBe("Boîte de réception, 3");
        await c.onFilter(null);
        c.onInbox();
        expect(nav).toHaveBeenLastCalledWith("/chat/inbox");
        const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "..", "components", "chat", "chat_list_component.ts"), "utf8");
        // Above « ★ Favoris »
        expect(source.indexOf('class="chat-list__inbox"')).toBeGreaterThan(0);
        expect(source.indexOf('class="chat-list__inbox"')).toBeLessThan(source.indexOf('class="chat-list__starred"'));
        expect(source).toMatch(/t-if="inboxTotal\(\) > 0"/);
        expect(source).toMatch(/class="chat-list__inbox" t-att-aria-label="inboxLabel\(\)"/);
        expect(source).toMatch(/class="chat-list__starred" t-att-aria-label="starredLabel\(\)"/);
    });

    it("tapping a row navigates to the thread", async () => {
        const c = make(fakeChat(["a b"], [chan("a b", 5)]));
        await c.loadCache();
        const nav = vi.fn();
        c.navigate = nav;
        c.onRowClick(c.state.rows[0]);
        expect(nav).toHaveBeenCalledWith("/chat/a%20b/5");
    });
});

describe("HomeComponent chat badge", () => {
    it("home badge shows the unread total", async () => {
        stubLocale();
        const chat = fakeChat(["a", "b"], [], { a: 3, b: 4 });
        const h = new (HomeComponent as any)();
        h.env = { chatService: chat, eventBus: new EventBus() };
        Object.defineProperty(h, "chatService", { value: chat });
        h.setup();
        await h.loadChatUnread();
        expect(h.state.chatUnread).toBe(7);
    });

    it("CHAT_CHANGED refreshes the badge until unmounted", async () => {
        stubLocale();
        const chat = fakeChat(["a"], [], { a: 1 });
        const h = new (HomeComponent as any)();
        const bus = new EventBus();
        h.env = { eventBus: bus };
        Object.defineProperty(h, "chatService", { value: chat });
        h.setup();
        h.watchChat();
        await h.loadChatUnread();
        chat.unreadTotal.mockResolvedValue(9);
        bus.trigger(Events.CHAT_CHANGED);
        await new Promise((r) => setTimeout(r, 0));
        expect(h.state.chatUnread).toBe(9);
        h.unwatchChat();
        chat.unreadTotal.mockResolvedValue(2);
        bus.trigger(Events.CHAT_CHANGED);
        await new Promise((r) => setTimeout(r, 0));
        expect(h.state.chatUnread).toBe(9);
    });
});

describe("ChatListComponent cache warning", () => {
    it("is read at each build, not at each render, and opens the options", async () => {
        const chat: any = fakeChat(["a"], [chan("a", 1)]);
        chat.attachments = { warning: vi.fn().mockResolvedValue(true) };
        const c = make(chat);
        await c.loadCache();
        expect(c.state.cacheWarn).toBe(true);
        expect(chat.attachments.warning).toHaveBeenCalledTimes(1);
        c.visibleRows();
        c.visibleRows();
        expect(chat.attachments.warning).toHaveBeenCalledTimes(1);
        c.navigate = vi.fn();
        c.onCacheWarning();
        expect(c.navigate).toHaveBeenCalledWith("/options#chat");
        chat.attachments.warning.mockResolvedValue(false);
        await c.loadCache();
        expect(c.state.cacheWarn).toBe(false);
    });

    it("a failing read hides the warning", async () => {
        const chat: any = fakeChat(["a"], [chan("a", 1)]);
        chat.attachments = { warning: vi.fn().mockRejectedValue(new Error("db")) };
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const c = make(chat);
        await c.loadCache();
        expect(c.state.cacheWarn).toBe(false);
    });
});

describe("ChatListComponent search", () => {
    const hit = (p: any = {}) => ({
        configId: "a", channelId: 5, messageId: 60, clientUuid: null, authorPartnerId: 7, date: "2026-10-26 10:00:00",
        snippet: "un café", fileName: null, origin: "phone", ...p,
    });
    const empty = () => ({ conversations: [], people: [], joinable: [], messages: [], files: [], mailbox: [] });
    const typed = (c: any, value: string) => c.onQueryInput({ target: { value } } as any);

    function searching(answer: (ids: string[], term: string) => Promise<any> = async () => ({ ...empty(), messages: [hit()] })) {
        const chat: any = fakeChat(["a"], [chan("a", 5, { name: "Team" }), chan("a", 6, { name: "Café" })]);
        chat.search = { local: vi.fn(answer), server: vi.fn(async () => offlineAnswer()) };
        return chat;
    }
    const offlineAnswer = () => ({ hits: [], joinable: [], people: [], count: null, more: false, offline: true });

    afterEach(() => vi.useRealTimers());

    it("the list shows the results under two characters typed and the rows again when cleared", async () => {
        vi.useFakeTimers();
        const chat = searching();
        const c = make(chat);
        await c.loadCache();
        typed(c, "c");
        await vi.advanceTimersByTimeAsync(300);
        expect(chat.search.local).not.toHaveBeenCalled();
        expect(c.state.results).toBeNull();
        expect(c.visibleRows().map((r: any) => r.channelId)).toEqual([6]);
        typed(c, "ca");
        await vi.advanceTimersByTimeAsync(199);
        expect(chat.search.local).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(chat.search.local).toHaveBeenCalledWith(["a"], "ca");
        expect(c.state.results.messages).toHaveLength(1);
        expect(c.searchLabels().get("a:5")).toBe("Team");
        expect(c.searchLabels().get("a#p7")).toBe("Alice Roy");
        typed(c, "");
        expect(c.state.results).toBeNull();
        expect(c.visibleRows().map((r: any) => r.channelId)).toEqual([5, 6]);
    });

    it("a burst of keys searches once, and an older answer never replaces a newer one", async () => {
        vi.useFakeTimers();
        let release!: (v: any) => void;
        const chat = searching((_ids, term) => term === "caf"
            ? new Promise((r) => { release = r; })
            : Promise.resolve({ ...empty(), messages: [hit({ messageId: 61 })] }));
        const c = make(chat);
        await c.loadCache();
        typed(c, "ca");
        typed(c, "caf");
        await vi.advanceTimersByTimeAsync(200);
        expect(chat.search.local.mock.calls.map((x: any[]) => x[1])).toEqual(["caf"]);
        typed(c, "cafe");
        await vi.advanceTimersByTimeAsync(200);
        release({ ...empty(), messages: [hit({ messageId: 60 })] });
        await vi.advanceTimersByTimeAsync(0);
        expect(c.state.results.messages.map((h: any) => h.messageId)).toEqual([61]);
    });

    it("a hit navigates with ?m=, a pending one with ?u=", () => {
        const c = make(searching());
        c.navigate = vi.fn();
        c.onHit(hit());
        c.onHit(hit({ messageId: null, clientUuid: "u-1" }));
        expect(c.navigate.mock.calls).toEqual([["/chat/a/5?m=60"], ["/chat/a/5?u=u-1"]]);
    });

    it("a person opens the direct conversation, a conversation its thread", async () => {
        const chat = searching();
        chat.startDirect = vi.fn().mockResolvedValue({ configId: "a", channelId: 12 });
        const c = make(chat);
        await c.loadCache();
        c.navigate = vi.fn();
        await c.onSearchPerson("a", 7);
        expect(chat.startDirect).toHaveBeenCalledWith(expect.objectContaining({ configId: "a" }), 7, { background: true });
        c.onSearchConversation("a", 5);
        expect(c.navigate.mock.calls).toEqual([["/chat/a/12"], ["/chat/a/5"]]);
    });

    it("a mailbox search hit on a record opens like the inbox item", async () => {
        const chat = searching();
        // ChatInbox.openItem's rule: a mention at its message, a record's message its note
        chat.inbox = {
            openItem: vi.fn(async (_src: any, i: any, navigate: (url: string) => void) =>
                navigate(i.threadModel === "discuss.channel" ? "/chat/a/5?m=" + i.messageId : "/note/n-task")),
        };
        const c = make(chat);
        await c.loadCache();
        c.navigate = vi.fn();
        const item = { configId: "a", messageId: 90, threadModel: "discuss.channel", threadId: 5 };
        await c.onSearchMailbox(item);
        await c.onSearchMailbox({ ...item, messageId: 91, threadModel: "project.task" });
        expect(chat.inbox.openItem.mock.calls.map((a: any[]) => [a[0].configId, a[1].messageId])).toEqual([["a", 90], ["a", 91]]);
        expect(c.navigate.mock.calls).toEqual([["/chat/a/5?m=90"], ["/note/n-task"]]);
        // An account the phone no longer has opens nothing; a failure shows the action error
        await c.onSearchMailbox({ ...item, configId: "gone" });
        expect(chat.inbox.openItem).toHaveBeenCalledTimes(2);
        chat.inbox.openItem.mockRejectedValueOnce(new Error("no table"));
        await c.onSearchMailbox(item);
        expect(c.state.error).toBe("Could not do it. Try again.");
    });

    it("a filter change while the search runs drops the old filter's answer", async () => {
        vi.useFakeTimers();
        let release!: (v: any) => void;
        const chat = searching((ids) => ids.length === 2
            ? new Promise((r) => { release = r; })
            : Promise.resolve({ ...empty(), messages: [hit({ messageId: 61 })] }));
        chat.sources = vi.fn().mockResolvedValue([src("a"), src("b")]);
        const c = make(chat);
        await c.loadCache();
        typed(c, "ca");
        await vi.advanceTimersByTimeAsync(200);
        expect(chat.search.local).toHaveBeenCalledWith(["a", "b"], "ca");
        // The answer of « all servers » has not come yet: no results shown
        await c.onFilter("a");
        await vi.advanceTimersByTimeAsync(200);
        expect(chat.search.local).toHaveBeenLastCalledWith(["a"], "ca");
        release({ ...empty(), messages: [hit({ messageId: 60 })] });
        await vi.advanceTimersByTimeAsync(0);
        expect(c.state.results.messages.map((h: any) => h.messageId)).toEqual([61]);
    });

    it("server hits merge with the phone's, once each, and « More results » asks below the smallest server id", async () => {
        vi.useFakeTimers();
        const chat = searching(async () => ({ ...empty(), messages: [hit({ messageId: 60, date: "2026-10-26 10:00:00" })] }));
        const page = (hits: any[], p: any = {}) => ({
            hits, joinable: [], people: [], count: 5, more: true, offline: false,
            oldestId: hits.length ? Math.min(...hits.map((h) => h.messageId)) : null, scanned: hits.length, dropped: 0, ...p,
        });
        chat.search.server = vi.fn()
            .mockResolvedValueOnce(page([
                hit({ messageId: 62, date: "2026-10-26 11:00:00", origin: "server", snippet: "le café" }),
                hit({ messageId: 60, date: "2026-10-26 10:00:00", origin: "server" }),
                hit({ messageId: 58, date: "2026-10-26 08:00:00", origin: "server", fileName: "café.pdf", snippet: "café.pdf" }),
            ], {
                people: [{ partnerId: 9, name: "Zoé Démo" }],
                joinable: [{ channelId: 30, name: "#général-test", description: "", memberCount: 3, groupName: "" }],
            }))
            .mockResolvedValueOnce(page([hit({ messageId: 40, date: "2026-10-26 07:00:00", origin: "server" })]))
            .mockResolvedValueOnce(page([]));
        const c = make(chat);
        await c.loadCache();
        typed(c, "ca");
        await vi.advanceTimersByTimeAsync(200);
        expect(chat.search.server).toHaveBeenCalledWith(expect.objectContaining({ configId: "a" }), "ca", undefined);
        const shown = () => [
            c.state.results.messages.map((h: any) => [h.messageId, h.origin]),
            c.state.results.files.map((h: any) => [h.messageId, h.origin]),
        ];
        expect(shown()).toEqual([[[62, "server"], [60, "phone"]], [[58, "server"]]]);
        expect(c.state.results.people.map((p: any) => [p.configId, p.partner.name])).toEqual([["a", "Zoé Démo"]]);
        expect(c.state.results.joinable.map((j: any) => j.channel.channelId)).toEqual([30]);
        expect([c.state.server, c.state.serverCount, c.state.serverMore]).toEqual(["done", 5, true]);
        await c.onSearchMore();
        expect(chat.search.server).toHaveBeenLastCalledWith(expect.objectContaining({ configId: "a" }), "ca", 58);
        expect(shown()[0]).toEqual([[62, "server"], [60, "phone"], [40, "server"]]);
        // Four of five shown: Odoo's page may be short, so more is still offered
        expect(c.state.serverMore).toBe(true);
        await c.onSearchMore();
        expect(chat.search.server).toHaveBeenLastCalledWith(expect.objectContaining({ configId: "a" }), "ca", 40);
        expect([c.state.server, c.state.serverCount, c.state.serverMore]).toEqual(["done", 5, false]);
    });

    it("a page whose messages ChatSearch left out pages on past them and hides the server's count", async () => {
        vi.useFakeTimers();
        const chat = searching(async () => empty());
        const page = (hits: any[], p: any) => ({ hits, joinable: [], people: [], count: 40, more: true, offline: false, ...p });
        chat.search.server = vi.fn()
            .mockResolvedValueOnce(page([], { oldestId: 70, scanned: 30, dropped: 0 }))
            .mockResolvedValueOnce(page([hit({ messageId: 45, origin: "server" })], { oldestId: 41, scanned: 10, dropped: 9 }));
        const c = make(chat);
        await c.loadCache();
        typed(c, "ca");
        await vi.advanceTimersByTimeAsync(200);
        // Nothing left out yet: the count shows; a page of no shown hit still offers the next one
        expect([c.state.server, c.state.serverCount, c.state.serverMore]).toEqual(["done", 40, true]);
        await c.onSearchMore();
        expect(chat.search.server).toHaveBeenLastCalledWith(expect.objectContaining({ configId: "a" }), "ca", 70);
        // 40 of 40 held, nine left out: no next page, and no count the list would contradict
        expect(c.state.results.messages.map((h: any) => h.messageId)).toEqual([45]);
        expect([c.state.server, c.state.serverCount, c.state.serverMore]).toEqual(["done", null, false]);
    });

    it("an account whose next page is refused shows the server error status", async () => {
        vi.useFakeTimers();
        const chat = searching();
        chat.sources = vi.fn().mockResolvedValue([src("a"), src("b")]);
        const page = (configId: string, messageId: number) => ({
            hits: [hit({ configId, messageId, origin: "server" })], joinable: [], people: [], count: 4, more: true, offline: false,
            oldestId: messageId, scanned: 1, dropped: 0,
        });
        chat.search.server = vi.fn(async (s: any, _t: string, before?: number) => {
            if (before !== undefined && s.configId === "b") throw new Error("RPC (HTTP 500)");
            return page(s.configId, before === undefined ? 70 : 50);
        });
        const c = make(chat);
        await c.loadCache();
        typed(c, "ca");
        await vi.advanceTimersByTimeAsync(200);
        expect([c.state.server, c.state.serverCount, c.state.serverMore]).toEqual(["done", 8, true]);
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        await c.onSearchMore();
        warn.mockRestore();
        // a's page is shown; b's failure is said, and its next page is still offered
        expect(c.state.results.messages.filter((h: any) => h.messageId === 50).map((h: any) => h.configId)).toEqual(["a"]);
        expect(c.state.server).toBe("error");
        expect(c.state.serverMore).toBe(true);
    });

    it("offline the phone's results show with the server's status", async () => {
        vi.useFakeTimers();
        const chat = searching();
        const c = make(chat);
        await c.loadCache();
        typed(c, "ca");
        await vi.advanceTimersByTimeAsync(200);
        expect(c.state.results.messages).toHaveLength(1);
        expect([c.state.server, c.state.serverCount, c.state.serverMore]).toEqual(["offline", null, false]);
        chat.search.server = vi.fn(async () => { throw new Error("refused"); });
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        typed(c, "caf");
        await vi.advanceTimersByTimeAsync(200);
        warn.mockRestore();
        expect(c.state.server).toBe("error");
        expect(c.state.results.messages).toHaveLength(1);
    });
});

describe("ChatListComponent listening banner", () => {
    const A = "https://odoo.exemple.test|alice|demo";
    const withPush = (health: Record<string, unknown>) => {
        const chat: any = fakeChat(["a"], []);
        const native = fakeChatPushNative();
        native.health = health as any;
        chat.push = { native };
        chat.repo.pushRows = vi.fn().mockResolvedValue([]);
        return make(chat);
    };

    it("the banner names the http reason", async () => {
        const ntfy = (reason: string) => ({ url: "http://ntfy.exemple.test:8080", state: "error", reason, lastContactAt: 0, configIds: [A] });
        const refused = withPush({ ntfys: [ntfy("http_refused")] });
        await refused.loadListening();
        expect(refused.state.listeningText).toBe("The phone is not listening: http not allowed");
        const blocked = withPush({ ntfys: [ntfy("cleartext_blocked")] });
        await blocked.loadListening();
        expect(blocked.state.listeningText).toBe("The phone is not listening: http blocked by this version of the app");
    });

    it("several reasons are joined as the language writes a list", async () => {
        const ntfy = { url: "http://ntfy.exemple.test:8080", state: "error", reason: "http_refused", lastContactAt: 0, configIds: [A] };
        const c = withPush({ notificationsAllowed: false, ntfys: [ntfy] });
        await c.loadListening();
        expect(c.state.listeningText).toBe("The phone is not listening: notifications not allowed; http not allowed");
    });

    it("a tap on the banner opens the notification options", async () => {
        const c = withPush({ notificationsAllowed: false });
        const urls: string[] = [];
        c.env.eventBus.addEventListener(Events.ROUTER_NAVIGATION, (ev: any) => urls.push(ev.detail.url));
        await c.loadListening();
        expect(c.state.listeningText).toContain("notifications not allowed");
        c.onNotListening();
        expect(urls).toEqual(["/options#chat-notifications"]);
    });

    it("no banner when listening", async () => {
        const c = withPush({});
        await c.loadListening();
        expect([c.state.listeningText, c.state.listeningOff]).toEqual(["", false]);
    });

    it("level 5 shows the quiet line and no banner", async () => {
        const c = withPush({ level: 5, effectiveLevel: 5, notificationsAllowed: false });
        await c.loadListening();
        expect([c.state.listeningText, c.state.listeningOff]).toEqual(["", true]);
    });

    it("without native push neither shows", async () => {
        const c = make(fakeChat(["a"], []));
        await c.loadListening();
        expect([c.state.listeningText, c.state.listeningOff]).toEqual(["", false]);
    });

    it("an unreadable native state raises the banner with the unknown reason", async () => {
        const c = withPush({});
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        c.chatService.push.native.failNext("status");
        await c.loadListening();
        expect(c.state.listeningText).toBe("The phone is not listening: unexpected answer");
        const d = withPush({});
        d.chatService.repo.pushRows = vi.fn().mockRejectedValue(new Error("db"));
        await d.loadListening();
        warn.mockRestore();
        expect(d.state.listeningText).toBe("The phone is not listening: unexpected answer");
    });

    it("a hanging status does not delay the list refresh", async () => {
        const c = withPush({});
        c.chatService.push.native.status = () => new Promise(() => {});
        c.refreshOnline = vi.fn().mockResolvedValue(undefined);
        await c.start();
        expect(c.refreshOnline).toHaveBeenCalledTimes(1);
    });

    it("the banner is read again on a chat change and when the list shows again", async () => {
        vi.useFakeTimers();
        const c = withPush({});
        c.refreshOnline = vi.fn().mockResolvedValue(undefined);
        await c.start();
        const status = () => c.chatService.push.native.callsOf("status").length;
        const n = status();
        c._onChanged();
        await vi.advanceTimersByTimeAsync(300);
        expect(status()).toBeGreaterThan(n);
        const m = status();
        document.dispatchEvent(new Event("visibilitychange"));
        await vi.advanceTimersByTimeAsync(0);
        expect(status()).toBeGreaterThan(m);
        vi.useRealTimers();
    });
});
