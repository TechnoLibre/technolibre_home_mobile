import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
    ELSEWHERE_MS,
    IDLE,
    RECONNECT_MS,
    RING_MS,
    WAIT_MS,
    WITHDRAWN_MS,
    reduce,
    type CallEffect,
    type CallEvent,
    type CallSnapshot,
} from "../services/chat/call/callMachine";
import { parseRtcStore } from "../services/chat/call/callProtocol";

type Result = { state: CallSnapshot; effects: CallEffect[] };
type ChannelType = "chat" | "group" | "channel";

const FIXTURES = resolve(dirname(fileURLToPath(import.meta.url)), "fixtures", "call");

/** One captured golden of fixtures/call/, read by its name. */
function fixture(name: string): any {
    return JSON.parse(readFileSync(resolve(FIXTURES, `${name}.json`), "utf-8"));
}

const CONFIG = "acct-1";
const CHANNEL = 3;
const SELF_MEMBER = 7;
const INVITER = 4;
const OTHER = 41;

/** Applies the events in turn; the result is the last event's. */
function run(s: CallSnapshot, ...events: CallEvent[]): Result {
    let r: Result = { state: s, effects: [] };
    for (const e of events) r = reduce(r.state, e);
    return r;
}

function routes(r: Result): string[] {
    return r.effects.flatMap((e) => (e.kind === "rpc" ? [e.route] : []));
}

function notices(r: Result): string[] {
    return r.effects.flatMap((e) => (e.kind === "notice" ? [e.what] : []));
}

/** Native commands as `op`, `op:state` or `op:cause`. */
function natives(r: Result): string[] {
    return r.effects.flatMap((e) => {
        if (e.kind !== "native") return [];
        const arg = e.state ?? e.cause;
        return [arg ? `${e.op}:${arg}` : e.op];
    });
}

function media(r: Result): string[] {
    return r.effects.flatMap((e) => (e.kind === "media" ? [e.op] : []));
}

/** Mesh commands as `op` or `op:id,id`. */
function mesh(r: Result): string[] {
    return r.effects.flatMap((e) => {
        if (e.kind !== "mesh") return [];
        return [e.ids ? `${e.op}:${e.ids.join(",")}` : e.op];
    });
}

/** Timer commands as `name:ms`, `name:null` when cancelled. */
function timers(r: Result): string[] {
    return r.effects.flatMap((e) => (e.kind === "timer" ? [`${e.name}:${e.ms}`] : []));
}

/** The member_ids of each cancel_call_invitation, `null` for « every member ». */
function cancels(r: Result): (number[] | null)[] {
    return r.effects.flatMap((e) => (e.kind === "rpc" && e.route === "cancel_call_invitation" ? [e.memberIds] : []));
}

/** The effects' kinds in order, `rpc:<route>` for an rpc. */
function order(r: Result): string[] {
    return r.effects.map((e) => (e.kind === "rpc" ? `rpc:${e.route}` : e.kind));
}

const ALL_TIMERS_CANCELLED = ["ring:null", "wait:null", "reconnect:null", "elsewhere:null", "withdrawn:null"];

function invite(over: Partial<Extract<CallEvent, { type: "invite" }>> = {}): CallEvent {
    return {
        type: "invite",
        configId: CONFIG,
        channelId: CHANNEL,
        channelType: "chat",
        invitingSessionId: INVITER,
        selfMemberId: SELF_MEMBER,
        name: "Bench peer",
        silent: false,
        ...over,
    };
}

function start(channelType: ChannelType = "chat", channelId = CHANNEL): CallEvent {
    return { type: "start", configId: CONFIG, channelId, channelType, name: "Bench peer" };
}

function joinedEv(remoteIds: number[], sfu = false, selfSessionId = 5): CallEvent {
    return { type: "joined", selfSessionId, remoteIds, sfu };
}

const ringing = (over: Partial<Extract<CallEvent, { type: "invite" }>> = {}) => reduce(IDLE, invite(over)).state;
const joining = (t: ChannelType = "chat") => reduce(IDLE, start(t)).state;
const waiting = (t: ChannelType = "chat") => run(joining(t), joinedEv([])).state;
const connecting = (t: ChannelType = "chat") => run(joining(t), joinedEv([OTHER])).state;
const active = (t: ChannelType = "chat") => run(connecting(t), { type: "peerUp", id: OTHER }).state;
const held = (t: ChannelType = "chat") => run(active(t), { type: "hold" }).state;
const reconnecting = (t: ChannelType = "chat") => run(active(t), { type: "busLost" }).state;

