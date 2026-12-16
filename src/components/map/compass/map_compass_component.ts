import { App } from "@capacitor/app";
import type { PluginListenerHandle } from "@capacitor/core";
import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { t } from "../../../i18n";
import { HeadingComponent } from "../../heading/heading_component";
import { Compass, CompassAccuracy, CompassHeadingEvent } from "../../../plugins/compassPlugin";
import { prefersStill } from "../gestures_guide/gestures_guide_component";

/** Lit segments of the 4-segment meter for each accuracy. */
const LEVELS: Record<CompassAccuracy, 0 | 1 | 2 | 3 | 4> = {
    unknown: 0,
    unreliable: 1,
    low: 2,
    medium: 3,
    high: 4,
};

/** The four segments of the meter, by the level that lights each. */
const SEGMENTS = [1, 2, 3, 4] as const;

/** Milliseconds on the screen below « high » before the hint to pivot the phone shows. */
export const HINT_DELAY_MS = 15_000;

/**
 * Figure 8 lying on its side in a 200 x 100 box: the Lissajous curve
 * x = 100 + 90 sin θ, y = 50 - 40 sin 2θ, drawn from the centre through
 * the right loop over the top, then the left loop over the top. The
 * phone's two lanes in the stylesheet move it along this same curve
 * (90 and 40 are 45 % of the width and 40 % of the height), so it stays
 * on the drawn line.
 */
export function figureEight(points = 72): string {
    const parts: string[] = [];
    for (let i = 0; i < points; i++) {
        const a = (2 * Math.PI * i) / points;
        const x = 100 + 90 * Math.sin(a);
        const y = 50 - 40 * Math.sin(2 * a);
        parts.push(`${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`);
    }
    return `${parts.join(" ")} Z`;
}

const FIGURE_EIGHT = figureEight();

const FINGERS = [21, 28, 35, 42] as const;

/** Lit segments of the meter for `a`: unknown 0, unreliable 1, low 2, medium 3, high 4. */
export function accuracyLevel(a: CompassAccuracy): 0 | 1 | 2 | 3 | 4 {
    return LEVELS[a] ?? 0;
}

interface CompassState {
    /** The magnetometer's calibration, as the last `heading` event gave it. */
    accuracy: CompassAccuracy;
    /** No compass: the device has no sensor, or it refused to start. */
    missing: boolean;
    /** Reduced motion: the hand stands still at the 8's centre, in a ring of arrows round the wrist. */
    still: boolean;
    /** The accuracy stayed below high for `HINT_DELAY_MS` on the screen: the hint to pivot the phone shows. */
    hint: boolean;
}

/**
 * Compass calibration screen (`/map/compass`): the magnetometer's accuracy
 * read live from the Compass plugin, in words and on a 4-segment meter
 * (`accuracyLevel`), a hand gripping a phone that travels a figure 8
 * while the wrist turns it about the forearm (screen towards you, edge-on,
 * back, edge-on) and tips it back at the loops' tops and forward at their
 * bottoms, to show the gesture, the numbered steps and the note on
 * metal; « C'est bon » appears once the accuracy is high. Without a
 * compass only that is said. With reduced motion the 8 is drawn still,
 * the hand face-on at its centre in a ring of arrows round the wrist,
 * whose back half passes behind the hand and front half over it.
 *
 * The 8 alone leaves the sensor unreliable: the phone has to turn on
 * itself while the arm draws it. When the accuracy stays below high for
 * `HINT_DELAY_MS` while the compass runs, a line asks to pivot the phone
 * more; it goes at high. The delay counts only while the compass runs:
 * `stop` clears it, and each start counts it again from zero.
 *
 * The sensor runs only while the screen shows: it starts on mount and
 * when the page becomes visible or the App resumes, and stops when the
 * page is hidden, the App paused or the screen left. `start` checks the
 * page again after each await and undoes what it did when it went hidden,
 * paused or away meanwhile, so the sensor never keeps running behind a
 * screen turned off during its start.
 */
export class MapCompassComponent extends EnhancedComponent {
    static components = { HeadingComponent };

