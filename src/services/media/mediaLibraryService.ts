/**
 * Keeps the media library's index in step with its roots.
 *
 * A run scans every root in listRoots() order through the native plugin,
 * plans the root's rows with planIndex, writes them, reads the tags of the
 * new or changed files in batches of TAG_BATCH, makes the covers of the new
 * or changed albums, then deletes the cover files of albums no longer
 * indexed. One run at a time: a call during a run gets the one follow-up
 * run queued behind it, shared by every such call. rescanRoot runs the
 * same way over one root; a follow-up run scans every root as soon as one
 * of its calls is rescanAll, else the roots its rescanRoot calls named.
 *
 * A root whose scan fails keeps its albums and tracks; only its scanError
 * (denied, gone, failed) and scannedAt change. A store write that rejects
 * ends that root's work as failed and the run goes on with the next root.
 * A root whose scan matches its index (plan.unchanged) writes nothing but
 * its scannedAt.
 *
 * An album waiting for its cover is stored with its previous signature
 * ("" when new); the planned one is written with the cover, each album as
 * its makeCover settles. A run that stops before a cover leaves that album's
 * signature unmatched, so the next run plans its cover again.
 *
 * After each run and each removal, onIndexChanged lets the player mirror
 * the index natively.
 *
 * Removal and a run: every write of a run for a root goes through
 * write(rootId, fn), which checks `removed` and calls fn in the same
 * synchronous turn and keeps its promise in `inflight`. removeRoot adds the
 * id to `removed` before its first await, cancels that root's scan, awaits
 * `inflight`, then gives the grant back and deletes, so no write of the run
 * can land after the delete. `removed` is refilled when a run starts, from
 * the removals still under way (`removing`): a run that started before the
 * delete refuses that root's writes, a root added again after it is
 * written by the next run.
 *
 * The phone source (« Tous les médias du téléphone ») is the root
 * PHONE_ROOT_ID of kind "mediastore": its scan reads Android's media index,
 * whose files carry their tags, and it holds no grant to give back. Its
 * permissions are asked only by setPhoneSource(true); a run never asks
 * them, a scan refused for lack of them marks the root denied. A scan
 * that read one kind only (the other permission withdrawn) keeps the
 * stored tracks of the other kind and marks the root denied when it kept
 * any, so one withdrawn permission empties no album either.
 */

import { v4 as uuidv4 } from "uuid";
import { accessRefusal, anyGranted } from "../../plugins/mediaLibraryPlugin";
import type { MediaLibraryPluginApi, ScanProgress, ScanResult, ScanSource, TrackTags } from "../../plugins/mediaLibraryPlugin";
import { PHONE_ROOT_ID, rootIdOf } from "./mediaIds";
import { albumTotals, planIndex, withUnreadKinds } from "./mediaIndex";
import type { MediaAlbum, MediaLibraryStore, MediaRoot, MediaScanError, MediaTrack } from "./mediaLibraryStore";

/** A root scanned less than this long ago (ms) is not rescanned by rescanIfStale. */
export const MEDIA_RESCAN_AFTER_MS = 300_000;
/** How many URIs one readTags call carries. */
export const TAG_BATCH = 16;

export type ScanPhase = "idle" | "listing" | "tags" | "covers";

/**
 * Where the run is. folders and files count the native walk of the root
 * being listed (scanProgress); tagsDone and tagsTotal count its tracks
 * whose tags are read, during "tags", and its covers during "covers".
 */
export interface ScanState {
    phase: ScanPhase;
    rootName: string | null;
    folders: number;
    files: number;
    tagsDone: number;
    tagsTotal: number;
}

/** roots: the roots the run went through; albums: every album indexed once it ended. */
export interface ScanSummary {
    roots: number;
    albums: number;
    failed: { rootId: string; error: MediaScanError }[];
}

export type AddRootResult =
    | { kind: "added"; root: MediaRoot }
    | { kind: "already"; root: MediaRoot }
    | { kind: "cancelled" }
    | { kind: "failed"; code: string };

/** What setPhoneSource did: on, off, or refused (blocked: Android no longer asks). */
export type PhoneSourceResult = "on" | "off" | "denied" | "blocked";

/** The uri stored for the phone source, which has no tree. */
export const PHONE_SOURCE_URI = "mediastore:external";

const IDLE: ScanState = { phase: "idle", rootName: null, folders: 0, files: 0, tagsDone: 0, tagsTotal: 0 };

