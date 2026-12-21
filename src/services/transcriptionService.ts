import { Capacitor } from "@capacitor/core";
import { Filesystem } from "@capacitor/filesystem";
import { SecureStoragePlugin } from "capacitor-secure-storage-plugin";
import type { PluginListenerHandle } from "@capacitor/core";
import { DatabaseService } from "./databaseService";
import { WhisperPlugin, WhisperModel } from "../plugins/whisperPlugin";
import type { ProcessService } from "./processService";
import { Events } from "../constants/events";
import { deviceFileSize, probeLink, resolveMediaPath } from "./attachmentService";
import type { FileInfo } from "../plugins/noteFilePlugin";
import type { Note } from "../models/note";
import { formatBytes } from "../utils/formatBytes";
import { getCurrentLocale, t } from "../i18n";

interface EventBusLike {
    trigger(name: string, payload: Record<string, unknown>): void;
}

const GROQ_KEY_STORAGE = "whisper_groq_api_key";
const GROQ_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
/** Default Groq Whisper model — multilingual, free tier covers ~30 req/min. */
const GROQ_MODEL = "whisper-large-v3";
/** Groq's upload ceiling: the lower reading (10^6 bytes) of its documented 25 MB. */
export const GROQ_MAX_BYTES = 25_000_000;

/**
 * Groq could not be reached: `fetch` itself rejected (no network, DNS or
 * TLS failure), so no answer came back. An HTTP answer, a refusal of the
 * key included, is a plain Error "Groq HTTP <status>" instead, so that
 * transcribe() falls back to the local model only when Groq is offline.
 */
export class GroqUnreachableError extends Error {
    constructor(cause: unknown) {
        super(`Groq unreachable: ${cause instanceof Error ? cause.message : String(cause)}`);
        this.name = "GroqUnreachableError";
    }
}

/**
 * Whether a file is not sent to Groq: a known size over GROQ_MAX_BYTES, or
 * an unknown size on a content:// link, whose bytes would otherwise be read
 * blind. A local path of unknown size is a missing file, left to readFile
 * to report.
 */
export function groqTooBig(size: number | null, path: string): boolean {
    if (size === null) return path.startsWith("content://");
    return size > GROQ_MAX_BYTES;
}

/** Groq's accepted extension for a MIME type, for a link whose name has none. */
const GROQ_EXTENSIONS: Record<string, string> = {
    "video/mp4": "mp4",
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "video/mpeg": "mpeg",
    "audio/ogg": "ogg",
    "video/ogg": "ogg",
    "audio/opus": "opus",
    "audio/webm": "webm",
    "video/webm": "webm",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/wave": "wav",
    "audio/flac": "flac",
    "audio/x-flac": "flac",
};

/**
 * The file name Groq receives for a link. Groq tells the format by the
 * name's extension, so the provider's name (its last path segment) keeps
 * its own extension, and one without gets that of its MIME type when
 * GROQ_EXTENSIONS knows it. "audio" stands for a missing name.
 */
export function groqFileName(name: string | undefined, mimeType: string | undefined): string {
    const base = (name ?? "").split(/[\\/]/).pop() || "audio";
    if (/\.[A-Za-z0-9]{1,5}$/.test(base)) return base;
    const mime = (mimeType ?? "").split(";")[0].trim().toLowerCase();
    const ext = GROQ_EXTENSIONS[mime];
    return ext ? `${base}.${ext}` : base;
}

/** What persistEntryTranscription needs of NoteService. */
export interface TranscriptionNotes {
    getMatch(noteId: string): Promise<Note>;
    crud: { edit(noteId: string, note: Note): Promise<unknown> };
    /** Whether a note screen holding noteId listens for SET_ENTRY_TRANSCRIPTION (NoteService.markOpen). */
    isOpen(noteId: string): boolean;
}

