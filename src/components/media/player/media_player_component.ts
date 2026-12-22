import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { t } from "../../../i18n";
import { HeadingComponent } from "../../heading/heading_component";
import { Events } from "../../../constants/events";
import { mediaPlayerAvailable, type RepeatMode } from "../../../plugins/mediaPlayerPlugin";
import { durationText, trackLabel } from "../../../services/media/mediaFormat";
import type { MediaRootKind } from "../../../services/media/mediaLibraryStore";
import {
    POSITION_TICK_MS,
    codeOf,
    emptySnapshot,
    positionAt,
    type PlayOutcome,
    type PlayerSnapshot,
} from "../../../services/media/mediaPlayerService";

/**
 * The line a failed start or command shows for its code. "uri_not_allowed"
 * is what the library's guard answers for a root whose grant or permission
 * is gone, so it reads as "denied". A "denied" of the phone source
 * (rootKind "mediastore") is a withdrawn media permission, which only
 * turning « All phone media » on again asks back; a "denied" of a chosen
 * folder is a lost grant, given back by choosing the folder again.
 */
export function errorText(code: string, rootKind: MediaRootKind | null): string {
    const lost = code === "denied" || code === "uri_not_allowed";
    if (lost && rootKind === "mediastore") return t("media.player.error.denied_phone");
    if (lost) return t("media.player.error.denied");
    switch (code) {
        case "not_found":
            return t("media.player.error.not_found");
        case "empty":
            return t("media.player.error.empty");
        default:
            return t("media.player.error.failed");
    }
}

/** The repeat button's name: what the current mode repeats. */
export function repeatLabel(m: RepeatMode): string {
    switch (m) {
        case "all":
            return t("media.player.repeat_all");
        case "one":
            return t("media.player.repeat_one");
        default:
            return t("media.player.repeat_off");
    }
}

/**
 * Whether a failed start is said. "superseded" is not: a Stop, a pause or
 * another album came while it loaded, and that later gesture is what the
 * person sees happen.
 */
export function failureShown(code: string): boolean {
    return code !== "superseded";
}

/** A file of the queue as the screen lists it. */
interface QueueRow {
    fileName: string;
    label: string;
}

interface PlayerScreenState {
    snap: PlayerSnapshot;
    /** The clock positionAt reads: Date.now() at the last snapshot or tick. */
    now: number;
    rows: QueueRow[];
    coverSrc: string | null;
    /** The music volume after the last press of a volume button, "" before. */
    volume: string;
    /** The failure of the person's last command or start, "" when it succeeded. */
    error: string;
    /** The seek bar's value while the finger drags it, null otherwise. */
    seekingMs: number | null;
}

/** Logs a failure by its kind only: a message can carry a URI. */
function warn(what: string, e: unknown): void {
    console.warn(`[media] ${what} failed:`, e instanceof Error ? e.name : typeof e);
}

/**
 * The media player (`/media/player`).
 *
 * At mount the screen reads the player's snapshot and subscribes to it;
 * the native service is master of what plays, and every control here only
 * forwards a command to env.mediaPlayer. With nothing playing it says so
 * and opens the albums. Otherwise it shows the current file (title,
 * artist, album, cover), its place in the queue, a seek bar, the
 * transport, shuffle, repeat and volume buttons, Stop, and the album's
 * files in the store's order (the order queued), the playing one marked;
 * a touch on a file plays the album from there.
 *
 * While the player plays, a POSITION_TICK_MS interval moves the elapsed
 * time on (positionAt); it stops when the player pauses. The seek bar
 * holds the finger's value while it drags and sends seekTo on release; a
 * cancelled touch, a lost focus or another item lets it follow the player
 * again. The volume line is a live region, so a press is spoken.
 * The status line says the last skipped file, or the failure of the
 * person's last command or of the last resume.
 *
 * A restored queue (the last one kept, nothing active) lives only in the
 * phone's storage: its place in the queue is not shown, and previous,
 * next, seek, shuffle, repeat and Stop are disabled. Play resumes it, the
 * volume buttons act on the music stream, and a touch on a file plays
 * the album from there. Unmounting unsubscribes and clears the interval.
 * Off Android the screen says the library exists only in the Android app
 * and reads nothing.
 */