/** Checks the effects every end shares, after the ones its cause adds. */
function expectEnded(r: Result, cause: string): void {
    expect(r.state.phase).toBe("idle");
    expect(r.state.cause).toBe(cause);
    expect(r.state.channelId).toBeNull();
    expect(r.state.selfSessionId).toBeNull();
    expect(mesh(r)).toEqual(["close"]);
    expect(media(r)).toEqual(["stop"]);
    expect(natives(r)).toEqual([`end:${cause}`]);
    expect(timers(r)).toEqual(ALL_TIMERS_CANCELLED);
}

describe("idle", () => {
    it("IDLE holds no call", () => {
        expect(IDLE).toMatchObject({
            phase: "idle", configId: null, channelId: null, channelType: null, name: "",
            invitingSessionId: null, selfMemberId: null, selfSessionId: null, remoteIds: [],
            everRemote: false, everActive: false, busDown: false, peersFailing: false,
            muted: false, silent: false, cause: null,
        });
        expect([RING_MS, WAIT_MS, RECONNECT_MS, ELSEWHERE_MS, WITHDRAWN_MS])
            .toEqual([30_000, 60_000, 60_000, 2_000, 2_000]);
    });

    it("an invitation rings: the native incoming call and the ring timer", () => {
        const r = reduce(IDLE, invite({ silent: true }));
        expect(r.state).toMatchObject({
            phase: "ringing", configId: CONFIG, channelId: CHANNEL, channelType: "chat", name: "Bench peer",
            invitingSessionId: INVITER, selfMemberId: SELF_MEMBER, selfSessionId: null, silent: true, cause: null,
        });
        expect(natives(r)).toEqual(["reportIncoming"]);
        expect(timers(r)).toEqual([`ring:${RING_MS}`]);
        expect(routes(r)).toEqual([]);
    });

    it("a start asks the microphone, places the native call, then join_call", () => {
        const r = reduce(IDLE, start("group", 9));
        expect(r.state).toMatchObject({
            phase: "joining", configId: CONFIG, channelId: 9, channelType: "group",
            invitingSessionId: null, selfSessionId: null, muted: false,
        });
        expect(order(r)).toEqual(["media", "native", "rpc:join_call"]);
        expect(media(r)).toEqual(["start"]);
        expect(natives(r)).toEqual(["startOutgoing"]);
    });

    it("an event of no call does nothing and drops the last end's cause", () => {
        const ended = run(ringing(), { type: "decline" }).state;
        expect(ended.cause).toBe("rejected");
        for (const e of [
            { type: "hangup" }, { type: "answer" }, { type: "ringTimeout" }, { type: "peerUp", id: 2 },
            { type: "sessionsAdded", ids: [2] }, { type: "mute", muted: true }, { type: "busLost" },
        ] as CallEvent[]) {
            const r = reduce(ended, e);
            expect(r.effects).toEqual([]);
            expect(r.state).toEqual(IDLE);
        }
    });
});