/**
 * Writes a finished transcription (a SET_ENTRY_TRANSCRIPTION payload) into
 * the audio or video entry of a closed note, and stores the note. Runs at
 * boot level, so the text is kept once the note screen is gone. A note
 * open on a screen is left to that screen's listener, which stores the
 * text through the copy it holds: writing the stored copy here as well
 * could put it back over what the screen saved in between. Returns whether
 * the note was stored: false for an open note, without a note id, an
 * entry id or a text, for an entry gone or of another type, or a text the
 * entry already holds. A note that cannot be found rejects.
 */
export async function persistEntryTranscription(
    notes: TranscriptionNotes,
    detail: { noteId?: string; entryId?: string; text?: string } | undefined,
): Promise<boolean> {
    if (!detail?.entryId || !detail.text || !detail.noteId) return false;
    if (notes.isOpen(detail.noteId)) return false;
    const note = await notes.getMatch(detail.noteId);
    const entry = note.entries.find((e) => e.id === detail.entryId);
    if (!entry || (entry.type !== "audio" && entry.type !== "video")) return false;
    const params = entry.params as { transcription?: string };
    if (params.transcription === detail.text) return false;
    params.transcription = detail.text;
    await notes.crud.edit(note.id, note);
    return true;
}

// ---------------------------------------------------------------------------
// Model metadata
// ---------------------------------------------------------------------------

const HF = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main";

const MODEL_URLS: Record<WhisperModel, string> = {
    tiny:              `${HF}/ggml-tiny.bin`,
    base:              `${HF}/ggml-base.bin`,
    small:             `${HF}/ggml-small.bin`,
    medium:            `${HF}/ggml-medium.bin`,
    "large-v3-turbo":  `${HF}/ggml-large-v3-turbo.bin`,
    "distil-large-v3": `${HF}/ggml-distil-large-v3.bin`,
};

export const MODEL_SIZES: Record<WhisperModel, string> = {
    tiny:              "~75 Mo",
    base:              "~142 Mo",
    small:             "~244 Mo",
    medium:            "~769 Mo",
    "large-v3-turbo":  "~874 Mo",
    "distil-large-v3": "~756 Mo",
};

export const MODEL_LABELS: Record<WhisperModel, string> = {
    tiny:              "Tiny (~75 Mo) — très rapide",
    base:              "Base (~142 Mo) — recommandé",
    small:             "Small (~244 Mo) — précis",
    medium:            "Medium (~769 Mo) — très précis",
    "large-v3-turbo":  "Large-v3-turbo (~874 Mo) — meilleur",
    "distil-large-v3": "Distil-large-v3 (~756 Mo) — anglais uniquement",
};

// ---------------------------------------------------------------------------
// TranscriptionService
// ---------------------------------------------------------------------------

export interface DownloadProgress {
    model:            WhisperModel;
    percent:          number;
    mode:             "wakelock" | "foreground";
    receivedBytes:    number;
    totalBytes:       number;
    speedBytesPerSec: number;
}

export class TranscriptionService {
    private db: DatabaseService;
    private _processService: ProcessService | null;
    private _eventBus: EventBusLike | null;
    /** Injected size reader; null reads it through Filesystem and the probe. */
    private _sizeOf: ((path: string) => Promise<number | null>) | null;

    /** Per-model download progress — survives component remounts. */
    private _activeDownloads = new Map<WhisperModel, DownloadProgress>();
    private _progressSubs = new Set<(info: DownloadProgress | null, model?: WhisperModel) => void>();

    /** Audio paths currently being transcribed. */
    private _activeTranscriptions = new Set<string>();
    /** Current transcription progress (0–100) per audio path. */
    private _transcriptionProgress = new Map<string, number>();
    private _transcriptionSubs = new Map<string, Set<() => void>>();
    private _transcriptionProgressSubs = new Map<string, Set<(percent: number) => void>>();

    constructor(
        db: DatabaseService,
        processService?: ProcessService,
        eventBus?: EventBusLike,
        sizeOf?: (path: string) => Promise<number | null>,
    ) {
        this.db = db;
        this._processService = processService ?? null;
        this._eventBus = eventBus ?? null;
        this._sizeOf = sizeOf ?? null;
    }

