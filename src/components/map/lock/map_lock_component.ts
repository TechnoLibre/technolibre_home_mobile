import { Component, useRef, useState, xml } from "@odoo/owl";

import { t } from "../../../i18n";
import { SlideUnlock } from "../../../utils/slideUnlock";

interface MapLockState {
    /** How far the handle is along the track, 0..1. */
    progress: number;
}

/**
 * Transparent layer over the whole viewport that swallows every press
 * (`preventDefault` + `stopPropagation`), so the screen under it keeps
 * drawing but cannot be touched. At the bottom, a handle slides along a
 * track: `onUnlock` runs when a slide of the pointer that grabbed the
 * handle ends at UNLOCK_RATIO of the travel or beyond (see SlideUnlock).
 * A tap, a partial slide, a pointercancel or a lost pointer capture puts
 * the handle back at the start. A new primary pointer takes the handle
 * over from one whose end never arrived, so the handle cannot stay
 * deaf. Android back is not handled here: the parent screen
 * (MapComponent) blocks it through backGuard.
 */
export class MapLockComponent extends Component {
    static props = { onUnlock: Function };

    static template = xml`
      <div class="map-lock" role="presentation"
           t-on-pointerdown="swallow" t-on-pointerup="swallow" t-on-click="swallow"
           t-on-contextmenu="swallow" t-on-touchstart="swallow">
        <div class="map-lock__track" t-ref="track">
          <span class="map-lock__label" aria-hidden="true" t-esc="t('map.unlock_slide')"/>
          <div class="map-lock__handle" t-ref="handle" role="slider"
               aria-valuemin="0" aria-valuemax="100"
               t-att-aria-valuenow="valueNow()"
               t-att-aria-label="t('map.unlock_slide')"
               t-att-style="'transform: translateX(' + offsetPx() + 'px)'"
               t-on-pointerdown="onHandleDown" t-on-pointermove="onHandleMove"
               t-on-pointerup="onHandleUp" t-on-pointercancel="onHandleCancel"
               t-on-lostpointercapture="onHandleCancel">
            <span aria-hidden="true">🔓</span>
          </div>
        </div>
      </div>`;

    readonly t = t;
    state!: MapLockState;
    private readonly slide = new SlideUnlock();
    private readonly track = useRef("track");
    private readonly handle = useRef("handle");
    /** Distance the handle can move, measured when a slide starts. */
    private travelPx = 0;
    /** The pointer sliding the handle; null when none. */
    private pointerId: number | null = null;

    setup(): void {
        this.state = useState<MapLockState>({ progress: 0 });
    }

    valueNow(): number {
        return Math.round(this.state.progress * 100);
    }

    offsetPx(): number {
        return this.state.progress * this.travelPx;
    }

    swallow(ev: Event): void {
        ev.preventDefault();
        ev.stopPropagation();
    }

    onHandleDown(ev: PointerEvent): void {
        if (ev.button !== 0) return;
        // A primary pointer goes down only once every other is up: the one
        // still recorded has ended without its pointerup reaching the handle.
        if (this.pointerId !== null && !ev.isPrimary) return;
        const track = this.track.el!.getBoundingClientRect();
        const handle = this.handle.el!.getBoundingClientRect();
        this.travelPx = Math.max(0, track.width - handle.width);
        this.pointerId = ev.pointerId;
        // Keeps the moves coming when the finger leaves the handle; a
        // pointer the browser no longer tracks throws, and the slide still works.
        try {
            this.handle.el!.setPointerCapture?.(ev.pointerId);
        } catch {
            /* no capture */
        }
        this.slide.start(ev.clientX, this.travelPx);
        this.state.progress = 0;
    }

    onHandleMove(ev: PointerEvent): void {
        if (ev.pointerId !== this.pointerId) return;
        this.state.progress = this.slide.move(ev.clientX);
    }

    onHandleUp(ev: PointerEvent): void {
        if (ev.pointerId !== this.pointerId) return;
        this.pointerId = null;
        this.slide.move(ev.clientX);
        const unlocked = this.slide.end();
        this.state.progress = 0;
        if (unlocked) this.props.onUnlock();
    }

    onHandleCancel(ev: PointerEvent): void {
        if (ev.pointerId !== this.pointerId) return;
        this.pointerId = null;
        this.slide.cancel();
        this.state.progress = 0;
    }
}
