/**
 * The rules of Odoo 18's peer-to-peer call protocol, as pure functions and
 * small classes: no DOM, no network, no Capacitor. What the server sends
 * (Store deltas of `discuss.channel` and its rtc sessions, peer
 * notifications on the bus) is read here, and what the app sends (peer
 * messages, the data channel's info) is written here, so the rest of the
 * call code works on plain values. The captured goldens of
 * src/__tests__/fixtures/call/ pin every shape.
 */

/**
 * The clock and timers a call module runs on. Every call module takes one,
 * so a test drives time; REAL_TIMERS reads the globals at each call, which
 * lets Vitest's fake timers stand in for them.
 */
export interface Timers {
    setTimeout(fn: () => void, ms: number): unknown;
    clearTimeout(h: unknown): void;
    now(): number;
}

/** The global timers and Date.now, looked up at each call. */
export const REAL_TIMERS: Timers = {
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>),
    now: () => Date.now(),
};

// Ported from Odoo 18 mail/static/src/discuss/call/common/peer_to_peer.js (LGPL-3.0).
/** The STUN servers Odoo's web client uses when the server lists no ICE server (`iceServers: false`). */
export const ODOO_DEFAULT_ICE: RTCIceServer[] = [
    { urls: ["stun:stun1.l.google.com:19302", "stun:stun2.l.google.com:19302"] },
];

/**
 * The ICE servers of a call: the server's rows (`mail.ice.server`, sent as
 * `Rtc.iceServers`), or Odoo's default when it sends `false` or none.
 */
export function iceServersOf(rtc: { iceServers: RTCIceServer[] | false }): RTCIceServer[] {
    return Array.isArray(rtc.iceServers) && rtc.iceServers.length > 0 ? rtc.iceServers : ODOO_DEFAULT_ICE;
}

// ---------------------------------------------------------------------------
// Peer messages

/** The events of Odoo's peer messages the app handles; Odoo's `trackChange` (SFU) is not one. */
export type P2pEvent = "offer" | "answer" | "ice-candidate" | "disconnect" | "info" | "broadcast";

const P2P_EVENTS: ReadonlySet<string> = new Set<P2pEvent>([
    "offer", "answer", "ice-candidate", "disconnect", "info", "broadcast",
]);

/** One peer message: carried by notify_call_members and the bus, or by the data channel. */
export interface P2pMessage {
    event: P2pEvent;
    channelId: number;
    payload: any;
}

/** The JSON text of a message, keys in Odoo's order (`event`, `channelId`, `payload`); an undefined payload is left out. */
export function encodeMessage(m: P2pMessage): string {
    return JSON.stringify({ event: m.event, channelId: m.channelId, payload: m.payload });
}

/**
 * The message a text carries, or null when the text is not a JSON object,
 * its event is not a P2pEvent, or it belongs to another channel than
 * `channelId` (Odoo drops those the same way).
 */
export function decodeMessage(text: string, channelId: number): P2pMessage | null {
    let m: any;
    try {
        m = JSON.parse(text);
    } catch {
        return null;
    }
    if (!m || typeof m !== "object" || Array.isArray(m)) return null;
    if (typeof m.event !== "string" || !P2P_EVENTS.has(m.event)) return null;
    if (m.channelId !== channelId) return null;
    return { event: m.event as P2pEvent, channelId, payload: m.payload };
}

/** One row of notify_call_members' `peer_notifications`: sender session, target sessions, message text. */
export type PeerNotification = [number, number[], string];

/** The bus payload of `discuss.channel.rtc.session/peer_notification`, or null when it has no numeric sender or no list. */
export function peerNotificationOf(payload: any): { sender: number; contents: string[] } | null {
    if (!payload || typeof payload !== "object") return null;
    const { sender, notifications } = payload;
    if (typeof sender !== "number" || !Number.isFinite(sender) || !Array.isArray(notifications)) return null;
    return { sender, contents: notifications.filter((c: unknown): c is string => typeof c === "string") };
}

// Ported from Odoo 18 mail/static/src/discuss/call/common/peer_to_peer.js (LGPL-3.0).
/** The window over which outgoing peer notifications are gathered into one notify_call_members. */
export const BATCH_MS = 100;

