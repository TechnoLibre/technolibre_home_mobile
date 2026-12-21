import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
    BATCH_MS,
    NotifyBatcher,
    ODOO_DEFAULT_ICE,
    REAL_TIMERS,
    SequenceCounter,
    TRANSCEIVER_KINDS,
    acceptOffer,
    decodeMessage,
    encodeMessage,
    hasPriority,
    iceServersOf,
    infoPayload,
    parseRtcStore,
    peerNotificationOf,
    transceiverDirection,
    type PeerNotification,
    type RtcStoreDelta,
} from "../services/chat/call/callProtocol";

const FIXTURES = resolve(dirname(fileURLToPath(import.meta.url)), "fixtures", "call");

/** One captured golden of fixtures/call/, read by its name (PROVENANCE.md sits beside them). */
function fixture(name: string): any {
    return JSON.parse(readFileSync(resolve(FIXTURES, `${name}.json`), "utf-8"));
}

/** The delta's entry for one channel; fails the test when it is absent. */
function channel(d: RtcStoreDelta, channelId: number): RtcStoreDelta["channels"][number] {
    const c = d.channels.find((x) => x.channelId === channelId);
    expect(c, `channel ${channelId} in the delta`).toBeDefined();
    return c!;
}

const BENCH_STUN = [{ urls: "stun:192.0.2.100:3478" }];

describe("parseRtcStore on the captured stores", () => {
    it("parses join_call_first: self session, no others, iceServers", () => {
        const d = parseRtcStore(fixture("join_call_first").response.result);
        expect(d.rtc).toEqual({ iceServers: BENCH_STUN, selfSessionId: 4, serverInfo: null });
        expect(d.channels).toHaveLength(1);
        const c = channel(d, 3);
        expect(c.add).toEqual([{ sessionId: 4, memberId: 6, partnerId: 8, name: "Bench peer" }]);
        expect(c.remove).toEqual([]);
        expect(c.replaceSessions).toBe(false);
        expect(c.inviting).toBeUndefined();
        expect(iceServersOf(d.rtc!)).toEqual(BENCH_STUN);
        expect(iceServersOf({ iceServers: false })).toEqual(ODOO_DEFAULT_ICE);
        expect(ODOO_DEFAULT_ICE).toEqual([
            { urls: ["stun:stun1.l.google.com:19302", "stun:stun2.l.google.com:19302"] },
        ]);
    });

    it("parses join_call_second: the other session is added", () => {
        const d = parseRtcStore(fixture("join_call_second").response.result);
        expect(d.rtc?.selfSessionId).toBe(5);
        expect(channel(d, 3).add).toEqual([
            { sessionId: 4, memberId: 6, partnerId: 8, name: "Bench peer" },
            { sessionId: 5, memberId: 7, partnerId: 9, name: "Bench emulator" },
        ]);
    });

    it("record_insert_rtc_delete removes by id", () => {
        const d = parseRtcStore(fixture("record_insert_rtc_delete").payload);
        expect(d.rtc).toBeUndefined();
        const c = channel(d, 3);
        expect(c.remove).toEqual([4]);
        expect(c.add).toEqual([]);
        expect(c.replaceSessions).toBe(false);
        expect(c.invitedAdd).toEqual([]);
        expect(c.invitedRemove).toEqual([]);
        expect(c.replaceInvited).toBe(false);
    });

    it("record_insert_inviting gives the inviting session with its name", () => {
        const c = channel(parseRtcStore(fixture("record_insert_inviting").payload), 3);
        expect(c.inviting).toEqual({
            sessionId: 4,
            memberId: 6,
            partnerId: 8,
            name: "Bench peer",
            isCameraOn: false,
            isSelfMuted: false,
            isDeaf: false,
            isScreenSharingOn: false,
        });
        expect(c.add).toEqual([]);
    });

    it("record_insert_inviting_cleared gives inviting false", () => {
        const c = channel(parseRtcStore(fixture("record_insert_inviting_cleared").payload), 3);
        expect(c.inviting).toBe(false);
    });

    it("record_insert_invited_add gives invitedAdd with the callee's member id", () => {
        const c = channel(parseRtcStore(fixture("record_insert_invited_add").payload), 5);
        expect(c.invitedAdd).toEqual([11]);
        expect(c.invitedRemove).toEqual([]);
        expect(c.replaceInvited).toBe(false);
        expect(c.add).toEqual([]);
        expect(c.remove).toEqual([]);
    });

    it("record_insert_invited_delete gives invitedRemove with the same id and an empty invitedAdd", () => {
        const c = channel(parseRtcStore(fixture("record_insert_invited_delete").payload), 5);
        expect(c.invitedRemove).toEqual([11]);
        expect(c.invitedAdd).toEqual([]);
    });

    it("mail_data_ringing gives the inviting session, the caller's session in add and the callee in invitedAdd", () => {
        const d = parseRtcStore(fixture("mail_data_ringing"));
        expect(d.rtc).toBeUndefined();
        const c = channel(d, 5);
        expect(c.inviting).toMatchObject({ sessionId: 6, memberId: 12, partnerId: 8, name: "Bench peer", isSelfMuted: true });
        expect(c.add.map((s) => s.sessionId)).toEqual([6]);
        expect(c.add[0].name).toBe("Bench peer");
        expect(c.invitedAdd).toEqual([11]);
        // The other channels carry empty ADD commands: present, with nothing in them.
        expect(channel(d, 3).add).toEqual([]);
        expect(channel(d, 3).inviting).toBeUndefined();
    });
});

