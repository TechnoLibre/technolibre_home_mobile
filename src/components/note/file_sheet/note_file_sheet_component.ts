import { onMounted, onWillUnmount, useRef, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { getCurrentLocale } from "../../../i18n";
import type { PickKind } from "../../../plugins/noteFilePlugin";
import { orphanRowText, type OrphanVideo } from "../../../services/note/orphanVideos";
import { BackEntry } from "../../chat/chatBackEntry";
import { SheetFocus } from "../../chat/chatSheetFocus";

/** The sheet's items, in the order they are shown. */
const KIND_ORDER: PickKind[] = ["video", "image", "any"];

const KIND_ICON: Record<PickKind, string> = { video: "🎬", image: "🖼️", any: "📎" };

/**
 * « Add a file », a sheet at the bottom of the window (.chat-sheet, fixed)
 * opened by the note's File button: one menu item per kind of `kinds`,
 * always in the order Video, Image, Other, then Cancel. The first choice
 * calls onChoose with its kind at once (the picker opens within the tap), then
 * the sheet closes over its own history entry (BackEntry "noteFileSheet"),
 * so Android's back closes it too; onClose comes with the popstate.
 * Escape, Cancel and a tap on the shade, when the press started there,
 * close it the same way. The focus moves to the panel and comes back on
 * close.
 *
 * With loadOrphans (optional), the app's recordings no note holds are
 * read from the sheet's mount. Video then waits for that list: empty, or
 * failed, it calls onChoose("video") as above; otherwise the sheet turns
 * to its « video » step, one row per orphan (🎬, orphanRowText) under the
 * heading, then « Choose on the device… », which calls onChoose("video").
 * The first row tapped calls onAttachOrphan with its orphan, then the
 * sheet closes; nothing is ever attached without a tap.
 */
export class NoteFileSheetComponent extends EnhancedComponent {
    static props = {
        kinds: Array,
        onChoose: Function,
        onClose: Function,
        loadOrphans: { type: Function, optional: true },
        onAttachOrphan: { type: Function, optional: true },
    };

    static template = xml`
    <div class="chat-sheet chat-sheet--fixed note-file-sheet" t-on-pointerdown.self="onShadeDown" t-on-click.self="onShade">
      <div class="chat-sheet__panel note-file-sheet__panel" role="dialog" aria-modal="true" tabindex="-1" t-ref="panel"
           aria-labelledby="note-file-sheet-title">
        <t t-if="state.step === 'video'">
          <p id="note-file-sheet-title" class="note-file-sheet__title" t-esc="t('note_file.video_title')"/>
          <p id="note-file-sheet-orphans" class="note-file-sheet__heading"
             t-esc="t('note_file.orphans_heading', { count: state.orphans.length })"/>
          <div class="note-file-sheet__menu" role="menu" aria-labelledby="note-file-sheet-orphans">
            <button t-foreach="state.orphans" t-as="orphan" t-key="orphan.name" type="button" role="menuitem"
                    class="note-file-sheet__item note-file-sheet__orphan"
                    t-on-click="() => this.attachOrphan(orphan)">
              <span class="note-file-sheet__icon" aria-hidden="true">🎬</span>
              <span t-esc="rowOf(orphan)"/>
            </button>
            <button type="button" role="menuitem" class="note-file-sheet__item note-file-sheet__device"
                    t-on-click="() => this.pickOnDevice()">
              <span class="note-file-sheet__icon" aria-hidden="true">📂</span>
              <span t-esc="t('note_file.pick_device')"/>
            </button>
          </div>
        </t>
        <t t-else="">
          <p id="note-file-sheet-title" class="note-file-sheet__title" t-esc="t('note_file.sheet_title')"/>
          <div class="note-file-sheet__menu" role="menu" aria-labelledby="note-file-sheet-title">
            <button t-foreach="kinds" t-as="kind" t-key="kind" type="button" role="menuitem"
                    t-att-class="'note-file-sheet__item note-file-sheet__item--' + kind"
                    t-on-click="() => this.choose(kind)">
              <span class="note-file-sheet__icon" aria-hidden="true" t-esc="iconOf(kind)"/>
              <span t-esc="labelOf(kind)"/>
            </button>
          </div>
        </t>
        <button type="button" class="note-file-sheet__cancel" t-on-click="() => this.close()" t-esc="t('button.cancel')"/>
      </div>
    </div>`;

    private panel = useRef("panel");
    private entry!: BackEntry;
    private focus = new SheetFocus();
    /** The press on the shade started there (not a tap that began on the panel). */
    shadeDown = false;
    /** A kind was chosen: the sheet is closing. */
    private chosen = false;
    private onKey = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") this.close();
    };

    /** The orphans being read since the mount; null without loadOrphans. */
    private orphansLoad: Promise<OrphanVideo[]> | null = null;

    setup() {
        this.state = useState({ step: "kinds" as "kinds" | "video", orphans: [] as OrphanVideo[] });
        this.entry = new BackEntry("noteFileSheet", () => this.props.onClose());
        if (this.props.loadOrphans) {
            this.orphansLoad = Promise.resolve()
                .then(() => this.props.loadOrphans())
                .catch((): OrphanVideo[] => []);
        }
        onMounted(() => {
            this.entry.open();
            document.addEventListener("keydown", this.onKey);
            this.focus.take(this.panel.el);
        });
        onWillUnmount(() => {
            document.removeEventListener("keydown", this.onKey);
            this.entry.dispose();
            this.focus.give(this.panel.el);
        });
    }

    /** The kinds of the props, in the sheet's order. */
    get kinds(): PickKind[] {
        return KIND_ORDER.filter((k) => (this.props.kinds as PickKind[]).includes(k));
    }

    iconOf(kind: PickKind): string {
        return KIND_ICON[kind];
    }

    labelOf(kind: PickKind): string {
        if (kind === "video") return this.t("note_file.kind_video");
        if (kind === "image") return this.t("note_file.kind_image");
        return this.t("note_file.kind_any");
    }

    rowOf(orphan: OrphanVideo): string {
        return orphanRowText(orphan, getCurrentLocale());
    }

    /**
     * The first choice only: the sheet stays until its popstate, and a
     * second tap would open a second picker. Video waits for the orphans
     * when loadOrphans was given, and lists them when there are some.
     */
    async choose(kind: PickKind): Promise<void> {
        if (this.chosen) return;
        this.chosen = true;
        if (kind === "video" && this.orphansLoad) {
            const orphans = await this.orphansLoad;
            if (orphans.length > 0) {
                this.state.orphans = orphans;
                this.state.step = "video";
                this.chosen = false;
                return;
            }
        }
        this.props.onChoose(kind);
        this.close();
    }

    /** « Choose on the device… » of the video step: the video picker. */
    pickOnDevice(): void {
        if (this.chosen) return;
        this.chosen = true;
        this.props.onChoose("video");
        this.close();
    }

    /** The first orphan tapped is attached; the sheet then closes. */
    attachOrphan(orphan: OrphanVideo): void {
        if (this.chosen) return;
        this.chosen = true;
        this.props.onAttachOrphan?.(orphan);
        this.close();
    }

    onShadeDown(): void {
        this.shadeDown = true;
    }

    onShade(): void {
        if (this.shadeDown) this.close();
        this.shadeDown = false;
    }

    close(): void {
        this.entry.close();
    }
}