    static template = xml`
      <div class="map-compass-component">
        <HeadingComponent title="t('map.compass.title')" breadcrumbs="breadcrumbs"/>
        <p t-if="state.missing" class="map-compass-component__missing" t-esc="t('map.compass.missing')"/>
        <t t-else="">
          <div class="map-compass-component__accuracy">
            <p class="map-compass-component__level" t-esc="t('map.compass.accuracy_' + state.accuracy)"/>
            <div class="map-compass-component__meter"
                 t-att-class="'map-compass-component__meter--' + level()" aria-hidden="true">
              <span t-foreach="segments" t-as="n" t-key="n" class="map-compass-component__segment"
                    t-att-class="{'map-compass-component__segment--on': n &lt;= level()}"/>
            </div>
          </div>
          <div class="map-compass-component__guide" aria-hidden="true"
               t-att-class="{'map-compass-component__guide--still': state.still}">
            <svg class="map-compass-component__figure" viewBox="0 0 200 100">
              <path class="map-compass-component__path" t-att-d="figure"/>
              <path t-if="state.still" class="map-compass-component__arrow map-compass-component__arrow--back"
                    d="M124 66 A24 7 0 0 0 76 66"/>
            </svg>
            <div class="map-compass-component__lane-x">
              <div class="map-compass-component__lane-y">
                <div class="map-compass-component__holder">
                  <svg class="map-compass-component__forearm" viewBox="0 0 22 30">
                    <path class="map-compass-component__skin" d="M3 0 H19 L21 19 H1 Z"/>
                    <rect class="map-compass-component__sleeve" x="0" y="17" width="22" height="13" rx="3"/>
                  </svg>
                  <div class="map-compass-component__wrist">
                    <div class="map-compass-component__hand"
                         t-att-class="{'map-compass-component__hand--moving': !state.still}">
                      <svg class="map-compass-component__face map-compass-component__face--front" viewBox="0 0 48 60">
                        <path class="map-compass-component__skin"
                              d="M9 28 C6 28 6 32 6 36 L7 48 C8 55 11 60 14 60 L34 60 C37 60 40 55 41 48 L42 36 C42 32 42 28 39 28 Z"/>
                        <rect class="map-compass-component__body" x="11" y="2" width="26" height="48" rx="5"/>
                        <rect class="map-compass-component__screen" x="14" y="7" width="20" height="36" rx="2"/>
                        <rect t-foreach="fingers" t-as="y" t-key="y" class="map-compass-component__skin"
                              x="4" t-att-y="y" width="11" height="7" rx="3.5"/>
                        <path class="map-compass-component__thumb-line" d="M40 47 L32 31"/>
                        <path class="map-compass-component__thumb" d="M40 47 L32 31"/>
                      </svg>
                      <svg class="map-compass-component__face map-compass-component__face--back" viewBox="0 0 48 60">
                        <rect class="map-compass-component__body map-compass-component__body--back"
                              x="11" y="2" width="26" height="48" rx="5"/>
                        <circle class="map-compass-component__lens" cx="31" cy="9" r="3"/>
                        <path class="map-compass-component__skin"
                              d="M9 27 C6 27 6 31 6 35 L7 48 C8 55 11 60 14 60 L34 60 C37 60 38 55 36 48 L32 27 Z"/>
                        <rect t-foreach="fingers" t-as="y" t-key="y" class="map-compass-component__skin"
                              x="17" t-att-y="y" width="27" height="7" rx="3.5"/>
                      </svg>
                      <svg class="map-compass-component__face map-compass-component__face--side" viewBox="0 0 16 60">
                        <rect class="map-compass-component__body map-compass-component__body--edge"
                              x="5" y="2" width="6" height="48" rx="3"/>
                        <path class="map-compass-component__skin"
                              d="M3 22 C1 22 1 25 1 28 L2 52 C3 57 5 60 7 60 L11 60 C13 60 14 56 14 52 L15 26 C15 22 14 20 12 20 Z"/>
                        <path t-foreach="fingers" t-as="y" t-key="y" class="map-compass-component__crease"
                              t-att-d="'M9 ' + (y + 7) + ' H14'"/>
                      </svg>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <svg t-if="state.still" class="map-compass-component__figure map-compass-component__arrows"
                 viewBox="0 0 200 100">
              <path class="map-compass-component__arrow" d="M76 66 A24 7 0 0 0 124 66"/>
              <path class="map-compass-component__arrowhead" d="M127 63 L125 72 L118 66 Z"/>
            </svg>
          </div>
          <ol class="map-compass-component__steps">
            <li t-esc="t('map.compass.step_hold')"/>
            <li t-esc="t('map.compass.step_draw')"/>
            <li t-esc="t('map.compass.step_until', { level: t('map.compass.accuracy_high') })"/>
          </ol>
          <p t-if="state.hint" class="map-compass-component__hint" role="status" t-esc="t('map.compass.hint')"/>
          <p class="map-compass-component__text" t-esc="t('map.compass.away')"/>
          <p t-if="done()" class="map-compass-component__done" role="status" t-esc="t('map.compass.done')"/>
        </t>
      </div>
    `;

    state!: CompassState;
    readonly segments = SEGMENTS;
    readonly figure = FIGURE_EIGHT;
    /** Tops of the four fingers wrapped round the phone, index first, in the hand's 48 x 60 box. */
    readonly fingers = FINGERS;
    breadcrumbs = [
        { label: t("nav.home"), url: "/" },
        { label: t("map.title"), url: "/map" },
    ];

    /** Listener of the running compass; null while it is stopped. */
    private handle: PluginListenerHandle | null = null;
    private starting = false;
    /** The sensor answered available; asked once per screen. */
    private available = false;
    private destroyed = false;
    /** Between the App `pause` and `resume` events: nothing starts the compass. */
    private appPaused = false;
    /** The App `pause` and `resume` listeners. */
    private listeners: PluginListenerHandle[] = [];
    private readonly onVisibility = () => this.visibilityChanged();
    /** Counts `HINT_DELAY_MS` towards the hint; null while it does not count. */
    private hintTimer: ReturnType<typeof setTimeout> | null = null;

