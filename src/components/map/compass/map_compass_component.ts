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

/**
 * Figure 8 lying on its side in a 200 x 100 box, drawn from the centre:
 * the right loop over the top, then the left loop over the top. Both
 * crossings at the centre keep their direction, so the dot that follows
 * it never turns sharply.
 */
const FIGURE_EIGHT =
    "M100 50 C130 10 190 10 190 50 C190 90 130 90 100 50 C70 10 10 10 10 50 C10 90 70 90 100 50 Z";

/** Lit segments of the meter for `a`: unknown 0, unreliable 1, low 2, medium 3, high 4. */
export function accuracyLevel(a: CompassAccuracy): 0 | 1 | 2 | 3 | 4 {
    return LEVELS[a] ?? 0;
}

interface CompassState {
    /** The magnetometer's calibration, as the last `heading` event gave it. */
    accuracy: CompassAccuracy;
    /** No compass: the device has no sensor, or it refused to start. */
    missing: boolean;
    /** Reduced motion: the figure 8 is drawn without its moving dot. */
    still: boolean;
}

/**
 * Compass calibration screen (`/map/compass`): the magnetometer's accuracy
 * read live from the Compass plugin, in words and on a 4-segment meter
 * (`accuracyLevel`), a figure 8 with a dot running along it to show the
 * gesture, and the two instructions; « C'est bon » appears once the
 * accuracy is high. Without a compass only that is said.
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
          <svg class="map-compass-component__figure" viewBox="0 0 200 100" aria-hidden="true">
            <path class="map-compass-component__path" t-att-d="figure"/>
            <circle t-if="!state.still" class="map-compass-component__dot" r="9">
              <animateMotion dur="4s" repeatCount="indefinite" t-att-path="figure"/>
            </circle>
          </svg>
          <p class="map-compass-component__text" t-esc="t('map.compass.how')"/>
          <p class="map-compass-component__text" t-esc="t('map.compass.away')"/>
          <p t-if="done()" class="map-compass-component__done" role="status" t-esc="t('map.compass.done')"/>
        </t>
      </div>
    `;

    state!: CompassState;
    readonly segments = SEGMENTS;
    readonly figure = FIGURE_EIGHT;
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

    setup() {
        this.state = useState<CompassState>({ accuracy: "unknown", missing: false, still: prefersStill() });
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
        } catch (e) {
            if (handle) void handle.remove();
            console.warn("[map] compass unavailable:", e);
            this.state.missing = true;
        } finally {
            this.starting = false;
        }
    }

    /** Removes the compass listener and stops the sensor; nothing when it is not running. */
    stop(): void {
        if (!this.handle) return;
        void this.handle.remove();
        this.handle = null;
        void Compass.stop().catch(() => undefined);
    }

    /** Each write of `accuracy` renders the screen: it is written only when it changes. */
    onHeading(e: CompassHeadingEvent): void {
        if (this.state.accuracy !== e.accuracy) this.state.accuracy = e.accuracy;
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
