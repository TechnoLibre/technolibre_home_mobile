import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { Events } from "../../../constants/events";
import { mediaPlayerAvailable } from "../../../plugins/mediaPlayerPlugin";
import { emptySnapshot, type PlayerPhase, type PlayerSnapshot } from "../../../services/media/mediaPlayerService";

/** Path prefix of the player screen, which shows everything the bar does. */
const PLAYER_PATH = "/media/player";

/** Whether the bar shows: something is in the player, and the page is not the player screen. */
export function miniShown(phase: PlayerPhase, path: string): boolean {
    return phase !== "empty" && !path.startsWith(PLAYER_PATH);
}

interface MiniState {
    snap: PlayerSnapshot;
    /** window.location.pathname, re-read on every navigation. */
    path: string;
    coverSrc: string | null;
}

/** Logs a failure by its kind only: a message can carry a URI. */
function warn(what: string, e: unknown): void {
    console.warn(`[media] ${what} failed:`, e instanceof Error ? e.name : typeof e);
}

/**
 * The mini-player: a bar in the shell's `mini` grid row, between the
 * pages and the navigation, on every page but the player screen.
 *
 * It reads env.mediaPlayer's snapshot at mount and subscribes to it, so
 * it shows whatever the native service plays, started from any page or
 * outside the app. It holds the album's cover (read from the index once
 * per album), the playing file's title and the album's name in one
 * button that opens /media/player, then play/pause and next, which only
 * forward a command; a failed command is logged and the next snapshot
 * shows the real state. A restored queue (the last one kept, nothing
 * active) shows paused, next disabled, with a close button that puts it
 * away (dismiss). The route is followed as NavbarComponent does
 * (ROUTER_NAVIGATION and popstate); unmounting removes both listeners
 * and the subscription. Off Android the bar renders nothing and reads
 * nothing.
 */
export class MediaMiniPlayerComponent extends EnhancedComponent {
    static template = xml`
      <div t-if="shown" class="media-mini" id="media-mini" role="region" t-att-aria-label="t('media.mini.label')">
        <button type="button" id="media-mini-open" class="media-mini__open"
                t-att-aria-label="t('media.mini.open', { title: itemTitle })" t-on-click="openPlayer">
          <img t-if="state.coverSrc" class="media-mini__cover" t-att-src="state.coverSrc" alt=""/>
          <span t-else="" class="media-mini__cover media-mini__cover--none" aria-hidden="true">🎵</span>
          <span class="media-mini__text">
            <span class="media-mini__title" t-esc="itemTitle"/>
            <span class="media-mini__album" t-esc="albumName"/>
          </span>
        </button>
        <button type="button" id="media-mini-toggle" class="media-mini__btn"
                t-att-aria-label="state.snap.playing ? t('media.player.pause') : t('media.player.play')"
                t-on-click="onToggle" t-esc="state.snap.playing ? '⏸' : '▶'"/>
        <button type="button" id="media-mini-next" class="media-mini__btn"
                t-att-disabled="restored" t-att-aria-label="t('media.player.next')" t-on-click="onNext">⏭</button>
        <button t-if="restored" type="button" id="media-mini-close" class="media-mini__btn"
                t-att-aria-label="t('media.mini.close')" t-on-click="onClose">✕</button>
      </div>
    `;

    declare state: MiniState;
    readonly available = mediaPlayerAvailable();
    private unsubscribe: (() => void) | null = null;
    /** The album whose cover state.coverSrc holds, so a new snapshot of the same album reads nothing. */
    private coverOf: string | null = null;

    get shown(): boolean {
        return this.available && miniShown(this.state.snap.phase, this.state.path);
    }

    get restored(): boolean {
        return this.state.snap.phase === "restored";
    }

    get itemTitle(): string {
        return this.state.snap.item?.title ?? "";
    }

    get albumName(): string {
        return this.state.snap.album?.albumName ?? "";
    }

    setup() {
        this.state = useState<MiniState>({
            snap: emptySnapshot(0),
            path: window.location.pathname,
            coverSrc: null,
        });
        if (!this.available) return;
        const onRoute = (): void => {
            this.state.path = window.location.pathname;
        };
        this.eventBus.addEventListener(Events.ROUTER_NAVIGATION, onRoute);
        window.addEventListener("popstate", onRoute);
        onMounted(() => {
            this.unsubscribe = this.mediaPlayer.subscribe((s) => this.onSnapshot(s));
            this.onSnapshot(this.mediaPlayer.snapshot());
        });
        onWillUnmount(() => {
            this.eventBus.removeEventListener(Events.ROUTER_NAVIGATION, onRoute);
            window.removeEventListener("popstate", onRoute);
            this.unsubscribe?.();
            this.unsubscribe = null;
        });
    }

    private onSnapshot(s: PlayerSnapshot): void {
        this.state.snap = s;
        const albumId = s.album?.albumId ?? null;
        if (albumId !== this.coverOf) {
            this.coverOf = albumId;
            this.state.coverSrc = null;
            void this.loadCover(albumId);
        }
    }

    /**
     * Reads the album's cover from the index; a later album wins over a
     * slower read. A failed read forgets coverOf, so the next snapshot of
     * the same album reads it again.
     */
    private async loadCover(albumId: string | null): Promise<void> {
        if (albumId === null) return;
        try {
            const album = await this.mediaLibraryStore.getAlbum(albumId);
            if (this.coverOf !== albumId) return;
            this.state.coverSrc = album?.coverUri ? Capacitor.convertFileSrc(album.coverUri) : null;
        } catch (e) {
            warn("read cover", e);
            if (this.coverOf === albumId) this.coverOf = null;
        }
    }

    openPlayer(): void {
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, { url: PLAYER_PATH });
    }

    onToggle(): void {
        this.mediaPlayer.toggle().catch((e: unknown) => warn("toggle", e));
    }

    onNext(): void {
        this.mediaPlayer.next().catch((e: unknown) => warn("next", e));
    }

    onClose(): void {
        this.mediaPlayer.dismiss().catch((e: unknown) => warn("dismiss", e));
    }
}