    /** All currently active downloads (read-only). */
    get activeDownloads(): ReadonlyMap<WhisperModel, DownloadProgress> {
        return this._activeDownloads;
    }

    /**
     * Current download progress (first active download), or null if idle.
     * Kept for backward compatibility with reconnect logic.
     */
    get activeDownload(): DownloadProgress | null {
        const first = this._activeDownloads.values().next();
        return first.done ? null : first.value;
    }

    /**
     * Subscribe to download progress updates.
     * The callback receives the current progress (or null on finish) and the
     * model key. Returns an unsubscribe function.
     */
    subscribeProgress(cb: (info: DownloadProgress | null, model?: WhisperModel) => void): () => void {
        this._progressSubs.add(cb);
        return () => this._progressSubs.delete(cb);
    }

    private _notifyProgress(info: DownloadProgress | null, model?: WhisperModel) {
        this._progressSubs.forEach(cb => cb(info, model));
    }

    // ── Transcription state (for reconnection across navigation) ─────────────

    /** True while the given audio file is being transcribed. */
    isTranscribing(audioPath: string): boolean {
        return this._activeTranscriptions.has(audioPath);
    }

    /**
     * Subscribe to be notified when transcription of `audioPath` completes
     * (success or error). The callback fires once then is removed automatically.
     * Returns an unsubscribe function to cancel early (e.g. onWillDestroy).
     */
    subscribeTranscription(audioPath: string, cb: () => void): () => void {
        if (!this._transcriptionSubs.has(audioPath)) {
            this._transcriptionSubs.set(audioPath, new Set());
        }
        this._transcriptionSubs.get(audioPath)!.add(cb);
        return () => {
            this._transcriptionSubs.get(audioPath)?.delete(cb);
        };
    }

    /** Current transcription progress for `audioPath` (0 if not running). */
    getTranscriptionProgress(audioPath: string): number {
        return this._transcriptionProgress.get(audioPath) ?? 0;
    }

    /**
     * Subscribe to transcription progress updates for a specific audio path.
     * Callback receives percent (0–100). Returns an unsubscribe function.
     */
    subscribeTranscriptionProgress(
        audioPath: string,
        cb: (percent: number) => void
    ): () => void {
        if (!this._transcriptionProgressSubs.has(audioPath)) {
            this._transcriptionProgressSubs.set(audioPath, new Set());
        }
        this._transcriptionProgressSubs.get(audioPath)!.add(cb);
        return () => {
            this._transcriptionProgressSubs.get(audioPath)?.delete(cb);
        };
    }

    private _notifyTranscriptionProgress(audioPath: string, percent: number): void {
        this._transcriptionProgressSubs.get(audioPath)?.forEach(cb => cb(percent));
    }

    /** Upload the audio file to Groq's Whisper endpoint and return the
     *  transcribed text. An absolute path or file:// URL is fetched
     *  through the WebView; any other path is read by Filesystem where
     *  resolveMediaPath places it: a recording's relative path under
     *  Directory.Data, a content:// link as is. A link's probe, when there
     *  is one, gives the file name (see groqFileName) and the Blob's type. */
    private async _transcribeViaGroq(
        audioPath: string,
        lang: string,
        apiKey: string,
        dbg: (msg: string) => void,
        link: FileInfo | null,
    ): Promise<string> {
        let bytes: Uint8Array<ArrayBuffer>;
        const filename = link
            ? groqFileName(link.name, link.mimeType)
            : audioPath.split("/").pop() ?? "audio.m4a";
        if (audioPath.startsWith("/") || audioPath.startsWith("file:")) {
            const url = audioPath.startsWith("file:")
                ? Capacitor.convertFileSrc(audioPath)
                : Capacitor.convertFileSrc(audioPath);
            const r = await fetch(url);
            if (!r.ok) throw new Error(`Lecture audio échouée : HTTP ${r.status}`);
            bytes = new Uint8Array(await r.arrayBuffer());
        } else {
            const { data } = await Filesystem.readFile(resolveMediaPath(audioPath));
            if (data instanceof Blob) {
                bytes = new Uint8Array(await data.arrayBuffer());
            } else {
                // base64 string
                const bin = atob(data as string);
                bytes = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            }
        }

        dbg(`Audio lu          : ${bytes.length} octets`);

        const form = new FormData();
        form.append("file", new Blob([bytes], link?.mimeType ? { type: link.mimeType } : undefined), filename);
        form.append("model", GROQ_MODEL);
        if (lang) form.append("language", lang);
        form.append("response_format", "json");

        dbg("Appel Groq…");
        let resp: Response;
        try {
            resp = await fetch(GROQ_URL, {
                method: "POST",
                headers: { Authorization: `Bearer ${apiKey}` },
                body: form,
            });
        } catch (e) {
            throw new GroqUnreachableError(e);
        }
        if (!resp.ok) {
            const txt = await resp.text().catch(() => "");
            throw new Error(`Groq HTTP ${resp.status}: ${txt.slice(0, 200)}`);
        }
        const json = await resp.json();
        const text = (json?.text ?? "").toString();
        return text;
    }