describe("ringing", () => {
    it("answer joins: ring timer cancelled, microphone, native connecting, join_call", () => {
        const r = reduce(ringing(), { type: "answer" });
        expect(r.state.phase).toBe("joining");
        expect(r.state.invitingSessionId).toBe(INVITER);
        expect(order(r)).toEqual(["timer", "media", "native", "rpc:join_call"]);
        expect(timers(r)).toEqual(["ring:null"]);
        expect(natives(r)).toEqual(["setState:connecting"]);
    });

    it("decline sends cancel_call_invitation and never leave_call", () => {
        const r = reduce(ringing(), { type: "decline" });
        expect(routes(r)).toEqual(["cancel_call_invitation"]);
        expect(cancels(r)).toEqual([[SELF_MEMBER]]);
        expect(r.state.cause).toBe("rejected");
        expectEnded(r, "rejected");
    });

    it("decline, missed or busy without the own member id sends no cancel: an empty list cancels everyone's", () => {
        const s = ringing({ selfMemberId: null });
        for (const e of [{ type: "decline" }, { type: "ringTimeout" }, { type: "telecomRefused" }] as CallEvent[]) {
            const r = reduce(s, e);
            expect(routes(r)).toEqual([]);
            expect(r.state.phase).toBe("idle");
        }
    });

    it("a hangup while ringing is a decline", () => {
        const r = reduce(ringing(), { type: "hangup" });
        expect(routes(r)).toEqual(["cancel_call_invitation"]);
        expect(r.state.cause).toBe("rejected");
    });

    it("ring timeout is missed: cancel only, missed notice", () => {
        const r = reduce(ringing(), { type: "ringTimeout" });
        expect(routes(r)).toEqual(["cancel_call_invitation"]);
        expect(cancels(r)).toEqual([[SELF_MEMBER]]);
        expect(notices(r)).toEqual(["missed"]);
        expectEnded(r, "missed");
        expect(order(r)).toEqual(["rpc:cancel_call_invitation", "mesh", "media", "native", "notice",
            "timer", "timer", "timer", "timer", "timer"]);
    });

    it("cleared then own session from another device within 2 s → answered_elsewhere, no leave_call", () => {
        const a = reduce(ringing(), { type: "inviteCleared" });
        expect(a.state.phase).toBe("ringing");
        expect(timers(a)).toEqual(["ring:null", `elsewhere:${ELSEWHERE_MS}`]);
        const b = reduce(a.state, { type: "sessionsAdded", ids: [OTHER], ownElsewhere: true });
        expect(b.state.cause).toBe("answered_elsewhere");
        expect(routes(b)).toEqual([]);
        expectEnded(b, "answered_elsewhere");
    });

    it("an own session elsewhere before the clear also ends answered_elsewhere", () => {
        const r = reduce(ringing(), { type: "sessionsAdded", ids: [OTHER], ownElsewhere: true });
        expect(r.state.cause).toBe("answered_elsewhere");
        expect(routes(r)).toEqual([]);
    });

    it("cleared and nothing within 2 s → cancelled", () => {
        const r = run(ringing(), { type: "inviteCleared" }, { type: "elsewhereTimeout" });
        expect(routes(r)).toEqual([]);
        expect(notices(r)).toEqual([]);
        expectEnded(r, "cancelled");
    });

    it("in the 2 s window an answer and a late ring timeout do nothing", () => {
        const cleared = run(ringing(), { type: "inviteCleared" }).state;
        for (const e of [{ type: "answer" }, { type: "ringTimeout" }] as CallEvent[]) {
            const r = reduce(cleared, e);
            expect(r.effects).toEqual([]);
            expect(r.state).toEqual(cleared);
        }
    });

    it("a new invitation of the same call in the window rings again", () => {
        const cleared = run(ringing(), { type: "inviteCleared" }).state;
        const r = reduce(cleared, invite({ invitingSessionId: 8 }));
        expect(r.state.phase).toBe("ringing");
        expect(r.state.invitingSessionId).toBe(8);
        expect(timers(r)).toEqual(["elsewhere:null", `ring:${RING_MS}`]);
        expect(natives(r)).toEqual([]);
    });

    it("the same invitation twice (bus and push) rings once", () => {
        const s = ringing();
        const r = reduce(s, invite());
        expect(r.effects).toEqual([]);
        expect(r.state).toEqual(s);
    });

    it("the inviting session deleted → cancelled at once, no rpc", () => {
        const r = reduce(ringing(), { type: "sessionsRemoved", ids: [INVITER] });
        expect(routes(r)).toEqual([]);
        expectEnded(r, "cancelled");
    });

    it("another session removed or added keeps ringing", () => {
        const s = ringing();
        expect(reduce(s, { type: "sessionsRemoved", ids: [99] }).state).toEqual(s);
        expect(reduce(s, { type: "sessionsAdded", ids: [99] }).state).toEqual(s);
    });

    it("telecom refused while ringing → busy, declined", () => {
        const r = reduce(ringing(), { type: "telecomRefused" });
        expect(routes(r)).toEqual(["cancel_call_invitation"]);
        expect(cancels(r)).toEqual([[SELF_MEMBER]]);
        expectEnded(r, "busy");
    });
});

