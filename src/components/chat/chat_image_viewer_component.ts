import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../js/enhancedComponent";
import { t } from "../../i18n";
import { PROGRESS_POLL_MS, type ThreadAttachments } from "./chat_attachments_component";
import { BackEntry } from "./chatBackEntry";

/** loading: the original is asked (downloading, or read from the phone); the other stages as OpenResult. */
type ViewerStage = "loading" | "waiting_wifi" | "ready" | "gone" | "failed";

interface ViewerState {
    /** What is shown: the preview at first, the original once it is on the phone. */
    url: string | null;
    stage: ViewerStage;
    /** Percent of the original received, null while unknown. */
    progress: number | null;
    /** The web view could not play the video or the audio: « Ouvrir avec » is offered. */
    unplayable: boolean;
}

/** What the viewer shows a file as: an image, a video or an audio player. */
export type ViewerMedia = "image" | "video" | "audio";

/** The media of a file by its view: an image, video/*, a voice message or audio/*; an image otherwise. */
export function viewerMedia(v: { kind: string; mimetype: string } | null): ViewerMedia {
    if (!v || v.kind === "image") return "image";
    if (v.kind === "voice") return "audio";
    return (v.mimetype || "").toLowerCase().startsWith("video/") ? "video" : "image";
}

/**
 * One image over the whole screen: its preview at once, then its original
 * (ThreadAttachments.open, so Wi-Fi only holds it). Held for Wi-Fi, it
 * offers « download anyway » for that image alone, and asks again by
 * itself once the hold ends (the cache took the file on Wi-Fi). Closing
 * leaves a download running: the original lands in the cache.
 *
 * The viewer holds its own history entry (BackEntry, mark chatViewer), so
 * Android's back closes it rather than the conversation; ✕ goes back over
 * that entry.
 *
 * A video or an audio file (viewerMedia) plays in the web view's own
 * player once its original is on the phone; one the web view cannot play
 * offers « Ouvrir avec » (ThreadAttachments.openFile). With `onJump` (the
 * gallery), « Aller au message » calls it; the caller closes the viewer.
 */
export class ChatImageViewerComponent extends EnhancedComponent {
    static props = { ta: Object, attKey: String, onClose: Function, onJump: { type: Function, optional: true } };

    static template = xml`
    <div class="chat-viewer" role="dialog" aria-modal="true" t-att-aria-label="name()">
      <button class="chat-viewer__close" t-att-aria-label="t('chat.viewer_close')" t-on-click="() => this.onClose()">✕</button>
      <t t-set="media" t-value="mediaOf()"/>
      <img t-if="state.url and media === 'image'" class="chat-viewer__img" t-att-src="state.url" t-att-alt="name()"/>
      <video t-if="state.url and media === 'video' and state.stage === 'ready'" class="chat-viewer__video" t-att-src="state.url"
             controls="" autoplay="" playsinline="" t-on-error="() => this.onMediaError()"/>
      <t t-if="media === 'audio'">
        <p class="chat-viewer__name" t-esc="'🎵 ' + name()"/>
        <audio t-if="state.url and state.stage === 'ready'" class="chat-viewer__audio" t-att-src="state.url"
               controls="" autoplay="" t-on-error="() => this.onMediaError()"/>
      </t>
      <p t-if="media === 'video' and state.stage !== 'ready'" class="chat-viewer__name" t-esc="'🎬 ' + name()"/>
      <div t-if="state.unplayable" class="chat-viewer__status" role="alert">
        <span t-esc="t('chat.att_play_failed')"/>
        <button class="chat-viewer__anyway" t-on-click="() => this.onOpenWith()" t-esc="t('chat.open_with')"/>
      </div>
      <p t-if="state.stage === 'loading'" class="chat-viewer__status" role="status" t-esc="loadingText()"/>
      <div t-if="state.stage === 'waiting_wifi'" class="chat-viewer__status" role="status">
        <span t-esc="'⏳ ' + t('chat.waiting_wifi')"/>
        <button class="chat-viewer__anyway" t-on-click="() => this.onAnyway()" t-esc="t('chat.download_anyway')"/>
      </div>
      <p t-if="state.stage === 'gone'" class="chat-viewer__status" role="alert" t-esc="t('chat.att_gone')"/>
      <div t-if="state.stage === 'failed'" class="chat-viewer__status" role="alert">
        <span t-esc="t('chat.att_failed')"/>
        <button class="chat-viewer__anyway" t-on-click="() => this.load()" t-esc="t('chat.retry')"/>
      </div>
      <button t-if="props.onJump" class="chat-viewer__jump" t-on-click="() => this.props.onJump()" t-esc="t('chat.gallery_goto')"/>
    </div>`;