    private _notifyTranscriptionDone(audioPath: string): void {
        const subs = this._transcriptionSubs.get(audioPath);
        if (subs) {
            subs.forEach(cb => cb());
            subs.clear();
        }
        this._transcriptionSubs.delete(audioPath);
    }

    // ── Settings ─────────────────────────────────────────────────────────────

    async isEnabled(): Promise<boolean> {
        const val = await this.db.getUserGraphicPref("whisper_enabled");
        return val === "true";
    }

    async setEnabled(enabled: boolean): Promise<void> {
        await this.db.setUserGraphicPref("whisper_enabled", enabled ? "true" : "false");
    }

    async getSelectedModel(): Promise<WhisperModel> {
        const val = await this.db.getUserGraphicPref("whisper_model");
        const valid: WhisperModel[] = ["tiny", "base", "small", "medium", "large-v3-turbo", "distil-large-v3"];
        return valid.includes(val as WhisperModel) ? (val as WhisperModel) : "tiny";
    }

    async setSelectedModel(model: WhisperModel): Promise<void> {
        await this.db.setUserGraphicPref("whisper_model", model);
    }

    /** Whether the user has enabled the Groq cloud transcription path.
     *  When true and a key is configured, transcribe() calls the Groq
     *  Whisper API instead of the on-device whisper.cpp model. */
    async isGroqEnabled(): Promise<boolean> {
        const val = await this.db.getUserGraphicPref("whisper_groq_enabled");
        return val === "true";
    }

    async setGroqEnabled(enabled: boolean): Promise<void> {
        await this.db.setUserGraphicPref(
            "whisper_groq_enabled", enabled ? "true" : "false",
        );
    }

    /** API key kept in secure-storage (Android Keystore) — never logged
     *  and never persisted in graphic-prefs alongside other settings. */
    async getGroqApiKey(): Promise<string> {
        try {
            const { value } = await SecureStoragePlugin.get({ key: GROQ_KEY_STORAGE });
            return value ?? "";
        } catch { return ""; }
    }

    async setGroqApiKey(key: string): Promise<void> {
        if (!key) {
            try { await SecureStoragePlugin.remove({ key: GROQ_KEY_STORAGE }); }
            catch { /* not present */ }
            return;
        }
        await SecureStoragePlugin.set({ key: GROQ_KEY_STORAGE, value: key });
    }

    async getDownloadMode(): Promise<"wakelock" | "foreground"> {
        const val = await this.db.getUserGraphicPref("whisper_download_mode");
        return val === "foreground" ? "foreground" : "wakelock";
    }

    async setDownloadMode(mode: "wakelock" | "foreground"): Promise<void> {
        await this.db.setUserGraphicPref("whisper_download_mode", mode);
    }

