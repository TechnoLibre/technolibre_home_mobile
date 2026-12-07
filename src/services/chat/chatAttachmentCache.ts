import { v4 as uuidv4 } from "uuid";
import type { ChatAttachment } from "../../models/chat";
import { attachmentSettings } from "../attachmentService";
import type { OutboxOp } from "../databaseService";
import { RequestNotSentError } from "../odoo/odooRpcClient";
import {
  originalPath, previewPath, removeChatFile, sourceDir, type ChatFiles, type TransferProgress,
} from "./chatFiles";
import { attachmentKey, type ChatRepository } from "./chatRepository";
import { chatSettings } from "./chatSettings";
import type { ChatSource } from "./chatSources";
import { ChatTransferCancelledError, ChatTransferRefusedError, type ChatTransfer } from "./chatTransfer";

/** The chat's files reach this share of the cache limit: the options and the list warn. */
export const CACHE_WARN_RATIO = 0.8;
/** maybePurge runs when the last purge is at least this old. */
export const PURGE_EVERY_MS = 24 * 60 * 60 * 1000;
/** Previews downloaded side by side. */
export const PREVIEWS_AT_ONCE = 2;
/** Side of the box a preview fits in, as /web/image/<id>/<w>x<h> resizes it. */
export const PREVIEW_PX = 512;
/** localStorage key of the last purge's time (ISO). */
export const LAST_PURGE_KEY = "chat.cache.lastPurgeAt";

const MB = 1024 * 1024;

/** What names one server attachment of one account. */
export type AttachmentRef = Pick<ChatAttachment, "configId" | "attachmentId">;

/**
 * How open() ends: the original's path; held until Wi-Fi (Wi-Fi only and
 * off Wi-Fi); gone from the server; failed (network, a SHA-1 that does not
 * match the attachment's checksum, a cancel).
 */
export type OpenResult =
  | { kind: "ready"; path: string }
  | { kind: "waiting_wifi" }
  | { kind: "gone" }
  | { kind: "failed" };

interface PreviewJob {
  key: string;
  src: ChatSource;
  att: ChatAttachment;
  /** The account's erase count when it was asked. */
  generation: number;
  promise: Promise<string | null>;
  resolve: (path: string | null) => void;
}

interface Download {
  configId: string;
  transferId: string;
  done: number;
  total: number | null;
}

/** The bytes from which the chat's files warn (CACHE_WARN_RATIO of the limit set), and under which a purge stops. */
const warnLine = (): number => CACHE_WARN_RATIO * chatSettings().cacheLimitMb * MB;

const refKey = (a: AttachmentRef): string => `${a.configId}#${a.attachmentId}`;

/** A channel id names a conversation only with its account: channel ids repeat across accounts. */
function assertScope(configId: string | undefined, channelId: number | undefined): void {
  if (channelId !== undefined && configId === undefined) throw new Error("a conversation is named with its account");
}

/** The query of a file URL: `unique` busts Odoo's cache on a new version, `download=true` makes an error a 404. */
function fileQuery(checksum: string | null): string {
  return checksum ? `unique=${encodeURIComponent(checksum)}&download=true` : "download=true";
}

/**
 * A file of the phone still on its way to a message (no server id yet, or
 * uploaded and not posted): its row is keyed by its local uuid, as
 * ChatRepository keys it, and its file is the one under out/.
 */
export const onItsWay = (a: ChatAttachment): boolean => a.attachmentId === null || (a.localUuid !== null && a.state !== "posted");

/** The account's work started before an erase stops at its next step: the account's rows are gone. */
class ErasedError extends Error {}

/**
 * The attachments' files on the phone, over the rows of ChatRepository
 * (paths and bytes in SQLite, never a folder walk):
 *
 * - Previews (`/web/image/<id>/512x512`) download whatever the network,
 *   PREVIEWS_AT_ONCE at a time, the newest request first. A preview that
 *   fails caches nothing and is not asked again until retryPreview; one
 *   that never reached the server (offline) is asked again at the next
 *   preview().
 * - Originals (`/web/content/<id>`) download on open(): the native side
 *   writes a `.part` file renamed when complete, then the SHA-1 is checked
 *   against the attachment's checksum. With Wi-Fi only and off Wi-Fi, every
 *   original waits (voice included) until resumeWaiting() finds Wi-Fi, or
 *   until open(…, {anyNetwork: true}) takes that one file now. A second
 *   open of a file being downloaded joins the download.
 * - space(), warning() and clear() count every chat byte of the phone
 *   (the files waiting to be sent and the avatars too), purge() the files
 *   alone; they free only the files of posted rows: a file an outbox op
 *   reads is never touched.
 * - sweep() drops the files of the phone nothing needs any more,
 *   sweepStaged() the staged directories no row names; erase() removes an
 *   account's directory and stops its transfers.
 * - A file still on its way to a message opens from out/ and has no
 *   preview here: nothing is asked of the server for it.
 *
 * Transfer ids are unique per transfer (the native side refuses one in use).
 */