export class MediaPlayerComponent extends EnhancedComponent {
    static components = { HeadingComponent };

    static template = xml`
      <div class="media-player" id="media-player">
        <HeadingComponent title="t('media.player.title')" breadcrumbs="breadcrumbs"/>

        <p t-if="!available" class="media-player__note" t-esc="t('media.android_only')"/>
        <t t-else="">
          <div t-if="state.snap.phase === 'empty'" class="media-player__empty">
            <p id="media-player-empty" class="media-player__note" t-esc="t('media.player.empty')"/>
            <button type="button" class="media-player__btn media-player__btn--primary"
                    t-on-click="openAlbums" t-esc="t('media.player.open_albums')"/>
          </div>
          <t t-else="">
            <div class="media-player__now">
              <img t-if="state.coverSrc" id="media-player-cover" class="media-player__cover"
                   t-att-src="state.coverSrc" alt=""/>
              <div t-else="" class="media-player__cover media-player__cover--none" aria-hidden="true">🎵</div>
              <div class="media-player__info">
                <h2 id="media-player-title" class="media-player__title" t-esc="itemTitle"/>
                <p t-if="state.snap.item and state.snap.item.artist" id="media-player-artist"
                   class="media-player__artist" t-esc="state.snap.item.artist"/>
                <p id="media-player-album" class="media-player__album" t-esc="albumName"/>
                <p t-if="!restored" class="media-player__place"
                   t-esc="t('media.player.track_of', { index: state.snap.index + 1, count: state.snap.count })"/>
              </div>
            </div>

            <div class="media-player__seek">
              <input type="range" id="media-player-seek" class="media-player__range" min="0"
                     t-att-max="durationMs" step="1000" t-att-value="shownPosition"
                     t-att-disabled="restored or durationMs === 0"
                     t-att-aria-label="t('media.player.seek')" t-att-aria-valuetext="elapsedText"
                     t-on-input="onSeekInput" t-on-change="onSeekChange"
                     t-on-pointercancel="onSeekCancel" t-on-blur="onSeekCancel"/>
              <div class="media-player__times">
                <span id="media-player-elapsed" t-esc="elapsedText"/>
                <span id="media-player-duration" t-esc="durationLabel"/>
              </div>
            </div>

            <div class="media-player__transport">
              <button type="button" id="media-player-prev" class="media-player__btn" t-att-disabled="restored"
                      t-att-aria-label="t('media.player.previous')" t-on-click="onPrevious">⏮</button>
              <button type="button" id="media-player-toggle" class="media-player__btn media-player__btn--primary"
                      t-att-aria-label="state.snap.playing ? t('media.player.pause') : t('media.player.play')"
                      t-on-click="onToggle" t-esc="state.snap.playing ? '⏸' : '▶'"/>
              <button type="button" id="media-player-next" class="media-player__btn" t-att-disabled="restored"
                      t-att-aria-label="t('media.player.next')" t-on-click="onNext">⏭</button>
            </div>

            <div class="media-player__modes">
              <button type="button" id="media-player-shuffle" class="media-player__btn" t-att-disabled="restored"
                      t-att-class="{ 'media-player__btn--on': state.snap.shuffle }"
                      t-att-aria-label="t('media.player.shuffle')"
                      t-att-aria-pressed="state.snap.shuffle ? 'true' : 'false'"
                      t-on-click="onShuffle">🔀</button>
              <button type="button" id="media-player-repeat" class="media-player__btn" t-att-disabled="restored"
                      t-att-class="{ 'media-player__btn--on': state.snap.repeat !== 'off' }"
                      t-att-aria-label="repeatText" t-on-click="onRepeat"
                      t-esc="state.snap.repeat === 'one' ? '🔂' : '🔁'"/>
              <button type="button" id="media-player-volume-down" class="media-player__btn"
                      t-att-aria-label="t('media.player.volume_down')" t-on-click="onVolumeDown">🔉</button>
              <button type="button" id="media-player-volume-up" class="media-player__btn"
                      t-att-aria-label="t('media.player.volume_up')" t-on-click="onVolumeUp">🔊</button>
              <span id="media-player-volume" class="media-player__volume" role="status" t-esc="state.volume"/>
            </div>

            <div class="media-player__actions">
              <button type="button" id="media-player-stop" class="media-player__btn" t-att-disabled="restored"
                      t-on-click="onStop" t-esc="t('media.player.stop')"/>
            </div>
          </t>

          <p id="media-player-status" class="media-player__status" role="status" t-esc="statusText"/>

          <ol t-if="state.snap.phase !== 'empty'" id="media-player-queue" class="media-player__queue"
              t-att-aria-label="t('media.player.queue')">
            <li t-foreach="state.rows" t-as="row" t-key="row.fileName">
              <button type="button" class="media-player__track" t-att-data-file="row.fileName"
                      t-att-aria-current="isCurrent(row) ? 'true' : false"
                      t-on-click="() => this.onTrack(row.fileName)" t-esc="row.label"/>
            </li>
          </ol>
        </t>
      </div>
    `;

