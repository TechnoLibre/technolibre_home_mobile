/**
 * The lifecycle of the app's one call, as a pure reducer: `reduce(state,
 * event)` gives the next snapshot and the commands to run, in order. No
 * I/O and no clock: timers are commands too, so the whole lifecycle is
 * tested on plain values. The call service runs the effects one after the
 * other on its ops chain and feeds back what happens (rpc results, bus
 * deltas, Telecom callbacks, timer expiries) as events.
 *
 * The phases follow the spec's table: `idle` → `ringing` (an invitation) or
 * `joining` (a local start) → `waiting` (joined, alone) → `connecting` (a
 * remote session known) → `active` (a peer up) ⇄ `held` / `reconnecting`.
 * Every end goes through `end()`, which leaves the snapshot `IDLE` with
 * its cause until the next event.
 *
 * A joined call is degraded while the bus is down or every peer fails
 * (`busDown`, `peersFailing`): `active` turns `reconnecting`, and the call
 * leaves `reconnecting` only once both are clear. The reconnect timer runs
 * from the moment the call became degraded, whatever the phase, so a call
 * that never recovers ends `network`.
 */

/** A phase of the call. `ended` is never stored: an end gives `idle` with a cause. */
export type CallPhase =
    | "idle"
    | "ringing"
    | "joining"
    | "waiting"
    | "connecting"
    | "active"
    | "held"
    | "reconnecting"
    | "ended";

/** Why a call ended; Telecom's `DisconnectCause` is mapped from it natively. */
export type EndCause =
    | "local"
    | "remote"
    | "no_answer"
    | "rejected"
    | "missed"
    | "cancelled"
    | "answered_elsewhere"
    | "kicked"
    | "network"
    | "error"
    | "sfu_unsupported"
    | "busy";

export type CallChannelType = "chat" | "group" | "channel";

/**
 * The app's call. `invitingSessionId` is set for a call that came from an
 * invitation; while `ringing` it turns null when the server clears the
 * invitation, which opens the answered-elsewhere window. `selfMemberId` is
 * the own channel member, when the invitation named it: the only member a
 * decline may cancel. `remoteIds` are the other rtc sessions of the
 * channel; `everRemote` and `everActive` remember whether one was ever
 * there and whether a peer ever came up. `busDown` and `peersFailing` are
 * the two causes of a degraded call, each set and cleared by its events.
 */
export interface CallSnapshot {
    phase: CallPhase;
    configId: string | null;
    channelId: number | null;
    channelType: CallChannelType | null;
    name: string;
    invitingSessionId: number | null;
    selfMemberId: number | null;
    selfSessionId: number | null;
    remoteIds: number[];
    everRemote: boolean;
    everActive: boolean;
    busDown: boolean;
    peersFailing: boolean;
    muted: boolean;
    silent: boolean;
    cause: EndCause | null;
}

/** No call. */
export const IDLE: Readonly<CallSnapshot> = Object.freeze({
    phase: "idle",
    configId: null,
    channelId: null,
    channelType: null,
    name: "",
    invitingSessionId: null,
    selfMemberId: null,
    selfSessionId: null,
    remoteIds: [],
    everRemote: false,
    everActive: false,
    busDown: false,
    peersFailing: false,
    muted: false,
    silent: false,
    cause: null,
});

export type CallEvent =
    | {
        type: "invite";
        configId: string;
        channelId: number;
        channelType: CallChannelType;
        invitingSessionId: number;
        selfMemberId: number | null;
        name: string;
        silent: boolean;
    }
    | { type: "inviteCleared" }
    | { type: "start"; configId: string; channelId: number; channelType: CallChannelType; name: string }
    | { type: "answer" }
    | { type: "decline" }
    | { type: "ringTimeout" }
    | { type: "joined"; selfSessionId: number; remoteIds: number[]; sfu: boolean }
    | { type: "joinFailed" }
    | { type: "sessionsAdded"; ids: number[]; ownElsewhere?: boolean }
    | { type: "sessionsRemoved"; ids: number[] }
    | { type: "invitationsWithdrawn" }
    | { type: "waitTimeout" }
    | { type: "elsewhereTimeout" }
    | { type: "withdrawnTimeout" }
    | { type: "peerUp"; id: number }
    | { type: "allPeersFailing" }
    | { type: "peersRecovered" }
    | { type: "busLost" }
    | { type: "busBack" }
    | { type: "reconnectTimeout" }
    | { type: "ownSessionEnded" }
    | { type: "hold" }
    | { type: "unhold" }
    | { type: "mute"; muted: boolean }
    | { type: "hangup" }
    | { type: "sfuHotSwap" }
    | { type: "telecomRefused" }
    | { type: "permissionDenied" };