export class ChatAttachmentCache {
  private previewJobs = new Map<string, PreviewJob>();
  /** Previews waiting for a slot, the newest last. */
  private previewQueue: PreviewJob[] = [];
  private previewsRunning = 0;
  private previewFailures = new Set<string>();
  /** The purge under way, joined by a purge asked meanwhile. */
  private purging: Promise<{ freed: number }> | null = null;

  /** open() calls under way, by attachment: a second one joins. */
  private opening = new Map<string, { promise: Promise<OpenResult>; anyNetwork: boolean }>();
  /** Originals on the wire, by attachment; by transfer id for the progress events. */
  private downloads = new Map<string, Download>();
  private byTransfer = new Map<string, Download>();
  /** Preview transfers on the wire: transfer id → account, so an erase stops them. */
  private previewTransfers = new Map<string, string>();
  /** Per account, the count erase() moves: work begun before it stops before writing anything. */
  private generations = new Map<string, number>();
  /** Originals held for Wi-Fi, by attachment. */
  private waiting = new Map<string, { src: ChatSource; att: ChatAttachment }>();

  /** Work still settling, for whenIdle. */
  private work = new Set<Promise<unknown>>();
  private progressSource: ((fn: (p: TransferProgress) => void) => () => void) | null = null;
  private progressOff: (() => void) | null = null;

  constructor(
    private repo: ChatRepository,
    private files: ChatFiles,
    private transfer: ChatTransfer,
    private onWifi: () => Promise<boolean>,
    /** The account's outbox ops, for sweep(): a file an op names is never dropped. */
    private opsOf: (configId: string) => Promise<OutboxOp[]>,
    private now: () => Date = () => new Date(),
  ) {}

  // ─── Previews ─────────────────────────────────────────────────────────────

  /**
   * The cached preview's path, or the preview fetched to previewPath; null
   * when it failed (previewFailed), when it never reached the server, or
   * for a file still on its way to a message.
   */
  preview(src: ChatSource, att: ChatAttachment): Promise<string | null> {
    if (onItsWay(att)) return Promise.resolve(null);
    const key = refKey(att);
    if (this.previewFailures.has(key)) return Promise.resolve(null);
    const known = this.previewJobs.get(key);
    if (known) {
      // Asked again: the newest request again
      const i = this.previewQueue.indexOf(known);
      if (i >= 0) this.previewQueue.push(...this.previewQueue.splice(i, 1));
      return known.promise;
    }
    if (att.thumbPath) {
      const path = att.thumbPath;
      return this.files.size(path).then((size) =>
        size !== null ? path : this.enqueuePreview(src, { ...att, thumbPath: null }));
    }
    return this.enqueuePreview(src, att);
  }

  /** Whether the attachment's preview failed and waits for retryPreview. */
  previewFailed(att: AttachmentRef): boolean {
    return this.previewFailures.has(refKey(att));
  }

  /** Forgets a failed preview and fetches it again. */
  retryPreview(src: ChatSource, att: ChatAttachment): Promise<string | null> {
    this.previewFailures.delete(refKey(att));
    return this.preview(src, att);
  }

  private enqueuePreview(src: ChatSource, att: ChatAttachment): Promise<string | null> {
    const key = refKey(att);
    const known = this.previewJobs.get(key);
    if (known) return known.promise;
    let resolve!: (path: string | null) => void;
    const promise = new Promise<string | null>((r) => { resolve = r; });
    const job: PreviewJob = { key, src, att, promise, resolve, generation: this.generationOf(att.configId) };
    this.previewJobs.set(key, job);
    this.previewQueue.push(job);
    this.pumpPreviews();
    return promise;
  }