    /**
     * Whether transcribe() has a backend to run on: Groq enabled with a
     * key, or the selected local model downloaded. The note entries show their
     * transcribe button only when this is true.
     */
    async isReady(): Promise<boolean> {
        if (await this.isGroqEnabled() && await this.getGroqApiKey()) return true;
        return this.isModelDownloaded(await this.getSelectedModel());
    }

    // ── Model management ─────────────────────────────────────────────────────

    async isModelDownloaded(model: WhisperModel): Promise<boolean> {
        // A download in progress creates the file immediately (FileOutputStream),
        // so file.exists() returns true even for an incomplete binary.
        // Treat an actively downloading model as not yet available.
        if (this._activeDownloads.has(model)) return false;
        if (!Capacitor.isNativePlatform()) return false;
        try {
            const { exists } = await WhisperPlugin.getModelPath({ model });
            return exists;
        } catch {
            return false;
        }
    }

    /**
     * Download the GGML model binary from HuggingFace.
     *
     * Uses a native Java HttpURLConnection to stream the file directly to
     * disk in 64 KB chunks — avoids the base64 / in-memory overhead that
     * caused OOM and file corruption when done in the WebView JS engine.
     *
     * Progress is tracked on the service itself (`activeDownload`) so that
     * components that remount mid-download can reconnect via `subscribeProgress`.
     */
    async downloadModel(
        model: WhisperModel,
        mode: "wakelock" | "foreground" = "wakelock"
    ): Promise<void> {
        if (this._activeDownloads.has(model)) return; // already downloading this model
        // If foreground mode is requested but another foreground download is already
        // running, fall back to wakelock (Android supports only one foreground
        // service at a time; wakelock downloads run in parallel without limit).
        const hasForeground = [...this._activeDownloads.values()].some(d => d.mode === "foreground");
        const effectiveMode: "wakelock" | "foreground" = (mode === "foreground" && hasForeground) ? "wakelock" : mode;
        const url = MODEL_URLS[model];
        const initial: DownloadProgress = { model, percent: 0, mode: effectiveMode, receivedBytes: 0, totalBytes: 0, speedBytesPerSec: 0 };
        this._activeDownloads.set(model, initial);
        this._notifyProgress(initial, model);

        const processId = this._processService?.addDownload(model, url, effectiveMode);

        let listener: PluginListenerHandle | null = null;
        let lastReceived = 0;
        let lastTime = Date.now();

        try {
            listener = await WhisperPlugin.addListener("downloadProgress", (data) => {
                if (data.model !== model) return; // ignore other models' events
                const now = Date.now();
                const dt = (now - lastTime) / 1000;
                const prevSpeed = this._activeDownloads.get(model)?.speedBytesPerSec ?? 0;
                const speed = dt > 0.1 ? (data.received - lastReceived) / dt : prevSpeed;
                lastReceived = data.received;
                lastTime = now;
                const percent = Math.round(data.ratio * 100);
                const progress: DownloadProgress = {
                    model, percent, mode: effectiveMode,
                    receivedBytes: data.received,
                    totalBytes: data.total,
                    speedBytesPerSec: Math.max(0, speed),
                };
                this._activeDownloads.set(model, progress);
                this._notifyProgress(progress, model);
                if (processId) this._processService?.updateProgress(processId, percent);
            });
            if (effectiveMode === "foreground") {
                await WhisperPlugin.downloadModelForeground({ model, url });
            } else {
                await WhisperPlugin.downloadModel({ model, url });
            }
            if (processId) await this._processService?.completeProcess(processId);
        } catch (e) {
            if (processId) {
                await this._processService?.completeProcess(
                    processId,
                    e instanceof Error ? e.message : String(e)
                );
            }
            throw e;
        } finally {
            if (listener) await listener.remove();
            this._activeDownloads.delete(model);
            this._notifyProgress(null, model);
        }
    }