describe("joining", () => {
    it("joined alone → waiting: mesh ready, native dialing, wait timer in a chat", () => {
        const r = reduce(joining(), joinedEv([]));
        expect(r.state).toMatchObject({ phase: "waiting", selfSessionId: 5, remoteIds: [], everRemote: false });
        expect(mesh(r)).toEqual(["connect:"]);
        expect(natives(r)).toEqual(["setState:dialing"]);
        expect(timers(r)).toEqual([`wait:${WAIT_MS}`]);
    });

    it("joined alone in a group or a channel waits without a timer", () => {
        for (const t of ["group", "channel"] as const) {
            const r = reduce(joining(t), joinedEv([]));
            expect(r.state.phase).toBe("waiting");
            expect(timers(r)).toEqual([]);
        }
    });

    it("an answered call that finds nobody does not dial", () => {
        const r = run(ringing(), { type: "answer" }, joinedEv([]));
        expect(r.state.phase).toBe("waiting");
        expect(natives(r)).toEqual([]);
    });

    it("joined with others → connecting: mesh connect to them, native connecting", () => {
        const r = reduce(joining(), joinedEv([OTHER, 42]));
        expect(r.state).toMatchObject({ phase: "connecting", remoteIds: [OTHER, 42], everRemote: true });
        expect(mesh(r)).toEqual([`connect:${OTHER},42`]);
        expect(natives(r)).toEqual(["setState:connecting"]);
        expect(routes(r)).toEqual([]);
    });

    it("sessions announced before join_call returns are recorded; the joiner offers only to join_call's", () => {
        const r = run(joining(), { type: "sessionsAdded", ids: [42] }, joinedEv([OTHER, 5]));
        expect(r.state.remoteIds).toEqual([42, OTHER]);
        expect(mesh(r)).toEqual([`connect:${OTHER}`]);
        // Only later arrivals: connecting, and they offer to the app.
        const late = run(joining(), { type: "sessionsAdded", ids: [42] }, joinedEv([]));
        expect(late.state).toMatchObject({ phase: "connecting", remoteIds: [42] });
        expect(mesh(late)).toEqual(["connect:"]);
    });

    it("joined with serverInfo → sfu_unsupported, leave_call, sfu notice", () => {
        const r = reduce(joining(), joinedEv([OTHER], true));
        expect(routes(r)).toEqual(["leave_call"]);
        expect(notices(r)).toEqual(["sfu"]);
        expectEnded(r, "sfu_unsupported");
    });

    it("join failed → error, nothing to leave", () => {
        const r = reduce(joining(), { type: "joinFailed" });
        expect(routes(r)).toEqual([]);
        expect(notices(r)).toEqual(["error"]);
        expectEnded(r, "error");
    });

    it("permission denied before join → ended error with no rpc and no native start", () => {
        const r = reduce(joining(), { type: "permissionDenied" });
        expect(routes(r)).toEqual([]);
        expect(natives(r)).not.toContain("startOutgoing");
        expect(natives(r)).not.toContain("reportIncoming");
        expect(notices(r)).toEqual(["mic_denied"]);
        expectEnded(r, "error");
    });

    it("an answered call ending before its session cancels its own invitation, never leave_call", () => {
        const answered = run(ringing(), { type: "answer" }).state;
        for (const e of [{ type: "permissionDenied" }, { type: "joinFailed" }, { type: "telecomRefused" },
            { type: "hangup" }] as CallEvent[]) {
            const r = reduce(answered, e);
            expect(routes(r)).toEqual(["cancel_call_invitation"]);
            expect(cancels(r)).toEqual([[SELF_MEMBER]]);
            expect(r.state.phase).toBe("idle");
        }
        const unknown = run(ringing({ selfMemberId: null }), { type: "answer" }, { type: "permissionDenied" });
        expect(routes(unknown)).toEqual([]);
    });

    it("a mute before the session exists stays local", () => {
        const r = reduce(joining(), { type: "mute", muted: true });
        expect(r.state.muted).toBe(true);
        expect(media(r)).toEqual(["mute"]);
        expect(natives(r)).toEqual(["setMuted"]);
        expect(routes(r)).toEqual([]);
    });

    it("an own session ended while no session is known is not ours", () => {
        const s = joining();
        const r = reduce(s, { type: "ownSessionEnded" });
        expect(r.effects).toEqual([]);
        expect(r.state).toEqual(s);
    });

    it("a second start while a call is live changes nothing", () => {
        for (const s of [joining(), active(), ringing()]) {
            const r = reduce(s, start("group", 9));
            expect(r.effects).toEqual([]);
            expect(r.state).toEqual(s);
        }
    });
});