describe("parseRtcStore on synthetic stores", () => {
    it("one key holding ADD then DELETE applies both in order", () => {
        const d = parseRtcStore({
            "discuss.channel": [
                {
                    id: 3,
                    rtcSessions: [["ADD", [4, 5]], ["DELETE", [{ id: 4 }]]],
                    invitedMembers: [["ADD", [11, 12]], ["DELETE", [11]]],
                },
                {
                    id: 7,
                    rtcSessions: [["DELETE", [8]], ["ADD", [{ id: 8 }]]],
                    invitedMembers: [["DELETE", [13]], ["ADD", [13]]],
                },
            ],
        });
        const a = channel(d, 3);
        expect(a.add.map((s) => s.sessionId)).toEqual([5]);
        expect(a.remove).toEqual([4]);
        expect(a.replaceSessions).toBe(false);
        expect(a.invitedAdd).toEqual([12]);
        expect(a.invitedRemove).toEqual([11]);
        expect(a.replaceInvited).toBe(false);
        const b = channel(d, 7);
        expect(b.add.map((s) => s.sessionId)).toEqual([8]);
        expect(b.remove).toEqual([]);
        expect(b.invitedAdd).toEqual([13]);
        expect(b.invitedRemove).toEqual([]);
    });

    it("a plain list replaces", () => {
        const c = channel(
            parseRtcStore({
                "discuss.channel": [{ id: 3, rtcSessions: [4, { id: 5 }], invitedMembers: [11] }],
            }),
            3,
        );
        expect(c.replaceSessions).toBe(true);
        expect(c.add).toEqual([
            { sessionId: 4, memberId: null, partnerId: null, name: "" },
            { sessionId: 5, memberId: null, partnerId: null, name: "" },
        ]);
        expect(c.remove).toEqual([]);
        expect(c.replaceInvited).toBe(true);
        expect(c.invitedAdd).toEqual([11]);
        expect(c.invitedRemove).toEqual([]);
    });

    it("a channel row with none of the rtc keys is left out", () => {
        const d = parseRtcStore({ "discuss.channel": [{ id: 3, name: "Bench chat", memberCount: 3 }] });
        expect(d.channels).toEqual([]);
        expect(parseRtcStore(null)).toEqual({ channels: [] });
    });
});