  private pumpPreviews(): void {
    while (this.previewsRunning < PREVIEWS_AT_ONCE && this.previewQueue.length > 0) {
      const job = this.previewQueue.pop()!;
      this.previewsRunning += 1;
      this.track(this.runPreview(job).catch((e: unknown) => {
        console.warn("chat: preview failed", e);
        return null;
      }).then((path) => {
        // Out of the map before it resolves: a caller acting on the answer starts afresh
        this.previewJobs.delete(job.key);
        this.previewsRunning -= 1;
        job.resolve(path);
        this.pumpPreviews();
      }));
    }
  }

  private async runPreview(job: PreviewJob): Promise<string | null> {
    const { configId } = job.att;
    const id = job.att.attachmentId!;
    const row = await this.repo.attachment(configId, id);
    if (!row) return null;
    if (row.thumbPath) {
      if ((await this.files.size(row.thumbPath)) !== null) return row.thumbPath;
      await this.repo.clearFiles([attachmentKey(configId, id)], "preview");
    }
    if (this.generationOf(configId) !== job.generation) return null;
    const path = previewPath(await this.repo.fileDirOf(configId), id);
    if (this.generationOf(configId) !== job.generation) return null;
    const transferId = `pv-${uuidv4()}`;
    // Registered and started in one step: an erase from here on finds the transfer running
    this.previewTransfers.set(transferId, configId);
    try {
      const answer = await this.transfer.download(job.src.creds, {
        id: transferId,
        urlPath: `/web/image/${id}/${PREVIEW_PX}x${PREVIEW_PX}?${fileQuery(row.checksum)}`,
        path,
      });
      await this.repo.setPreview(configId, id, path, answer.size);
      if (!(await this.repo.attachment(configId, id))) {
        // Deleted while on the wire: nothing names the file
        await this.removeQuietly(path);
        return null;
      }
      return path;
    } catch (e: unknown) {
      await this.removeQuietly(path);
      if (!(e instanceof RequestNotSentError) && !(e instanceof ChatTransferCancelledError)) {
        this.previewFailures.add(job.key);
      }
      return null;
    } finally {
      this.previewTransfers.delete(transferId);
    }
  }

  // ─── Originals ────────────────────────────────────────────────────────────

  /**
   * The original of an attachment: the cached file when it is still on
   * disk (its last use stamped), else held for Wi-Fi (attachmentSettings()
   * wifiOnly, off Wi-Fi, not anyNetwork), else downloaded to originalPath.
   * A recorded file missing on disk (a sent file whose move into files/
   * was cut) is forgotten and downloaded. A file still on its way to a
   * message opens from where it waits to be sent.
   */
  open(src: ChatSource, att: ChatAttachment, opts: { anyNetwork?: boolean } = {}): Promise<OpenResult> {
    const anyNetwork = !!opts.anyNetwork;
    if (onItsWay(att)) return this.openLocal(att);
    const key = refKey(att);
    const known = this.opening.get(key);
    if (known) {
      if (known.anyNetwork || !anyNetwork) return known.promise;
      return known.promise.then((r) => (r.kind === "waiting_wifi" ? this.open(src, att, opts) : r));
    }
    const generation = this.generationOf(att.configId);
    const promise: Promise<OpenResult> = this.openNow(src, att, anyNetwork, generation).catch((e: unknown) => {
      if (e instanceof ErasedError) return { kind: "gone" } as const;
      throw e;
    }).finally(() => {
      if (this.opening.get(key)?.promise === promise) this.opening.delete(key);
    });
    this.opening.set(key, { promise, anyNetwork });
    this.track(promise);
    return promise;
  }

  /** Whether the attachment's original waits for Wi-Fi. */
  waitingWifi(att: AttachmentRef): boolean {
    return this.waiting.has(refKey(att));
  }

  /**
   * Starts the originals held for Wi-Fi once they may go (on Wi-Fi, or
   * Wi-Fi only turned off); resolves when they ended. ChatService.flushAll
   * calls it without waiting.
   */
  resumeWaiting(): Promise<void> {
    const run = (async () => {
      if (this.waiting.size === 0) return;
      if (attachmentSettings().wifiOnly && !(await this.onWifi())) return;
      await Promise.all([...this.waiting.values()].map(({ src, att }) => this.open(src, att)));
    })();
    this.track(run);
    return run;
  }

  /** Bytes of the original received so far while it downloads, else null. */
  downloadProgress(att: AttachmentRef): { done: number; total: number | null } | null {
    const d = this.downloads.get(refKey(att));
    return d ? { done: d.done, total: d.total } : null;
  }

