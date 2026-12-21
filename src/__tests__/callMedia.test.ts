// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Timers } from "../services/chat/call/callProtocol";
import {
    AUDIO_CONSTRAINTS,
    CallMedia,
    CallMediaError,
    TALK,
    talkingStep,
} from "../services/chat/call/callMedia";

/** A microphone track: `stop()` ends it, `enabled` is a plain flag. */
class FakeTrack {
    kind = "audio";
    enabled = true;
    readyState: "live" | "ended" = "live";
    stop = vi.fn(() => {
        this.readyState = "ended";
    });
}

function stream(...tracks: FakeTrack[]): MediaStream {
    return { getAudioTracks: () => tracks, getTracks: () => tracks } as unknown as MediaStream;
}

/** Timers driven by hand: `tick()` runs what is due, in order. */
function manualTimers() {
    let now = 0;
    let next = 1;
    const due = new Map<number, { at: number; fn: () => void }>();
    const timers: Timers = {
        setTimeout: (fn, ms) => {
            const h = next++;
            due.set(h, { at: now + ms, fn });
            return h;
        },
        clearTimeout: (h) => {
            due.delete(h as number);
        },
        now: () => now,
    };
    function tick(ms: number) {
        const end = now + ms;
        for (;;) {
            const ready = [...due.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at);
            if (!ready.length) break;
            const [h, t] = ready[0];
            due.delete(h);
            now = t.at;
            t.fn();
        }
        now = end;
    }
    return { timers, tick, pending: () => due.size };
}

/** An AudioContext whose analyser returns the level `level.rms` at each read. */
function fakeAudioContext(level: { rms: number }) {
    const source = { connect: vi.fn(), disconnect: vi.fn() };
    const analyser = {
        fftSize: 0,
        getFloatTimeDomainData: vi.fn((buf: Float32Array) => buf.fill(level.rms)),
    };
    const ctx = {
        state: "running",
        createMediaStreamSource: vi.fn(() => source),
        createAnalyser: vi.fn(() => analyser),
        resume: vi.fn(async () => undefined),
    };
    return { ctx: ctx as unknown as AudioContext, source, analyser, raw: ctx };
}

function setup(opts: { gum?: (c: MediaStreamConstraints) => Promise<MediaStream>; ctx?: AudioContext | null } = {}) {
    const track = new FakeTrack();
    const getUserMedia = vi.fn(opts.gum ?? (async () => stream(track)));
    const t = manualTimers();
    const container = document.createElement("div");
    document.body.appendChild(container);
    const media = new CallMedia({
        getUserMedia,
        audioContext: () => (opts.ctx === undefined ? null : opts.ctx),
        timers: t.timers,
        container: () => container,
    });
    return { media, track, getUserMedia, container, ...t };
}

function remoteTrack(id: string): MediaStreamTrack {
    return { kind: "audio", id } as unknown as MediaStreamTrack;
}

function audios(container: HTMLElement): HTMLAudioElement[] {
    return [...container.querySelectorAll("audio")];
}

beforeEach(() => {
    vi.stubGlobal(
        "MediaStream",
        class {
            constructor(readonly tracks: MediaStreamTrack[] = []) {}
            getTracks() {
                return this.tracks;
            }
        },
    );
    // jsdom has no media playback.
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => Promise.resolve());
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.replaceChildren();
});