export type CallTimerName = "ring" | "wait" | "reconnect" | "elsewhere" | "withdrawn";

/**
 * A command for the call service. Route and native parameters come from
 * a snapshot: the one `reduce` returns, or, for the effects of an end,
 * the one the event was applied to (the returned one is `IDLE`). A timer
 * with `ms: null` is cancelled.
 *
 * `cancel_call_invitation` carries its `member_ids`: the own member for a
 * decline, `null` (every pending invitation of the channel, as the route
 * reads an absent list) only for a caller giving up. Mesh `connect` opens
 * the mesh and offers to `ids`, the sessions join_call returned: the joiner
 * offers, as in Odoo. `add` only records sessions that joined later; each
 * of them offers to the app itself, and an offer back would collide with
 * it. `remove` closes the sessions' connections.
 */
export type CallEffect =
    | { kind: "rpc"; route: "join_call" | "leave_call" | "update_and_broadcast" }
    | { kind: "rpc"; route: "cancel_call_invitation"; memberIds: number[] | null }
    | {
        kind: "native";
        op: "startOutgoing" | "reportIncoming" | "setState" | "setMuted" | "end";
        state?: "dialing" | "connecting" | "active" | "held";
        cause?: EndCause;
    }
    | { kind: "media"; op: "start" | "stop" | "mute" | "unmute" | "hold" | "unhold" }
    | { kind: "mesh"; op: "connect" | "add" | "remove" | "close"; ids?: number[] }
    | { kind: "timer"; name: CallTimerName; ms: number | null }
    | { kind: "notice"; what: "missed" | "sfu" | "kicked" | "busy_invite" | "mic_denied" | "error" };

/** How long an invitation rings before it is missed. */
export const RING_MS = 30_000;
/** How long a one-to-one call waits for the other side once joined. */
export const WAIT_MS = 60_000;
/** How long a lost bus or failing peers may take to recover before the call ends. */
export const RECONNECT_MS = 60_000;
/** After an invitation is cleared, how long an own session elsewhere still means « answered elsewhere ». */
export const ELSEWHERE_MS = 2_000;
/**
 * How long a caller alone in a chat waits, once the invitations are
 * withdrawn, for the callee's session. Odoo's join_call cancels the
 * joiner's invitation before it creates its session, so an answer reaches
 * the caller as the withdrawal first and the new session in a second
 * notification; a decline is the withdrawal alone.
 */
export const WITHDRAWN_MS = 2_000;

const TIMER_NAMES: readonly CallTimerName[] = ["ring", "wait", "reconnect", "elsewhere", "withdrawn"];

type Result = { state: CallSnapshot; effects: CallEffect[] };
type Notice = Extract<CallEffect, { kind: "notice" }>["what"];

const rpc = (route: "join_call" | "leave_call" | "update_and_broadcast"): CallEffect => ({ kind: "rpc", route });
const timer = (name: CallTimerName, ms: number | null): CallEffect => ({ kind: "timer", name, ms });
const nativeState = (state: "dialing" | "connecting" | "active" | "held"): CallEffect =>
    ({ kind: "native", op: "setState", state });
/** Every pending invitation of the channel: a caller giving up. */
const CANCEL_ALL: CallEffect = { kind: "rpc", route: "cancel_call_invitation", memberIds: null };

/**
 * The own invitation's cancel, or nothing when the own member is unknown:
 * the route reads a missing or empty list as « every member », which would
 * stop the ringing of every other invitee.
 */
function cancelOwn(s: CallSnapshot): CallEffect[] {
    return s.selfMemberId === null
        ? []
        : [{ kind: "rpc", route: "cancel_call_invitation", memberIds: [s.selfMemberId] }];
}

function same(s: CallSnapshot, effects: CallEffect[] = []): Result {
    return { state: s, effects };
}

/** A call the app placed itself, as opposed to one it answered. */
function outgoing(s: CallSnapshot): boolean {
    return s.invitingSessionId === null;
}

/**
 * Ends the call. Effects in order: `before` (a cancel_call_invitation),
 * leave_call when the call holds a session and was not kicked out of it,
 * mesh close, media stop, native end, the notice, then every timer
 * cancelled. Decline and missed never hold a session, so they never send
 * leave_call, which would unlink the member's session on another device.
 */