  /** Stops the original's download (open() then answers failed and keeps no file) and forgets its Wi-Fi hold. */
  async cancel(att: AttachmentRef): Promise<void> {
    const key = refKey(att);
    this.waiting.delete(key);
    const d = this.downloads.get(key);
    if (d) await this.transfer.cancel(d.transferId);
  }

  /** Resolves once no preview, download or resumeWaiting runs. */
  async whenIdle(): Promise<void> {
    while (this.work.size > 0) await Promise.allSettled([...this.work]);
  }

  /** The transport's progress events, followed from the first download; replaces the previous source. */
  setProgressSource(source: ((fn: (p: TransferProgress) => void) => () => void) | null): void {
    this.progressOff?.();
    this.progressOff = null;
    this.progressSource = source;
  }

  private async openLocal(att: ChatAttachment): Promise<OpenResult> {
    const row = att.localUuid ? await this.repo.outgoingFile(att.configId, att.localUuid) : null;
    if (row?.originalPath && (await this.files.size(row.originalPath)) !== null) {
      return { kind: "ready", path: row.originalPath };
    }
    return { kind: "failed" };
  }

  private async openNow(src: ChatSource, att: ChatAttachment, anyNetwork: boolean, generation: number): Promise<OpenResult> {
    const { configId } = att;
    const id = att.attachmentId!;
    const key = refKey(att);
    const row = await this.repo.attachment(configId, id);
    if (!row) {
      this.waiting.delete(key);
      return { kind: "gone" };
    }
    if (row.originalPath) {
      if ((await this.files.size(row.originalPath)) !== null) {
        this.waiting.delete(key);
        await this.repo.touchOpened(configId, id, this.now().toISOString());
        return { kind: "ready", path: row.originalPath };
      }
      await this.repo.clearFiles([attachmentKey(configId, id)], "original");
    }
    if (!anyNetwork && attachmentSettings().wifiOnly && !(await this.onWifi())) {
      this.waiting.set(key, { src, att: row });
      return { kind: "waiting_wifi" };
    }
    this.waiting.delete(key);
    return this.download(src, row, generation);
  }

  private async download(src: ChatSource, row: ChatAttachment, generation: number): Promise<OpenResult> {
    const { configId } = row;
    const id = row.attachmentId!;
    const key = refKey(row);
    this.stopIfErased(configId, generation);
    const path = originalPath(await this.repo.fileDirOf(configId), id, row.name);
    this.stopIfErased(configId, generation);
    const d: Download = { configId, transferId: `dl-${uuidv4()}`, done: 0, total: row.size || null };
    this.watchProgress();
    // Registered and started in one step: a cancel() from here on finds the transfer running
    this.downloads.set(key, d);
    this.byTransfer.set(d.transferId, d);
    const transfer = this.transfer.download(src.creds, {
      id: d.transferId,
      urlPath: `/web/content/${id}?${fileQuery(row.checksum)}`,
      path,
    });
    try {
      const answer = await transfer;
      if (row.checksum && (answer.sha1 ?? "").toLowerCase() !== row.checksum.toLowerCase()) {
        console.warn(`chat: attachment ${id} downloaded with another checksum; not kept`);
        await this.removeQuietly(path);
        return { kind: "failed" };
      }
      await this.repo.setOriginal(configId, id, path, answer.size);
      await this.repo.touchOpened(configId, id, this.now().toISOString());
      if (!(await this.repo.attachment(configId, id))) {
        // Deleted while on the wire (the server, an erase): nothing names the file
        await this.removeQuietly(path);
        return { kind: "gone" };
      }
      return { kind: "ready", path };
    } catch (e: unknown) {
      await this.removeQuietly(path);
      if (e instanceof ChatTransferRefusedError && e.reason === "not_found") return { kind: "gone" };
      if (!(e instanceof ChatTransferCancelledError)) console.warn(`chat: attachment ${id} not downloaded`, e);
      return { kind: "failed" };
    } finally {
      if (this.downloads.get(key) === d) this.downloads.delete(key);
      this.byTransfer.delete(d.transferId);
    }
  }

  private watchProgress(): void {
    if (this.progressOff || !this.progressSource) return;
    this.progressOff = this.progressSource((p) => {
      const d = this.byTransfer.get(p.id);
      if (!d) return;
      d.done = p.done;
      if (p.total !== null) d.total = p.total;
    });
  }

  // ─── Space ────────────────────────────────────────────────────────────────