    declare state: ViewerState;
    private _poll: ReturnType<typeof setInterval> | null = null;
    private _closed = false;
    private entry!: BackEntry;

    setup() {
        this.state = useState<ViewerState>({
            url: this.ta.view(this.props.attKey)?.src ?? null,
            stage: "loading",
            progress: null,
            unplayable: false,
        });
        this.entry = new BackEntry("chatViewer", () => this.props.onClose());
        onMounted(() => this.onOpened());
        onWillUnmount(() => this.onClosing());
    }

    /** Shown: takes a history entry and asks its original. */
    onOpened(): void {
        this.entry.open();
        void this.load();
    }

    /**
     * Gone from the screen: stops following. Removed while its entry is
     * still the current one (the thread went away without a back), the
     * entry loses its mark, so no later back is taken for the viewer's; an
     * entry the screen moved to is left alone (BackEntry.dispose).
     */
    onClosing(): void {
        this._closed = true;
        this.stopPoll();
        this.entry.dispose();
    }

    get ta(): ThreadAttachments {
        return this.props.ta as ThreadAttachments;
    }

    name(): string {
        return this.ta.view(this.props.attKey)?.name ?? "";
    }

    mediaOf(): ViewerMedia {
        return viewerMedia(this.ta.view(this.props.attKey));
    }

    /** The web view could not decode the video or the audio: the player gives way to « Ouvrir avec ». */
    onMediaError(): void {
        this.state.unplayable = true;
    }

    /** « Ouvrir avec »: the original goes to another app of the phone. */
    onOpenWith(): Promise<void> {
        return this.ta.openFile(this.props.attKey);
    }

    loadingText(): string {
        const p = this.state.progress;
        return t("chat.viewer_loading") + (p === null ? "" : " " + t("chat.att_progress", { percent: p }));
    }

    /** Asks the original (anyNetwork: now, whatever the network); the preview stays until it is there. */
    async load(anyNetwork = false): Promise<void> {
        this.state.stage = "loading";
        this.state.progress = null;
        this.startPoll();
        const r = await this.ta.open(this.props.attKey, anyNetwork ? { anyNetwork: true } : {});
        if (this._closed) return;
        if (r.kind === "ready") {
            this.state.url = r.url;
            this.state.stage = "ready";
        } else {
            this.state.stage = r.kind;
        }
        // Only a hold still has something to wait for
        if (this.state.stage !== "waiting_wifi") this.stopPoll();
    }

    onAnyway(): Promise<void> {
        return this.load(true);
    }

    /**
     * ✕: back over the viewer's entry (popstate closes it), or closes at
     * once without one; a ✕ while that back is on its way does nothing, so
     * a double tap never leaves the conversation.
     */
    onClose(): void {
        this.entry.close();
    }

    /**
     * From memory only, every PROGRESS_POLL_MS while the original is asked
     * or held: the percent while loading; while held, a hold that ended
     * (the cache took the file on Wi-Fi) asks the original again, which
     * joins that download.
     */
    private startPoll(): void {
        this.stopPoll();
        this._poll = setInterval(() => {
            const v = this.ta.view(this.props.attKey);
            if (this.state.stage === "loading") this.state.progress = v?.progress ?? null;
            else if (this.state.stage === "waiting_wifi" && v && v.state !== "waiting_wifi") void this.load();
        }, PROGRESS_POLL_MS);
    }

    private stopPoll(): void {
        if (this._poll !== null) clearInterval(this._poll);
        this._poll = null;
    }
}
