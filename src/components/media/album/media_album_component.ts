import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { getCurrentLocale, t } from "../../../i18n";
import { HeadingComponent } from "../../heading/heading_component";
import { Events } from "../../../constants/events";
import { errorText, failureShown } from "../player/media_player_component";
import { mediaLibraryAvailable } from "../../../plugins/mediaLibraryPlugin";
import { nfcTransferAvailable } from "../../../plugins/nfcTransferPlugin";
import { putSendRequest } from "../../../services/nfcTransfer/sendRequest";
import { OptionsIconComponent } from "../../options/optionsIcons";
import { albumMeta, durationText, trackLabel } from "../../../services/media/mediaFormat";
import { putHandoff } from "../../../services/card/handoff";
import type { Medium } from "../../../services/card/content";
import type { WriterContext } from "../../../services/card/writer";
import { MEDIA_WRITER_ID, fillMediaAlbum, mediaWriter } from "../../../services/card/writers/media";
import { getNfcSettings } from "../../../services/nfc/nfcSettings";
import type { ScanState } from "../../../services/media/mediaLibraryService";
import type { PlayOutcome } from "../../../services/media/mediaPlayerService";
import type {
    MediaAlbum,
    MediaPosition,
    MediaRootKind,
    MediaTrack,
} from "../../../services/media/mediaLibraryStore";

/** A track as the album page lists it. */
interface TrackRow {
    track: MediaTrack;
    label: string;
    duration: string;
    /** The kind icon, read by its aria-label. */
    icon: string;
    kindLabel: string;
    /** The row's place in the list, which numbers its ids. */
    index: number;
    /** The ids of the row's kind, artist, unreadable note and length: the button's description. */
    details: string;
}

interface AlbumState {
    album: MediaAlbum | null;
    /** Where the album lives: its root's name, then its folder path when it is not the root's own. */
    where: string;
    meta: string;
    coverSrc: string | null;
    rows: TrackRow[];
    loaded: boolean;
    /** The kind of the album's root, which names how a lost permission comes back. */
    rootKind: MediaRootKind | null;
    /** Why the last « Lire » or track touch did not start, "" otherwise. */
    status: string;
    /** Where « Lire » resumes (track and time), "" when the album has no position on one of its files. */
    resume: string;
}

/**
 * The row of track at index. The row's button is named by its title span
 * (`media-track-<index>`, aria-labelledby) and described by the spans of
 * details: a button exposes no child to accessibility, so the title is
 * read from the button itself.
 */
function rowOf(track: MediaTrack, index: number): TrackRow {
    const video = track.kind === "video";
    const base = `media-track-${index}`;
    const details = [`${base}-kind`];
    if (track.artist) details.push(`${base}-artist`);
    if (track.tags === "failed") details.push(`${base}-unreadable`);
    details.push(`${base}-length`);
    return {
        track,
        label: trackLabel(track),
        duration: durationText(track.durationMs),
        icon: video ? "🎬" : "🎵",
        kindLabel: video ? t("media.album.kind_video") : t("media.album.kind_audio"),
        index,
        details: details.join(" "),
    };
}

/**
 * The line that says where « Lire » resumes: the label of the stored
 * position's track and its time; "" without a position, or when its file
 * is no longer in the album (the player then starts from the first file).
 */
export function resumeText(position: MediaPosition | null, tracks: MediaTrack[]): string {
    if (!position) return "";
    const track = tracks.find((x) => x.fileName === position.fileName);
    if (!track) return "";
    return t("media.album.resume_at", { track: trackLabel(track), time: durationText(position.positionMs) });
}

/** Logs a failure by its kind only: a message can carry a URI. */
function warn(what: string, e: unknown): void {
    console.warn(`[media] ${what} failed:`, e instanceof Error ? e.name : typeof e);
}

/**
 * One album of the media library (`/media/album/:id`).
 *
 * At mount the page reads the album, its tracks in file order (the order
 * the player queues) and its root from the store. Each track shows its
 * title tag or its file name, its artist, its length and its kind; a
 * track whose tags could not be read says so. When a scan run ends (the
 * library's phase turns idle) the album is read again, so tags read
 * meanwhile appear. Unmounting unsubscribes.
 *
 * « Lire » plays the album from its stored position (the start when there
 * is none), said under the button with « Depuis le début » beside it, and
 * a touch on a track plays it from that track; each opens the player once
 * the service took the request. A refusal stays on the page and says why
 * in the status line (errorText); a start superseded by a later gesture
 * says nothing. An id the store does not hold (album gone
 * after a rescan) shows a « not found » line. Off Android the page says
 * the library exists only in the Android app and calls nothing.
 *
 * « Code QR » and, on a native platform, « Tag NFC » hand a media draft
 * bound to the album (its first track, mode « continue ») to the
 * generator of that medium (putHandoff), then open its screen; the QR
 * screen opens « Générer » on it, and its « Imprimer » makes the card,
 * the writer label as heading and the album name as caption.
 *
 * Where the NFC transfer exists, each audio track has a « Send by NFC »
 * button beside it, named after the track: it hands the track's URI to
 * the NFC send screen (putSendRequest) and opens it, which prepares the
 * file. Video tracks have none: the transfer carries pictures and audio.
 */
