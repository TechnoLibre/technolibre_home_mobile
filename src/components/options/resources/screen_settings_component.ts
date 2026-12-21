import { onMounted, onWillUnmount, onWillUpdateProps, useState, xml } from "@odoo/owl";
import type { PluginListenerHandle } from "@capacitor/core";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HARDWARE_SECTION_OWNER, HardwarePlugin, brightnessFailure } from "../../../plugins/hardwarePlugin";
import type { BrightnessFailure, ScreenSettings } from "../../../plugins/hardwarePlugin";
import { LiveFeed } from "./live_feed";
import { ResourceRowComponent } from "./resource_row_component";
import type { ResourceRow } from "./resource_row_component";
import { brightnessPct, fmtLux, fontScalePct, timeoutParts } from "./screen_view";

/** What the brightness writer sends: the level, the automatic mode, or both. */
type BrightnessWrite = { value?: number; auto?: boolean };

/**
 * The Réglages card of Options › Ressources › Écran: the brightness with
 * its slider and the automatic mode, then the ambient light, the screen-off
 * timeout, auto-rotate, the dark theme, the text size and the current
 * refresh rate.
 *
 * The page mounts it only while Écran is open. While `active` (page
 * visible, app not paused) a LiveFeed reads the settings, then follows
 * `screenSettings` and `ambientLight` events under
 * HARDWARE_SECTION_OWNER, so a return from Android's settings, which
 * resumes the app, shows the new state; a mount while inactive reads
 * once. A read that fails shows « Non disponible ». The level beside the
 * slider is hidden from TalkBack, which reads it in the slider's value
 * text: a live region there would announce each step of a drag again.
 *
 * The slider and the checkbox write only when `canWrite`; otherwise they
 * are disabled, a note says why and a button opens Android's « modify
 * system settings » page. Moving the slider while the automatic mode is on
 * turns it off (one write carries both), which the note under the slider
 * says beforehand. Writes go one at a time and the latest value wins: a
 * drag sends no backlog. The slider shows its own value from the first
 * input until the next settings event after the writes end, so an event of
 * an older level never makes it jump back. A refused write shows a message
 * and goes back to the system's value.
 */
export class ScreenSettingsComponent extends EnhancedComponent {
    static template = xml`
        <div class="devres__card devres__screen">
            <div class="devres__card-header">
                <span class="devres__card-title" t-esc="t('resources.screen.settings')"/>
            </div>
            <div t-if="state.settings === undefined" class="devres__reading">…</div>
            <p t-elif="state.settings === null" class="devres__reading" t-esc="na"/>
            <t t-else="">
                <t t-if="state.settings.brightness !== null">
                    <div class="devres__screen-brightness">
                        <label for="devres-screen-brightness" class="devres__row-label"
                               t-esc="t('resources.screen.brightness')"/>
                        <div class="devres__screen-slider">
                            <input id="devres-screen-brightness" type="range" min="0" step="1"
                                   t-att-max="sliderMax"
                                   t-att-value="sliderValue"
                                   t-att-disabled="!state.settings.canWrite"
                                   t-att-aria-valuetext="brightnessText"
                                   aria-describedby="devres-screen-brightness-note"
                                   t-on-input="onBrightnessInput"/>
                            <span class="devres__row-value devres__screen-value" aria-hidden="true"
                                  t-esc="brightnessText"/>
                        </div>
                        <p id="devres-screen-brightness-note" class="devres__note" t-esc="brightnessNote"/>
                    </div>
                </t>
                <ResourceRowComponent t-else="" row="brightnessUnreadRow" onGrant.bind="noGrant"/>
                <label t-if="state.settings.autoBrightness !== null" class="devres__screen-auto">
                    <input type="checkbox" t-att-checked="state.settings.autoBrightness"
                           t-att-disabled="!state.settings.canWrite"
                           t-on-change="onAutoChange"/>
                    <span class="devres__row-label" t-esc="t('resources.screen.auto')"/>
                </label>
                <button t-if="!state.settings.canWrite" type="button" class="devres__hw-action devres__screen-allow"
                        t-on-click="openWriteSettings" t-esc="t('resources.screen.allow')"/>
                <p t-if="failureMessage" class="devres__note" role="status" t-esc="failureMessage"/>
                <t t-foreach="rows" t-as="row" t-key="row.key">
                    <ResourceRowComponent row="row" onGrant.bind="noGrant"/>
                </t>
            </t>
        </div>
    `;

    static components = { ResourceRowComponent };
    static props = ["active"];