describe("peer messages", () => {
    it("notify_call_members round-trips", () => {
        const sent: PeerNotification[] = fixture("notify_call_members").request.params.peer_notifications;
        expect(sent.length).toBeGreaterThan(0);
        for (const [, , text] of sent) {
            const m = decodeMessage(text, 3);
            expect(m, text).not.toBeNull();
            expect(encodeMessage(m!)).toBe(text);
            expect(decodeMessage(text, 4)).toBeNull();
        }
        expect(sent.map(([, , text]) => decodeMessage(text, 3)!.event)).toEqual(["answer", "ice-candidate", "offer"]);
        expect(decodeMessage("{", 3)).toBeNull();
        expect(decodeMessage('{"event":"trackChange","channelId":3,"payload":{}}', 3)).toBeNull();
        expect(decodeMessage("null", 3)).toBeNull();
    });

    it("peer_notification_offer gives sender and an offer with sdp and sequence", () => {
        const n = peerNotificationOf(fixture("peer_notification_offer").payload);
        expect(n?.sender).toBe(5);
        expect(n?.contents).toHaveLength(2);
        const offer = decodeMessage(n!.contents[0], 3);
        expect(offer?.event).toBe("offer");
        expect(offer?.payload.sdp.type).toBe("offer");
        expect(offer?.payload.sdp.sdp.startsWith("v=0")).toBe(true);
        expect(offer?.payload.sequence).toBe(1);
        expect(decodeMessage(n!.contents[1], 3)?.event).toBe("ice-candidate");
        expect(peerNotificationOf(null)).toBeNull();
        expect(peerNotificationOf({ sender: "5", notifications: [] })).toBeNull();
        expect(peerNotificationOf({ sender: 5 })).toBeNull();
    });

    it("datachannel_info on open equals the fixture", () => {
        const sent = fixture("datachannel_info").data;
        const info = infoPayload({ talking: false, cameraOn: false });
        expect(info).toEqual(sent.payload);
        expect(Object.keys(info)).toEqual(["isRaisingHand", "isTalking", "isCameraOn", "isScreenSharingOn"]);
        expect(encodeMessage({ event: "info", channelId: 3, payload: info })).toBe(JSON.stringify(sent));
        const broadcast = fixture("datachannel_broadcast").data;
        expect(encodeMessage({ event: "broadcast", channelId: 3, payload: { sequence: 1 } })).toBe(JSON.stringify(broadcast));
    });

    it("info carries isSelfMuted and isDeaf once set", () => {
        expect(infoPayload({ muted: true, talking: false, cameraOn: false })).toEqual({
            isSelfMuted: true,
            isRaisingHand: false,
            isTalking: false,
            isCameraOn: false,
            isScreenSharingOn: false,
        });
        const both = infoPayload({ muted: true, deaf: false, talking: true, cameraOn: false });
        expect(both).toEqual({
            isSelfMuted: true,
            isRaisingHand: false,
            isDeaf: false,
            isTalking: true,
            isCameraOn: false,
            isScreenSharingOn: false,
        });
        // Odoo's _localInfo order, so the JSON matches a web client's byte for byte.
        expect(Object.keys(both)).toEqual([
            "isSelfMuted", "isRaisingHand", "isDeaf", "isTalking", "isCameraOn", "isScreenSharingOn",
        ]);
    });
});

