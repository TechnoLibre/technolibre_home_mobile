/**
 * Storage of the map settings: the user's own map sources (`map_sources`),
 * the active source (a user preference) and the offline zones
 * (`map_zones`). Sources and zones are stored as JSON documents keyed by id.
 *
 * Preset sources are code, never rows: listSources prepends them and
 * saveSource refuses their ids.
 */

import { DatabaseService } from "../databaseService";
import { DEFAULT_SOURCE_ID, MapSource, PRESET_SOURCES } from "./mapSources";
import {
    BUILTIN_PROFILES, BuiltinProfileId, DEFAULT_PROFILE_ID, MapProfile,
    ProfilePatch, applyPatch, cleanPatch,
} from "./mapProfiles";
import type { North } from "./heading";
import { Bbox } from "./trackStats";
import { DEFAULT_SIMPLIFY_M, SIMPLIFY_CHOICES_M } from "./trackSimplify";
import { ZonePart } from "./tiles";

const ACTIVE_SOURCE_PREF = "map.active_source";
const ACTIVE_PROFILE_PREF = "map.active_profile";
const NORTH_PREF = "map.north";
const GESTURES_GUIDE_SEEN_PREF = "map.gestures_guide_seen";
const MEASURES_COLLAPSED_PREF = "map.measures_collapsed";
const TRACK_SIMPLIFY_PREF = "map.track_simplify_m";
const TRACK_UPLOAD_PREF = "map.track_upload";
const profileOverridePref = (id: string) => `map.profile_override.${id}`;

/**
 * One download of a zone: the tiles of one layer (a tiled source of the
 * style, see zoneFiles) over the part's bbox and zooms.
 */
export type MapZonePart = ZonePart & {
    layer: string;
    state: "pending" | "done" | "partial";
    /** Tiles on disk after the last run; `failed` those it could not fetch. */
    done: number;
    failed: number;
};

/** An offline zone, its download split into parts the user starts one by one. */
export interface MapZone {
    id: string;
    sourceId: string;
    name: string;
    bbox: Bbox;
    minZ: number;
    maxZ: number;
    parts: MapZonePart[];
    /**
     * Outcome of the last download of the source's style files (style,
     * sprite, glyphs) for this zone; absent until one ran. Only a vector
     * source has style files.
     */
    assets?: { failed: number };
    /** ISO 8601. */
    createdAt: string;
}

export class MapStore {
    constructor(private db: DatabaseService) {}

    /** Presets in their declared order, then the user's sources by name. */
    async listSources(): Promise<MapSource[]> {
        const rows = await this.db.rawQuery("SELECT json FROM map_sources");
        const custom = rows
            .map((r: any) => JSON.parse(r.json) as MapSource)
            .sort((a, b) => a.name.localeCompare(b.name));
        return [...PRESET_SOURCES, ...custom];
    }

    /** Inserts or replaces a user source; throws for a preset. */
    async saveSource(s: MapSource): Promise<void> {
        if (s.preset || PRESET_SOURCES.some((p) => p.id === s.id)) {
            throw new Error(`map source "${s.id}" is a preset`);
        }
        await this.db.rawRun(
            "INSERT OR REPLACE INTO map_sources (id, json) VALUES (?, ?)",
            [s.id, JSON.stringify(s)],
        );
    }

    async deleteSource(id: string): Promise<void> {
        await this.db.rawRun("DELETE FROM map_sources WHERE id = ?", [id]);
    }

    async getActiveSourceId(): Promise<string> {
        return (await this.db.getUserGraphicPref(ACTIVE_SOURCE_PREF)) ?? DEFAULT_SOURCE_ID;
    }

    async setActiveSourceId(id: string): Promise<void> {
        await this.db.setUserGraphicPref(ACTIVE_SOURCE_PREF, id);
    }

    /**
     * Built-in profiles, each with its stored override applied. A missing,
     * empty or corrupt override leaves the built-in as is.
     */
    async listProfiles(): Promise<MapProfile[]> {
        const out: MapProfile[] = [];
        for (const base of BUILTIN_PROFILES) {
            out.push(applyPatch(base, await this.readOverride(base.id)));
        }
        return out;
    }

    private async readOverride(id: string): Promise<ProfilePatch> {
        const raw = await this.db.getUserGraphicPref(profileOverridePref(id));
        if (!raw) return {};
        try {
            return cleanPatch(JSON.parse(raw));
        } catch {
            return {};
        }
    }