function end(s: CallSnapshot, cause: EndCause, o: { before?: CallEffect[]; notice?: Notice } = {}): Result {
    const effects: CallEffect[] = [...(o.before ?? [])];
    if (s.selfSessionId !== null && cause !== "kicked") effects.push(rpc("leave_call"));
    effects.push(
        { kind: "mesh", op: "close" },
        { kind: "media", op: "stop" },
        { kind: "native", op: "end", cause },
    );
    if (o.notice) effects.push({ kind: "notice", what: o.notice });
    for (const name of TIMER_NAMES) effects.push(timer(name, null));
    return { state: { ...IDLE, remoteIds: [], cause }, effects };
}

/** No call: only an invitation or a start begins one; anything else clears the last end's cause. */
function fromIdle(e: CallEvent): Result {
    if (e.type === "invite") {
        return {
            state: {
                ...IDLE,
                remoteIds: [],
                phase: "ringing",
                configId: e.configId,
                channelId: e.channelId,
                channelType: e.channelType,
                name: e.name,
                invitingSessionId: e.invitingSessionId,
                selfMemberId: e.selfMemberId,
                silent: e.silent,
            },
            effects: [{ kind: "native", op: "reportIncoming" }, timer("ring", RING_MS)],
        };
    }
    if (e.type === "start") {
        return {
            state: {
                ...IDLE,
                remoteIds: [],
                phase: "joining",
                configId: e.configId,
                channelId: e.channelId,
                channelType: e.channelType,
                name: e.name,
            },
            // The microphone first: a refusal stops the service before Telecom and the server hear of it.
            effects: [{ kind: "media", op: "start" }, { kind: "native", op: "startOutgoing" }, rpc("join_call")],
        };
    }
    return same({ ...IDLE, remoteIds: [] });
}

/**
 * An invitation during a call. The live call's own invitation (bus and
 * push both deliver it) changes nothing, except in the answered-elsewhere
 * window, where it rings again; any other one only raises a notice.
 */
function inviteDuringCall(s: CallSnapshot, e: Extract<CallEvent, { type: "invite" }>): Result {
    if (e.configId !== s.configId || e.channelId !== s.channelId) {
        return { state: s, effects: [{ kind: "notice", what: "busy_invite" }] };
    }
    if (s.phase === "ringing" && s.invitingSessionId === null) {
        return {
            state: { ...s, invitingSessionId: e.invitingSessionId },
            effects: [timer("elsewhere", null), timer("ring", RING_MS)],
        };
    }
    return same(s);
}

function onRinging(s: CallSnapshot, e: CallEvent): Result {
    const cleared = s.invitingSessionId === null;
    switch (e.type) {
        case "inviteCleared":
            if (cleared) return same(s);
            return {
                state: { ...s, invitingSessionId: null },
                effects: [timer("ring", null), timer("elsewhere", ELSEWHERE_MS)],
            };
        case "answer":
            // A cleared invitation has no call left to join.
            if (cleared) return same(s);
            return {
                state: { ...s, phase: "joining" },
                effects: [
                    timer("ring", null),
                    { kind: "media", op: "start" },
                    nativeState("connecting"),
                    rpc("join_call"),
                ],
            };
        case "decline":
        case "hangup":
            return end(s, "rejected", { before: cancelOwn(s) });
        case "ringTimeout":
            return cleared ? same(s) : end(s, "missed", { before: cancelOwn(s), notice: "missed" });
        case "elsewhereTimeout":
            return cleared ? end(s, "cancelled") : same(s);
        case "sessionsAdded":
            return e.ownElsewhere ? end(s, "answered_elsewhere") : same(s);
        case "sessionsRemoved":
            return !cleared && e.ids.includes(s.invitingSessionId!) ? end(s, "cancelled") : same(s);
        case "telecomRefused":
            return end(s, "busy", { before: cancelOwn(s) });
        default:
            return same(s);
    }
}

/** The local mute: track, Telecom, and the session's state once the server gave one. */
function mute(s: CallSnapshot, muted: boolean): Result {
    if (muted === s.muted) return same(s);
    const effects: CallEffect[] = [
        { kind: "media", op: muted ? "mute" : "unmute" },
        { kind: "native", op: "setMuted" },
    ];
    if (s.selfSessionId !== null) effects.push(rpc("update_and_broadcast"));
    return { state: { ...s, muted }, effects };
}