    declare state: PlayerScreenState;
    readonly available = mediaPlayerAvailable();
    private unsubscribe: (() => void) | null = null;
    private ticker: ReturnType<typeof setInterval> | null = null;
    /** The album whose files state.rows lists, so a new snapshot of the same album reads nothing. */
    private rowsOf: string | null = null;

    get breadcrumbs(): Array<{ label: string; url: string }> {
        return [
            { label: t("nav.home"), url: "/" },
            { label: t("media.title"), url: "/media" },
        ];
    }

    /** The last queue shown paused: nothing active in the service. */
    get restored(): boolean {
        return this.state.snap.phase === "restored";
    }

    get itemTitle(): string {
        return this.state.snap.item?.title ?? "";
    }

    get albumName(): string {
        return this.state.snap.album?.albumName ?? "";
    }

    get durationMs(): number {
        return this.state.snap.item?.durationMs ?? 0;
    }

    get durationLabel(): string {
        return durationText(this.state.snap.item?.durationMs ?? null);
    }

    /** The finger's value while it drags the seek bar, else the player's position now. */
    get shownPosition(): number {
        return this.state.seekingMs ?? positionAt(this.state.snap, this.state.now);
    }

    get elapsedText(): string {
        return durationText(this.shownPosition);
    }

    get repeatText(): string {
        return repeatLabel(this.state.snap.repeat);
    }

    get rootKind(): MediaRootKind | null {
        return this.state.snap.album?.rootKind ?? null;
    }

    /**
     * The failure of the person's last command, else of the last resume
     * (a superseded one says nothing), else the last skipped file, else "".
     */
    get statusText(): string {
        if (this.state.error) return this.state.error;
        const lastError = this.state.snap.lastError;
        if (lastError !== null) return failureShown(lastError) ? errorText(lastError, this.rootKind) : "";
        const skipped = this.state.snap.skipped;
        if (!skipped) return "";
        if (skipped.fileName === null) return errorText("empty", this.rootKind);
        return t("media.player.skipped", { name: skipped.fileName });
    }

    isCurrent(row: QueueRow): boolean {
        return this.state.snap.item?.fileName === row.fileName;
    }

    setup() {
        this.state = useState<PlayerScreenState>({
            snap: emptySnapshot(0),
            now: Date.now(),
            rows: [],
            coverSrc: null,
            volume: "",
            error: "",
            seekingMs: null,
        });
        onMounted(() => {
            if (!this.available) return;
            this.unsubscribe = this.mediaPlayer.subscribe((s) => this.onSnapshot(s));
            this.onSnapshot(this.mediaPlayer.snapshot());
        });
        onWillUnmount(() => {
            this.unsubscribe?.();
            this.unsubscribe = null;
            this.stopTicker();
        });
    }

    private onSnapshot(s: PlayerSnapshot): void {
        const before = this.state.snap;
        if (s.index !== before.index || s.item?.fileName !== before.item?.fileName) this.state.seekingMs = null;
        this.state.snap = s;
        this.state.now = Date.now();
        if (s.playing && s.phase !== "empty") this.startTicker();
        else this.stopTicker();
        const albumId = s.album?.albumId ?? null;
        if (albumId !== this.rowsOf) {
            this.rowsOf = albumId;
            void this.loadAlbum(albumId);
        }
    }

