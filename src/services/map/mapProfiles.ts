/**
 * Map profiles: how the camera and the position marker behave for a way of
 * moving. The built-in profiles are code, never rows; a user change is a
 * patch that holds only the fields that differ, applied over the built-in.
 */

import type { North } from "./heading";

export type { North };

export type BuiltinProfileId = "walk" | "bike" | "car";

export const ICON_IDS = [
    "arrow", "walker", "bike", "car", "truck", "motorcycle", "boat",
] as const;
export type IconId = (typeof ICON_IDS)[number];

export type MeasureId =
    | "speed" | "heading" | "altitude" | "distance"
    | "elapsed" | "moving" | "avgSpeed" | "maxSpeed";

const MEASURE_IDS: readonly MeasureId[] = [
    "speed", "heading", "altitude", "distance",
    "elapsed", "moving", "avgSpeed", "maxSpeed",
];

export interface MapProfile {
    id: string;
    /** i18n key of the profile's name. */
    nameKey: string;
    icon: IconId;
    /** Camera tilt in degrees, 0 to 60. */
    pitch: number;
    /** What points up on screen. */
    align: "north" | "heading";
    /** Zoom the camera follows at, exactly; null keeps the current zoom. */
    followZoom: number | null;
    measures: MeasureId[];
    /** Speed (km/h) above which the profile suits the motion; null for none. */
    switchSpeedKmh: number | null;
    builtin: boolean;
}

export const DEFAULT_PROFILE_ID: BuiltinProfileId = "walk";

export const BUILTIN_PROFILES: readonly MapProfile[] = [
    {
        id: "walk",
        nameKey: "map.profile.name_walk",
        icon: "arrow",
        pitch: 0,
        align: "north",
        followZoom: 16,
        measures: ["speed", "heading", "altitude", "distance", "elapsed"],
        switchSpeedKmh: null,
        builtin: true,
    },
    {
        id: "bike",
        nameKey: "map.profile.name_bike",
        icon: "bike",
        pitch: 30,
        align: "heading",
        followZoom: 16,
        measures: ["speed", "heading", "distance", "elapsed", "avgSpeed"],
        switchSpeedKmh: 12,
        builtin: true,
    },
    {
        id: "car",
        nameKey: "map.profile.name_car",
        icon: "car",
        pitch: 60,
        align: "heading",
        followZoom: 17,
        measures: ["speed", "heading", "altitude", "distance", "avgSpeed"],
        switchSpeedKmh: 25,
        builtin: true,
    },
];

export type ProfilePatch = Partial<
    Pick<MapProfile, "icon" | "pitch" | "align" | "followZoom" | "measures" | "switchSpeedKmh">
>;

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Keeps the valid fields of an untrusted patch and drops the others. */
export function cleanPatch(raw: unknown): ProfilePatch {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const r = raw as Record<string, unknown>;
    const out: ProfilePatch = {};
    if (ICON_IDS.includes(r.icon as IconId)) out.icon = r.icon as IconId;
    if (isNum(r.pitch) && r.pitch >= 0 && r.pitch <= 60) out.pitch = r.pitch;
    if (r.align === "north" || r.align === "heading") out.align = r.align;
    if (r.followZoom === null) {
        out.followZoom = null;
    } else if (isNum(r.followZoom) && Number.isInteger(r.followZoom)
        && r.followZoom >= 2 && r.followZoom <= 20) {
        out.followZoom = r.followZoom;
    }
    if (Array.isArray(r.measures)) {
        const seen: MeasureId[] = [];
        for (const m of r.measures) {
            if (MEASURE_IDS.includes(m as MeasureId) && !seen.includes(m as MeasureId)) {
                seen.push(m as MeasureId);
            }
        }
        out.measures = seen;
    }
    if (r.switchSpeedKmh === null) {
        out.switchSpeedKmh = null;
    } else if (isNum(r.switchSpeedKmh) && r.switchSpeedKmh >= 1 && r.switchSpeedKmh <= 200) {
        out.switchSpeedKmh = r.switchSpeedKmh;
    }
    return out;
}

/**
 * The profile with the patch's fields replacing the base's. The measures
 * array is copied so that a caller mutating the result never reaches the
 * built-in or the patch.
 */
export function applyPatch(base: MapProfile, patch: ProfilePatch): MapProfile {
    return { ...base, ...patch, measures: [...(patch.measures ?? base.measures)] };
}
