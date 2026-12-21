import { onMounted, onPatched, onWillUnmount, useRef, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../js/enhancedComponent";
import { getCurrentLocale, t } from "../../i18n";
import type { ChatAttachment, ChatMessage } from "../../models/chat";
import {
    GALLERY_KINDS, filtered, galleryItems, kindCounts,
    type GalleryFilter, type GalleryItem, type GalleryKind, type GalleryLink, type GalleryPage, type GalleryTarget,
} from "../../services/chat/chatGallery";
import { formatBytes } from "../../utils/formatBytes";
import type { AttachmentView, ThreadAttachments } from "./chat_attachments_component";
import { BackEntry } from "./chatBackEntry";
import { ChatImageViewerComponent } from "./chat_image_viewer_component";
import { formatListTime } from "./chat_list_component";
import { SheetFocus } from "./chatSheetFocus";

/** What the gallery reads of its conversation; the thread gives it. */
export interface ThreadGallery {
    /** The conversation's attachment rows and its cached messages. */
    cached(): Promise<{ rows: ChatAttachment[]; messages: ChatMessage[] }>;
    /** One server page (ChatService.channelFiles); null when there is no server to ask (a conversation not yet created). */
    page(before: number | null): Promise<GalleryPage> | null;
    /** The files' previews, originals and states over the thread's helpers, with the gallery's hooks. */
    attachments(hooks: { onTick: () => void; onReload: () => void; root: () => Element | null }): ThreadAttachments;
}

interface GalleryState {
    items: GalleryItem[];
    filter: GalleryFilter;
    /** A server page is on its way. */
    loading: boolean;
    /** The last page was full: « Charger plus » asks the next one. */
    more: boolean;
    /** The server could not be reached: only the phone's files are listed. */
    offline: boolean;
    /** The server answered an error. */
    failed: boolean;
    /** The phone's files could not be read. */
    readFailed: boolean;
    /** The key of the file the viewer shows; null when it is closed. */
    viewer: string | null;
    /** Moves at each change in memory of the files' states: the tiles render again. */
    tick: number;
}

const ICONS: Record<GalleryKind, string> = { photo: "🖼️", video: "🎬", audio: "🎵", document: "📄" };

/**
 * « Pièces jointes »: the files of a conversation as a grid, a sheet over
 * the thread. The phone's files show at once; the server's pages then fill
 * the cache (ThreadGallery.page), newest first, « Charger plus » asking the
 * older ones; offline, what is on the phone is listed and said to be so.
 * Filters keep one group (photos, videos, audio, documents); « Tout »
 * shows every group under its heading.
 *
 * A photo's tile shows its preview, asked only once the tile is on screen
 * (ThreadAttachments.observe); a tap opens the viewer (photos, videos,
 * audio) or hands a document, or an image the web view does not show, to
 * « Ouvrir avec ». « Aller au message », on a tile or in the viewer, calls
 * onJump with the file's message, then the gallery closes. The sheet holds
 * its own history entry (BackEntry), so Android's back closes the viewer
 * first, then the gallery.
 */
export class ChatGalleryComponent extends EnhancedComponent {
    static components = { ChatImageViewerComponent };
    static props = { gallery: Object, author: Function, onJump: Function, onClose: Function };

    static template = xml`
    <div class="chat-sheet" t-on-pointerdown.self="onShadeDown" t-on-click.self="onShade">
      <div class="chat-sheet__panel chat-gallery" role="dialog" aria-modal="true" tabindex="-1" t-ref="panel"
           t-att-aria-label="t('chat.header_attachments')">
        <h3 class="chat-gallery__title" t-esc="t('chat.header_attachments')"/>
        <div class="chat-gallery__filters" role="group" t-att-aria-label="t('chat.gallery_filter')">
          <button t-foreach="filters()" t-as="f" t-key="f.id" type="button" class="chat-gallery__filter"
                  t-att-class="{'chat-gallery__filter--on': state.filter === f.id}"
                  t-att-aria-pressed="state.filter === f.id ? 'true' : 'false'"
                  t-on-click="() => this.setFilter(f.id)" t-esc="f.label"/>
        </div>
        <p t-if="state.offline" class="chat-gallery__note" role="status" t-esc="t('chat.gallery_offline')"/>
        <p t-if="state.failed" class="chat-gallery__note" role="alert" t-esc="t('chat.gallery_failed')"/>
        <p t-if="state.readFailed" class="chat-gallery__note" role="alert" t-esc="t('chat.attachments_failed')"/>
        <p t-if="!shown().length and !state.loading" class="chat-gallery__none"
           t-esc="state.filter === 'all' ? t('chat.gallery_none') : t('chat.gallery_none_kind')"/>
        <section t-foreach="sections()" t-as="s" t-key="s.kind" class="chat-gallery__section">
          <h4 t-if="state.filter === 'all'" class="chat-gallery__heading" t-esc="kindLabel(s.kind)"/>
          <ul class="chat-gallery__grid">
            <li t-foreach="s.items" t-as="item" t-key="item.key" class="chat-gallery__cell">
              <t t-set="v" t-value="view(item)"/>
              <button type="button" class="chat-gallery__tile" t-att-class="'chat-gallery__tile--' + item.kind"
                      t-att-data-gallery-key="item.key" t-att-aria-label="tileLabel(item, v)"
                      t-on-click="() => this.open(item)">
                <img t-if="item.kind === 'photo' and v and v.kind === 'image' and v.src" class="chat-gallery__img"
                     t-att-src="v.src" alt="" t-on-error="() => this.ta.broke(item.key)"/>
                <span t-else="" class="chat-gallery__icon" aria-hidden="true" t-esc="icon(item)"/>
                <span t-if="v and (v.state === 'downloading' or v.state === 'waiting_wifi')" class="chat-gallery__badge"
                      aria-hidden="true" t-esc="badge(v)"/>
              </button>
              <div class="chat-gallery__caption">
                <span class="chat-gallery__name" t-esc="item.att.name"/>
                <button t-if="item.target" type="button" class="chat-gallery__goto"
                        t-att-aria-label="t('chat.gallery_goto_named', {name: item.att.name})"
                        t-att-title="t('chat.gallery_goto')" t-on-click="() => this.jump(item)">↪</button>
              </div>
              <span t-if="item.date" class="chat-gallery__date" t-esc="dateText(item)"/>
              <button t-if="v and v.state === 'waiting_wifi' and item.kind === 'document'" type="button" class="chat-gallery__anyway"
                      t-on-click="() => this.ta.openFile(item.key, {anyNetwork: true})" t-esc="t('chat.download_anyway')"/>
              <span t-if="v and v.error" class="chat-gallery__error" role="alert" t-esc="v.error"/>
            </li>
          </ul>
        </section>
        <p t-if="state.loading" class="chat-gallery__note" role="status" t-esc="t('chat.gallery_loading')"/>
        <button t-elif="state.more and !state.offline" type="button" class="chat-menu__item chat-gallery__more"
                t-on-click="() => this.loadMore()" t-esc="t('chat.gallery_more')"/>
        <button type="button" class="chat-menu__item chat-menu__close" t-on-click="() => this.close()" t-esc="t('chat.menu_close')"/>
      </div>
      <ChatImageViewerComponent t-if="state.viewer" ta="ta" attKey="state.viewer" onClose.bind="closeViewer"
                                onJump="viewerTarget() ? jumpFromViewer : undefined"/>
    </div>`;

    declare state: GalleryState;
    ta!: ThreadAttachments;
    private panel = useRef("panel");
    private entry!: BackEntry;
    private focus = new SheetFocus();
    /** The messages the server pages named, by attachment id, for the session of the sheet. */
    private links = new Map<number, GalleryLink>();
    /** The lowest attachment id of the pages received: where « Charger plus » starts. */
    private oldestId: number | null = null;
    /** Tiles followed on screen by ThreadAttachments, by key. */
    private observed = new Map<string, Element>();
    private closed = false;
    /** The press on the shade started there (not the tap that opened the sheet). */
    shadeDown = false;
    private _onKey = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") this.close();
    };

    setup() {
        this.state = useState<GalleryState>({
            items: [], filter: "all", loading: false, more: false, offline: false, failed: false, readFailed: false,
            viewer: null, tick: 0,
        });
        this.ta = this.gallery.attachments({
            onTick: () => {
                if (!this.closed) this.state.tick += 1;
            },
            onReload: () => void this.reload(),
            root: () => this.panel.el,
        });
        this.entry = new BackEntry("chatGallery", () => this.props.onClose());
        onMounted(() => this.onOpened());
        onPatched(() => this.followTiles());
        onWillUnmount(() => this.onClosing());
    }

    get gallery(): ThreadGallery {
        return this.props.gallery as ThreadGallery;
    }

    /** Shown: takes a history entry and the focus, lists the phone's files, then asks the server's first page. */
    async onOpened(): Promise<void> {
        this.entry.open();
        document.addEventListener("keydown", this._onKey);
        this.focus.take(this.panel.el);
        await this.reload();
        this.followTiles();
        await this.fetch(null);
    }

    onClosing(): void {
        this.closed = true;
        document.removeEventListener("keydown", this._onKey);
        this.ta.dispose();
        this.entry.dispose();
        this.focus.give(this.panel.el);
    }

    /** Lists the files from the phone (the pages' links kept), and gives them to ThreadAttachments, one group per file. */
    async reload(): Promise<void> {
        try {
            const { rows, messages } = await this.gallery.cached();
            if (this.closed) return;
            const items = galleryItems(rows, messages, this.links);
            await this.ta.load(new Map(items.map((i) => [i.key, [i.att]])), { pendingRows: new Set(), heldUploads: new Set() });
            if (this.closed) return;
            this.state.items = items;
            this.state.readFailed = false;
        } catch (e: unknown) {
            console.warn("chat gallery: the phone's files were not read", e);
            if (!this.closed) this.state.readFailed = true;
        }
    }

    /** Asks one server page (`before`: older than that attachment id), then lists the files again. */
    async fetch(before: number | null): Promise<void> {
        if (this.state.loading || this.closed) return;
        const asked = this.gallery.page(before);
        if (!asked) return;
        this.state.loading = true;
        this.state.failed = false;
        try {
            const page = await asked;
            if (this.closed) return;
            for (const l of page.links) this.links.set(l.attachmentId, l);
            this.state.offline = page.offline;
            if (!page.offline) {
                this.state.more = page.more;
                if (page.oldestId !== null) this.oldestId = Math.min(page.oldestId, this.oldestId ?? page.oldestId);
            }
            await this.reload();
        } catch (e: unknown) {
            console.warn("chat gallery: the server's page failed", e);
            if (!this.closed) this.state.failed = true;
        } finally {
            if (!this.closed) this.state.loading = false;
        }
    }

    /** « Charger plus »: the page older than the oldest file received. */
    loadMore(): Promise<void> {
        return this.fetch(this.oldestId);
    }

    /** « Tout » then each group, with the number of files it holds. */
    filters(): { id: GalleryFilter; label: string }[] {
        const counts = kindCounts(this.state.items);
        return [
            { id: "all" as GalleryFilter, label: t("chat.gallery_all") + " (" + this.state.items.length + ")" },
            ...GALLERY_KINDS.map((k) => ({ id: k as GalleryFilter, label: this.kindLabel(k) + " (" + counts[k] + ")" })),
        ];
    }

    setFilter(filter: GalleryFilter): void {
        this.state.filter = filter;
    }

    kindLabel(kind: GalleryKind): string {
        return t("chat.gallery_kind_" + kind);
    }

    /** The items the filter keeps. */
    shown(): GalleryItem[] {
        return filtered(this.state.items, this.state.filter);
    }

    /** « Tout »: each group that holds a file, in GALLERY_KINDS order; a filter: its group alone. */
    sections(): { kind: GalleryKind; items: GalleryItem[] }[] {
        const f = this.state.filter;
        const kinds = f === "all" ? GALLERY_KINDS : [f];
        return kinds.map((kind) => ({ kind, items: filtered(this.state.items, kind) })).filter((s) => s.items.length > 0);
    }

    /** The file's view as ThreadAttachments computes it from memory; null while it is not loaded. */
    view(item: GalleryItem): AttachmentView | null {
        void this.state.tick;
        return this.ta.view(item.key);
    }

    icon(item: GalleryItem): string {
        return item.att.voice ? "🎤" : ICONS[item.kind];
    }

    badge(v: AttachmentView): string {
        if (v.state === "waiting_wifi") return "⏳";
        return "↓ " + (v.progress === null ? "…" : t("chat.att_progress", { percent: v.progress }));
    }

    dateText(item: GalleryItem): string {
        return formatListTime(item.date);
    }

    /** A tile's label: its name, its group and size, who sent it and when, and its state when it has one. */
    tileLabel(item: GalleryItem, v: AttachmentView | null): string {
        const parts = [item.att.voice ? t("chat.att_voice_name") : item.att.name, this.kindLabel(item.kind)];
        if (item.att.size > 0) parts.push(formatBytes(item.att.size, getCurrentLocale()));
        if (item.target) parts.push(this.props.author(item.authorPartnerId));
        if (item.date) parts.push(this.dateText(item));
        if (v?.state === "downloading") parts.push(t("chat.att_downloading"));
        else if (v?.state === "waiting_wifi") parts.push(t("chat.waiting_wifi"));
        return parts.filter(Boolean).join(", ");
    }

    /**
     * A tap: a photo the web view shows, a video or an audio file opens the
     * viewer; a document, or an image it does not show, goes to « Ouvrir
     * avec » (nothing while its original is on the wire).
     */
    open(item: GalleryItem): void {
        const v = this.ta.view(item.key);
        if (!v || this.state.viewer) return;
        if ((item.kind === "photo" && v.kind === "image") || item.kind === "video" || item.kind === "audio") {
            this.state.viewer = item.key;
            return;
        }
        if (v.state === "downloading") return;
        void this.ta.openFile(item.key);
    }

    closeViewer(): void {
        this.state.viewer = null;
    }

    /** The message of the file the viewer shows; null when none is known. */
    viewerTarget(): GalleryTarget | null {
        return this.state.items.find((i) => i.key === this.state.viewer)?.target ?? null;
    }

    /** « Aller au message » in the viewer. */
    jumpFromViewer = (): void => {
        const item = this.state.items.find((i) => i.key === this.state.viewer);
        if (item) this.jump(item);
    };

    /** « Aller au message »: the thread goes to the file's message, then the sheet closes (the viewer with it). */
    jump(item: GalleryItem): void {
        if (!item.target) return;
        this.props.onJump(item.target);
        this.close();
    }

    /**
     * Follows on screen the tiles rendered since the last call (a photo's
     * preview is asked once its tile shows) and lets go of those gone, then
     * lets ThreadAttachments poll while a file moves.
     */
    followTiles(): void {
        if (this.closed) return;
        const root = this.panel.el;
        const seen = new Set<string>();
        for (const el of root ? Array.from(root.querySelectorAll<HTMLElement>("[data-gallery-key]")) : []) {
            const key = el.dataset.galleryKey!;
            seen.add(key);
            const known = this.observed.get(key);
            if (known === el) continue;
            if (known) this.ta.unobserve(known);
            this.observed.set(key, el);
            this.ta.observe(el, key);
        }
        for (const [key, el] of [...this.observed]) {
            if (seen.has(key)) continue;
            this.ta.unobserve(el);
            this.observed.delete(key);
        }
        this.ta.watch();
    }

    onShadeDown(): void {
        this.shadeDown = true;
    }

    /** A tap on the shade closes, when the press started there. */
    onShade(): void {
        if (this.shadeDown) this.close();
        this.shadeDown = false;
    }

    close(): void {
        this.entry.close();
    }
}
