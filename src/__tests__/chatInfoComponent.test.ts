// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { EventBus } from "@odoo/owl";

import { ChatInfoComponent, MUTE_CHOICES } from "../components/chat/chat_info_component";

function stubLocale() {
    const store: Record<string, string> = { app_lang: "en" };
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => { store[k] = v; },
        removeItem: (k: string) => { delete store[k]; },
    });
}

const channel = (p: any = {}) => ({
    configId: "a", channelId: 5, channelType: "group", name: "Team", description: "About",
    correspondentPartnerId: null, customChannelName: null, isEditable: true, isMember: true,
    needactionCounter: 0, groupBasedSubscription: false, parentChannelId: null, memberCount: 3,
    muteUntilDt: null, createOpId: null, createFailed: false, leftUnsent: false, ...p,
});
const member = (partnerId: number) => ({
    configId: "a", channelId: 5, memberId: partnerId, partnerId, seenMessageId: null,
    fetchedMessageId: null, isTyping: false, typingAt: null,
});
const people = [
    { partnerId: 1, name: "Me", imStatus: "online" },
    { partnerId: 7, name: "Alice Roy", imStatus: "online" },
    { partnerId: 8, name: "Bob", imStatus: "away" },
];
const carol = { partnerId: 9, name: "Carol", imStatus: null };

function fakeChat(ch: any = channel(), opts: { features?: any; global?: string | null; members?: any[]; general?: string | null } = {}) {
    const state: any = { ch };
    return {
        state,
        sources: vi.fn().mockResolvedValue([{ configId: "a", label: "Srv", creds: {} }]),
        members: vi.fn(async () => opts.members ?? [member(1), member(7), member(8)]),
        features: vi.fn().mockResolvedValue({ canRemoveMembers: false, idempotentCreate: false, ...opts.features }),
        realIdOf: vi.fn(async () => null),
        serverMajor: vi.fn((_configId: string): number | null => 18),
        discardCreate: vi.fn().mockResolvedValue(undefined),
        invite: vi.fn(async (s: any, id: number) => ({ configId: s.configId, channelId: id })),
        rename: vi.fn().mockResolvedValue(undefined),
        describe: vi.fn().mockResolvedValue(undefined),
        leave: vi.fn().mockResolvedValue(undefined),
        hide: vi.fn().mockResolvedValue(undefined),
        mute: vi.fn().mockResolvedValue(undefined),
        setNotify: vi.fn().mockResolvedValue(undefined),
        removeMember: vi.fn().mockResolvedValue(undefined),
        people: {
            inviteCandidates: vi.fn().mockResolvedValue({ partners: [carol, people[2]], count: 2, offline: false }),
            searchPeople: vi.fn().mockResolvedValue([carol, people[1]]),
            recentPeople: vi.fn().mockResolvedValue([carol, people[1]]),
        },
        repo: {
            channel: vi.fn(async () => state.ch),
            members: vi.fn(async () => opts.members ?? [member(1), member(7), member(8)]),
            partners: vi.fn().mockResolvedValue(people),
            sourceState: vi.fn().mockResolvedValue({
                selfPartnerId: 1, globalMuteUntil: opts.global ?? null, channelNotifications: opts.general === undefined ? "mentions" : opts.general,
            }),
        },
    };
}

function make(chat: any, ops: any[] = [], routeId = "5") {
    stubLocale();
    const c = new (ChatInfoComponent as any)();
    c.env = {
        eventBus: new EventBus(),
        router: { getRouteParams: () => new Map([["source", "a"], ["channelId", routeId]]) },
        databaseService: { getOutboxOpsForConfig: vi.fn().mockResolvedValue(ops) },
    };
    Object.defineProperty(c, "chatService", { value: chat });
    c.navigate = vi.fn();
    c.setup();
    return c;
}