    setup() {
        this.state = useState<CompassState>({
            accuracy: "unknown",
            missing: false,
            still: prefersStill(),
            hint: false,
        });
        onMounted(() => void this.init());
        onWillUnmount(() => this.teardown());
    }

    level(): 0 | 1 | 2 | 3 | 4 {
        return accuracyLevel(this.state.accuracy);
    }

    /** The calibration is good: the accuracy reached high. */
    done(): boolean {
        return this.state.accuracy === "high";
    }

    /** Follows the page's visibility and the App's pause, then starts the compass. */
    async init(): Promise<void> {
        document.addEventListener("visibilitychange", this.onVisibility);
        await this.listenAppPause();
        await this.start();
    }

    /** Stops the compass for good and drops every listener. */
    teardown(): void {
        this.destroyed = true;
        document.removeEventListener("visibilitychange", this.onVisibility);
        this.stop();
        for (const l of this.listeners) void l.remove();
        this.listeners = [];
    }

    /**
     * Starts the compass and listens to it, unless it is running, starting,
     * missing, or the page is hidden, paused or gone; the page is checked
     * again after each await, and a page hidden, paused or gone meanwhile
     * removes the listener and stops the sensor. A sensor that is absent or
     * refuses to start sets `missing`.
     */
    async start(): Promise<void> {
        if (this.handle || this.starting || this.state.missing || this.destroyed || this.asleep()) return;
        this.starting = true;
        let handle: PluginListenerHandle | null = null;
        try {
            if (!this.available) {
                const { available } = await Compass.isAvailable();
                if (!available) {
                    this.state.missing = true;
                    return;
                }
                this.available = true;
                if (this.gone()) return;
            }
            handle = await Compass.addListener("heading", (e) => this.onHeading(e));
            if (this.gone()) {
                void handle.remove();
                return;
            }
            await Compass.start();
            if (this.gone()) {
                void handle.remove();
                void Compass.stop().catch(() => undefined);
                return;
            }
            this.handle = handle;
            this.armHint();
        } catch (e) {
            if (handle) void handle.remove();
            console.warn("[map] compass unavailable:", e);
            this.state.missing = true;
        } finally {
            this.starting = false;
        }
    }

    /** Removes the compass listener, stops the sensor and the hint's delay; nothing when it is not running. */
    stop(): void {
        this.disarmHint();
        if (!this.handle) return;
        void this.handle.remove();
        this.handle = null;
        void Compass.stop().catch(() => undefined);
    }

    /**
     * Each write of `accuracy` renders the screen: it is written only when
     * it changes. High drops the hint and its delay; below high, the delay
     * counts again from zero when none counts and the hint is not shown.
     */
    onHeading(e: CompassHeadingEvent): void {
        if (this.state.accuracy !== e.accuracy) this.state.accuracy = e.accuracy;
        if (this.done()) {
            this.disarmHint();
            if (this.state.hint) this.state.hint = false;
        } else {
            this.armHint();
        }
    }

    /** Starts the hint's delay while the compass runs below high, unless it counts already or the hint shows. */
    private armHint(): void {
        if (this.hintTimer || this.state.hint || this.done() || !this.handle) return;
        this.hintTimer = setTimeout(() => {
            this.hintTimer = null;
            this.state.hint = true;
        }, HINT_DELAY_MS);
    }

    private disarmHint(): void {
        if (!this.hintTimer) return;
        clearTimeout(this.hintTimer);
        this.hintTimer = null;
    }

    /** Hidden: the compass stops. Visible again: it starts. */
    visibilityChanged(): void {
        if (document.hidden) this.stop();
        else void this.start();
    }

    /** The compass stops until `appResume`, since `visibilitychange` may not fire when the screen turns off. */
    appPause(): void {
        this.appPaused = true;
        this.stop();
    }

    /** Starts the compass again, unless the page is hidden or gone. */
    appResume(): void {
        this.appPaused = false;
        if (this.destroyed || document.hidden) return;
        void this.start();
    }

    /** The page is hidden or the App paused: the compass stays stopped. */
    private asleep(): boolean {
        return document.hidden || this.appPaused;
    }

    /** The screen went away, or went to sleep, during an await of `start`. */
    private gone(): boolean {
        return this.destroyed || this.asleep();
    }

    /** A platform without the App plugin keeps `visibilitychange` alone. */
    private async listenAppPause(): Promise<void> {
        const keep = (handle: PluginListenerHandle): void => {
            if (this.destroyed) void handle.remove();
            else this.listeners.push(handle);
        };
        try {
            keep(await App.addListener("pause", () => this.appPause()));
            keep(await App.addListener("resume", () => this.appResume()));
        } catch (e) {
            console.warn("[map] app pause unavailable:", e);
        }
    }
}