/** The string `code` of a plugin rejection, null when it carries none. */
function codeOf(e: unknown): string | null {
    if (typeof e === "object" && e !== null && "code" in e && typeof e.code === "string" && e.code !== "") {
        return e.code;
    }
    return null;
}

/**
 * "denied" and "gone" as the scan rejected them; "uri_not_allowed" (the
 * root's tree grant is no longer held) reads "denied", so the page offers
 * to choose the folder again; any other rejection reads "failed".
 */
export function scanErrorOf(e: unknown): MediaScanError {
    const code = codeOf(e);
    if (code === "uri_not_allowed") return "denied";
    return code === "denied" || code === "gone" ? code : "failed";
}

/** Logs a failure by its kind only: a message can carry a URI. */
function warn(what: string, e: unknown): void {
    console.warn(`[media] ${what} failed:`, e instanceof Error ? e.name : typeof e);
}

export class MediaLibraryService {
    private running: Promise<ScanSummary> | null = null;
    private followUp: Promise<ScanSummary> | null = null;
    /** The roots the queued follow-up run scans, null for every root. */
    private followUpRoots: Set<string> | null = null;
    /** The roots the run being started scans, null for every root; run() takes it at its start. */
    private nextRoots: ReadonlySet<string> | null = null;
    /** The roots the run under way scans, null for every root. */
    private runRoots: ReadonlySet<string> | null = null;
    /** Roots whose writes the current run refuses. */
    private removed = new Set<string>();
    /** Roots whose removeRoot has not finished. */
    private removing = new Set<string>();
    /** The run's last write; removeRoot awaits it before deleting. */
    private inflight: Promise<void> = Promise.resolve();
    /** The root being listed and the id of its native scan. */
    private current: { rootId: string; scanId: string } | null = null;
    private listening = false;
    private scanState: ScanState = IDLE;
    private subscribers = new Set<(s: ScanState) => void>();
    /**
     * Called with the id of each removed root once its rows are deleted,
     * so the player stops its album and forgets its positions; a rejection
     * is logged and the removal still resolves.
     */
    onRootRemoved: ((rootId: string) => Promise<void>) | null = null;
    /**
     * Called once when each run ends and at the end of each removal, so the
     * player's native copy of the library follows the index; a rejection
     * is logged and neither the run nor the removal fails for it.
     */
    onIndexChanged: (() => Promise<void>) | null = null;

    constructor(
        readonly store: MediaLibraryStore,
        private plugin: MediaLibraryPluginApi,
        private now: () => Date = () => new Date(),
    ) {}

    state(): ScanState {
        return this.scanState;
    }

    /** Calls fn with every new state; answers the function that stops the calls. */
    subscribe(fn: (s: ScanState) => void): () => void {
        this.subscribers.add(fn);
        return () => {
            this.subscribers.delete(fn);
        };
    }

    /** Scans every root. During a run, answers the one follow-up run queued behind it. */
    rescanAll(): Promise<ScanSummary> {
        return this.queue(null);
    }

    /**
     * Scans the root id alone (none when it is not stored). During a run,
     * answers the one follow-up run queued behind it, which then scans id
     * too.
     */
    rescanRoot(id: string): Promise<ScanSummary> {
        return this.queue(id);
    }

    /** Starts a run over id, or every root for null, or adds it to the follow-up run. */
    private queue(id: string | null): Promise<ScanSummary> {
        if (this.followUp) {
            if (id === null) this.followUpRoots = null;
            else this.followUpRoots?.add(id);
            return this.followUp;
        }
        const roots = id === null ? null : new Set([id]);
        if (!this.running) {
            this.nextRoots = roots;
            return this.start();
        }
        this.followUpRoots = roots;
        this.followUp = this.running.catch(() => undefined).then(() => {
            this.nextRoots = this.followUpRoots;
            this.followUp = null;
            this.followUpRoots = null;
            return this.start();
        });
        return this.followUp;
    }

    /**
     * Runs rescanAll when a root was never scanned or was scanned more than
     * MEDIA_RESCAN_AFTER_MS ago (or at a time ahead of the clock); answers
     * null when none was. During a run of every root, answers that run; a
     * run of some roots only (rescanRoot) is answered when none is stale.
     */
    async rescanIfStale(): Promise<ScanSummary | null> {
        if (this.followUp && this.followUpRoots === null) return this.followUp;
        if (this.running && this.runRoots === null) return this.followUp ?? this.running;
        const now = this.now().getTime();
        const roots = await this.store.listRoots();
        const stale = roots.some((r) => {
            if (r.scannedAt === null) return true;
            const age = now - Date.parse(r.scannedAt);
            return !(age >= 0 && age <= MEDIA_RESCAN_AFTER_MS);
        });
        if (stale) return this.rescanAll();
        return this.followUp ?? this.running ?? null;
    }