describe("callMedia", () => {
    it("asks audio with the three processing flags and no video", async () => {
        const { media, getUserMedia, track } = setup();
        const got = await media.startAudio();
        expect(getUserMedia).toHaveBeenCalledTimes(1);
        expect(getUserMedia).toHaveBeenCalledWith({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
            video: false,
        });
        expect(AUDIO_CONSTRAINTS).toEqual({ echoCancellation: true, noiseSuppression: true, autoGainControl: true });
        expect(got).toBe(track);
        expect(track.enabled).toBe(true);
    });

    it("NotAllowedError → CallMediaError denied", async () => {
        const denied = Object.assign(new Error("Permission denied"), { name: "NotAllowedError" });
        const { media } = setup({ gum: async () => Promise.reject(denied) });
        const err = await media.startAudio().catch((e) => e);
        expect(err).toBeInstanceOf(CallMediaError);
        expect(err.reason).toBe("denied");
    });

    it("a missing microphone or a stream without audio → CallMediaError unavailable", async () => {
        const none = Object.assign(new Error("no device"), { name: "NotFoundError" });
        const a = setup({ gum: async () => Promise.reject(none) });
        expect((await a.media.startAudio().catch((e) => e)).reason).toBe("unavailable");
        const b = setup({ gum: async () => stream() });
        expect((await b.media.startAudio().catch((e) => e)).reason).toBe("unavailable");
    });

    it("mute disables the track and keeps it", async () => {
        const { media, track } = setup();
        await media.startAudio();
        media.setMuted(true);
        expect(track.enabled).toBe(false);
        expect(track.stop).not.toHaveBeenCalled();
        expect(track.readyState).toBe("live");
        media.setMuted(false);
        expect(track.enabled).toBe(true);
    });

    it("a mute set before the microphone starts applies to the track it gets", async () => {
        const { media, track } = setup();
        media.setMuted(true);
        await media.startAudio();
        expect(track.enabled).toBe(false);
    });

    it("hold disables the track and mutes every remote audio element; unhold restores the mute state that preceded it", async () => {
        const { media, track, container } = setup();
        await media.startAudio();
        media.attachRemote(7, remoteTrack("r7"));
        media.attachRemote(9, remoteTrack("r9"));
        media.setHeld(true);
        expect(track.enabled).toBe(false);
        expect(audios(container).map((a) => a.muted)).toEqual([true, true]);
        // A remote attached during the hold is muted too.
        media.attachRemote(11, remoteTrack("r11"));
        expect(audios(container).map((a) => a.muted)).toEqual([true, true, true]);
        media.setHeld(false);
        expect(track.enabled).toBe(true);
        expect(audios(container).map((a) => a.muted)).toEqual([false, false, false]);

        // Muted before the hold: unhold gives the remotes back, not the mic.
        media.setMuted(true);
        media.setHeld(true);
        media.setHeld(false);
        expect(track.enabled).toBe(false);
        expect(audios(container).map((a) => a.muted)).toEqual([false, false, false]);

        // A mute change during the hold is what unhold restores.
        media.setHeld(true);
        media.setMuted(false);
        expect(track.enabled).toBe(false);
        media.setHeld(false);
        expect(track.enabled).toBe(true);
    });

    it("attachRemote adds one autoplay audio element per id, detach removes it", async () => {
        const { media, container } = setup();
        const r7 = remoteTrack("r7");
        media.attachRemote(7, r7);
        media.attachRemote(9, remoteTrack("r9"));
        expect(audios(container)).toHaveLength(2);
        const first = audios(container)[0];
        expect(first.autoplay).toBe(true);
        expect((first.srcObject as unknown as { tracks: MediaStreamTrack[] }).tracks).toEqual([r7]);
        expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(2);

        // A new track for the same id reuses its element.
        const r7b = remoteTrack("r7b");
        media.attachRemote(7, r7b);
        expect(audios(container)).toHaveLength(2);
        expect(audios(container)[0]).toBe(first);
        expect((first.srcObject as unknown as { tracks: MediaStreamTrack[] }).tracks).toEqual([r7b]);

        media.detachRemote(7);
        expect(audios(container)).toHaveLength(1);
        expect(first.srcObject).toBeNull();
        expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
        media.detachRemote(7); // unknown id: nothing
        expect(audios(container)).toHaveLength(1);
    });

    it("a refused play() is swallowed: autoplay still plays it", async () => {
        vi.mocked(HTMLMediaElement.prototype.play).mockImplementation(() => Promise.reject(new Error("NotAllowedError")));
        const { media, container } = setup();
        expect(() => media.attachRemote(7, remoteTrack("r7"))).not.toThrow();
        await Promise.resolve();
        expect(audios(container)).toHaveLength(1);
    });

    it("talkingStep turns on after two loud samples and off after five quiet ones", () => {
        const loud = TALK.threshold * 2;
        const quiet = TALK.threshold / 2;
        expect(TALK).toEqual({ threshold: 0.02, sampleMs: 100, onAfter: 2, offAfter: 5 });
        let s = { talking: false, above: 0, below: 0 };
        s = talkingStep(s, loud);
        expect(s.talking).toBe(false);
        s = talkingStep(s, quiet); // a quiet sample restarts the count
        s = talkingStep(s, loud);
        expect(s.talking).toBe(false);
        s = talkingStep(s, loud);
        expect(s.talking).toBe(true);
        for (let i = 0; i < 4; i++) {
            s = talkingStep(s, quiet);
            expect(s.talking).toBe(true);
        }
        s = talkingStep(s, loud); // a loud sample restarts the quiet count
        for (let i = 0; i < 4; i++) s = talkingStep(s, quiet);
        expect(s.talking).toBe(true);
        s = talkingStep(s, quiet);
        expect(s.talking).toBe(false);
    });

    it("the detector samples the microphone every 100 ms and reports each change once", async () => {
        const level = { rms: 0 };
        const audio = fakeAudioContext(level);
        const { media, tick } = setup({ ctx: audio.ctx });
        const seen: boolean[] = [];
        media.onTalking = (t) => seen.push(t);
        await media.startAudio();
        expect(audio.raw.createMediaStreamSource).toHaveBeenCalledTimes(1);
        expect(audio.source.connect).toHaveBeenCalledWith(audio.analyser);
        level.rms = 0.1;
        tick(TALK.sampleMs * 2);
        expect(seen).toEqual([true]);
        tick(TALK.sampleMs * 3);
        expect(seen).toEqual([true]);
        level.rms = 0;
        tick(TALK.sampleMs * 5);
        expect(seen).toEqual([true, false]);
    });

    it("a muted microphone counts as silent", async () => {
        const level = { rms: 0.1 };
        const audio = fakeAudioContext(level);
        const { media, tick } = setup({ ctx: audio.ctx });
        const seen: boolean[] = [];
        media.onTalking = (t) => seen.push(t);
        await media.startAudio();
        tick(TALK.sampleMs * 2);
        media.setMuted(true);
        tick(TALK.sampleMs * 5);
        expect(seen).toEqual([true, false]);
    });

    it("no AudioContext: the microphone works without the detector", async () => {
        const { media, track, pending } = setup({ ctx: null });
        expect(await media.startAudio()).toBe(track);
        expect(pending()).toBe(0);
    });

    it("stop ends the track and clears the talking timer", async () => {
        const audio = fakeAudioContext({ rms: 0.1 });
        const { media, track, tick, pending, container } = setup({ ctx: audio.ctx });
        const seen: boolean[] = [];
        media.onTalking = (t) => seen.push(t);
        await media.startAudio();
        media.attachRemote(7, remoteTrack("r7"));
        expect(pending()).toBe(1);
        media.stop();
        expect(track.stop).toHaveBeenCalledTimes(1);
        expect(pending()).toBe(0);
        expect(audio.source.disconnect).toHaveBeenCalled();
        expect(audios(container)).toHaveLength(0);
        tick(TALK.sampleMs * 10);
        expect(seen).toEqual([]);
        expect(audio.analyser.getFloatTimeDomainData).not.toHaveBeenCalled();
        media.stop(); // twice: nothing more
        expect(track.stop).toHaveBeenCalledTimes(1);
    });

    it("stop or a second startAudio while talking reports the end of speech", async () => {
        const level = { rms: 0.1 };
        const audio = fakeAudioContext(level);
        const { media, tick } = setup({ ctx: audio.ctx });
        const seen: boolean[] = [];
        media.onTalking = (t) => seen.push(t);
        await media.startAudio();
        tick(TALK.sampleMs * 2);
        expect(seen).toEqual([true]);
        media.stop();
        expect(seen).toEqual([true, false]);
        media.stop();
        expect(seen).toEqual([true, false]);

        await media.startAudio();
        tick(TALK.sampleMs * 2);
        expect(seen).toEqual([true, false, true]);
        await media.startAudio();
        expect(seen).toEqual([true, false, true, false]);
    });

    it("stop resets mute and hold for the next call", async () => {
        const first = new FakeTrack();
        const next = new FakeTrack();
        const tracks = [first, next];
        const { media, container } = setup({ gum: async () => stream(tracks.shift()!) });
        await media.startAudio();
        media.setMuted(true);
        media.setHeld(true);
        media.stop();
        await media.startAudio();
        expect(next.enabled).toBe(true);
        media.attachRemote(3, remoteTrack("r3"));
        expect(audios(container)[0].muted).toBe(false);
    });

    it("stop while getUserMedia is pending ends the track it later gets", async () => {
        let resolve!: (s: MediaStream) => void;
        const late = new FakeTrack();
        const audio = fakeAudioContext({ rms: 0.1 });
        const { media, pending } = setup({ gum: () => new Promise((r) => (resolve = r)), ctx: audio.ctx });
        const p = media.startAudio();
        media.stop();
        resolve(stream(late));
        const got = await p;
        expect(late.stop).toHaveBeenCalledTimes(1);
        expect(got.readyState).toBe("ended");
        expect(audio.raw.createMediaStreamSource).not.toHaveBeenCalled();
        expect(pending()).toBe(0);
    });

    it("a second startAudio replaces the first track", async () => {
        const first = new FakeTrack();
        const second = new FakeTrack();
        const tracks = [first, second];
        const { media } = setup({ gum: async () => stream(tracks.shift()!) });
        await media.startAudio();
        await media.startAudio();
        expect(first.stop).toHaveBeenCalledTimes(1);
        expect(second.stop).not.toHaveBeenCalled();
        media.stop();
        expect(second.stop).toHaveBeenCalledTimes(1);
    });
});
