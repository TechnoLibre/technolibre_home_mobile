import { onMounted, onWillUnmount, useRef, useState, xml } from "@odoo/owl";
import type { PluginListenerHandle } from "@capacitor/core";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { getCurrentLocale } from "../../../i18n";
import type { NoteFileRef } from "../../../models/note";
import { NOTE_FILE_CANCELLED, NoteFile, noteFileAvailable } from "../../../plugins/noteFilePlugin";
import type { NoteFileCopyProgress } from "../../../plugins/noteFilePlugin";
import { copyVerdict } from "../../../services/note/noteFileCopy";
import { formatBytes } from "../../../utils/formatBytes";

type Phase = "loading" | "refused" | "confirm" | "copying" | "failed" | "unavailable";

/** A fresh id for one copy, matched against the copyProgress events. */
function newCopyId(): string {
    const c = globalThis.crypto as Crypto | undefined;
    if (c?.randomUUID) return c.randomUUID();
    return `copy-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** The message of a rejection: an Error's, a plugin error's message, or its text. */
function errorText(e: unknown): string {
    if (e instanceof Error) return e.message;
    if (e && typeof e === "object" && typeof (e as { message?: unknown }).message === "string") {
        return (e as { message: string }).message;
    }
    return String(e);
}

/**
 * « Copy into the app? », over the note (fixed overlay, role dialog).
 * Props: name and size (null when unknown) of the file, run(copyId) which
 * copies it and answers the entry's new params, onDone(params), onClose().
 *
 * On mount it reads NoteFile.freeSpace and asks copyVerdict: without room
 * for the file plus the 200 MB margin it says so and offers no Copy;
 * otherwise it names the file, its size and the free space before and
 * after (an unknown size reads as such). Copy runs run() once under a
 * fresh id and shows the copyProgress events of that id only: a percent,
 * or the bytes copied when the total is unknown (-1). Cancel during the
 * copy calls NoteFile.cancel; the cancelled run then calls onClose. A
 * failed run, or a free space that cannot be read, shows the error in the
 * dialog. A run that answers calls onDone with its params. Off Android it
 * reads nothing and offers Cancel alone.
 */
export class NoteFileCopyComponent extends EnhancedComponent {
    static props = {
        name: String,
        size: { optional: true },
        run: Function,
        onDone: Function,
        onClose: Function,
    };

    static template = xml`
    <div class="note-file-copy">
      <div class="note-file-copy__panel" role="dialog" aria-modal="true" tabindex="-1" t-ref="panel"
           aria-labelledby="note-file-copy-title">
        <p id="note-file-copy-title" class="note-file-copy__title" t-esc="t('note_file.copy_title')"/>
        <p t-if="state.phase === 'refused'" class="note-file-copy__body" role="alert" t-esc="refusedText"/>
        <p t-if="state.phase === 'confirm'" class="note-file-copy__body" t-esc="bodyText"/>
        <t t-if="state.phase === 'copying'">
          <p class="note-file-copy__progress" role="status" aria-live="polite" t-esc="progressText"/>
          <progress t-if="state.total > 0" class="note-file-copy__bar" t-att-max="state.total" t-att-value="state.done"/>
        </t>
        <p t-if="state.phase === 'failed'" class="note-file-copy__body note-file-copy__error" role="alert"
           t-esc="t('note_file.copy_failed', { error: state.error })"/>
        <div class="note-file-copy__actions">
          <button type="button" class="note-file-copy__cancel" t-on-click.stop.prevent="cancel"
                  t-esc="state.phase === 'failed' ? t('button.close') : t('button.cancel')"/>
          <button t-if="state.phase === 'confirm'" type="button" class="note-file-copy__confirm"
                  t-on-click.stop.prevent="confirm" t-esc="t('note_file.copy_confirm')"/>
        </div>
      </div>
    </div>`;

    private panel = useRef("panel");
    private copyId: string | null = null;
    private listener: PluginListenerHandle | null = null;
    private unmounted = false;
    private onKey = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") this.cancel();
    };

    setup() {
        this.state = useState({
            phase: "loading" as Phase,
            free: 0,
            after: null as number | null,
            done: 0,
            total: -1,
            error: "",
        });
        onMounted(() => {
            document.addEventListener("keydown", this.onKey);
            this.panel.el?.focus();
            void this.readFreeSpace();
        });
        onWillUnmount(() => {
            this.unmounted = true;
            document.removeEventListener("keydown", this.onKey);
            this.stopListening();
        });
    }

    private async readFreeSpace(): Promise<void> {
        if (!noteFileAvailable()) {
            this.state.phase = "unavailable";
            return;
        }
        try {
            const { bytes } = await NoteFile.freeSpace();
            const verdict = copyVerdict(this.size, bytes);
            this.state.free = bytes;
            this.state.after = verdict.after;
            this.state.phase = verdict.ok ? "confirm" : "refused";
        } catch (e: unknown) {
            this.state.error = errorText(e);
            this.state.phase = "failed";
        }
    }

    get size(): number | null {
        return typeof this.props.size === "number" ? this.props.size : null;
    }

    private fmt(bytes: number): string {
        return formatBytes(bytes, getCurrentLocale());
    }

    get refusedText(): string {
        return this.t("note_file.copy_refused", { size: this.fmt(this.size ?? 0), free: this.fmt(this.state.free) });
    }

    get bodyText(): string {
        const free = this.fmt(this.state.free);
        if (this.size === null) return this.t("note_file.copy_body_unknown", { name: this.props.name, free });
        return this.t("note_file.copy_body", {
            name: this.props.name,
            size: this.fmt(this.size),
            free,
            after: this.fmt(this.state.after ?? 0),
        });
    }

    get progressText(): string {
        const { done, total } = this.state;
        if (total > 0) return this.t("note_file.copy_progress", { percent: Math.min(100, Math.floor((done * 100) / total)) });
        return this.t("note_file.copy_progress_bytes", { done: this.fmt(done) });
    }

    private onProgress = (ev: NoteFileCopyProgress) => {
        if (ev.id !== this.copyId) return;
        this.state.done = ev.done;
        this.state.total = ev.total;
    };

    private stopListening(): void {
        const handle = this.listener;
        this.listener = null;
        void handle?.remove();
    }

    /** Starts the copy once: the phase leaves « confirm » before anything is awaited. */
    async confirm(): Promise<void> {
        if (this.state.phase !== "confirm") return;
        const id = newCopyId();
        this.copyId = id;
        this.state.phase = "copying";
        this.state.done = 0;
        this.state.total = this.size ?? -1;
        try {
            this.listener = await NoteFile.addListener("copyProgress", this.onProgress);
        } catch {
            // No progress events: the copy runs without them
        }
        if (this.unmounted) this.stopListening();
        try {
            const params: NoteFileRef = await this.props.run(id);
            this.stopListening();
            this.props.onDone(params);
        } catch (e: unknown) {
            this.stopListening();
            if ((e as { code?: unknown } | null)?.code === NOTE_FILE_CANCELLED) {
                this.props.onClose();
                return;
            }
            if (this.unmounted) return;
            this.state.error = errorText(e);
            this.state.phase = "failed";
        }
    }

    /** During the copy, stops it (onClose follows its rejection); otherwise closes. */
    cancel(): void {
        if (this.state.phase === "copying" && this.copyId) {
            void NoteFile.cancel({ id: this.copyId });
            return;
        }
        this.props.onClose();
    }
}