    /**
     * Opens Android's folder picker and stores the folder chosen as a root,
     * then starts a run in the background. A folder already a root is
     * stored again with the grant the picker has just taken (its writable,
     * its error cleared) and rescanned. Nothing is stored when the picker
     * is closed or rejects.
     */
    async addRoot(): Promise<AddRootResult> {
        let picked;
        try {
            picked = (await this.plugin.pickRoot()).root;
        } catch (e) {
            return { kind: "failed", code: codeOf(e) ?? "failed" };
        }
        if (!picked) return { kind: "cancelled" };
        const existing = await this.store.findRootByUri(picked.uri);
        if (existing) {
            const root: MediaRoot = { ...existing, writable: picked.writable, scanError: null };
            await this.store.putRoot(root);
            this.rescanInBackground();
            return { kind: "already", root };
        }
        const root: MediaRoot = {
            id: await rootIdOf(picked.uri),
            kind: "saf",
            uri: picked.uri,
            name: picked.name,
            writable: picked.writable,
            addedAt: this.now().toISOString(),
            scannedAt: null,
            scanError: null,
        };
        await this.store.putRoot(root);
        this.rescanInBackground();
        return { kind: "added", root };
    }

    /**
     * Removes the root with its albums, tracks, positions and covers, and
     * gives a folder's grant back (a refusal is logged, the root still
     * goes), then calls onRootRemoved. A run under way writes nothing more
     * for that root.
     */
    async removeRoot(id: string): Promise<void> {
        this.removed.add(id);
        this.removing.add(id);
        const scanning = this.current?.rootId === id ? this.current.scanId : null;
        try {
            if (scanning) {
                try {
                    await this.plugin.cancelScan({ scanId: scanning });
                } catch (e) {
                    warn("cancelScan", e);
                }
            }
            await this.inflight;
            const root = await this.store.getRoot(id);
            if (root?.kind === "saf") {
                try {
                    await this.plugin.releaseRoot({ uri: root.uri });
                } catch (e) {
                    warn("releaseRoot", e);
                }
            }
            await this.store.deleteRoot(id);
            if (this.onRootRemoved) {
                try {
                    await this.onRootRemoved(id);
                } catch (e) {
                    warn("onRootRemoved", e);
                }
            }
            await this.deleteCovers();
        } finally {
            this.removing.delete(id);
        }
        await this.indexChanged();
    }

    /**
     * Turns the phone source on or off. On: reads the access states and,
     * unless both kinds are granted, asks them; with neither granted after,
     * answers the refusal and stores nothing; with either, stores the root
     * (its addedAt kept when it exists, its error cleared) and starts a run
     * in the background. Off: removes the root with its albums.
     */
    async setPhoneSource(on: boolean, name: string): Promise<PhoneSourceResult> {
        if (!on) {
            await this.removeRoot(PHONE_ROOT_ID);
            return "off";
        }
        const before = await this.plugin.mediaAccess();
        const after = before.audio === "granted" && before.video === "granted"
            ? before
            : await this.plugin.requestMediaAccess();
        if (!anyGranted(after)) return accessRefusal(before, after);
        const existing = await this.store.getRoot(PHONE_ROOT_ID);
        await this.store.putRoot({
            id: PHONE_ROOT_ID,
            kind: "mediastore",
            uri: PHONE_SOURCE_URI,
            name,
            writable: false,
            addedAt: existing?.addedAt ?? this.now().toISOString(),
            scannedAt: existing?.scannedAt ?? null,
            scanError: null,
        });
        this.rescanInBackground();
        return "on";
    }

    // Run

    private rescanInBackground(): void {
        this.rescanAll().catch((e) => warn("rescan", e));
    }

    private start(): Promise<ScanSummary> {
        const run = this.run().finally(() => {
            if (this.running === run) this.running = null;
            void this.indexChanged();
        });
        this.running = run;
        return run;
    }

