/**
 * The audio side of a call in the WebView: the microphone track, its mute
 * and hold, one `<audio>` element per remote session, and a talking
 * detector on the microphone. No peer connection here: the mesh puts the
 * track on its transceivers, this module only owns the track and what
 * plays. One instance serves one call at a time; `stop()` ends what it
 * holds and leaves it ready for the next call.
 */
import type { Timers } from "./callProtocol";

/** The microphone's processing: all three on, as Odoo's web client asks. */
export const AUDIO_CONSTRAINTS = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
} as const;

/**
 * The talking detector: the RMS of the analyser's time-domain samples, read
 * every `sampleMs`; `onAfter` samples above `threshold` in a row turn
 * talking on, `offAfter` samples at or below it turn it off.
 */
export const TALK = { threshold: 0.02, sampleMs: 100, onAfter: 2, offAfter: 5 } as const;

/** The detector's state between two samples: counts of loud and quiet samples in a row. */
export interface TalkingState {
    talking: boolean;
    above: number;
    below: number;
}

/**
 * One sample of the detector: a loud sample resets the quiet count and the
 * reverse, so a short noise or a short pause does not flip the state. The
 * counts stop at their limit.
 */
export function talkingStep(prev: TalkingState, rms: number): TalkingState {
    if (rms > TALK.threshold) {
        const above = Math.min(prev.above + 1, TALK.onAfter);
        return { talking: prev.talking || above >= TALK.onAfter, above, below: 0 };
    }
    const below = Math.min(prev.below + 1, TALK.offAfter);
    return { talking: prev.talking && below < TALK.offAfter, above: 0, below };
}

/**
 * The microphone could not start: `denied` when the user or the system
 * refuses it (`NotAllowedError`, `SecurityError`), `unavailable` for every
 * other failure (no device, device busy, a stream without audio).
 */
export class CallMediaError extends Error {
    constructor(readonly reason: "denied" | "unavailable") {
        super(`microphone ${reason}`);
        this.name = "CallMediaError";
    }
}

const DENIED_NAMES = new Set(["NotAllowedError", "SecurityError", "PermissionDeniedError"]);

export interface CallMediaDeps {
    getUserMedia(c: MediaStreamConstraints): Promise<MediaStream>;
    /** The context the detector reads from; null runs the call without detector. Never closed here. */
    audioContext(): AudioContext | null;
    timers: Timers;
    /** Where the remote `<audio>` elements are appended. */
    container(): HTMLElement;
}

interface Monitor {
    source: MediaStreamAudioSourceNode;
    analyser: AnalyserNode;
    buffer: Parameters<AnalyserNode["getFloatTimeDomainData"]>[0];
    timer: unknown;
    state: TalkingState;
}

const QUIET: TalkingState = { talking: false, above: 0, below: 0 };

export class CallMedia {
    /** Called on each change of the detector's state, never twice with the same value. */
    onTalking: ((t: boolean) => void) | null = null;

    private track: MediaStreamTrack | null = null;
    private stream: MediaStream | null = null;
    private monitor: Monitor | null = null;
    private readonly remotes = new Map<number, HTMLAudioElement>();
    private muted = false;
    private held = false;
    /**
     * Bumped by each `startAudio()` and `stop()`: a `getUserMedia` that
     * resolves under an older value belongs to a request already replaced,
     * and its tracks are stopped at once.
     */
    private generation = 0;

    constructor(private readonly deps: CallMediaDeps) {}

    /**
     * Opens the microphone and resolves with its track, enabled unless muted
     * or held. It may run while `join_call` is in flight and be awaited
     * later: a `stop()` or a newer `startAudio()` in between stops the
     * track it gets, and the promise still resolves with that ended track
     * (`readyState` "ended"), which the caller, replaced by then, ignores.
     * A newer track replaces the current one, which is stopped.
     * Rejects with `CallMediaError`.
     */
    async startAudio(): Promise<MediaStreamTrack> {
        const generation = ++this.generation;
        let stream: MediaStream;
        try {
            stream = await this.deps.getUserMedia({ audio: { ...AUDIO_CONSTRAINTS }, video: false });
        } catch (e) {
            const name = (e as { name?: unknown } | null)?.name;
            throw new CallMediaError(typeof name === "string" && DENIED_NAMES.has(name) ? "denied" : "unavailable");
        }
        const track = stream.getAudioTracks()[0];
        if (generation !== this.generation) {
            stopAll(stream);
            if (track) return track;
            throw new CallMediaError("unavailable");
        }
        if (!track) {
            stopAll(stream);
            throw new CallMediaError("unavailable");
        }
        this.releaseTrack();
        this.track = track;
        this.stream = stream;
        this.applyTrack();
        this.startMonitor(stream);
        return track;
    }