describe("waiting", () => {
    it("a remote session added → connecting, wait timer cancelled; the arrival offers, the mesh only records it", () => {
        const r = reduce(waiting(), { type: "sessionsAdded", ids: [OTHER] });
        expect(r.state).toMatchObject({ phase: "connecting", remoteIds: [OTHER], everRemote: true });
        expect(mesh(r)).toEqual([`add:${OTHER}`]);
        expect(natives(r)).toEqual(["setState:connecting"]);
        expect(timers(r)).toEqual(["wait:null", "withdrawn:null"]);
    });

    it("chat waiting: invitations withdrawn and nobody ever joined → no_answer (cancel then leave)", () => {
        const w = reduce(waiting(), { type: "invitationsWithdrawn" });
        expect(w.state.phase).toBe("waiting");
        expect(w.effects).toEqual([{ kind: "timer", name: "withdrawn", ms: WITHDRAWN_MS }]);
        const r = reduce(w.state, { type: "withdrawnTimeout" });
        expect(routes(r)).toEqual(["cancel_call_invitation", "leave_call"]);
        expect(cancels(r)).toEqual([null]);
        expectEnded(r, "no_answer");
    });

    it("withdrawn then the callee's session within 2 s → connecting, no rpc (join_call cancels before it creates)", () => {
        const r = run(waiting(), { type: "invitationsWithdrawn" }, { type: "sessionsAdded", ids: [OTHER] });
        expect(r.state.phase).toBe("connecting");
        expect(routes(r)).toEqual([]);
        expect(timers(r)).toContain("withdrawn:null");
        const late = reduce(r.state, { type: "withdrawnTimeout" });
        expect(late.effects).toEqual([]);
        expect(late.state.phase).toBe("connecting");
    });

    it("invitations withdrawn in a group, or after someone joined, keep waiting", () => {
        const g = waiting("group");
        expect(reduce(g, { type: "invitationsWithdrawn" }).state).toEqual(g);
        const back = run(connecting(), { type: "sessionsRemoved", ids: [OTHER] }).state;
        expect(back.phase).toBe("waiting");
        const r = reduce(back, { type: "invitationsWithdrawn" });
        expect(r.effects).toEqual([]);
        expect(r.state.phase).toBe("waiting");
    });

    it("waiting 60 s → no_answer", () => {
        const r = reduce(waiting(), { type: "waitTimeout" });
        expect(routes(r)).toEqual(["cancel_call_invitation", "leave_call"]);
        expect(cancels(r)).toEqual([null]);
        expectEnded(r, "no_answer");
    });

    it("hangup while waiting leaves: local", () => {
        const r = reduce(waiting(), { type: "hangup" });
        expect(routes(r)).toEqual(["leave_call"]);
        expectEnded(r, "local");
    });
});

describe("connecting", () => {
    it("first peerUp moves connecting → active and native setState active", () => {
        const r = reduce(connecting(), { type: "peerUp", id: OTHER });
        expect(r.state).toMatchObject({ phase: "active", everActive: true });
        expect(natives(r)).toEqual(["setState:active"]);
        expect(reduce(r.state, { type: "peerUp", id: 42 }).effects).toEqual([]);
    });

    it("every peer failing while connecting arms the 60 s; never connected → network", () => {
        const f = reduce(connecting(), { type: "allPeersFailing" });
        expect(f.state).toMatchObject({ phase: "connecting", peersFailing: true });
        expect(timers(f)).toEqual([`reconnect:${RECONNECT_MS}`]);
        const gone = reduce(f.state, { type: "reconnectTimeout" });
        expect(routes(gone)).toEqual(["leave_call"]);
        expectEnded(gone, "network");
        const up = reduce(f.state, { type: "peerUp", id: OTHER });
        expect(up.state).toMatchObject({ phase: "active", peersFailing: false });
        expect(timers(up)).toEqual(["reconnect:null"]);
    });

    it("the first peer up with the bus down is reconnecting, its timer kept", () => {
        const r = run(connecting(), { type: "busLost" }, { type: "peerUp", id: OTHER });
        expect(r.state).toMatchObject({ phase: "reconnecting", everActive: true, busDown: true });
        expect(timers(r)).toEqual([]);
        expect(reduce(r.state, { type: "busBack" }).state.phase).toBe("active");
    });

    it("the only other session leaving before any peer came up goes back to waiting", () => {
        const r = reduce(connecting(), { type: "sessionsRemoved", ids: [OTHER] });
        expect(r.state).toMatchObject({ phase: "waiting", remoteIds: [] });
        expect(mesh(r)).toEqual([`remove:${OTHER}`]);
        expect(timers(r)).toEqual([`wait:${WAIT_MS}`]);
        expect(routes(r)).toEqual([]);
    });
});