  /**
   * Bytes of the chat's files on the phone (cached and waiting to be sent),
   * per conversation, account or in all; an account's and the total count
   * its authors' avatars too, a conversation's does not (an avatar serves
   * every conversation). A conversation is named with its account: channel
   * ids repeat across accounts.
   */
  async space(configId?: string, channelId?: number): Promise<number> {
    assertScope(configId, channelId);
    const files = await this.repo.attachmentBytes(configId, channelId);
    return channelId === undefined ? files + (await this.repo.avatarBytes(configId)) : files;
  }

  /**
   * Whether the chat's files reach CACHE_WARN_RATIO of the limit, the purge
   * on or off. It weighs what the purge weighs (the avatars aside), and the
   * purge goes below the same line: a purge that could free enough clears
   * the warning.
   */
  async warning(): Promise<boolean> {
    return (await this.repo.attachmentBytes()) >= warnLine();
  }

  /**
   * Removes the cached originals and previews of one conversation (with
   * its account), one account or all; the rows stay. An account's clear and
   * the clear of all also forget its cached avatars, which are fetched
   * again when shown.
   */
  async clear(scope: { configId?: string; channelId?: number }): Promise<void> {
    assertScope(scope.configId, scope.channelId);
    if (scope.channelId === undefined) await this.repo.clearAvatars(scope.configId);
    const keys = (await this.repo.cachedRows())
      .filter((a) => scope.configId === undefined || a.configId === scope.configId)
      .filter((a) => scope.channelId === undefined || a.channelId === scope.channelId)
      .map((a) => attachmentKey(a.configId, a.attachmentId!));
    if (keys.length > 0) await this.repo.clearFiles(keys, "both");
  }

  /**
   * With cachePurge on and the chat's files (avatars aside: never freed
   * here, they are not weighed) over cacheLimitMb: removes cached
   * originals, least recently opened first, then previews in the same
   * order, until they are back under the warning line (CACHE_WARN_RATIO of
   * the limit), so the warning goes with them. Stamps LAST_PURGE_KEY.
   * Returns the bytes freed (0 with the purge off). A call made while a
   * purge runs joins it and gets its result.
   */
  purge(): Promise<{ freed: number }> {
    if (this.purging) return this.purging;
    const run = this.runPurge().finally(() => {
      if (this.purging === run) this.purging = null;
    });
    this.purging = run;
    return run;
  }

  private async runPurge(): Promise<{ freed: number }> {
    const settings = chatSettings();
    if (!settings.cachePurge) return { freed: 0 };
    const limit = settings.cacheLimitMb * MB;
    const below = warnLine();
    // The files it may free: the avatars, which it never frees, would only make it free every file
    let total = await this.repo.attachmentBytes();
    let freed = 0;
    // Under the limit, nothing goes: the warning alone tells the files near it
    const rows = total > limit ? await this.repo.cachedRows() : [];
    for (const what of ["original", "preview"] as const) {
      for (const a of rows) {
        if (total < below) break;
        const bytes = what === "original" ? a.originalBytes : a.thumbBytes;
        if (bytes <= 0) continue;
        await this.repo.clearFiles([attachmentKey(a.configId, a.attachmentId!)], what);
        total -= bytes;
        freed += bytes;
      }
    }
    try {
      localStorage.setItem(LAST_PURGE_KEY, this.now().toISOString());
    } catch {
      // Not kept: the next maybePurge runs again
    }
    return { freed };
  }

  /**
   * purge() when it is on and the last one is PURGE_EVERY_MS old or more
   * (or none, or one stamped ahead of the clock); null when it did not run.
   */
  async maybePurge(): Promise<{ freed: number } | null> {
    if (!chatSettings().cachePurge) return null;
    let last = NaN;
    try {
      last = Date.parse(localStorage.getItem(LAST_PURGE_KEY) ?? "");
    } catch {
      // Unreadable: counts as never
    }
    const now = this.now().getTime();
    if (Number.isFinite(last) && last <= now && now - last < PURGE_EVERY_MS) return null;
    return this.purge();
  }

  // ─── Files nothing needs ──────────────────────────────────────────────────