describe("NotifyBatcher", () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    const note = (n: number): PeerNotification => [4, [5], `{"n":${n}}`];

    it("batcher flushes once per 100 ms window in order", async () => {
        vi.useFakeTimers();
        const batches: PeerNotification[][] = [];
        const b = new NotifyBatcher(async (batch) => { batches.push(batch); }, REAL_TIMERS);
        expect(BATCH_MS).toBe(100);
        b.push(note(1));
        b.push(note(2));
        b.push(note(3));
        await vi.advanceTimersByTimeAsync(99);
        expect(batches).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);
        expect(batches).toEqual([[note(1), note(2), note(3)]]);
        b.push(note(4));
        await vi.advanceTimersByTimeAsync(100);
        expect(batches).toEqual([[note(1), note(2), note(3)], [note(4)]]);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(batches).toHaveLength(2);
    });

    it("a push during a flush waits for it, then goes in the next window", async () => {
        vi.useFakeTimers();
        const batches: PeerNotification[][] = [];
        let release!: () => void;
        const b = new NotifyBatcher((batch) => {
            batches.push(batch);
            return batches.length === 1 ? new Promise<void>((r) => { release = r; }) : Promise.resolve();
        }, REAL_TIMERS);
        b.push(note(1));
        await vi.advanceTimersByTimeAsync(100);
        b.push(note(2));
        await vi.advanceTimersByTimeAsync(500);
        expect(batches).toEqual([[note(1)]]);
        release();
        await vi.advanceTimersByTimeAsync(100);
        expect(batches).toEqual([[note(1)], [note(2)]]);
    });

    it("flushNow sends at once; dispose drops what is queued and ignores later pushes", async () => {
        vi.useFakeTimers();
        const batches: PeerNotification[][] = [];
        const b = new NotifyBatcher(async (batch) => { batches.push(batch); }, REAL_TIMERS);
        b.push(note(1));
        await b.flushNow();
        expect(batches).toEqual([[note(1)]]);
        await vi.advanceTimersByTimeAsync(200);
        expect(batches).toHaveLength(1);
        b.push(note(2));
        b.dispose();
        b.push(note(3));
        await vi.advanceTimersByTimeAsync(200);
        await b.flushNow();
        expect(batches).toHaveLength(1);
    });

    it("a failed flush drops its batch and the next push still goes out", async () => {
        vi.useFakeTimers();
        const batches: PeerNotification[][] = [];
        const b = new NotifyBatcher(async (batch) => {
            batches.push(batch);
            if (batches.length === 1) throw new Error("offline");
        }, REAL_TIMERS);
        b.push(note(1));
        await vi.advanceTimersByTimeAsync(100);
        b.push(note(2));
        await vi.advanceTimersByTimeAsync(100);
        expect(batches).toEqual([[note(1)], [note(2)]]);
    });
});

describe("offer rules", () => {
    it("priority and sequence", () => {
        expect(hasPriority(5, 7)).toBe(true);
        expect(hasPriority(7, 5)).toBe(false);
        expect(acceptOffer(3, undefined)).toBe(true);
        expect(acceptOffer(3, 3)).toBe(true);
        expect(acceptOffer(4, 3)).toBe(true);
        expect(acceptOffer(2, 3)).toBe(false);
        const s = new SequenceCounter();
        expect(s.next()).toBe(1);
        expect(s.next()).toBe(2);
        expect(new SequenceCounter().next()).toBe(1);
    });

    it("directions", () => {
        expect(TRANSCEIVER_KINDS).toEqual(["audio", "video", "video"]);
        expect(transceiverDirection(true, true)).toBe("sendrecv");
        expect(transceiverDirection(true, false)).toBe("recvonly");
        expect(transceiverDirection(false, true)).toBe("sendonly");
        expect(transceiverDirection(false, false)).toBe("inactive");
    });

    it("REAL_TIMERS reads the globals at each call", () => {
        vi.useFakeTimers();
        try {
            const fn = vi.fn();
            const h = REAL_TIMERS.setTimeout(fn, 10);
            vi.advanceTimersByTime(5);
            REAL_TIMERS.clearTimeout(h);
            vi.advanceTimersByTime(10);
            expect(fn).not.toHaveBeenCalled();
            vi.setSystemTime(123_456);
            expect(REAL_TIMERS.now()).toBe(123_456);
        } finally {
            vi.useRealTimers();
        }
    });
});