// Ported from Odoo 18 mail/static/src/discuss/call/common/peer_to_peer.js (LGPL-3.0).
/**
 * Gathers peer notifications into one `flush` per window, in push order.
 * The first push of an idle batcher opens a window of `delayMs`; the
 * pushes made before it closes go in the same flush. A push made while a
 * flush is in flight waits for it, then opens the next window. A flush
 * that rejects drops its batch: signalling is time-bound, and a peer that
 * misses an offer is re-offered by the mesh's recovery. After dispose(),
 * the queue is empty and a push does nothing.
 */
export class NotifyBatcher {
    private queue: PeerNotification[] = [];
    private timer: unknown = null;
    private hasTimer = false;
    /** Settles when the running flush ends, whatever its outcome; null when none runs. */
    private inFlight: Promise<void> | null = null;
    private disposed = false;

    constructor(
        private readonly flush: (batch: PeerNotification[]) => Promise<void>,
        private readonly timers: Timers = REAL_TIMERS,
        private readonly delayMs: number = BATCH_MS,
    ) {}

    /** Queues one notification; opens a window unless one is open or a flush runs. */
    push(n: PeerNotification): void {
        if (this.disposed) return;
        this.queue.push(n);
        if (!this.inFlight) this.schedule();
    }

    /**
     * Sends what is queued now, after the flush in flight if any; resolves
     * when that flush ends and rejects with its error.
     */
    async flushNow(): Promise<void> {
        this.cancelTimer();
        while (this.inFlight) await this.inFlight;
        this.cancelTimer();
        if (this.disposed || this.queue.length === 0) return;
        const batch = this.queue.splice(0);
        let run: Promise<void>;
        try {
            run = Promise.resolve(this.flush(batch));
        } catch (e) {
            run = Promise.reject(e);
        }
        this.inFlight = run.then(
            () => this.afterFlush(),
            () => this.afterFlush(),
        );
        await run;
    }

    /** Drops the queue and the open window; later pushes are ignored. */
    dispose(): void {
        this.disposed = true;
        this.cancelTimer();
        this.queue.length = 0;
    }

    private afterFlush(): void {
        this.inFlight = null;
        if (this.queue.length > 0) this.schedule();
    }

    private schedule(): void {
        if (this.hasTimer || this.disposed) return;
        this.hasTimer = true;
        this.timer = this.timers.setTimeout(() => {
            this.hasTimer = false;
            this.timer = null;
            this.flushNow().catch(() => {});
        }, this.delayMs);
    }

    private cancelTimer(): void {
        if (!this.hasTimer) return;
        this.timers.clearTimeout(this.timer);
        this.hasTimer = false;
        this.timer = null;
    }
}

// ---------------------------------------------------------------------------
// Offer rules

// Ported from Odoo 18 mail/static/src/discuss/call/common/peer_to_peer.js (LGPL-3.0).
/**
 * True when the remote session's offer wins a collision: Odoo gives
 * priority to the higher session id, and the side without it rolls back
 * its own offer.
 */
export function hasPriority(selfId: number, remoteId: number): boolean {
    return remoteId > selfId;
}

// Ported from Odoo 18 mail/static/src/discuss/call/common/rtc_service.js (LGPL-3.0).
/**
 * The sequence numbers of one call's offers, 1, 2, … A new connection to a
 * set of sessions takes the next number; a renegotiation keeps the
 * connection's number. One counter per call, not per module.
 */
export class SequenceCounter {
    private last = 0;

    next(): number {
        return ++this.last;
    }
}

// Ported from Odoo 18 mail/static/src/discuss/call/common/rtc_service.js (LGPL-3.0).
/**
 * True when an offer of sequence `offerSeq` is for a new connection
 * (higher than the sender's known sequence) or renegotiates the current
 * one (equal); a lower one is stale. An unknown sender counts as 0.
 */
export function acceptOffer(offerSeq: number, knownSeq: number | undefined): boolean {
    return offerSeq >= (knownSeq ?? 0);
}

// Ported from Odoo 18 mail/static/src/discuss/call/common/peer_to_peer.js (LGPL-3.0).
/** The kind of each transceiver, by index: 0 microphone, 1 camera, 2 screen. */
export const TRANSCEIVER_KINDS = ["audio", "video", "video"] as const;

// Ported from Odoo 18 mail/static/src/discuss/call/common/peer_to_peer.js (LGPL-3.0).
/**
 * A transceiver's direction (Odoo's getRecommendedTransceiverDirection):
 * receive when the local side accepts the remote stream, send when it has
 * a track to upload.
 */