    /** Mutes the microphone by disabling its track, which stays open for the unmute. */
    setMuted(m: boolean): void {
        this.muted = m;
        this.applyTrack();
    }

    /**
     * Holds the call: the microphone is disabled and every remote element is
     * muted, whatever the mute state; releasing it gives back the mute state
     * set last, including a change made during the hold.
     */
    setHeld(h: boolean): void {
        this.held = h;
        this.applyTrack();
        for (const el of this.remotes.values()) el.muted = h;
    }

    /**
     * Plays a remote session's audio track: one autoplay `<audio>` element per
     * session id, reused when the session's track changes. `play()` is
     * called too, since autoplay may be blocked where play() is not, and its
     * refusal is ignored.
     */
    attachRemote(id: number, track: MediaStreamTrack): void {
        let el = this.remotes.get(id);
        if (!el) {
            const container = this.deps.container();
            el = container.ownerDocument.createElement("audio");
            el.autoplay = true;
            container.appendChild(el);
            this.remotes.set(id, el);
        }
        el.muted = this.held;
        el.srcObject = new MediaStream([track]);
        const played = el.play() as Promise<void> | undefined;
        played?.catch?.(() => undefined);
    }

    /** Stops and removes a remote session's element; an unknown id does nothing. */
    detachRemote(id: number): void {
        const el = this.remotes.get(id);
        if (!el) return;
        this.remotes.delete(id);
        el.pause();
        el.srcObject = null;
        el.remove();
    }

    /**
     * Ends the call's media: the microphone track (and one still pending in
     * `getUserMedia`), the detector and its timer, every remote element; mute
     * and hold go back to off. Calling it again does nothing more.
     */
    stop(): void {
        this.generation++;
        this.releaseTrack();
        for (const id of [...this.remotes.keys()]) this.detachRemote(id);
        this.muted = false;
        this.held = false;
    }

    private applyTrack(): void {
        if (this.track) this.track.enabled = !this.muted && !this.held;
    }

    private releaseTrack(): void {
        this.stopMonitor();
        if (this.stream) stopAll(this.stream);
        else this.track?.stop();
        this.track = null;
        this.stream = null;
    }

    private startMonitor(stream: MediaStream): void {
        const ctx = this.deps.audioContext();
        if (!ctx) return;
        // A context created outside a user gesture starts suspended and reads silence.
        if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        source.connect(analyser);
        const monitor: Monitor = {
            source,
            analyser,
            buffer: new Float32Array(analyser.fftSize),
            timer: null,
            state: QUIET,
        };
        this.monitor = monitor;
        this.scheduleSample(monitor);
    }

    private scheduleSample(monitor: Monitor): void {
        monitor.timer = this.deps.timers.setTimeout(() => {
            if (this.monitor !== monitor) return;
            this.sample(monitor);
            this.scheduleSample(monitor);
        }, TALK.sampleMs);
    }

    /** A disabled track (muted or held) counts as silent without reading the analyser. */
    private sample(monitor: Monitor): void {
        let rms = 0;
        if (this.track?.enabled) {
            monitor.analyser.getFloatTimeDomainData(monitor.buffer);
            let sum = 0;
            for (const v of monitor.buffer) sum += v * v;
            rms = Math.sqrt(sum / monitor.buffer.length);
        }
        const next = talkingStep(monitor.state, rms);
        const changed = next.talking !== monitor.state.talking;
        monitor.state = next;
        if (changed) this.onTalking?.(next.talking);
    }

    /** Stops the detector; a talking state it leaves is reported off, since the next detector starts quiet. */
    private stopMonitor(): void {
        const monitor = this.monitor;
        if (!monitor) return;
        this.monitor = null;
        this.deps.timers.clearTimeout(monitor.timer);
        if (monitor.state.talking) this.onTalking?.(false);
        try {
            monitor.source.disconnect();
        } catch {
            // Already disconnected
        }
    }
}

function stopAll(stream: MediaStream): void {
    for (const t of stream.getTracks()) t.stop();
}