    private async run(): Promise<ScanSummary> {
        const only = this.nextRoots;
        this.nextRoots = null;
        this.runRoots = only;
        this.removed = new Set(this.removing);
        const failed: ScanSummary["failed"] = [];
        try {
            await this.listen();
            const roots = (await this.store.listRoots())
                .filter((r) => !this.removed.has(r.id) && (only === null || only.has(r.id)));
            for (const root of roots) {
                let error: MediaScanError | null;
                try {
                    error = await this.indexRoot(root);
                } catch (e) {
                    warn("index", e);
                    error = await this.markFailed(root.id);
                }
                if (error) failed.push({ rootId: root.id, error });
            }
            const albums = await this.deleteCovers();
            return { roots: roots.length, albums, failed };
        } finally {
            this.current = null;
            this.setState(IDLE);
        }
    }

    /** Calls onIndexChanged, if set; a rejection is logged by its kind. */
    private async indexChanged(): Promise<void> {
        if (!this.onIndexChanged) return;
        try {
            await this.onIndexChanged();
        } catch (e) {
            warn("onIndexChanged", e);
        }
    }

    /** Deletes the cover files of every album not indexed; answers how many albums are. */
    private async deleteCovers(): Promise<number> {
        const keep = (await this.store.listAlbums()).map((a) => a.id);
        try {
            await this.plugin.deleteCovers({ keep });
        } catch (e) {
            warn("deleteCovers", e);
        }
        return keep.length;
    }

    /** Marks a root whose indexing threw as failed; answers null when the root was removed meanwhile. */
    private async markFailed(id: string): Promise<MediaScanError | null> {
        try {
            if (!(await this.write(id, () => this.store.setRootScan(id, this.now().toISOString(), "failed")))) return null;
        } catch (e) {
            warn("setRootScan", e);
        }
        return "failed";
    }

    /**
     * Calls fn unless the root was removed, in the same synchronous turn as
     * the check, and keeps its promise as the write in flight. Answers
     * false when the write was refused: the root's work then ends.
     */
    private write(rootId: string, fn: () => Promise<void>): Promise<boolean> {
        if (this.removed.has(rootId)) return Promise.resolve(false);
        const p = fn();
        this.inflight = p.catch(() => undefined);
        return p.then(() => true);
    }

    /**
     * Scans and indexes one root; answers how its scan failed, denied too
     * when it kept the tracks of a kind it could not read, null when it
     * did not (or the root went). A rejected store write is thrown.
     */
    private async indexRoot(root: MediaRoot): Promise<MediaScanError | null> {
        const id = root.id;
        if (this.removed.has(id)) return null;
        const scanId = uuidv4();
        this.current = { rootId: id, scanId };
        this.setState({ ...IDLE, phase: "listing", rootName: root.name });
        let result: ScanResult;
        try {
            const source: ScanSource = root.kind === "mediastore"
                ? { scanId, source: "mediastore" }
                : root.kind === "received"
                    ? { scanId, source: "received" }
                    : { scanId, source: "saf", uri: root.uri };
            result = await this.plugin.scan(source);
        } catch (e) {
            if (this.removed.has(id)) return null;
            const error = scanErrorOf(e);
            await this.write(id, () => this.store.setRootScan(id, this.now().toISOString(), error));
            return error;
        } finally {
            this.current = null;
        }
        if (this.removed.has(id)) return null;
        const fresh = await this.store.getRoot(id);
        if (!fresh) return null;

        const previous = { albums: await this.store.rootAlbums(id), tracks: await this.store.rootTracks(id) };
        const scanned = withUnreadKinds(result.folders, result.kinds ?? { audio: true, video: true }, previous);
        const lost: MediaScanError | null = scanned.kept > 0 ? "denied" : null;
        const plan = await planIndex(fresh, scanned.folders, previous, this.now().toISOString());
        if (plan.unchanged) {
            await this.write(id, () => this.store.setRootScan(id, this.now().toISOString(), lost));
            return lost;
        }
        const prevSignatures = new Map(previous.albums.map((a) => [a.id, a.signature]));
        const coverPending = new Set(plan.needCover.map((job) => job.album.id));
        const stored = plan.albums.map((a) => (coverPending.has(a.id) ? { ...a, signature: prevSignatures.get(a.id) ?? "" } : a));
        if (!(await this.write(id, () => this.store.replaceRootIndex(id, stored, plan.tracks)))) return null;
        if (!(await this.write(id, () => this.store.setRootScan(id, this.now().toISOString(), lost)))) return null;

        const albums = new Map(stored.map((a) => [a.id, a]));
        const tracks = await this.readTags(fresh, plan.needTags, plan.tracks);
        if (!tracks) return null;
        if (tracks.changed.size > 0) {
            const now = this.now().toISOString();
            const totals = [...tracks.changed].map((albumId) => {
                const album = albums.get(albumId);
                if (!album) return null;
                const updated = albumTotals(album, tracks.byAlbum.get(albumId) ?? [], fresh.name, now);
                albums.set(albumId, updated);
                return updated;
            }).filter((a): a is MediaAlbum => a !== null);
            if (!(await this.write(id, () => this.store.putAlbums(totals)))) return null;
        }

        if (plan.needCover.length > 0) {
            this.setState({ ...this.scanState, phase: "covers", tagsDone: 0, tagsTotal: plan.needCover.length });
            for (const job of plan.needCover) {
                if (this.removed.has(id)) return null;
                const album = albums.get(job.album.id) ?? job.album;
                let coverUri = album.coverUri;
                try {
                    coverUri = (await this.plugin.makeCover({ albumId: album.id, coverUri: job.coverUri, trackUris: job.trackUris })).uri ?? null;
                } catch (e) {
                    warn("makeCover", e);
                }
                // A rejected cover is not tried again until the folder changes.
                const covered: MediaAlbum = { ...album, coverUri, signature: job.album.signature };
                if (!(await this.write(id, () => this.store.putAlbums([covered])))) return null;
                this.setState({ ...this.scanState, tagsDone: this.scanState.tagsDone + 1 });
            }
        }
        return lost;
    }

