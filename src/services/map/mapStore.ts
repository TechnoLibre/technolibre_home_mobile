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
import { Bbox } from "./trackStats";
import { ZonePart } from "./tiles";

const ACTIVE_SOURCE_PREF = "map.active_source";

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