    private unmounted = false;
    private settingsHandle: PluginListenerHandle | null = null;
    private lightHandle: PluginListenerHandle | null = null;
    /** Bumped by each read and event: an older read never replaces a newer reading. */
    private readSeq = 0;
    private pending: BrightnessWrite | null = null;
    private writing = false;
    private loggedFailures = new Set<string>();
    private feed = new LiveFeed({
        start: () => this.startWatch(),
        stop: () => this.stopWatch(),
    });

    setup() {
        this.state = useState({
            /** undefined while the first read runs, null when it failed. */
            settings: undefined as ScreenSettings | null | undefined,
            /** Latest ambient light; null until the first event. */
            lux: null as number | null,
            /** The slider's own value while the user moves it; null follows the system. */
            slider: null as number | null,
            failure: null as BrightnessFailure | "no_settings" | null,
        });

        onMounted(() => {
            // startWatch reads first: an active mount reads once
            if ((this.props as { active: boolean }).active) void this.feed.set(true);
            else void this.read();
        });
        onWillUpdateProps((next: { active: boolean }) => {
            void this.feed.set(!!next.active && !this.unmounted);
        });
        onWillUnmount(() => {
            this.unmounted = true;
            void this.feed.set(false);
        });
    }

    // ── Reads and watch ──────────────────────────────────────────────────────

    /** Reads the settings; a failed read keeps a reading already shown. */
    private async read(): Promise<void> {
        const seq = ++this.readSeq;
        let s: ScreenSettings | null;
        try {
            s = await HardwarePlugin.getScreenSettings();
        } catch (e) {
            this.logOnce("read", e);
            s = null;
        }
        if (this.unmounted || seq !== this.readSeq) return;
        if (s) this.show(s);
        else if (this.state.settings === undefined) this.state.settings = null;
    }

    /** Shows a reading; the slider follows it again once no write is left. */
    private show(s: ScreenSettings): void {
        this.state.settings = s;
        if (!this.writing && !this.pending) this.state.slider = null;
    }

    /** Reads again (the settings may have changed while away), listens, then starts the watch. */
    private async startWatch(): Promise<boolean> {
        await this.read();
        if (this.unmounted || !this.state.settings) return false;
        const handles: PluginListenerHandle[] = [];
        try {
            handles.push(await HardwarePlugin.addListener("screenSettings", (ev) => {
                this.readSeq++;
                if (!this.unmounted) this.show(ev);
            }));
            handles.push(await HardwarePlugin.addListener("ambientLight", (ev) => {
                if (!this.unmounted) this.state.lux = ev.lux;
            }));
            await HardwarePlugin.startScreenWatch({ owner: HARDWARE_SECTION_OWNER });
        } catch (e) {
            this.logOnce("watch", e);
            await Promise.allSettled(handles.map((h) => h.remove()));
            return false;
        }
        [this.settingsHandle, this.lightHandle] = handles;
        return true;
    }

    /** The light value goes with the watch: the next start waits for a new one. */
    private async stopWatch(): Promise<void> {
        const handles = [this.settingsHandle, this.lightHandle];
        this.settingsHandle = null;
        this.lightHandle = null;
        if (!this.unmounted) this.state.lux = null;
        await Promise.allSettled([
            ...handles.map((h) => h?.remove()),
            HardwarePlugin.stopScreenWatch({ owner: HARDWARE_SECTION_OWNER }),
        ]);
    }

    private logOnce(kind: string, e: unknown): void {
        if (this.loggedFailures.has(kind)) return;
        this.loggedFailures.add(kind);
        console.warn(`[resources] screen ${kind} unavailable:`, e);
    }

    // ── Writes ───────────────────────────────────────────────────────────────

    /** The slider's new level, with the automatic mode turned off when it was on. */
    onBrightnessInput(ev: Event): void {
        const value = parseInt((ev.target as HTMLInputElement).value, 10);
        if (Number.isNaN(value)) return;
        this.state.slider = value;
        const s: ScreenSettings = this.state.settings;
        if (s.autoBrightness) {
            s.autoBrightness = false;
            this.queue({ value, auto: false });
        } else {
            this.queue({ value });
        }
    }

    onAutoChange(ev: Event): void {
        const auto = (ev.target as HTMLInputElement).checked;
        this.state.settings.autoBrightness = auto;
        this.queue({ auto });
    }

    /** Merges `w` into the waiting write and starts the writer when idle. */
    private queue(w: BrightnessWrite): void {
        this.pending = { ...this.pending, ...w };
        if (!this.writing) void this.flush();
    }