describe("active", () => {
    it("chat: other session leaves after active → remote; group stays active", () => {
        const r = reduce(active(), { type: "sessionsRemoved", ids: [OTHER] });
        expect(routes(r)).toEqual(["leave_call"]);
        expectEnded(r, "remote");
        const g = reduce(active("group"), { type: "sessionsRemoved", ids: [OTHER] });
        expect(g.state).toMatchObject({ phase: "active", remoteIds: [] });
        expect(mesh(g)).toEqual([`remove:${OTHER}`]);
        expect(routes(g)).toEqual([]);
    });

    it("sessions added while active join the mesh", () => {
        const r = reduce(active("group"), { type: "sessionsAdded", ids: [42, OTHER] });
        expect(r.state.remoteIds).toEqual([OTHER, 42]);
        expect(mesh(r)).toEqual(["add:42"]);
    });

    it("own session ended → kicked, no leave_call", () => {
        const r = reduce(active(), { type: "ownSessionEnded" });
        expect(routes(r)).toEqual([]);
        expect(notices(r)).toEqual(["kicked"]);
        expectEnded(r, "kicked");
    });

    it("sfu hot swap → sfu_unsupported with leave_call", () => {
        const r = reduce(active(), { type: "sfuHotSwap" });
        expect(routes(r)).toEqual(["leave_call"]);
        expect(notices(r)).toEqual(["sfu"]);
        expectEnded(r, "sfu_unsupported");
    });

    it("hangup ends local, leave_call first", () => {
        const r = reduce(active(), { type: "hangup" });
        expect(order(r)).toEqual(["rpc:leave_call", "mesh", "media", "native",
            "timer", "timer", "timer", "timer", "timer"]);
        expectEnded(r, "local");
    });

    it("mute toggles the track, Telecom and the session; the same value twice does nothing", () => {
        const r = reduce(active(), { type: "mute", muted: true });
        expect(r.state.muted).toBe(true);
        expect(media(r)).toEqual(["mute"]);
        expect(natives(r)).toEqual(["setMuted"]);
        expect(routes(r)).toEqual(["update_and_broadcast"]);
        expect(reduce(r.state, { type: "mute", muted: true }).effects).toEqual([]);
        expect(media(reduce(r.state, { type: "mute", muted: false }))).toEqual(["unmute"]);
    });

    it("telecom refused once joined → busy with leave_call", () => {
        const r = reduce(active(), { type: "telecomRefused" });
        expect(routes(r)).toEqual(["leave_call"]);
        expectEnded(r, "busy");
    });

    it("invite while active → busy_invite notice, state unchanged", () => {
        const s = active();
        const r = reduce(s, invite({ channelId: 9, invitingSessionId: 70 }));
        expect(notices(r)).toEqual(["busy_invite"]);
        expect(r.effects).toHaveLength(1);
        expect(r.state).toEqual(s);
    });
});

