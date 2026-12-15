import { App } from "@capacitor/app";
import type { PluginListenerHandle } from "@capacitor/core";
import { onMounted, onWillUnmount, useRef, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { KeepAwakePlugin } from "../../../plugins/keepAwakePlugin";
import { ScreenHold } from "../../../services/card/screenHold";
import type { Cardinal } from "../../../services/map/measures";
import { BackEntry } from "../../chat/chatBackEntry";
import { CompassRoseComponent } from "../measures/compass_rose_component";

/** Gives each mounted dashboard its own title id for aria-labelledby. */
let titleSeq = 0;

/**
 * The map's measures over the whole screen, for a phone on a car mount:
 * the title and the active profile's name, a large CompassRoseComponent
 * turned by `heading.headingDeg` with the degrees and the cardinal point
 * under it, then a grid of `cells` (label, value, unit) in big tabular
 * figures. The cells come formatted by the Maps screen; the heading is
 * never among them, since the rose shows it. Portrait puts the rose above
 * the grid, landscape beside it. A button at the bottom, always shown,
 * calls `onCalibrate`.
 *
 * While it shows, a ScreenHold built with `bright: false` keeps the
 * screen on without touching its brightness (night driving): held on
 * mount and on the App's resume, released on its pause and when the layer
 * goes (✕, Escape, Android's back, or the screen removed), which gives
 * back the keep-awake state from before. A resume that reaches it after
 * it closed does nothing. The global setting `sleep.screen_on` is
 * not read nor written.
 *
 * The layer holds its own history entry (BackEntry, mark mapDashboard),
 * so Android's back closes it rather than the Maps screen; ✕ and Escape
 * go back over that entry, whose popstate calls `onClose`. The dialog
 * takes the focus on mount, so Escape reaches it at once.
 */
export class MapDashboardComponent extends EnhancedComponent {
    static components = { CompassRoseComponent };

    static template = xml`
      <div class="map-dashboard" role="dialog" aria-modal="true" tabindex="-1"
           t-att-aria-labelledby="titleId" t-ref="root"
           t-on-keydown="(ev) => this.onKeydown(ev)">
        <header class="map-dashboard__head">
          <div class="map-dashboard__titles">
            <h2 class="map-dashboard__title" t-att-id="titleId" t-esc="t('map.dashboard.title')"/>
            <p class="map-dashboard__profile" t-esc="props.title"/>
          </div>
          <button type="button" class="map-dashboard__close"
                  t-att-aria-label="t('map.dashboard.close')" t-att-title="t('map.dashboard.close')"
                  t-on-click="() => this.close()">✕</button>
        </header>
        <div class="map-dashboard__body">
          <div class="map-dashboard__compass">
            <CompassRoseComponent deg="props.heading.headingDeg" large="true" weak="props.compassWeak"/>
            <p class="map-dashboard__heading">
              <span class="map-dashboard__value" t-esc="props.heading.value"/>
              <span t-if="props.heading.cardinal" class="map-dashboard__unit"
                    t-esc="cardinalText(props.heading.cardinal)"/>
              <span class="map-dashboard__label" t-esc="t(props.heading.labelKey)"/>
            </p>
          </div>
          <ul class="map-dashboard__grid">
            <li t-foreach="props.cells" t-as="cell" t-key="cell.id" class="map-dashboard__cell">
              <span class="map-dashboard__label" t-esc="t(cell.labelKey)"/>
              <span class="map-dashboard__line">
                <span class="map-dashboard__value" t-esc="cell.value"/>
                <span t-if="cell.unit" class="map-dashboard__unit" t-esc="cell.unit"/>
              </span>
            </li>
          </ul>
        </div>
        <button type="button" class="map-dashboard__calibrate"
                t-on-click="() => props.onCalibrate()" t-esc="t('map.dashboard.calibrate')"/>
      </div>
    `;

    static props = {
        /** The active profile's name, shown under the title. */
        title: String,
        /** The heading cell, drawn on the rose. */
        heading: Object,
        /** Every other figure, in display order. */
        cells: Array,
        compassWeak: Boolean,
        onClose: Function,
        /** Opens the compass calibration screen; the Maps screen leaves this layer's entry first. */
        onCalibrate: Function,
    };

    readonly titleId = `map-dashboard-title-${++titleSeq}`;

    private entry!: BackEntry;
    private screen!: ScreenHold;
    private root!: { el: HTMLElement | null };
    private listeners: Promise<PluginListenerHandle>[] = [];
    private closed = false;

    setup() {
        this.root = useRef("root");
        this.screen = new ScreenHold(KeepAwakePlugin, { bright: false });
        this.entry = new BackEntry("mapDashboard", () => {
            void this.screen.release();
            this.props.onClose();
        });
        onMounted(() => this.opened());
        onWillUnmount(() => this.closing());
    }

    /** Shown: takes a history entry and the focus, holds the screen, follows pause and resume. */
    opened(): void {
        this.entry.open();
        this.root.el?.focus();
        void this.screen.hold();
        this.keep(App.addListener("pause", () => {
            if (!this.closed) void this.screen.release();
        }));
        this.keep(App.addListener("resume", () => {
            if (!this.closed) void this.screen.hold();
        }));
    }

    /**
     * Gone: stops following pause and resume and releases the screen.
     * Removed while its entry is still the current one, the entry loses its
     * mark (BackEntry.dispose).
     */
    closing(): void {
        this.closed = true;
        for (const handle of this.listeners) {
            void handle.then((h) => h.remove()).catch(() => undefined);
        }
        this.listeners = [];
        void this.screen.release();
        this.entry.dispose();
    }

    /** ✕: back over the layer's entry; its popstate closes the layer. */
    close(): void {
        this.entry.close();
    }

    /** Escape closes, as ✕ does. */
    onKeydown(ev: KeyboardEvent): void {
        if (ev.key === "Escape") {
            ev.preventDefault();
            this.close();
        }
    }

    /** The translated cardinal point; "" when the heading is unknown. */
    cardinalText(c: Cardinal | null): string {
        return c === null ? "" : this.t(`map.cardinal.${c}`);
    }

    /** Keeps a listener's handle for closing; a listener that fails is logged. */
    private keep(handle: Promise<PluginListenerHandle>): void {
        handle.catch((error) => console.warn("[map] dashboard app listener failed:", error));
        this.listeners.push(handle);
    }
}