    /**
     * Reconnect to a foreground service download that is still running but
     * whose JS state was lost (e.g. after Activity recreation).
     *
     * If the service reports an active download and _activeDownload is null,
     * this starts a fire-and-forget downloadModel() call that re-attaches to
     * the running service thread (Java side detects the re-attach and does NOT
     * start a second thread).
     *
     * Returns true if a reconnection was initiated.
     */
    async maybeReconnectForeground(): Promise<boolean> {
        if (!Capacitor.isNativePlatform()) return false;
        if (this._activeDownloads.size > 0) return true;
        try {
            const { downloading, model } = await WhisperPlugin.getServiceStatus();
            if (!downloading || !model || !(model in MODEL_URLS)) return false;
            // Fire-and-forget: downloadModel sets _activeDownload synchronously
            // before its first await, so subscribers are notified immediately.
            this.downloadModel(model as WhisperModel, "foreground").catch(() => {
                // Ignore — cancelled/error clears _activeDownload via finally
            });
            return true;
        } catch {
            return false;
        }
    }

    /** Cancel a specific download (or all downloads if no model given). */
    async cancelDownload(model?: WhisperModel): Promise<void> {
        if (!Capacitor.isNativePlatform()) return;
        try {
            await WhisperPlugin.cancelDownload(model ? { model } : undefined);
        } catch { /* ignore */ }
    }

    async deleteModel(model: WhisperModel): Promise<void> {
        await WhisperPlugin.deleteModel({ model });
    }

    /**
     * Import the model from a file the user picked (content:// uri), for a
     * phone with no internet. Rejects with error.model_import_failed off
     * native; a native refusal (not a whisper.cpp model, a copy failure)
     * rejects with the plugin's message.
     */
    async importModel(model: WhisperModel, uri: string): Promise<void> {
        if (!Capacitor.isNativePlatform()) {
            throw new Error(t("error.model_import_failed", { error: "Android only" }));
        }
        await WhisperPlugin.importModel({ model, uri });
    }

    // ── Transcription ─────────────────────────────────────────────────────────