  /**
   * Drops the account's files of the phone that no outbox op names (a post
   * by its client uuid, an upload by its local uuid): a row whose post has
   * no message left (cancelled, or sent without that file) or whose
   * conversation is no longer cached goes with its file; a file refused by
   * its conversation ("left", "channel") goes and its row stays beside the
   * failed text. Rows are read before the ops: a post queued meanwhile has
   * its op stored before its rows.
   */
  async sweep(configId: string): Promise<void> {
    const rows = await this.repo.outgoingRows(configId);
    if (rows.length === 0) return;
    const ops = await this.opsOf(configId);
    const posts = new Set(ops.map((o) => o.clientUuid));
    const uploads = new Set(ops.map((o) => o.params?.localUuid).filter((u): u is string => typeof u === "string"));
    const texts = await this.repo.queuedMessageUuids(configId);
    const channels = new Set((await this.repo.channels(configId)).map((c) => c.channelId));
    const drop: string[] = [];
    const free: string[] = [];
    for (const r of rows) {
      if (!r.localUuid || uploads.has(r.localUuid) || (r.postClientUuid && posts.has(r.postClientUuid))) continue;
      const shown = r.postClientUuid !== null && texts.has(r.postClientUuid) && channels.has(r.channelId);
      if (!shown) drop.push(r.localUuid);
      else if (r.state === "refused" && (r.error === "left" || r.error === "channel") && r.originalPath) free.push(r.localUuid);
    }
    if (drop.length > 0) await this.release(await this.repo.deleteOutgoing(configId, drop));
    if (free.length > 0) await this.release(await this.repo.releaseOutgoing(configId, free));
  }

  /**
   * Removes the account's staged directories (`out/<uuid>/`) that neither
   * a row (of any state) nor an outbox op names: files picked in a
   * composer the app left before sending. Only while no composer is open
   * (at startup): a composer's staged files have no row yet.
   */
  async sweepStaged(configId: string): Promise<void> {
    const fileDir = (await this.repo.sourceState(configId)).fileDir;
    if (!fileDir) return;
    const out = `${sourceDir(fileDir)}/out`;
    const names = await this.files.list(out);
    if (names.length === 0) return;
    const named = await this.repo.localUuids(configId);
    for (const o of await this.opsOf(configId)) if (typeof o.params?.localUuid === "string") named.add(o.params.localUuid);
    for (const name of names) {
      if (!named.has(name)) await this.files.removeDir(`${out}/${name}`);
    }
  }

  /**
   * Removes an account's chat directory (`chat/<fileDir>`): its downloads
   * and previews stop, the work it had begun stops before its next write,
   * its queued previews and Wi-Fi holds are forgotten. The rows are the
   * caller's to drop.
   */
  async erase(configId: string): Promise<void> {
    this.generations.set(configId, this.generationOf(configId) + 1);
    const running = [
      ...[...this.downloads.values()].filter((d) => d.configId === configId).map((d) => d.transferId),
      ...[...this.previewTransfers].filter(([, owner]) => owner === configId).map(([id]) => id),
    ];
    for (const id of running) {
      await this.transfer.cancel(id).catch((e) => console.warn("chat: transfer cancel failed", e));
    }
    for (const job of this.previewQueue.filter((j) => j.att.configId === configId)) {
      this.previewQueue.splice(this.previewQueue.indexOf(job), 1);
      this.previewJobs.delete(job.key);
      job.resolve(null);
    }
    const mine = (key: string) => key.startsWith(`${configId}#`);
    for (const key of [...this.waiting.keys()].filter(mine)) this.waiting.delete(key);
    for (const key of [...this.previewFailures].filter(mine)) this.previewFailures.delete(key);
    const fileDir = (await this.repo.sourceState(configId)).fileDir;
    if (fileDir) await this.files.removeDir(sourceDir(fileDir));
  }

  /**
   * Deletes released files (ChatRepository.onFilesReleased), with the
   * `out/<uuid>/` or `files/<id>/` directory each owns (removeChatFile); a
   * path outside chat/ or a failed delete is logged, the others still go.
   */
  async release(paths: string[]): Promise<void> {
    for (const path of paths) {
      try {
        await removeChatFile(this.files, path);
      } catch (e: unknown) {
        console.warn("chat: a released file was not deleted", e);
      }
    }
  }

  private generationOf(configId: string): number {
    return this.generations.get(configId) ?? 0;
  }

  /** Throws ErasedError when the account was erased since `generation`. */
  private stopIfErased(configId: string, generation: number): void {
    if (this.generationOf(configId) !== generation) throw new ErasedError(`account ${configId} erased`);
  }

  private async removeQuietly(path: string): Promise<void> {
    await this.files.remove(path).catch((e) => console.warn("chat: a partial file was not deleted", e));
  }

  private track(p: Promise<unknown>): void {
    const settled = p.then(() => undefined, () => undefined);
    this.work.add(settled);
    void settled.then(() => this.work.delete(settled));
  }
}