/**
 * An end before join_call gave a session. An answered call cancels its
 * own invitation, as a decline does: join_call, which would have cleared
 * it on the server, may never have run, and a pending invitation keeps the
 * caller's view of the callee as invited and rings again at the next load.
 */
function endJoining(s: CallSnapshot, cause: EndCause, notice?: Notice): Result {
    return end(s, cause, { before: outgoing(s) ? [] : cancelOwn(s), notice });
}

function onJoining(s: CallSnapshot, e: CallEvent): Result {
    switch (e.type) {
        case "joined": {
            const joined = { ...s, selfSessionId: e.selfSessionId };
            if (e.sfu) return end(joined, "sfu_unsupported", { notice: "sfu" });
            // The joiner offers to the sessions join_call returned; those the
            // bus announced meanwhile joined after it and offer themselves.
            const offerIds = e.remoteIds.filter((id, i) => id !== e.selfSessionId && e.remoteIds.indexOf(id) === i);
            const remoteIds = [...s.remoteIds];
            for (const id of offerIds) if (!remoteIds.includes(id)) remoteIds.push(id);
            if (remoteIds.length === 0) {
                const effects: CallEffect[] = [{ kind: "mesh", op: "connect", ids: [] }];
                if (outgoing(s)) effects.push(nativeState("dialing"));
                if (s.channelType === "chat") effects.push(timer("wait", WAIT_MS));
                return { state: { ...joined, phase: "waiting", remoteIds }, effects };
            }
            const effects: CallEffect[] = [{ kind: "mesh", op: "connect", ids: offerIds }];
            if (outgoing(s)) effects.push(nativeState("connecting"));
            return { state: { ...joined, phase: "connecting", remoteIds, everRemote: true }, effects };
        }
        case "joinFailed":
            return endJoining(s, "error", "error");
        case "permissionDenied":
            return endJoining(s, "error", "mic_denied");
        case "sessionsAdded":
            // Sessions the bus announces before join_call returns: recorded, never offered to.
            return same({ ...s, remoteIds: [...s.remoteIds, ...e.ids.filter((id) => !s.remoteIds.includes(id))] });
        case "sessionsRemoved":
            return same({ ...s, remoteIds: s.remoteIds.filter((id) => !e.ids.includes(id)) });
        case "mute":
            return mute(s, e.muted);
        case "hangup":
            return endJoining(s, "local");
        case "telecomRefused":
            return endJoining(s, "busy");
        default:
            return same(s);
    }
}

function sessionsAdded(s: CallSnapshot, ids: number[]): Result {
    const fresh = ids.filter((id) => id !== s.selfSessionId && !s.remoteIds.includes(id));
    if (fresh.length === 0) return same(s);
    const next = { ...s, remoteIds: [...s.remoteIds, ...fresh], everRemote: true };
    const effects: CallEffect[] = [{ kind: "mesh", op: "add", ids: fresh }];
    if (s.phase !== "waiting") return { state: next, effects };
    if (outgoing(s)) effects.push(nativeState("connecting"));
    effects.push(timer("wait", null), timer("withdrawn", null));
    return { state: { ...next, phase: "connecting" }, effects };
}

/**
 * Sessions leaving. A one-to-one call that had a peer up ends `remote`
 * when the other side is gone; one that never had goes back to waiting.
 * A group or a channel call stays: only the user hangs it up.
 */
function sessionsRemoved(s: CallSnapshot, ids: number[]): Result {
    const gone = s.remoteIds.filter((id) => ids.includes(id));
    if (gone.length === 0) return same(s);
    const remoteIds = s.remoteIds.filter((id) => !ids.includes(id));
    const chat = s.channelType === "chat";
    if (remoteIds.length === 0 && chat && s.everActive) return end(s, "remote");
    const effects: CallEffect[] = [{ kind: "mesh", op: "remove", ids: gone }];
    if (remoteIds.length === 0 && s.phase === "connecting") {
        // No peer left to fail: only a lost bus keeps the reconnect timer.
        if (s.peersFailing && !s.busDown) effects.push(timer("reconnect", null));
        if (chat) effects.push(timer("wait", WAIT_MS));
        return { state: { ...s, phase: "waiting", remoteIds, peersFailing: false }, effects };
    }
    return { state: { ...s, remoteIds }, effects };
}

const degraded = (s: CallSnapshot): boolean => s.busDown || s.peersFailing;