    /**
     * Transcribe an audio or video file. Groq refuses, before any read, a
     * file that groqTooBig() rejects; local Whisper has no size ceiling.
     *
     * @param audioPath  Native absolute path, path relative to Directory.Data
     *                   for audio recordings produced by VoiceRecorder, or the
     *                   content:// link of a linked file.
     * @param lang       BCP-47 language code (default "fr")
     * @param noteId     ID of the note that owns this entry (for navigation)
     * @param entryId    ID of the audio entry inside the note. When set together
     *                   with the eventBus injected at construction, the service
     *                   fires SET_ENTRY_TRANSCRIPTION on success — survives the
     *                   audio component being unmounted (user navigated away).
     * @param rawPath    Original path before any JS normalisation — logged in
     *                   the debug panel, has no effect on behaviour.
     */
    async transcribe(
        audioPath: string,
        lang = "fr",
        noteId?: string,
        entryId?: string,
        rawPath?: string,
    ): Promise<string> {
        if (!Capacitor.isNativePlatform()) {
            throw new Error("La transcription n'est disponible que sur Android.");
        }

        this._activeTranscriptions.add(audioPath);
        this._transcriptionProgress.set(audioPath, 0);
        const label = audioPath.split("/").pop() ?? audioPath;
        const processId = this._processService?.addTranscription(label, noteId);

        const dbg = (msg: string) => {
            if (processId) this._processService?.appendDebugLog(processId, msg);
        };

        dbg(`Chemin JS reçu    : ${rawPath ?? audioPath}`);
        dbg(`Chemin natif      : ${audioPath}`);
        dbg(`Langue            : ${lang}`);

        let progressListener: PluginListenerHandle | null = null;
        try {
            // Cloud Groq path — when the user has enabled it AND set a
            // key, route there instead of the local model. Skips the
            // whisper.cpp listener wiring entirely (no per-segment
            // progress event to subscribe to — Groq returns one shot).
            // A Groq that cannot be reached (GroqUnreachableError) falls
            // through to the local path when the selected model is
            // downloaded; an HTTP answer from Groq, a refused key
            // included, is raised as is so the user sees it.
            const groqEnabled = await this.isGroqEnabled();
            const groqKey = groqEnabled ? await this.getGroqApiKey() : "";
            if (groqEnabled && groqKey) {
                dbg("Backend           : Groq Whisper API (cloud)");
                // Checked before any read: a file over the ceiling is
                // refused without its bytes crossing the bridge. A link is
                // probed once, for its size, name and MIME type.
                const link = await probeLink(audioPath);
                const size = this._sizeOf
                    ? await this._sizeOf(audioPath)
                    : await deviceFileSize(audioPath, link);
                if (groqTooBig(size, audioPath)) {
                    throw new Error(size === null
                        ? t("transcription.groq_size_unknown")
                        : t("transcription.groq_too_big", { size: formatBytes(size, getCurrentLocale()) }));
                }
                let text: string | null = null;
                try {
                    text = await this._transcribeViaGroq(
                        audioPath, lang, groqKey, dbg, link,
                    );
                } catch (e) {
                    if (!(e instanceof GroqUnreachableError)) throw e;
                    dbg(e.message);
                    if (!await this.isModelDownloaded(await this.getSelectedModel())) {
                        throw new Error(t("transcription.groq_offline"));
                    }
                    dbg("Groq injoignable : modèle local");
                }
                if (text !== null) {
                    dbg(`Résultat (${text.trim().length} car.) : ${text.trim().slice(0, 80)}`);
                    if (processId) await this._processService?.completeProcess(processId, undefined, text);
                    if (this._eventBus && entryId) {
                        this._eventBus.trigger(Events.SET_ENTRY_TRANSCRIPTION, {
                            entryId, text, noteId, audioPath,
                        });
                    }
                    return text;
                }
            }

            // Listen for Whisper segment-by-segment progress (ratio 0→1).
            progressListener = await WhisperPlugin.addListener("progress", (data) => {
                const percent = Math.round(data.ratio * 100);
                this._transcriptionProgress.set(audioPath, percent);
                this._notifyTranscriptionProgress(audioPath, percent);
                if (processId) this._processService?.updateProgress(processId, percent);
                dbg(`[Java] ${String(percent).padStart(3)}%  ${data.text}`);
            });

            const model = await this.getSelectedModel();
            dbg(`Modèle sélectionné: ${model}`);

            const { loaded } = await WhisperPlugin.isModelLoaded();
            dbg(`Modèle en mémoire : ${loaded ? "oui" : "non"}`);

            if (!loaded) {
                // A model never downloaded would make loadModel fail in
                // native code with a message the user cannot act on.
                if (!await this.isModelDownloaded(model)) {
                    throw new Error(t("transcription.model_missing"));
                }
                dbg("Chargement du modèle…");
                await WhisperPlugin.loadModel({ model });
                dbg("Modèle chargé");
            }

            dbg("Appel WhisperPlugin.transcribe()…");
            const { text } = await WhisperPlugin.transcribe({ audioPath, lang });
            const preview = text.trim().slice(0, 80);
            dbg(`Résultat (${text.trim().length} car.) : ${preview}${text.trim().length > 80 ? "…" : ""}`);

            if (processId) await this._processService?.completeProcess(processId, undefined, text);

            // Fire-and-forget completion event — survives the audio
            // component being unmounted (user navigated to another
            // route while transcription was in flight). A boot-time
            // listener on noteService writes the text back to the
            // entry so the user sees it on next visit.
            if (this._eventBus && entryId) {
                this._eventBus.trigger(Events.SET_ENTRY_TRANSCRIPTION, {
                    entryId, text, noteId, audioPath,
                });
            }

            return text;
        } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            dbg(`ERREUR : ${msg}`);
            if (processId) {
                await this._processService?.completeProcess(processId, msg);
            }
            throw e;
        } finally {
            if (progressListener) await progressListener.remove();
            this._transcriptionProgress.delete(audioPath);
            this._transcriptionProgressSubs.delete(audioPath);
            this._activeTranscriptions.delete(audioPath);
            this._notifyTranscriptionDone(audioPath);
        }
    }

}