describe("held", () => {
    it("hold mutes mic and remote and sends update_and_broadcast; unhold restores", () => {
        const h = reduce(active(), { type: "hold" });
        expect(h.state.phase).toBe("held");
        expect(media(h)).toEqual(["hold"]);
        expect(natives(h)).toEqual(["setState:held"]);
        expect(routes(h)).toEqual(["update_and_broadcast"]);
        const u = reduce(h.state, { type: "unhold" });
        expect(u.state.phase).toBe("active");
        expect(media(u)).toEqual(["unhold"]);
        expect(natives(u)).toEqual(["setState:active"]);
        expect(routes(u)).toEqual(["update_and_broadcast"]);
    });

    it("a mute while held is kept for the unhold", () => {
        const r = reduce(held(), { type: "mute", muted: true });
        expect(r.state).toMatchObject({ phase: "held", muted: true });
        expect(media(r)).toEqual(["mute"]);
    });

    it("hangup while held leaves", () => {
        const r = reduce(held(), { type: "hangup" });
        expect(routes(r)).toEqual(["leave_call"]);
        expectEnded(r, "local");
    });
});

describe("reconnecting", () => {
    it("busLost then busBack within 60 s → active; reconnectTimeout → network with leave_call", () => {
        const lost = reduce(active(), { type: "busLost" });
        expect(lost.state.phase).toBe("reconnecting");
        expect(timers(lost)).toEqual([`reconnect:${RECONNECT_MS}`]);
        expect(routes(lost)).toEqual([]);
        expect(mesh(lost)).toEqual([]);
        const back = reduce(lost.state, { type: "busBack" });
        expect(back.state.phase).toBe("active");
        expect(timers(back)).toEqual(["reconnect:null"]);
        const gone = reduce(lost.state, { type: "reconnectTimeout" });
        expect(routes(gone)).toEqual(["leave_call"]);
        expectEnded(gone, "network");
    });

    it("every peer failing reconnects too, and their recovery ends it", () => {
        const r = reduce(active("group"), { type: "allPeersFailing" });
        expect(r.state.phase).toBe("reconnecting");
        expect(timers(r)).toEqual([`reconnect:${RECONNECT_MS}`]);
        expect(reduce(r.state, { type: "peersRecovered" }).state.phase).toBe("active");
    });

    it("a second loss while reconnecting does not restart the 60 s", () => {
        const r = reduce(reconnecting(), { type: "allPeersFailing" });
        expect(r.effects).toEqual([]);
        expect(r.state.phase).toBe("reconnecting");
    });

    it("reconnecting ends only once the bus and the peers are both back", () => {
        const both = run(reconnecting(), { type: "allPeersFailing" }, { type: "busBack" });
        expect(both.state).toMatchObject({ phase: "reconnecting", busDown: false, peersFailing: true });
        expect(both.effects).toEqual([]);
        const gone = reduce(both.state, { type: "reconnectTimeout" });
        expect(routes(gone)).toEqual(["leave_call"]);
        expectEnded(gone, "network");
        const back = reduce(both.state, { type: "peersRecovered" });
        expect(back.state.phase).toBe("active");
        expect(timers(back)).toEqual(["reconnect:null"]);
    });

    it("a loss while held runs the 60 s; unhold while still lost is reconnecting", () => {
        const lost = reduce(held(), { type: "busLost" });
        expect(lost.state).toMatchObject({ phase: "held", busDown: true });
        expect(timers(lost)).toEqual([`reconnect:${RECONNECT_MS}`]);
        const u = reduce(lost.state, { type: "unhold" });
        expect(u.state.phase).toBe("reconnecting");
        expect(timers(u)).toEqual([]);
        const healed = run(lost.state, { type: "busBack" }, { type: "unhold" });
        expect(healed.state.phase).toBe("active");
    });

    it("a stale reconnect timeout of a call that recovered does nothing", () => {
        const back = run(reconnecting(), { type: "busBack" }).state;
        const r = reduce(back, { type: "reconnectTimeout" });
        expect(r.effects).toEqual([]);
        expect(r.state.phase).toBe("active");
    });

    it("the other session leaving while reconnecting in a chat ends remote", () => {
        const r = reduce(reconnecting(), { type: "sessionsRemoved", ids: [OTHER] });
        expect(routes(r)).toEqual(["leave_call"]);
        expectEnded(r, "remote");
    });
});