export class MediaAlbumComponent extends EnhancedComponent {
    static components = { HeadingComponent, OptionsIconComponent };

    static template = xml`
      <div class="media-album" id="media-album">
        <HeadingComponent title="title" breadcrumbs="breadcrumbs"/>

        <p t-if="!available" class="media-album__note" t-esc="t('media.android_only')"/>
        <t t-elif="state.album">
          <div class="media-album__head">
            <img t-if="state.coverSrc" class="media-album__cover" t-att-src="state.coverSrc" alt=""/>
            <div class="media-album__info">
              <p t-if="state.album.artist" class="media-album__artist" t-esc="state.album.artist"/>
              <p class="media-album__meta" t-esc="state.meta"/>
              <p t-if="state.where" class="media-album__where" t-esc="state.where"/>
            </div>
          </div>

          <div class="media-album__actions">
            <button type="button" id="media-play" class="media-album__btn media-album__btn--primary"
                    t-att-aria-describedby="state.resume ? 'media-resume-hint' : false"
                    t-on-click="onPlay" t-esc="t('media.album.play')"/>
            <button t-if="state.resume" type="button" id="media-play-start" class="media-album__btn"
                    t-on-click="onPlayFromStart" t-esc="t('media.album.play_from_start')"/>
          </div>
          <p t-if="state.resume" id="media-resume-hint" class="media-album__hint" t-esc="state.resume"/>
          <p id="media-album-status" class="media-album__status" role="status" t-esc="state.status"/>
          <div class="media-album__actions">
            <button type="button" id="media-album-qr" class="media-album__btn"
                    t-on-click="() => this.toCard('qr')" t-esc="t('media.album.card_qr')"/>
            <button t-if="native" type="button" id="media-album-nfc" class="media-album__btn"
                    t-on-click="() => this.toCard('nfc')" t-esc="t('media.album.card_nfc')"/>
          </div>

          <ol class="media-album__tracks">
            <li t-foreach="state.rows" t-as="row" t-key="row.track.fileName">
              <button type="button" class="media-album__track" t-att-id="'media-track-btn-' + row.index"
                      t-att-data-file="row.track.fileName"
                      t-att-aria-labelledby="'media-track-' + row.index" t-att-aria-describedby="row.details"
                      t-on-click="() => this.onTrack(row.track.fileName)">
                <span class="media-album__kind" role="img" t-att-id="'media-track-' + row.index + '-kind'"
                      t-att-aria-label="row.kindLabel" t-esc="row.icon"/>
                <span class="media-album__track-text">
                  <span class="media-album__title" t-att-id="'media-track-' + row.index" t-esc="row.label"/>
                  <span t-if="row.track.artist" class="media-album__track-artist"
                        t-att-id="'media-track-' + row.index + '-artist'" t-esc="row.track.artist"/>
                  <span t-if="row.track.tags === 'failed'" class="media-album__unreadable"
                        t-att-id="'media-track-' + row.index + '-unreadable'"
                        t-esc="t('media.album.unreadable')"/>
                </span>
                <span class="media-album__duration" t-att-id="'media-track-' + row.index + '-length'"
                      t-esc="row.duration"/>
              </button>
              <button type="button" class="media-album__send" t-if="sendable and row.track.kind === 'audio'"
                      t-att-id="'media-track-send-' + row.index"
                      t-att-aria-label="t('nfc_transfer.send_track', { title: row.label })"
                      t-on-click="() => this.onSendTrack(row.track.fileName)">
                <OptionsIconComponent name="'nfc'"/>
              </button>
            </li>
          </ol>
        </t>
        <p t-elif="state.loaded" class="media-album__note" t-esc="t('media.album.not_found')"/>
      </div>
    `;

    declare state: AlbumState;
    readonly available = mediaLibraryAvailable();
    /** The NFC screen writes only on a native platform. */
    readonly native = Capacitor.isNativePlatform();
    /** Whether a track can go to the NFC send screen. */
    readonly sendable = nfcTransferAvailable();
    private unsubscribe: (() => void) | null = null;
    private lastPhase: ScanState["phase"] = "idle";
    /** False once the page leaves, so a start that resolves later neither navigates nor writes. */
    private mounted = false;
    /** True while a start waits for the service, so a second touch starts nothing more. */
    private starting = false;