    /**
     * Reads the tags of needTags in batches of TAG_BATCH and stores each
     * batch. A rejected batch leaves its tracks pending (read again by the
     * next run); a file the plugin cannot read is failed. Answers the
     * root's tracks grouped by album and the albums whose tracks changed,
     * null when a write was refused.
     */
    private async readTags(
        root: MediaRoot,
        needTags: MediaTrack[],
        all: MediaTrack[],
    ): Promise<{ byAlbum: Map<string, MediaTrack[]>; changed: Set<string> } | null> {
        const byAlbum = new Map<string, MediaTrack[]>();
        for (const t of all) {
            const list = byAlbum.get(t.albumId);
            if (list) list.push(t);
            else byAlbum.set(t.albumId, [t]);
        }
        const changed = new Set<string>();
        if (needTags.length === 0) return { byAlbum, changed };
        this.setState({ ...this.scanState, phase: "tags", tagsDone: 0, tagsTotal: needTags.length });
        for (let i = 0; i < needTags.length; i += TAG_BATCH) {
            if (this.removed.has(root.id)) return null;
            const batch = needTags.slice(i, i + TAG_BATCH);
            let answers: TrackTags[] | null = null;
            try {
                answers = (await this.plugin.readTags({ uris: batch.map((t) => t.uri) })).tags;
            } catch (e) {
                warn("readTags", e);
            }
            if (answers) {
                const byUri = new Map(answers.map((a) => [a.uri, a]));
                const read = batch.map((t): MediaTrack => {
                    const a = byUri.get(t.uri);
                    if (!a) return t;
                    if (!a.ok) return { ...t, tags: "failed" };
                    return {
                        ...t,
                        durationMs: a.durationMs ?? null,
                        title: a.title ?? null,
                        artist: a.artist ?? null,
                        album: a.album ?? null,
                        tags: "done",
                    };
                }).filter((t) => t.tags !== "pending");
                if (read.length > 0) {
                    if (!(await this.write(root.id, () => this.store.putTracks(read)))) return null;
                    for (const t of read) {
                        const list = byAlbum.get(t.albumId) ?? [];
                        const at = list.findIndex((x) => x.fileName === t.fileName);
                        if (at >= 0) list[at] = t;
                        changed.add(t.albumId);
                    }
                }
            }
            this.setState({ ...this.scanState, tagsDone: Math.min(i + TAG_BATCH, needTags.length) });
        }
        return { byAlbum, changed };
    }

    // Progress

    /** Registers the scanProgress listener once; a plugin without events only loses the counts. */
    private async listen(): Promise<void> {
        if (this.listening) return;
        this.listening = true;
        try {
            await this.plugin.addListener("scanProgress", (p: ScanProgress) => this.onProgress(p));
        } catch (e) {
            this.listening = false;
            warn("addListener", e);
        }
    }

    private onProgress(p: ScanProgress): void {
        if (!this.current || p.scanId !== this.current.scanId) return;
        this.setState({ ...this.scanState, folders: p.folders, files: p.files });
    }

    private setState(s: ScanState): void {
        this.scanState = s;
        for (const fn of [...this.subscribers]) fn(s);
    }
}