async function opened(chat: any, ops: any[] = [], routeId = "5") {
    const c = make(chat, ops, routeId);
    await c.open();
    return c;
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const future = (ms: number) => new Date(Date.now() + ms).toISOString().slice(0, 19).replace("T", " ");

describe("ChatInfoComponent", () => {
    it("rename and description follow the type and the right", async () => {
        const cases: [any, boolean, boolean, boolean][] = [
            // channel type, isEditable, canRename, canDescribe
            [channel({ channelType: "channel", isEditable: true }), true, true, true],
            [channel({ channelType: "channel", isEditable: false }), false, false, true],
            [channel({ channelType: "group", isEditable: null }), false, false, true],
            [channel({ channelType: "chat", isEditable: false, correspondentPartnerId: 7 }), true, false, false],
        ];
        for (const [ch, rename, edit, shown] of cases) {
            const c = await opened(fakeChat(ch));
            expect(c.state.canRename, ch.channelType + ch.isEditable).toBe(rename);
            expect(c.state.canEditDescription).toBe(edit);
            expect(c.state.showDescription).toBe(shown && (edit || !!ch.description));
        }
    });

    it("a description is hidden when empty and not editable, and never shown for a chat", async () => {
        const hidden = await opened(fakeChat(channel({ isEditable: false, description: "" })));
        expect(hidden.state.showDescription).toBe(false);
        const chat = await opened(fakeChat(channel({ channelType: "chat", description: "x", correspondentPartnerId: 7 })));
        expect(chat.state.showDescription).toBe(false);
    });

    it("a channel is never renamed to nothing; a group may be, a chat saves its own label", async () => {
        const chan = fakeChat(channel({ channelType: "channel" }));
        const c1 = await opened(chan);
        c1.onEditName();
        c1.onNameInput({ target: { value: "  " } });
        expect(c1.state.nameValid).toBe(false);
        await c1.onSaveName();
        expect(chan.rename).not.toHaveBeenCalled();
        c1.onNameInput({ target: { value: " News " } });
        await c1.onSaveName();
        expect(chan.rename).toHaveBeenCalledWith(expect.objectContaining({ configId: "a" }), 5, "News");

        const grp = fakeChat();
        const c2 = await opened(grp);
        c2.onEditName();
        c2.onNameInput({ target: { value: "" } });
        expect(c2.state.nameValid).toBe(true);
        await c2.onSaveName();
        expect(grp.rename).toHaveBeenCalledWith(expect.anything(), 5, "");

        const dm = fakeChat(channel({ channelType: "chat", correspondentPartnerId: 7, customChannelName: "Al", isEditable: false }));
        const c3 = await opened(dm);
        c3.onEditName();
        expect(c3.state.nameValue).toBe("Al");
        c3.onNameInput({ target: { value: "Ally" } });
        await c3.onSaveName();
        expect(dm.rename).toHaveBeenCalledWith(expect.anything(), 5, "Ally");
        expect(c3.state.editName).toBe(false);
    });

    it("saves the description when editable", async () => {
        const chat = fakeChat();
        const c = await opened(chat);
        c.onDescriptionInput({ target: { value: "New text" } });
        await c.onSaveDescription();
        expect(chat.describe).toHaveBeenCalledWith(expect.anything(), 5, "New text");
    });

    it("a failed action shows the notice and does not reject", async () => {
        const chat = fakeChat();
        chat.rename.mockRejectedValue(new Error("no"));
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const c = await opened(chat);
        c.onEditName();
        await expect(c.onSaveName()).resolves.toBeUndefined();
        expect(c.state.error).toBe("Could not do it. Try again.");
    });

    it("members carry a presence and the remove control needs the module, a system user and someone else", async () => {
        const plain = await opened(fakeChat());
        expect(plain.state.members.map((m: any) => [m.name, m.presence, m.canRemove])).toEqual([
            ["Me", "online", false], ["Alice Roy", "online", false], ["Bob", "away", false],
        ]);
        const admin = await opened(fakeChat(channel(), { features: { canRemoveMembers: true } }));
        expect(admin.state.members.map((m: any) => m.canRemove)).toEqual([false, true, true]);
        const dm = await opened(fakeChat(channel({ channelType: "chat", correspondentPartnerId: 7 }), { features: { canRemoveMembers: true } }));
        expect(dm.state.members.some((m: any) => m.canRemove)).toBe(false);
    });

    it("removing asks first, then removes that person", async () => {
        const chat = fakeChat(channel(), { features: { canRemoveMembers: true } });
        const c = await opened(chat);
        const bob = c.state.members[2];
        const ask = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
        await c.onRemove(bob);
        expect(chat.removeMember).not.toHaveBeenCalled();
        await c.onRemove(bob);
        expect(ask.mock.calls[0][0]).toContain("Bob");
        expect(chat.removeMember).toHaveBeenCalledWith(expect.anything(), 5, 8);
    });

    it("leave is offered as Odoo's canLeave and asks for confirmation", async () => {
        const offered = async (p: any) => (await opened(fakeChat(channel(p)))).state.canLeave;
        expect(await offered({ channelType: "group" })).toBe(true);
        expect(await offered({ channelType: "channel" })).toBe(true);
        expect(await offered({ channelType: "channel", needactionCounter: 2 })).toBe(false);
        expect(await offered({ channelType: "channel", groupBasedSubscription: true })).toBe(false);
        expect(await offered({ channelType: "channel", parentChannelId: 3 })).toBe(false);
        expect(await offered({ channelType: "chat", correspondentPartnerId: 7 })).toBe(false);

        const chat = fakeChat(channel({ channelType: "channel" }));
        const c = await opened(chat);
        const ask = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
        await c.onLeave();
        expect(chat.leave).not.toHaveBeenCalled();
        await c.onLeave();
        expect(ask).toHaveBeenCalledTimes(2);
        expect(chat.leave).toHaveBeenCalledTimes(1);
        expect(c.navigate).toHaveBeenCalledWith("/chat");
    });

    it("a group asks for confirmation too; a chat hides without asking", async () => {
        const g = fakeChat();
        const cg = await opened(g);
        const ask = vi.spyOn(window, "confirm").mockReturnValue(true);
        await cg.onLeave();
        expect(ask).toHaveBeenCalledTimes(1);
        expect(g.leave).toHaveBeenCalled();

        ask.mockClear();
        const d = fakeChat(channel({ channelType: "chat", correspondentPartnerId: 7 }));
        const cd = await opened(d);
        expect(cd.state.canHide).toBe(true);
        expect(cd.state.canLeave).toBe(false);
        await cd.onHide();
        expect(ask).not.toHaveBeenCalled();
        expect(d.hide).toHaveBeenCalledWith(expect.anything(), 5);
        expect(cd.navigate).toHaveBeenCalledWith("/chat");
    });

    it("a refused leave stays on the screen with a notice", async () => {
        const chat = fakeChat();
        chat.leave.mockRejectedValue(new Error("no"));
        vi.spyOn(console, "warn").mockImplementation(() => {});
        vi.spyOn(window, "confirm").mockReturnValue(true);
        const c = await opened(chat);
        await c.onLeave();
        expect(c.navigate).not.toHaveBeenCalled();
        expect(c.state.error).not.toBe("");
    });

    it("offers the mute durations, and unmute only when muted", async () => {
        expect(MUTE_CHOICES.map((m) => m.minutes)).toEqual([15, 60, 180, 480, 1440, -1]);
        const chat = fakeChat();
        const c = await opened(chat);
        expect(c.state.canMute).toBe(true);
        expect(c.state.muteLabel).toBe("Not muted");
        expect(c.state.muted).toBe(false);
        await c.onMute(60);
        expect(chat.mute).toHaveBeenCalledWith(expect.anything(), 5, 60);
        await c.onMute(-1);
        expect(chat.mute).toHaveBeenLastCalledWith(expect.anything(), 5, -1);
        await c.onUnmute();
        expect(chat.mute).toHaveBeenLastCalledWith(expect.anything(), 5, false);
    });

    it("shows the date of a mute, or that it lasts until turned back on", async () => {
        const dated = await opened(fakeChat(channel({ muteUntilDt: future(3600000) })));
        expect(dated.state.muted).toBe(true);
        expect(dated.state.muteLabel).toMatch(/^Muted until /);
        expect(dated.state.muteLabel).not.toContain("turned back on");
        const forever = await opened(fakeChat(channel({ muteUntilDt: "9999-12-31 23:59:59" })));
        expect(forever.state.muteLabel).toBe("Muted until turned back on");
        const past = await opened(fakeChat(channel({ muteUntilDt: "2001-01-01 00:00:00" })));
        expect(past.state.muted).toBe(false);
    });

    it("hides the mute section under the global mute and says until when", async () => {
        const chat = fakeChat(channel(), { global: future(3600000) });
        const c = await opened(chat);
        expect(c.state.canMute).toBe(false);
        expect(c.state.globalMuteLabel).toMatch(/^All notifications are muted until /);
        const forever = await opened(fakeChat(channel(), { global: "9999-12-31 23:59:59" }));
        expect(forever.state.canMute).toBe(false);
        expect(forever.state.globalMuteLabel).toContain("turned back on");
        const expired = await opened(fakeChat(channel(), { global: "2001-01-01 00:00:00" }));
        expect(expired.state.canMute).toBe(true);
        expect(expired.state.globalMuteLabel).toBe("");
    });

    it("the conversation chooser shows for a channel only", async () => {
        const chat = fakeChat(channel({ channelType: "channel", customNotifications: "no_notif" }));
        const c = await opened(chat);
        expect(c.state.canNotify).toBe(true);
        expect(c.state.notify).toBe("no_notif");
        expect(c.notifyChoices.map((n: any) => n.value)).toEqual([null, "all", "mentions", "no_notif"]);
        // The default names the general setting it follows
        expect(c.notifyLabel(c.notifyChoices[0])).toBe("Default (Mentions only)");
        expect(c.notifyLabel(c.notifyChoices[3])).toBe("Nothing");
        await c.onNotify("all");
        expect(chat.setNotify).toHaveBeenCalledWith("a", 5, "all");
        await c.onNotify(null);
        expect(chat.setNotify).toHaveBeenLastCalledWith("a", 5, null);
        // Under the global mute too: Odoo's setting is not the mute
        const muted = await opened(fakeChat(channel({ channelType: "channel" }), { global: "9999-12-31 23:59:59", general: null }));
        expect(muted.state.canNotify).toBe(true);
        expect(muted.state.notify).toBeNull();
        expect(muted.notifyLabel(muted.notifyChoices[0])).toBe("Default");
        const group = await opened(fakeChat(channel({ channelType: "group" })));
        expect(group.state.canNotify).toBe(false);
        expect(group.state.canMute).toBe(true);
    });

    it("a chat shows mute only", async () => {
        const c = await opened(fakeChat(channel({ channelType: "chat", correspondentPartnerId: 7 })));
        expect(c.state.canMute).toBe(true);
        expect(c.state.canNotify).toBe(false);
    });

    it("invites into a group through the server's candidates and stays", async () => {
        const chat = fakeChat();
        const c = await opened(chat);
        expect(c.state.canInvite).toBe(true);
        await c.onInviteOpen();
        expect(chat.people.inviteCandidates).toHaveBeenCalledWith(expect.anything(), 5, "");
        expect(c.state.candidates.map((p: any) => p.name)).toEqual(["Carol"]);
        c.onPick(c.state.candidates[0]);
        await c.onInviteGo();
        expect(chat.invite).toHaveBeenCalledWith(expect.anything(), 5, [9]);
        expect(c.navigate).not.toHaveBeenCalled();
        expect(c.state.inviting).toBe(false);
    });

    it("a refused candidate search shows the notice", async () => {
        const chat = fakeChat(channel({ channelType: "channel" }));
        chat.people.inviteCandidates.mockRejectedValue(new Error("denied"));
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const c = await opened(chat);
        await c.onInviteOpen();
        expect(c.state.error).toBe("Could not do it. Try again.");
    });

    it("inviting into a chat searches people and opens the group created", async () => {
        const chat = fakeChat(channel({ channelType: "chat", correspondentPartnerId: 7 }));
        chat.invite.mockResolvedValue({ configId: "a|u", channelId: -4 });
        const c = await opened(chat);
        expect(c.state.canInvite).toBe(true);
        await c.onInviteOpen();
        expect(chat.people.recentPeople).toHaveBeenCalled();
        expect(chat.people.inviteCandidates).not.toHaveBeenCalled();
        c.onPick(c.state.candidates[0]);
        await c.onInviteGo();
        expect(chat.invite).toHaveBeenCalledWith(expect.anything(), 5, [9]);
        expect(c.navigate).toHaveBeenCalledWith("/chat/a%7Cu/-4");
    });

    it("a conversation being created is managed as the user's, its creator edits it, and it can be given up", async () => {
        const ch = channel({ channelId: -5, createOpId: "op1", isEditable: null });
        const chat = fakeChat(ch);
        const pending = await opened(chat, [{ id: "op1", kind: "chat.create", status: "pending", params: {} }], "-5");
        expect(pending.state.create).toBe("pending");
        expect(pending.state).toMatchObject({
            canRename: true, canEditDescription: true, canInvite: true, canMute: true, canLeave: true, canCancelCreate: true,
        });
        // Removing someone waits for a conversation the server knows
        expect(pending.state.members.every((m: any) => !m.canRemove)).toBe(true);
        pending.onEditName();
        pending.onNameInput({ target: { value: "Renamed" } });
        await pending.onSaveName();
        expect(chat.rename).toHaveBeenCalledWith(expect.anything(), -5, "Renamed");
        await pending.onMute(60);
        expect(chat.mute).toHaveBeenCalledWith(expect.anything(), -5, 60);
        const ask = vi.spyOn(window, "confirm").mockReturnValue(true);
        await pending.onLeave();
        expect(chat.leave).toHaveBeenCalledWith(expect.anything(), -5);
        await pending.onCancelCreate();
        expect(ask).toHaveBeenCalledTimes(2);
        expect(chat.discardCreate).toHaveBeenCalledWith("a", -5);

        // On the wire: kept, as the server may be making it
        const running = await opened(fakeChat(ch), [{ id: "op1", kind: "chat.create", status: "running", params: {} }], "-5");
        expect(running.state.canCancelCreate).toBe(false);
        expect(running.state.canRename).toBe(true);
    });

    it("cancel the creation is offered only before the create was sent", async () => {
        const ch = channel({ channelId: -5, createOpId: "op1", isEditable: null });
        const sentAt = "2026-10-25T10:00:00.000Z";
        const op = (status: string, params: any) => [{ id: "op1", kind: "chat.create", status, params }];
        const unsent = await opened(fakeChat(ch), op("pending", {}), "-5");
        expect(unsent.state).toMatchObject({ canCancelCreate: true, canLeave: true });
        // The send may have reached the server: Leave is the action, queued behind the create
        const sent = await opened(fakeChat(ch), op("pending", { createSentAt: sentAt }), "-5");
        expect(sent.state).toMatchObject({ canCancelCreate: false, canLeave: true });
        const amb = await opened(fakeChat(ch), op("blocked", { blockedReason: "ambiguous", createSentAt: sentAt }), "-5");
        expect(amb.state.canCancelCreate).toBe(true);
        const refused = await opened(fakeChat(channel({ channelId: -5, createFailed: true })), [], "-5");
        expect(refused.state).toMatchObject({ create: "failed", canCancelCreate: true });
    });

    it("a stale createOpId without its op offers no cancel", async () => {
        const ch = channel({ channelId: -5, createOpId: "gone", isEditable: null });
        const c = await opened(fakeChat(ch), [{ id: "other", kind: "chat.create", status: "pending", params: {} }], "-5");
        expect(c.state.create).toBe("pending");
        expect(c.state.canCancelCreate).toBe(false);
    });

    it("a join under way says so and keeps the server's edit right", async () => {
        const ch = channel({ channelType: "channel", createOpId: "op2", isEditable: null });
        const c = await opened(fakeChat(ch), [{ id: "op2", kind: "chat.join", status: "pending", params: {} }]);
        expect(c.state.create).toBe("joining");
        expect(c.state).toMatchObject({ canRename: false, canMute: true, canLeave: true, canCancelCreate: false });
    });

    it("an ambiguous create is not managed and can be given up", async () => {
        const ch = channel({ channelId: 5, createOpId: "op1" });
        const chat = fakeChat(ch);
        const amb = await opened(chat, [{ id: "op1", kind: "chat.create", status: "blocked", params: { blockedReason: "ambiguous" } }]);
        expect(amb.state.create).toBe("ambiguous");
        expect(amb.state).toMatchObject({ canLeave: false, canMute: false, canInvite: false, canRename: false, canCancelCreate: true });
        const ask = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
        await amb.onCancelCreate();
        expect(chat.discardCreate).not.toHaveBeenCalled();
        await amb.onCancelCreate();
        expect(ask).toHaveBeenCalledTimes(2);
        expect(chat.discardCreate).toHaveBeenCalledWith("a", 5);
        expect(amb.navigate).toHaveBeenCalledWith("/chat");
    });

    it("a refused create can be dismissed", async () => {
        const chat = fakeChat(channel({ createFailed: true }));
        const c = await opened(chat);
        expect(c.state.create).toBe("failed");
        vi.spyOn(window, "confirm").mockReturnValue(true);
        await c.onCancelCreate();
        expect(chat.discardCreate).toHaveBeenCalled();
    });

    it("a conversation that is gone says so", async () => {
        const chat = fakeChat(null);
        const c = await opened(chat);
        expect(c.state.found).toBe(false);
    });
});

describe("ChatInfoComponent opened at a part", () => {
    afterEach(() => window.history.replaceState({}, "", "/"));

    it("?s=invite opens the invite once, and the query leaves the history entry", async () => {
        window.history.replaceState({ k: 1 }, "", "/chat/a/5/info?s=invite");
        const chat = fakeChat();
        const c = await opened(chat);
        expect(c.state.inviting).toBe(true);
        expect(c.state.asked).toBe("invite");
        expect(chat.people.inviteCandidates).toHaveBeenCalledTimes(1);
        expect(window.location.pathname + window.location.search).toBe("/chat/a/5/info");
        expect(window.history.state).toEqual({ k: 1 });
        // Taken once: a refresh opens nothing again
        c.onInviteClose();
        await c.refresh();
        await c.openAsked();
        expect(c.state.inviting).toBe(false);
    });

    it("?s=invite opens nothing where the user may not invite", async () => {
        window.history.replaceState({}, "", "/chat/a/5/info?s=invite");
        const c = await opened(fakeChat(channel({ isMember: false })));
        expect(c.state.inviting).toBe(false);
        expect(c.state.asked).toBe("");
    });

    it("?s=notify marks the notification settings; an unknown part is ignored", async () => {
        window.history.replaceState({}, "", "/chat/a/5/info?s=notify");
        const c = await opened(fakeChat(channel({ channelType: "channel" })));
        expect(c.state.asked).toBe("notify");
        expect(c.state.inviting).toBe(false);
        window.history.replaceState({}, "", "/chat/a/5/info?s=delete");
        const other = await opened(fakeChat());
        expect(other.state.asked).toBe("");
        expect(window.location.search).toBe("?s=delete");
    });
});

describe("ChatInfoComponent attachment space", () => {
    function withCache(bytes: number) {
        const chat: any = fakeChat();
        chat.attachments = { space: vi.fn(async () => bytes), clear: vi.fn().mockResolvedValue(undefined) };
        return chat;
    }

    it("shows the space of this conversation, asked with its account", async () => {
        const chat = withCache(5 * 1024 * 1024);
        const c = await opened(chat);
        expect(chat.attachments.space).toHaveBeenCalledWith("a", 5);
        expect(c.state.spaceText).toBe("5\u00a0MB");
    });

    it("clearing asks, says unsent files stay, then clears this conversation only", async () => {
        const chat = withCache(1024);
        const c = await opened(chat);
        const ask = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
        await c.onClearSpace();
        expect(chat.attachments.clear).not.toHaveBeenCalled();
        await c.onClearSpace();
        expect(ask.mock.calls[0][0]).toMatch(/not sent/);
        expect(chat.attachments.clear).toHaveBeenCalledWith({ configId: "a", channelId: 5 });
    });

    it("a failing space read leaves the screen usable", async () => {
        const chat = withCache(0);
        chat.attachments.space = vi.fn().mockRejectedValue(new Error("db"));
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const c = await opened(chat);
        expect(c.state.found).toBe(true);
        expect(c.state.error).toBe("");
    });
});

describe("ChatInfoComponent member card", () => {
    const withProfiles = (chat: any) => {
        chat.profiles = {
            cached: vi.fn(async () => null), read: vi.fn(async () => ({ profile: null, offline: false })), avatarUrl: vi.fn(async () => null),
        };
        chat.startDirect = vi.fn(async () => ({ configId: "a", channelId: 40 }));
        return chat;
    };

    it("a member's name opens their card, the user's own as self; one card at a time", async () => {
        const chat = withProfiles(fakeChat());
        const c = await opened(chat);
        const alice = c.state.members.find((m: any) => m.partnerId === 7);
        c.openProfile(alice);
        expect(c.state.profile).toEqual({ configId: "a", partnerId: 7, name: "Alice Roy", self: false });
        await c.profileSheet.read();
        expect(chat.profiles.read).toHaveBeenCalledWith(expect.objectContaining({ configId: "a" }), 7);
        c.openProfile(c.state.members.find((m: any) => m.isSelf));
        expect(c.state.profile.partnerId).toBe(7);
        c.closeProfile();
        c.openProfile(c.state.members.find((m: any) => m.isSelf));
        expect(c.state.profile).toMatchObject({ partnerId: 1, self: true });
        // No message to oneself
        await c.onProfileWrite();
        expect(chat.startDirect).not.toHaveBeenCalled();
        expect(c.callKinds()).toEqual({ voice: false, video: false });
        expect(chat.serverMajor).toHaveBeenCalledWith("a");
    });

    it("« Écrire un message » opens the person's direct chat; a refusal shows the notice", async () => {
        const chat = withProfiles(fakeChat());
        const c = await opened(chat);
        c.openProfile(c.state.members.find((m: any) => m.partnerId === 8));
        await c.onProfileWrite();
        expect(chat.startDirect).toHaveBeenCalledWith(expect.objectContaining({ configId: "a" }), 8, { background: true });
        expect(c.state.profile).toBeNull();
        expect(c.navigate).toHaveBeenCalledWith("/chat/a/40");
        chat.startDirect.mockRejectedValueOnce(new Error("refused"));
        vi.spyOn(console, "warn").mockImplementation(() => {});
        c.openProfile(c.state.members.find((m: any) => m.partnerId === 8));
        await c.onProfileWrite();
        expect(c.state.profile).not.toBeNull();
        expect(c.state.error).toBe("Could not do it. Try again.");
    });
});

describe("ChatInfoComponent mounted", () => {
    // The suite's Owl stub renders nothing: this block imports the screen again over the real Owl
    afterEach(() => {
        document.body.innerHTML = "";
        vi.doUnmock("@odoo/owl");
        vi.resetModules();
    });

    it("?s=notify scrolls to the first notification setting shown and marks the settings", async () => {
        vi.doMock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
        vi.resetModules();
        const owl = await import("@odoo/owl");
        const { ChatInfoComponent: Mounted } = await import("../components/chat/chat_info_component");
        stubLocale();
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const scrolled: string[] = [];
        (Element.prototype as any).scrollIntoView = function () { scrolled.push(this.className); };
        window.history.replaceState({}, "", "/chat/a/5/info?s=notify");
        const chat: any = fakeChat(channel({ channelType: "channel" }));
        chat.attachments = { space: vi.fn(async () => 0), clear: vi.fn() };
        const host = document.createElement("div");
        document.body.appendChild(host);
        const env = {
            eventBus: new owl.EventBus(),
            router: { getRouteParams: () => new Map([["source", "a"], ["channelId", "5"]]) },
            databaseService: { getOutboxOpsForConfig: vi.fn().mockResolvedValue([]) },
            syncService: { chat },
        };
        const c: any = await owl.mount(Mounted as any, host, { env } as any);
        await vi.waitFor(() => expect(scrolled).toHaveLength(1));
        const asked = [...host.querySelectorAll<HTMLElement>(".chat-info__section--asked")];
        // The mute (first) and Odoo's setting of the channel
        expect(asked.map((e) => e.querySelector(".chat-info__title")?.textContent)).toEqual(["Notifications", "This channel (Odoo's setting)"]);
        expect(scrolled[0]).toContain("chat-info__section--asked");
        expect(host.querySelector("[data-anchor=notify]")).toBe(asked[0]);
        c.__owl__.app.destroy();
        delete (Element.prototype as any).scrollIntoView;
        window.history.replaceState({}, "", "/");
    });

    it("the conversation chooser marks the channel's value on screen and follows a change", async () => {
        vi.doMock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
        vi.resetModules();
        const owl = await import("@odoo/owl");
        const { ChatInfoComponent: Mounted } = await import("../components/chat/chat_info_component");
        stubLocale();
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const chat: any = fakeChat(channel({ channelType: "channel", customNotifications: "no_notif" }));
        chat.attachments = { space: vi.fn(async () => 0), clear: vi.fn() };
        const host = document.createElement("div");
        document.body.appendChild(host);
        const env = {
            eventBus: new owl.EventBus(),
            router: { getRouteParams: () => new Map([["source", "a"], ["channelId", "5"]]) },
            databaseService: { getOutboxOpsForConfig: vi.fn().mockResolvedValue([]) },
            syncService: { chat },
        };
        const c: any = await owl.mount(Mounted as any, host, { env } as any);
        const radios = () => [...host.querySelectorAll<HTMLElement>(".chat-info__mutes[role=radiogroup] [role=radio]")];
        const marked = () => radios().map((b) => [b.textContent, b.classList.contains("chat-info__btn--on"), b.getAttribute("aria-checked")]);
        await vi.waitFor(() => expect(radios()).toHaveLength(4));
        expect(marked()).toEqual([
            ["Default (Mentions only)", false, "false"],
            ["All messages", false, "false"],
            ["Mentions only", false, "false"],
            ["Nothing", true, "true"],
        ]);
        // A change made in the browser reaches the cache, then the screen
        chat.state.ch = channel({ channelType: "channel", customNotifications: "all" });
        await c.refresh();
        await vi.waitFor(() => expect(marked().map((m) => m[1])).toEqual([false, true, false, false]));
        // Default is a value of its own: only its button is marked
        chat.state.ch = channel({ channelType: "channel", customNotifications: null });
        await c.refresh();
        await vi.waitFor(() => expect(marked().map((m) => m[1])).toEqual([true, false, false, false]));
        c.__owl__.app.destroy();
    });
    it("a member's name is a button that opens their card over the window", async () => {
        vi.doMock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
        vi.resetModules();
        const owl = await import("@odoo/owl");
        const { ChatInfoComponent: Mounted } = await import("../components/chat/chat_info_component");
        stubLocale();
        window.history.replaceState({}, "", "/chat/a/5/info");
        const chat: any = fakeChat();
        chat.attachments = { space: vi.fn(async () => 0), clear: vi.fn() };
        chat.profiles = {
            cached: vi.fn(async () => ({ partnerId: 8, name: "Bob", imStatus: "away", details: null })),
            read: vi.fn(async () => ({ profile: null, offline: true })),
            avatarUrl: vi.fn(async () => null),
        };
        const host = document.createElement("div");
        document.body.appendChild(host);
        const env = {
            eventBus: new owl.EventBus(),
            router: { getRouteParams: () => new Map([["source", "a"], ["channelId", "5"]]) },
            databaseService: { getOutboxOpsForConfig: vi.fn().mockResolvedValue([]) },
            syncService: { chat },
        };
        const c: any = await owl.mount(Mounted as any, host, { env } as any);
        const names = await vi.waitFor(() => {
            const all = [...host.querySelectorAll<HTMLButtonElement>("button.chat-info__member-name")];
            expect(all).toHaveLength(3);
            return all;
        });
        expect(names[2].getAttribute("aria-label")).toBe("Open the profile of Bob");
        names[2].click();
        await vi.waitFor(() => expect(host.querySelector(".chat-sheet--fixed .chat-profile__offline")).not.toBeNull());
        expect(host.querySelector(".chat-profile__presence")!.textContent!.trim()).toBe("Away");
        expect(host.querySelector(".chat-profile__write")).not.toBeNull();
        c.__owl__.app.destroy();
        window.history.replaceState({}, "", "/");
    });
});