    /** Merges the valid fields of `patch` over the stored override; throws for an unknown id. */
    async saveProfileOverride(id: BuiltinProfileId, patch: ProfilePatch): Promise<void> {
        if (!BUILTIN_PROFILES.some((p) => p.id === id)) {
            throw new Error(`map profile "${id}" is not a built-in`);
        }
        const merged = { ...(await this.readOverride(id)), ...cleanPatch(patch) };
        await this.db.setUserGraphicPref(profileOverridePref(id), JSON.stringify(merged));
    }

    /** Clears the override; the preference has no delete, so it is set to "". */
    async resetProfile(id: BuiltinProfileId): Promise<void> {
        await this.db.setUserGraphicPref(profileOverridePref(id), "");
    }

    /** The active profile id; an empty or unknown value gives the default. */
    async getActiveProfileId(): Promise<string> {
        const id = await this.db.getUserGraphicPref(ACTIVE_PROFILE_PREF);
        return id && BUILTIN_PROFILES.some((p) => p.id === id) ? id : DEFAULT_PROFILE_ID;
    }

    async setActiveProfileId(id: string): Promise<void> {
        await this.db.setUserGraphicPref(ACTIVE_PROFILE_PREF, id);
    }

    /** Reference of the displayed degrees: "magnetic" or, for anything else, "true". */
    async getNorth(): Promise<North> {
        return (await this.db.getUserGraphicPref(NORTH_PREF)) === "magnetic" ? "magnetic" : "true";
    }

    async setNorth(n: North): Promise<void> {
        await this.db.setUserGraphicPref(NORTH_PREF, n);
    }

    /** Whether the map gestures guide was closed once; false until `setGesturesGuideSeen`. */
    async getGesturesGuideSeen(): Promise<boolean> {
        return (await this.db.getUserGraphicPref(GESTURES_GUIDE_SEEN_PREF)) === "true";
    }

    async setGesturesGuideSeen(): Promise<void> {
        await this.db.setUserGraphicPref(GESTURES_GUIDE_SEEN_PREF, "true");
    }

    /** Whether the measures banner of the map is folded; only "true" folds it. */
    async getMeasuresCollapsed(): Promise<boolean> {
        return (await this.db.getUserGraphicPref(MEASURES_COLLAPSED_PREF)) === "true";
    }

    async setMeasuresCollapsed(on: boolean): Promise<void> {
        await this.db.setUserGraphicPref(MEASURES_COLLAPSED_PREF, on ? "true" : "false");
    }

    /**
     * Tolerance in metres of the tracks sent to Odoo; an absent,
     * non-numeric or unoffered value gives DEFAULT_SIMPLIFY_M.
     */
    async getTrackSimplifyM(): Promise<number> {
        const raw = await this.db.getUserGraphicPref(TRACK_SIMPLIFY_PREF);
        const m = raw ? Number(raw) : NaN;
        return SIMPLIFY_CHOICES_M.includes(m) ? m : DEFAULT_SIMPLIFY_M;
    }

    /** Stores one of SIMPLIFY_CHOICES_M; throws for any other value. */
    async setTrackSimplifyM(m: number): Promise<void> {
        if (!SIMPLIFY_CHOICES_M.includes(m)) {
            throw new Error(`track simplification ${m} m is not offered`);
        }
        await this.db.setUserGraphicPref(TRACK_SIMPLIFY_PREF, String(m));
    }

    /** Whether finished tracks go to Odoo on their own: only "false" turns it off. */
    async getTrackUploadEnabled(): Promise<boolean> {
        return (await this.db.getUserGraphicPref(TRACK_UPLOAD_PREF)) !== "false";
    }

    async setTrackUploadEnabled(on: boolean): Promise<void> {
        await this.db.setUserGraphicPref(TRACK_UPLOAD_PREF, on ? "true" : "false");
    }

    /** Zones oldest first, only those of `sourceId` when given. */
    async listZones(sourceId?: string): Promise<MapZone[]> {
        const rows = sourceId === undefined
            ? await this.db.rawQuery("SELECT json FROM map_zones ORDER BY created_at")
            : await this.db.rawQuery(
                "SELECT json FROM map_zones WHERE source_id = ? ORDER BY created_at",
                [sourceId],
            );
        return rows.map((r: any) => JSON.parse(r.json) as MapZone);
    }

    /** Inserts or replaces a zone, progress of its parts included. */
    async saveZone(z: MapZone): Promise<void> {
        await this.db.rawRun(
            "INSERT OR REPLACE INTO map_zones (id, source_id, json, created_at) VALUES (?, ?, ?, ?)",
            [z.id, z.sourceId, JSON.stringify(z), z.createdAt],
        );
    }

    async deleteZone(id: string): Promise<void> {
        await this.db.rawRun("DELETE FROM map_zones WHERE id = ?", [id]);
    }
}