export function transceiverDirection(accepted: boolean, canUpload: boolean): RTCRtpTransceiverDirection {
    if (accepted) return canUpload ? "sendrecv" : "recvonly";
    return canUpload ? "sendonly" : "inactive";
}

// ---------------------------------------------------------------------------
// Store deltas

/** One call session of a channel, with what the Store gave about its member and person. */
export interface RtcSession {
    sessionId: number;
    /** `discuss.channel.member` id, null when the Store gave no session row. */
    memberId: number | null;
    /** `res.partner` id of a partner member; null for a guest or an unknown member. */
    partnerId: number | null;
    /** The person's name, "" when the Store gave none. */
    name: string;
    isCameraOn?: boolean;
    isSelfMuted?: boolean;
    isDeaf?: boolean;
    isScreenSharingOn?: boolean;
}

/**
 * The call part of one Store result. Per channel: sessions added and
 * removed (`replaceSessions`: `add` is the whole set), the inviting
 * session when the key is present (`false`: cleared), invited members
 * added and removed (`discuss.channel.member` ids; `replaceInvited`:
 * `invitedAdd` is the whole set). `rtc` is the `Rtc` key of join_call.
 */
export interface RtcStoreDelta {
    channels: {
        channelId: number;
        add: RtcSession[];
        remove: number[];
        replaceSessions: boolean;
        inviting?: RtcSession | false;
        invitedAdd: number[];
        invitedRemove: number[];
        replaceInvited: boolean;
    }[];
    rtc?: { iceServers: RTCIceServer[] | false; selfSessionId: number | null; serverInfo: unknown | null };
}

/** The rows of one Store model: a list, or a single record. */
function rowsOf(value: unknown): any[] {
    if (Array.isArray(value)) return value;
    return value && typeof value === "object" ? [value] : [];
}

/** The id of a Store reference: a number, or a record holding one. */
function idOf(ref: unknown): number | null {
    const id = typeof ref === "number" ? ref : Number((ref as { id?: unknown } | null)?.id);
    return Number.isFinite(id) ? id : null;
}

/** Rows of a model by id. */
function byId(value: unknown): Map<number, any> {
    const out = new Map<number, any>();
    for (const row of rowsOf(value)) {
        const id = idOf(row);
        if (id !== null) out.set(id, row);
    }
    return out;
}

/** Ids added and removed by one relation key, applied in order. */
class RelationDelta {
    add = new Set<number>();
    remove = new Set<number>();
    replace = false;

    /**
     * Applies a `Store.many` value: a command list (`[["ADD", ids],
     * ["DELETE", ids], …]`, `.noinv` variants alike, ids as numbers or
     * records), or a plain list, which replaces the whole set.
     */
    apply(value: unknown): void {
        if (!Array.isArray(value)) return;
        const isCommands = value.length > 0 && value.every((c) => Array.isArray(c) && typeof c[0] === "string");
        if (!isCommands) {
            this.replace = true;
            this.add.clear();
            this.remove.clear();
            for (const ref of value) {
                const id = idOf(ref);
                if (id !== null) this.add.add(id);
            }
            return;
        }
        for (const [command, refs] of value as [string, unknown][]) {
            const op = command.split(".")[0];
            if (op !== "ADD" && op !== "DELETE") continue;
            for (const ref of Array.isArray(refs) ? refs : [refs]) {
                const id = idOf(ref);
                if (id === null) continue;
                if (op === "ADD") {
                    this.remove.delete(id);
                    this.add.add(id);
                } else {
                    this.add.delete(id);
                    this.remove.add(id);
                }
            }
        }
    }
}

const SESSION_FLAGS = ["isCameraOn", "isSelfMuted", "isDeaf", "isScreenSharingOn"] as const;

/**
 * The call part of an Odoo 18 Store result (join_call, ping, `/mail/data`,
 * `mail.record/insert`): each `discuss.channel` row holding
 * `rtcSessions`, `invitedMembers` or `rtcInvitingSession`, with session
 * names resolved through `discuss.channel.rtc.session` →
 * `discuss.channel.member` → `res.partner` (or `mail.guest`), and the
 * `Rtc` key. Rows of the same channel are applied in order into one entry.
 * A channel row with none of those keys is left out.
 */