    private startTicker(): void {
        if (this.ticker !== null) return;
        this.ticker = setInterval(() => {
            this.state.now = Date.now();
        }, POSITION_TICK_MS);
    }

    private stopTicker(): void {
        if (this.ticker === null) return;
        clearInterval(this.ticker);
        this.ticker = null;
    }

    /**
     * Reads the album's files in the store's order and its cover; a later
     * album wins over a slower read. A failed read forgets rowsOf, so the
     * next snapshot of the same album reads it again.
     */
    private async loadAlbum(albumId: string | null): Promise<void> {
        if (albumId === null) {
            this.state.rows = [];
            this.state.coverSrc = null;
            return;
        }
        try {
            const [tracks, album] = await Promise.all([
                this.mediaLibraryStore.listTracks(albumId),
                this.mediaLibraryStore.getAlbum(albumId),
            ]);
            if (this.rowsOf !== albumId) return;
            this.state.rows = tracks.map((track) => ({ fileName: track.fileName, label: trackLabel(track) }));
            this.state.coverSrc = album?.coverUri ? Capacitor.convertFileSrc(album.coverUri) : null;
        } catch (e) {
            warn("read queue", e);
            if (this.rowsOf === albumId) this.rowsOf = null;
        }
    }

    /** Runs a command of the person; its rejection becomes the status line. */
    private async run(command: () => Promise<void>): Promise<void> {
        this.state.error = "";
        try {
            await command();
        } catch (e) {
            const code = codeOf(e);
            if (failureShown(code)) this.state.error = errorText(code, this.rootKind);
        }
    }

    openAlbums(): void {
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, { url: "/media" });
    }

    onToggle(): void {
        void this.run(() => this.mediaPlayer.toggle());
    }

    onNext(): void {
        void this.run(() => this.mediaPlayer.next());
    }

    onPrevious(): void {
        void this.run(() => this.mediaPlayer.previous());
    }

    onShuffle(): void {
        const on = !this.state.snap.shuffle;
        void this.run(() => this.mediaPlayer.setShuffle(on));
    }

    onRepeat(): void {
        void this.run(() => this.mediaPlayer.cycleRepeat());
    }

    onStop(): void {
        void this.run(() => this.mediaPlayer.stop());
    }

    onVolumeDown(): void {
        void this.adjustVolume("down");
    }

    onVolumeUp(): void {
        void this.adjustVolume("up");
    }

    private async adjustVolume(direction: "up" | "down"): Promise<void> {
        await this.run(async () => {
            const { level, max } = await this.mediaPlayer.volume(direction);
            this.state.volume = t("media.player.volume_level", { level, max });
        });
    }

    onSeekInput(ev: Event): void {
        if (ev.target instanceof HTMLInputElement) this.state.seekingMs = Number(ev.target.value);
    }

    /** A drag that ends without a change event: the bar follows the player again. */
    onSeekCancel(): void {
        this.state.seekingMs = null;
    }

    onSeekChange(ev: Event): void {
        if (!(ev.target instanceof HTMLInputElement)) return;
        const positionMs = Number(ev.target.value);
        this.state.seekingMs = null;
        if (Number.isFinite(positionMs)) void this.run(() => this.mediaPlayer.seekTo(positionMs));
    }

    /** Plays the album from fileName at 0. */
    async onTrack(fileName: string): Promise<void> {
        const albumId = this.state.snap.album?.albumId;
        if (!albumId) return;
        this.state.error = "";
        let outcome: PlayOutcome;
        try {
            outcome = await this.mediaPlayer.playAlbum(albumId, { startFile: fileName });
        } catch (e) {
            warn("start album", e);
            outcome = { kind: "failed", code: "failed" };
        }
        if (outcome.kind === "failed" && failureShown(outcome.code)) {
            this.state.error = errorText(outcome.code, this.rootKind);
        }
    }
}
