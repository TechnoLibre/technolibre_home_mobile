import { registerPlugin } from "@capacitor/core";
import type { PluginListenerHandle } from "@capacitor/core";

import type { TrackPoint } from "../services/map/trackStats";

export type TrackRecorderState = "idle" | "recording" | "paused";

export interface TrackRecorderStatus {
    state: TrackRecorderState;
    /** Null while idle. */
    entryId: string | null;
    /** Number of the last recorded point. */
    seq: number;
    /** Distance between kept points of the same segment, in metres. */
    distanceM: number;
    /** The journal refused a point of the current recording. */
    journalError?: boolean;
}

/**
 * `journaled` is false for a point the journal refused: only this event
 * carries it, so the app stores it now or loses it.
 */
export type TrackPointEvent = TrackPoint & { entryId: string; journaled?: boolean };

export interface TrackRecorderStateEvent {
    state: TrackRecorderState;
    entryId: string | null;
    /** As in `TrackRecorderStatus`; sent again when the first point is refused. */
    journalError?: boolean;
}

/**
 * Native GPS track recorder (Android foreground service). Transitions are
 * applied when their promise resolves. Every kept point is first written
 * to an encrypted per-entry journal, then emitted as `point` while the app
 * listens; `readJournal` returns what is still there and `ackJournal`
 * trims the points the app has stored.
 */
export interface TrackRecorderApi {
    /**
     * Rejects `no_location_permission`, `already_recording`,
     * `invalid_entry_id`, or `keystore_unavailable` when the journal cannot
     * be opened.
     */
    start(options: { entryId: string }): Promise<void>;
    pause(): Promise<void>;
    resume(): Promise<void>;
    stop(): Promise<void>;
    status(): Promise<TrackRecorderStatus>;
    readJournal(options: { entryId: string }): Promise<{ points: TrackPoint[] }>;
    /** Drops the journaled points with `seq <= upToSeq`. */
    ackJournal(options: { entryId: string; upToSeq: number }): Promise<void>;
    addListener(
        eventName: "point",
        listener: (event: TrackPointEvent) => void,
    ): Promise<PluginListenerHandle>;
    addListener(
        eventName: "stateChanged",
        listener: (event: TrackRecorderStateEvent) => void,
    ): Promise<PluginListenerHandle>;
}

export const TrackRecorder = registerPlugin<TrackRecorderApi>("TrackRecorder");