describe("ended", () => {
    it("ended cancels every timer", () => {
        const cases: [CallSnapshot, CallEvent][] = [
            [ringing(), { type: "decline" }],
            [ringing(), { type: "ringTimeout" }],
            [joining(), { type: "joinFailed" }],
            [waiting(), { type: "waitTimeout" }],
            [active(), { type: "hangup" }],
            [reconnecting(), { type: "reconnectTimeout" }],
            [held(), { type: "ownSessionEnded" }],
        ];
        for (const [s, e] of cases) {
            const r = reduce(s, e);
            expect(r.state.phase).toBe("idle");
            expect(timers(r)).toEqual(ALL_TIMERS_CANCELLED);
            expect(order(r).slice(-5)).toEqual(["timer", "timer", "timer", "timer", "timer"]);
        }
    });

    it("joined after hangup is ignored", () => {
        const gone = run(joining(), { type: "hangup" });
        expect(routes(gone)).toEqual([]);
        expectEnded(gone, "local");
        const late = reduce(gone.state, joinedEv([OTHER]));
        expect(late.effects).toEqual([]);
        expect(late.state).toMatchObject({ phase: "idle", selfSessionId: null, channelId: null });
    });

    it("a timer or join result of an ended call does nothing", () => {
        const gone = run(active(), { type: "hangup" }).state;
        for (const e of [
            { type: "joinFailed" }, { type: "ringTimeout" }, { type: "waitTimeout" },
            { type: "reconnectTimeout" }, { type: "elsewhereTimeout" },
        ] as CallEvent[]) {
            const r = reduce(gone, e);
            expect(r.effects).toEqual([]);
            expect(r.state.phase).toBe("idle");
        }
    });

    it("telecom refused → busy: decline when ringing, leave when joined", () => {
        expect(routes(reduce(ringing(), { type: "telecomRefused" }))).toEqual(["cancel_call_invitation"]);
        expect(routes(reduce(waiting(), { type: "telecomRefused" }))).toEqual(["leave_call"]);
        const early = reduce(joining(), { type: "telecomRefused" });
        expect(routes(early)).toEqual([]);
        expectEnded(early, "busy");
    });

    it("a new call after an end starts from a clean snapshot", () => {
        const gone = run(active(), { type: "mute", muted: true }, { type: "hangup" }).state;
        const r = reduce(gone, invite({ channelId: 9 }));
        expect(r.state).toMatchObject({
            phase: "ringing", channelId: 9, muted: false, everActive: false, everRemote: false,
            remoteIds: [], cause: null,
        });
    });
});

describe("a one-to-one call driven by the captured goldens", () => {
    it("invited, answered, connected, then the caller leaves → remote", () => {
        const inviting = parseRtcStore(fixture("record_insert_inviting").payload).channels[0];
        expect(inviting.inviting).toBeTruthy();
        const caller = inviting.inviting as Exclude<typeof inviting.inviting, false | undefined>;
        const rang = reduce(IDLE, invite({
            channelId: inviting.channelId, invitingSessionId: caller.sessionId, name: caller.name,
        }));
        expect(rang.state).toMatchObject({ phase: "ringing", channelId: 3, invitingSessionId: 4, name: "Bench peer" });

        const answered = reduce(rang.state, { type: "answer" });
        const store = parseRtcStore(fixture("join_call_second").response.result);
        const self = store.rtc!.selfSessionId!;
        const others = store.channels[0].add.map((x) => x.sessionId).filter((id) => id !== self);
        const joined = reduce(answered.state, { type: "joined", selfSessionId: self, remoteIds: others, sfu: false });
        expect(joined.state).toMatchObject({ phase: "connecting", selfSessionId: 5, remoteIds: [4] });

        const up = reduce(joined.state, { type: "peerUp", id: 4 });
        expect(up.state.phase).toBe("active");

        const removed = parseRtcStore(fixture("record_insert_rtc_delete").payload).channels[0].remove;
        const left = reduce(up.state, { type: "sessionsRemoved", ids: removed });
        expect(routes(left)).toEqual(["leave_call"]);
        expectEnded(left, "remote");
    });

    it("the cleared invitation of the capture opens the answered-elsewhere window", () => {
        const cleared = parseRtcStore(fixture("record_insert_inviting_cleared").payload).channels[0];
        expect(cleared.inviting).toBe(false);
        const r = reduce(ringing(), { type: "inviteCleared" });
        expect(r.state).toMatchObject({ phase: "ringing", invitingSessionId: null });
        expect(timers(r)).toContain(`elsewhere:${ELSEWHERE_MS}`);
    });
});