/**
 * busLost, busBack, allPeersFailing or peersRecovered: the flag it sets or
 * clears, in every joined phase. The reconnect timer starts when the call
 * becomes degraded and stops when it is clear again; `active` and
 * `reconnecting` follow, while `waiting`, `connecting` and `held` keep
 * their phase (unhold and the first peer up read the flags).
 */
function onLink(s: CallSnapshot, e: CallEvent): Result | null {
    let next: CallSnapshot;
    if (e.type === "busLost") next = { ...s, busDown: true };
    else if (e.type === "busBack") next = { ...s, busDown: false };
    else if (e.type === "allPeersFailing") next = { ...s, peersFailing: true };
    else if (e.type === "peersRecovered") next = { ...s, peersFailing: false };
    else return null;
    const was = degraded(s);
    const is = degraded(next);
    if (was === is) return same(next);
    const effects: CallEffect[] = [timer("reconnect", is ? RECONNECT_MS : null)];
    if (s.phase === "active" && is) next = { ...next, phase: "reconnecting" };
    if (s.phase === "reconnecting" && !is) next = { ...next, phase: "active" };
    return { state: next, effects };
}

/** A joined call: waiting, connecting, active, held or reconnecting. */
function onJoined(s: CallSnapshot, e: CallEvent): Result {
    const chat = s.channelType === "chat";
    switch (e.type) {
        case "hangup":
            return end(s, "local");
        case "ownSessionEnded":
            return end(s, "kicked", { notice: "kicked" });
        case "sfuHotSwap":
            return end(s, "sfu_unsupported", { notice: "sfu" });
        case "telecomRefused":
            return end(s, "busy");
        case "mute":
            return mute(s, e.muted);
        case "sessionsAdded":
            return sessionsAdded(s, e.ids);
        case "sessionsRemoved":
            return sessionsRemoved(s, e.ids);
        case "reconnectTimeout":
            // Armed only while the call is degraded, in whichever phase it is.
            return degraded(s) ? end(s, "network") : same(s);
        default:
            break;
    }
    const link = onLink(s, e);
    if (link) return link;
    switch (s.phase) {
        case "waiting":
            // A callee with no live client never declines: the caller gives
            // up for it, unless its session follows the withdrawal (an answer).
            if (chat && !s.everRemote && e.type === "invitationsWithdrawn") {
                return same(s, [timer("withdrawn", WITHDRAWN_MS)]);
            }
            if (chat && !s.everRemote && e.type === "withdrawnTimeout") {
                return end(s, "no_answer", { before: [CANCEL_ALL] });
            }
            if (chat && e.type === "waitTimeout") return end(s, "no_answer", { before: [CANCEL_ALL] });
            return same(s);
        case "connecting":
            if (e.type === "peerUp") {
                // A peer up is not every peer failing; a lost bus still degrades the call.
                const up = { ...s, everActive: true, peersFailing: false };
                const effects: CallEffect[] = [nativeState("active")];
                if (s.peersFailing && !s.busDown) effects.push(timer("reconnect", null));
                return { state: { ...up, phase: s.busDown ? "reconnecting" : "active" }, effects };
            }
            return same(s);
        case "active":
            if (e.type === "hold") {
                return {
                    state: { ...s, phase: "held" },
                    effects: [{ kind: "media", op: "hold" }, nativeState("held"), rpc("update_and_broadcast")],
                };
            }
            return same(s);
        case "held":
            if (e.type === "unhold") {
                return {
                    state: { ...s, phase: degraded(s) ? "reconnecting" : "active" },
                    effects: [{ kind: "media", op: "unhold" }, nativeState("active"), rpc("update_and_broadcast")],
                };
            }
            return same(s);
        default:
            return same(s);
    }
}

/**
 * The next snapshot and the effects to run, in order. Events that do not
 * belong to the current phase change nothing: in particular, once the call
 * has ended, a late `joined`, `joinFailed` or timer event of it finds
 * `idle` and is ignored. That a late `joined` still holds a server session
 * is the service's concern: its ops chain runs a hangup only after the
 * join_call it follows has returned.
 */
export function reduce(s: CallSnapshot, e: CallEvent): Result {
    if (s.phase === "idle" || s.phase === "ended") return fromIdle(e);
    if (e.type === "invite") return inviteDuringCall(s, e);
    // One call at a time: the service refuses a second start before it gets here.
    if (e.type === "start") return same(s);
    if (s.phase === "ringing") return onRinging(s, e);
    if (s.phase === "joining") return onJoining(s, e);
    return onJoined(s, e);
}
