import type { AudioDevice, SoundSettings, SoundStream, TestSound } from "../../../plugins/hardwarePlugin";

/** A test of the speaker card: one of native's sounds, or the microphone loop. */
export type SpeakerTestId = TestSound | "loop";

/** The card's tests, in the order it shows them and lists the answers. */
export const SPEAKER_TESTS: readonly SpeakerTestId[] = ["left", "right", "both", "earpiece", "sweep", "loop"];

/** Above this share of its range, the stream a sound uses gets the louder warning. */
export const LOUD_RATIO = 0.5;

/**
 * Where a stream's volume sits in its range, 0 to 1: (volume − min) /
 * (max − min), a null `min` read as 0 (Android below 9). Null without a
 * stream, a volume or a maximum, and for an empty range.
 */
export function volumeRatio(stream: SoundStream | undefined): number | null {
    if (!stream || stream.volume === null || stream.max === null) return null;
    const min = stream.min ?? 0;
    if (stream.max <= min) return null;
    return (stream.volume - min) / (stream.max - min);
}

/**
 * The warning for test `id` when the stream it plays on — `voice_call` for
 * the earpiece, `music` for every other test — is strictly above
 * LOUD_RATIO of its range, with that share in whole percent; null below,
 * or without settings.
 */
export function loudWarning(
    settings: SoundSettings | null,
    id: SpeakerTestId,
): { stream: "music" | "voice_call"; pct: number } | null {
    if (!settings) return null;
    const stream = id === "earpiece" ? "voice_call" : "music";
    const ratio = volumeRatio(settings.streams.find((s) => s.key === stream));
    if (ratio === null || ratio <= LOUD_RATIO) return null;
    return { stream, pct: Math.round(ratio * 100) };
}

/** True when an output of the list is the built-in earpiece. */
export function hasEarpiece(devices: readonly AudioDevice[]): boolean {
    return devices.some((d) => d.kind === "earpiece" && d.output);
}

/** The tests answered « heard » and « not heard », each in SPEAKER_TESTS order. */
export function heardSummary(
    heard: Partial<Record<SpeakerTestId, boolean>>,
): { heard: SpeakerTestId[]; missed: SpeakerTestId[] } {
    return {
        heard: SPEAKER_TESTS.filter((id) => heard[id] === true),
        missed: SPEAKER_TESTS.filter((id) => heard[id] === false),
    };
}
