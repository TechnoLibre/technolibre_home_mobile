/**
 * GPX 1.1 text of a recorded GPS track, and the file names it is shared
 * under. Pure: no storage, no plugin.
 */

import { noteFolderNames } from "../share/noteShareFiles";
import type { TrackPoint } from "./trackStats";

/** The `creator` attribute of every GPX this app writes. */
export const GPX_CREATOR = "ERPLibre";

const GPX_NAMESPACE = "http://www.topografix.com/GPX/1/1";

/** `text` with the five XML special characters escaped, for an element or an attribute value. */
export function xmlEscape(text: string): string {
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&apos;");
}

const isoTime = (t: number): string => new Date(t).toISOString();

/**
 * The GPX 1.1 document of a track named `name`: two-space indent, `\n`
 * line ends, one trailing `\n`. `<metadata>` holds the name and the first
 * point's time (no time without a point). The points, in their order, go
 * into one `<trkseg>` per run of equal `segment` (a pause starts a new
 * one); each `<trkpt>` carries `<ele>` only when its altitude is known,
 * then its time. The lines are joined once at the end, so a track of
 * 100 000 points costs one array of lines and one string.
 */
export function trackGpx(name: string, points: TrackPoint[]): string {
    const title = xmlEscape(name);
    const lines: string[] = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        `<gpx version="1.1" creator="${GPX_CREATOR}" xmlns="${GPX_NAMESPACE}">`,
        "  <metadata>",
        `    <name>${title}</name>`,
    ];
    if (points.length > 0) lines.push(`    <time>${isoTime(points[0].t)}</time>`);
    lines.push("  </metadata>", "  <trk>", `    <name>${title}</name>`);
    let segment: number | null = null;
    for (const p of points) {
        if (p.segment !== segment) {
            if (segment !== null) lines.push("    </trkseg>");
            lines.push("    <trkseg>");
            segment = p.segment;
        }
        const ele = p.alt !== null ? `<ele>${String(p.alt)}</ele>` : "";
        lines.push(`      <trkpt lat="${String(p.lat)}" lon="${String(p.lon)}">${ele}<time>${isoTime(p.t)}</time></trkpt>`);
    }
    if (segment !== null) lines.push("    </trkseg>");
    lines.push("  </trk>", "</gpx>", "");
    return lines.join("\n");
}

/**
 * One `.gpx` file name per track name, in order: the name cleaned and made
 * unique without regard to case as a zip folder name (noteFolderNames), so
 * a second « Tour » becomes « Tour (2).gpx ». The suffix of a name depends
 * only on the names before it.
 */
export function gpxFileNames(names: string[]): string[] {
    return noteFolderNames(names).map((n) => n + ".gpx");
}

/**
 * The file name of one track exported alone: its name cleaned as a zip
 * folder name (noteFolderNames), then `ext` (« .gpx », « .kml »…).
 */
export function trackFileName(name: string, ext: string): string {
    return noteFolderNames([name])[0] + ext;
}