    get title(): string {
        return this.state.album?.name ?? t("media.title");
    }

    get breadcrumbs(): Array<{ label: string; url: string }> {
        return [
            { label: t("nav.home"), url: "/" },
            { label: t("media.title"), url: "/media" },
        ];
    }

    setup() {
        this.state = useState<AlbumState>({
            album: null,
            where: "",
            meta: "",
            coverSrc: null,
            rows: [],
            loaded: false,
            rootKind: null,
            status: "",
            resume: "",
        });
        onMounted(() => {
            this.mounted = true;
            if (!this.available) return;
            this.lastPhase = this.mediaLibrary.state().phase;
            this.unsubscribe = this.mediaLibrary.subscribe((s) => this.onScanState(s));
            void this.load();
        });
        onWillUnmount(() => {
            this.mounted = false;
            this.unsubscribe?.();
            this.unsubscribe = null;
        });
    }

    private onScanState(s: ScanState): void {
        const ended = s.phase === "idle" && this.lastPhase !== "idle";
        this.lastPhase = s.phase;
        if (ended) void this.load();
    }

    private async load(): Promise<void> {
        const id = this.router.getRouteParams(window.location.pathname).get("id") ?? "";
        try {
            const [album, tracks, position] = await Promise.all([
                this.mediaLibraryStore.getAlbum(id),
                this.mediaLibraryStore.listTracks(id),
                this.mediaLibraryStore.getPosition(id),
            ]);
            if (album === null) {
                this.state.album = null;
                this.state.rows = [];
                this.state.resume = "";
                return;
            }
            const root = await this.mediaLibraryStore.getRoot(album.rootId);
            const where = [root?.name ?? "", album.relPath].filter((p) => p !== "").join(" › ");
            this.state.album = album;
            this.state.rootKind = root?.kind ?? null;
            this.state.where = where;
            this.state.meta = albumMeta(album);
            this.state.coverSrc = album.coverUri ? Capacitor.convertFileSrc(album.coverUri) : null;
            this.state.rows = tracks.map((track, i) => rowOf(track, i));
            this.state.resume = resumeText(position, tracks);
        } catch (e) {
            warn("read album", e);
        } finally {
            this.state.loaded = true;
        }
    }

    onPlay(): void {
        void this.start();
    }

    onPlayFromStart(): void {
        void this.start({ fromStart: true });
    }

    onTrack(fileName: string): void {
        void this.start({ startFile: fileName });
    }

    /** Hands the audio track named fileName to the NFC send screen and opens it. */
    onSendTrack(fileName: string): void {
        const row = this.state.rows.find((r) => r.track.fileName === fileName);
        if (!row || row.track.kind !== "audio") return;
        putSendRequest({ uri: row.track.uri, origin: "media" });
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, { url: "/nfc_transfer/send" });
    }

    /**
     * Hands a media draft of the album to the generator of `medium` and
     * opens its screen. The draft copies the album's root id, relative path
     * and name (fillMediaAlbum), so it holds no reference to the page's
     * state.
     */
    toCard(medium: Medium): void {
        const album = this.state.album;
        if (!album) return;
        const ctx: WriterContext = {
            settings: getNfcSettings(), apps: [], lastTag: null, locale: getCurrentLocale(), medium,
        };
        const draft = mediaWriter.newDraft(ctx);
        fillMediaAlbum(draft, album);
        putHandoff(medium, { items: [{ writerId: MEDIA_WRITER_ID, draft }], masked: false });
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, { url: medium === "qr" ? "/options/qr" : "/options/nfc" });
    }

    /**
     * Plays the album (from its stored position without opts) and opens
     * the player, or says why it did not start. A touch while a start is
     * pending is ignored; once the page has left, the outcome changes
     * nothing here.
     */
    private async start(opts?: { fromStart?: boolean; startFile?: string }): Promise<void> {
        const album = this.state.album;
        if (!album || this.starting) return;
        this.starting = true;
        this.state.status = "";
        let outcome: PlayOutcome;
        try {
            outcome = opts === undefined
                ? await this.mediaPlayer.playAlbum(album.id)
                : await this.mediaPlayer.playAlbum(album.id, opts);
        } catch (e) {
            warn("start album", e);
            outcome = { kind: "failed", code: "failed" };
        } finally {
            this.starting = false;
        }
        if (!this.mounted) return;
        if (outcome.kind === "playing") {
            this.eventBus.trigger(Events.ROUTER_NAVIGATION, { url: "/media/player" });
        } else if (failureShown(outcome.code)) {
            this.state.status = errorText(outcome.code, this.state.rootKind);
        }
    }
}