    /** Sends the waiting write until none is left; a refusal drops the rest and reads the system again. */
    private async flush(): Promise<void> {
        this.writing = true;
        while (this.pending && !this.unmounted) {
            const w = this.pending;
            this.pending = null;
            try {
                await HardwarePlugin.setScreenBrightness(w);
                if (!this.unmounted) this.state.failure = null;
            } catch (e) {
                this.pending = null;
                if (this.unmounted) break;
                this.state.failure = brightnessFailure(e);
                this.state.slider = null;
                this.writing = false;
                await this.read();
                return;
            }
        }
        this.writing = false;
    }

    async openWriteSettings(): Promise<void> {
        try {
            await HardwarePlugin.openWriteSettings();
            if (!this.unmounted) this.state.failure = null;
        } catch (e) {
            this.logOnce("write settings", e);
            if (!this.unmounted) this.state.failure = "no_settings";
        }
    }

    /** The rows have no permission button: nothing to grant. */
    noGrant(): void {}

    // ── View ─────────────────────────────────────────────────────────────────

    get na(): string {
        return this.t("resources.unavailable");
    }

    /** The slider's top: 255, or the phone's own value when its scale is wider. */
    get sliderMax(): number {
        const s: ScreenSettings = this.state.settings;
        return Math.max(s.brightnessMax, s.brightness ?? 0);
    }

    get sliderValue(): number {
        return this.state.slider ?? this.state.settings.brightness;
    }

    get brightnessText(): string {
        return `${brightnessPct(this.sliderValue, this.sliderMax)} %`;
    }

    /** Why the slider is disabled, what it does to the automatic mode, or the scale it writes. */
    get brightnessNote(): string {
        const s: ScreenSettings = this.state.settings;
        if (!s.canWrite) return this.t("resources.screen.write_reason");
        if (s.autoBrightness) return this.t("resources.screen.auto_note");
        return this.t("resources.screen.scale", { value: this.sliderValue, max: this.sliderMax });
    }

    get brightnessUnreadRow(): ResourceRow {
        return { key: "brightness", label: this.t("resources.screen.brightness"), value: this.na };
    }

    get failureMessage(): string | null {
        const f = this.state.failure;
        if (f === "no_permission") return this.t("resources.screen.write_denied");
        if (f === "failed") return this.t("resources.screen.write_failed");
        if (f === "no_settings") return this.t("resources.screen.allow_failed");
        return null;
    }

    private onOff(v: boolean | null): string {
        return v === null ? this.na : this.t(v ? "resources.screen.on" : "resources.screen.off");
    }

    private get lightValue(): string {
        const s: ScreenSettings = this.state.settings;
        if (!s.lightSensor) return this.t("resources.screen.light_none");
        const lux: number | null = this.state.lux;
        if (lux === null) return this.t("resources.screen.light_waiting");
        return this.t("resources.screen.light_value", { n: fmtLux(lux) });
    }

    private get timeoutValue(): string {
        const ms: number | null = this.state.settings.screenOffTimeoutMs;
        if (ms === null) return this.na;
        const { unit, n } = timeoutParts(ms);
        return this.t(`resources.screen.timeout.${unit}`, { n });
    }

    private get darkRow(): ResourceRow {
        const s: ScreenSettings = this.state.settings;
        const mode = s.darkThemeMode;
        return {
            key: "dark",
            label: this.t("resources.screen.dark"),
            hint: mode === "auto" || mode === "custom" ? this.t(`resources.screen.dark.${mode}`) : undefined,
            value: s.darkTheme === null ? this.na : this.t(s.darkTheme ? "resources.screen.dark.on" : "resources.screen.dark.off"),
        };
    }

    get rows(): ResourceRow[] {
        const s: ScreenSettings = this.state.settings;
        return [
            {
                key: "light",
                label: this.t("resources.screen.light"),
                hint: s.lightSensor ? this.t("resources.screen.light_hint") : undefined,
                value: this.lightValue,
            },
            { key: "timeout", label: this.t("resources.screen.timeout"), value: this.timeoutValue },
            { key: "rotate", label: this.t("resources.screen.rotate"), value: this.onOff(s.autoRotate) },
            this.darkRow,
            {
                key: "font",
                label: this.t("resources.screen.font"),
                value: s.fontScale === null ? this.na : `${fontScalePct(s.fontScale)} %`,
            },
            {
                key: "refresh",
                label: this.t("resources.hw.display.refresh"),
                value: s.refreshRateHz === null ? this.na : `${Math.round(s.refreshRateHz)} Hz`,
            },
        ];
    }
}