export function parseRtcStore(store: any): RtcStoreDelta {
    const out: RtcStoreDelta = { channels: [] };
    if (!store || typeof store !== "object") return out;

    const sessions = byId(store["discuss.channel.rtc.session"]);
    const members = byId(store["discuss.channel.member"]);
    const partners = byId(store["res.partner"]);
    const guests = byId(store["mail.guest"]);

    const sessionOf = (sessionId: number): RtcSession => {
        const row = sessions.get(sessionId);
        const memberRef = row?.channelMember;
        const memberId = idOf(memberRef);
        const member = (memberId !== null ? members.get(memberId) : undefined)
            ?? (memberRef && typeof memberRef === "object" ? memberRef : undefined);
        const persona = member?.persona;
        const personaId = idOf(persona);
        const isPartner = persona?.type === "partner";
        const person = personaId === null ? undefined
            : isPartner ? partners.get(personaId)
                : persona?.type === "guest" ? guests.get(personaId) : undefined;
        const name = person?.name ?? persona?.name;
        const session: RtcSession = {
            sessionId,
            memberId,
            partnerId: isPartner ? personaId : null,
            name: typeof name === "string" ? name : "",
        };
        for (const flag of SESSION_FLAGS) {
            if (typeof row?.[flag] === "boolean") session[flag] = row[flag];
        }
        return session;
    };

    interface Acc {
        channelId: number;
        sessions: RelationDelta;
        invited: RelationDelta;
        inviting?: RtcSession | false;
    }
    const accs = new Map<number, Acc>();
    for (const row of rowsOf(store["discuss.channel"])) {
        const channelId = idOf(row);
        if (channelId === null) continue;
        const hasSessions = "rtcSessions" in row;
        const hasInvited = "invitedMembers" in row;
        const hasInviting = "rtcInvitingSession" in row;
        if (!hasSessions && !hasInvited && !hasInviting) continue;
        let acc = accs.get(channelId);
        if (!acc) {
            acc = { channelId, sessions: new RelationDelta(), invited: new RelationDelta() };
            accs.set(channelId, acc);
        }
        if (hasSessions) acc.sessions.apply(row.rtcSessions);
        if (hasInvited) acc.invited.apply(row.invitedMembers);
        if (hasInviting) {
            const id = idOf(row.rtcInvitingSession);
            acc.inviting = id === null ? false : sessionOf(id);
        }
    }
    for (const acc of accs.values()) {
        const entry: RtcStoreDelta["channels"][number] = {
            channelId: acc.channelId,
            add: [...acc.sessions.add].map(sessionOf),
            remove: [...acc.sessions.remove],
            replaceSessions: acc.sessions.replace,
            invitedAdd: [...acc.invited.add],
            invitedRemove: [...acc.invited.remove],
            replaceInvited: acc.invited.replace,
        };
        if (acc.inviting !== undefined) entry.inviting = acc.inviting;
        out.channels.push(entry);
    }

    const rtc = store.Rtc;
    if (rtc && typeof rtc === "object") {
        out.rtc = {
            iceServers: Array.isArray(rtc.iceServers) ? rtc.iceServers : false,
            selfSessionId: idOf(rtc.selfSession),
            serverInfo: rtc.serverInfo ?? null,
        };
    }
    return out;
}

// ---------------------------------------------------------------------------
// Data channel info

/** What the local side tells its peers about itself; `muted`/`deaf` stay undefined until the call sets them. */
export interface LocalMediaState {
    muted?: boolean;
    deaf?: boolean;
    talking: boolean;
    cameraOn: boolean;
}

// Ported from Odoo 18 mail/static/src/discuss/call/common/peer_to_peer.js (LGPL-3.0).
/**
 * The payload of the data channel's `info`, keys in the order of Odoo's
 * `_localInfo`. `isSelfMuted` and `isDeaf` are left out while undefined,
 * as Odoo's first `info` is once through JSON.stringify; raising a hand
 * and sharing the screen are not offered, so both are false.
 */
export function infoPayload(s: LocalMediaState): Record<string, boolean> {
    const info: Record<string, boolean> = {};
    if (s.muted !== undefined) info.isSelfMuted = s.muted;
    info.isRaisingHand = false;
    if (s.deaf !== undefined) info.isDeaf = s.deaf;
    info.isTalking = s.talking;
    info.isCameraOn = s.cameraOn;
    info.isScreenSharingOn = false;
    return info;
}
