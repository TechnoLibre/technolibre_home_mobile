/**
 * Sharing recorded GPS tracks through Android: one track as a .gpx, .kml
 * or .geojson file or as a text summary through the share sheet, one track
 * opened as a GPX in a map app, or every finished track as a .zip of .gpx
 * files. Works without a server: everything is read from the phone.
 */

import { Share } from "@capacitor/share";

import { t } from "../../i18n";
import type { Note, NoteEntryTrackParams } from "../../models/note";
import { NOTE_SHARE_NO_APP, NoteShare } from "../../plugins/noteSharePlugin";
import { fileUri, stageShareText, uriPath, writeShareText, zipPaths } from "../share/noteShareFiles";
import { isShareCancelled } from "../share/shareCancel";
import { trackGeoJsonFile, trackKml } from "./trackFormats";
import { gpxFileNames, trackFileName, trackGpx } from "./trackGpx";
import type { TrackPoint } from "./trackStats";
import type { TrackStore } from "./trackStore";

/** What a one-track export came to: shared, nothing to share, or the chooser closed. */
export type ExportOutcome = "shared" | "empty" | "cancelled";

/** A file format one track is exported as. */
export type TrackFileFormat = "gpx" | "kml" | "geojson";

/** The extension of each format's file name. */
export const TRACK_FILE_EXT: Record<TrackFileFormat, string> = { gpx: ".gpx", kml: ".kml", geojson: ".geojson" };

/** The MIME type a GPX file is opened with in a map app. */
export const GPX_MIME = "application/gpx+xml";

/** The writer of each format: the whole file text of a named track. */
const TRACK_WRITERS: Record<TrackFileFormat, (name: string, points: TrackPoint[]) => string> = {
    gpx: trackGpx,
    kml: trackKml,
    geojson: trackGeoJsonFile,
};

/**
 * Shares the track `entryId` as `<name>` plus the format's extension
 * (trackFileName), written as UTF-8 to cache/share, cleared first. A
 * track without a point stages nothing and resolves to "empty"; a chooser
 * the user closes resolves to "cancelled"; any other failure is thrown.
 */
export async function shareTrackFile(
    entryId: string,
    name: string,
    format: TrackFileFormat,
    store: Pick<TrackStore, "listPoints">,
): Promise<ExportOutcome> {
    const points = await store.listPoints(entryId);
    if (points.length === 0) return "empty";
    const text = TRACK_WRITERS[format](name, points);
    const uri = await stageShareText(trackFileName(name, TRACK_FILE_EXT[format]), text);
    try {
        await Share.share({ title: name, files: [uri], dialogTitle: t("track.menu.export") });
    } catch (e) {
        if (isShareCancelled(e)) return "cancelled";
        throw e;
    }
    return "shared";
}

/** Shares the track `entryId` as `<name>.gpx` (shareTrackFile in GPX). */
export async function shareTrackGpx(
    entryId: string,
    name: string,
    store: Pick<TrackStore, "listPoints">,
): Promise<ExportOutcome> {
    return shareTrackFile(entryId, name, "gpx", store);
}

/**
 * Shares `text` (a track summary, its coordinates) through the share
 * sheet under `title`. A chooser the user closes resolves to "cancelled";
 * any other failure is thrown.
 */
export async function shareTrackText(title: string, text: string): Promise<"shared" | "cancelled"> {
    try {
        await Share.share({ title, text, dialogTitle: t("track.menu.summary") });
    } catch (e) {
        if (isShareCancelled(e)) return "cancelled";
        throw e;
    }
    return "shared";
}

/**
 * Opens the track `entryId` in a map app: its GPX is staged in cache/share
 * as `<name>.gpx`, cleared first, then handed to Android's ACTION_VIEW as
 * application/gpx+xml (NoteShare.viewFile), which lets the user pick the
 * app. A track without a point opens nothing and resolves to "empty"; no
 * app taking the file resolves to "no_app"; any other failure is thrown.
 */
export async function openTrackInMapApp(
    entryId: string,
    name: string,
    store: Pick<TrackStore, "listPoints">,
): Promise<"opened" | "empty" | "no_app"> {
    const points = await store.listPoints(entryId);
    if (points.length === 0) return "empty";
    const uri = await stageShareText(trackFileName(name, TRACK_FILE_EXT.gpx), trackGpx(name, points));
    try {
        await NoteShare.viewFile({ path: uriPath(uri), mimeType: GPX_MIME });
    } catch (e) {
        if ((e as { code?: unknown } | null)?.code === NOTE_SHARE_NO_APP) return "no_app";
        throw e;
    }
    return "opened";
}

/** A finished track to export: its entry id and the name its file takes. */
interface DoneTrack {
    entryId: string;
    name: string;
    startedAt: number;
}

/** Every `done` track entry of every note, archived notes included, oldest start first. */
function doneTracks(notes: Note[]): DoneTrack[] {
    const tracks: DoneTrack[] = [];
    for (const note of notes) {
        for (const e of note.entries) {
            if (e.type !== "track") continue;
            const p = e.params as NoteEntryTrackParams;
            if (p.state !== "done") continue;
            tracks.push({ entryId: e.id, name: p.name || note.title || t("label.untitled"), startedAt: p.startedAt });
        }
    }
    return tracks.sort((a, b) => a.startedAt - b.startedAt);
}

/** `date` as YYYY-MM-DD in local time. */
function localDate(date: Date): string {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Shares every finished track as one .zip of .gpx files, named
 * `map.export_zip_name` with today's local date; resolves to the number of
 * tracks in it. A track without a point is left out; with none left,
 * nothing is zipped nor shared and the result is 0.
 *
 * cache/share is cleared and created first (zipPaths). The tracks are then
 * read ONE AT A TIME: each one's points become a GPX string written to
 * cache/share under its file name, and both are dropped before the next
 * track is read, so memory holds one track at a time, never the sum. The
 * native zip then streams the files from cache/share: no GPX crosses the
 * bridge as `texts`, which the plugin copies into Java strings (at about
 * 95 bytes a point, hundreds of tracks are tens of MB of JSON, enough to
 * freeze the WebView or run out of memory). A chooser the user closes
 * counts as shared.
 */
export async function shareAllTracksZip(
    notes: Note[],
    store: Pick<TrackStore, "listPoints">,
    now: Date = new Date(),
): Promise<number> {
    const tracks = doneTracks(notes);
    const { dir } = await zipPaths([]);
    const names: string[] = [];
    const files: { path: string; name: string }[] = [];
    for (const track of tracks) {
        const points = await store.listPoints(track.entryId);
        if (points.length === 0) continue;
        names.push(track.name);
        // noteFolderNames dedupes in order: the names already given never change.
        const fileName = gpxFileNames(names)[names.length - 1];
        await writeShareText(fileName, trackGpx(track.name, points));
        files.push({ path: `${dir}/${fileName}`, name: fileName });
    }
    if (files.length === 0) return 0;
    const zipName = t("map.export_zip_name", { date: localDate(now) }) + ".zip";
    const zip = await NoteShare.zip({
        id: `tracks-gpx-${now.getTime()}`,
        out: `${dir}/${zipName}`,
        files,
        texts: [],
    });
    try {
        await Share.share({ title: zipName, files: [fileUri(zip.path)], dialogTitle: t("map.export_all") });
    } catch (e) {
        if (!isShareCancelled(e)) throw e;
    }
    return files.length;
}
