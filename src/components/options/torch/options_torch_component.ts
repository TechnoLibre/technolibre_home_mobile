import { onMounted, onWillDestroy, useState, xml } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import type { PluginListenerHandle } from "@capacitor/core";
import { App } from "@capacitor/app";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import { HardwarePlugin, TORCH_PAGE_OWNER } from "../../../plugins/hardwarePlugin";
import type { TorchInfo, TorchState } from "../../../plugins/hardwarePlugin";
import { LiveFeed } from "../resources/live_feed";

const BREADCRUMBS = [{ label: "Options", url: "/options" }];

/**
 * Options › Outils › Lampe: switches the phone's flash on and off and, on
 * Android 13+ with more than one level, sets its strength.
 *
 * getTorch is read once at mount. The shown state and level come only from
 * `torch` events: a LiveFeed watches them with TORCH_PAGE_OWNER while the
 * page is visible and the app not paused, and the native watch re-sends the
 * current state and level at each start, so a page reopened (or resumed)
 * while the torch burns shows its real level. A click asks setTorch and
 * changes nothing on screen; the event that follows does. A rejection
 * leaves a message (camera busy, or any other failure) until the next
 * click or strength change.
 *
 * Leaving the page, its pause and its destruction stop the watch only: the
 * torch stays as it is, which the page says, with the note that Android
 * turns it off on a force close. On the web it shows a notice and calls
 * nothing.
 */
export class OptionsTorchComponent extends EnhancedComponent {
    static template = xml`
        <div id="options-torch-component" class="torch">
            <HeadingComponent title="t('heading.torch')" breadcrumbs="breadcrumbs"/>
            <div class="torch__body">
                <p t-if="!isNative" class="torch__note" t-esc="t('torch.native_only')"/>
                <t t-else="">
                    <div class="torch__card">
                        <p class="torch__state" t-esc="stateLabel"/>
                        <button type="button" class="torch__switch"
                                t-att-class="{ 'torch__switch--on': isOn }"
                                t-att-aria-pressed="isOn ? 'true' : 'false'"
                                t-att-disabled="!canSwitch"
                                t-on-click="toggle"
                                t-esc="isOn ? t('torch.turn_off') : t('torch.turn_on')"/>
                        <p t-if="state.error" class="torch__error" role="alert" t-esc="state.error"/>
                        <t t-if="state.info and state.info.present">
                            <label t-if="state.info.maxLevel !== null" class="torch__strength-row">
                                <span class="torch__strength-label"
                                      t-esc="t('torch.strength', { level: shownLevel, max: state.info.maxLevel })"/>
                                <input type="range" class="torch__strength" min="1"
                                       t-att-max="state.info.maxLevel"
                                       t-att-value="shownLevel"
                                       t-on-change="onStrength"/>
                            </label>
                            <p t-else="" class="torch__note" t-esc="t('torch.strength_fixed')"/>
                        </t>
                    </div>
                    <t t-if="state.info and state.info.present">
                        <p class="torch__note" t-esc="t('torch.stays_on')"/>
                        <p class="torch__note" t-esc="t('torch.force_close')"/>
                    </t>
                </t>
            </div>
        </div>
    `;

    static components = { HeadingComponent };

    get breadcrumbs() { return BREADCRUMBS; }

    private destroyed = false;
    private appPaused = false;
    private appHandles: PluginListenerHandle[] = [];
    private torchHandle: PluginListenerHandle | null = null;
    /** getTorch's answer, awaited by the watch: no torch, no watch. */
    private infoRead: Promise<TorchInfo | null> = Promise.resolve(null);
    private feed = new LiveFeed({
        start: () => this.startWatch(),
        stop: () => this.stopWatch(),
    });
    private onVisibility = (): void => this.sync();

    setup() {
        this.state = useState({
            /** undefined while read, null when the read failed. */
            info: undefined as TorchInfo | null | undefined,
            /** The last event's state; null until the running watch sends one. */
            torch: null as TorchState | null,
            /** The last level an event reported or the slider chose; null until either. */
            level: null as number | null,
            error: "",
        });

        onMounted(() => {
            if (!this.isNative) return;
            document.addEventListener("visibilitychange", this.onVisibility);
            void this.listenAppPause();
            this.infoRead = this.readInfo();
            this.sync();
        });

        onWillDestroy(() => {
            this.destroyed = true;
            document.removeEventListener("visibilitychange", this.onVisibility);
            for (const handle of this.appHandles.splice(0)) void handle.remove();
            void this.feed.set(false);
        });
    }

    // ── Getters ───────────────────────────────────────────────────────────────

    get isNative(): boolean {
        return Capacitor.isNativePlatform();
    }

    get isOn(): boolean {
        return this.state.torch === "on";
    }

    get canSwitch(): boolean {
        return !!this.state.info?.present && this.state.torch !== "unavailable";
    }

    /** The slider's value: the known level, else Android's default one. */
    get shownLevel(): number | null {
        return this.state.level ?? this.state.info?.defaultLevel ?? null;
    }

    get stateLabel(): string {
        const info: TorchInfo | null | undefined = this.state.info;
        if (info === undefined) return "…";
        if (info === null) return this.t("resources.unavailable");
        if (!info.present) return this.t("torch.state.none");
        switch (this.state.torch as TorchState | null) {
            case "on": return this.t("torch.state.on");
            case "off": return this.t("torch.state.off");
            case "unavailable": return this.t("torch.state.unavailable");
            default: return "…";
        }
    }

    // ── Lifecycle ─────────────────────────────────────────────────────────────

    /** The watch runs only on a visible page of a running app. */
    private sync(): void {
        void this.feed.set(!this.destroyed && !this.appPaused && !document.hidden);
    }

    /**
     * The App `pause` also covers the screen turning off, where
     * `visibilitychange` may not fire; `resume` restarts only a visible page.
     */
    private async listenAppPause(): Promise<void> {
        const keep = (handle: PluginListenerHandle): void => {
            if (this.destroyed) void handle.remove();
            else this.appHandles.push(handle);
        };
        try {
            keep(await App.addListener("pause", () => {
                this.appPaused = true;
                this.sync();
            }));
            keep(await App.addListener("resume", () => {
                this.appPaused = false;
                this.sync();
            }));
        } catch (e) {
            console.warn("[torch] app pause unavailable:", e);
        }
    }

    private async readInfo(): Promise<TorchInfo | null> {
        let info: TorchInfo | null;
        try {
            info = await HardwarePlugin.getTorch();
        } catch (e) {
            console.warn("[torch] getTorch failed:", e);
            info = null;
        }
        if (!this.destroyed) this.state.info = info;
        return info;
    }

    /** Listens, then starts the watch, whose first event is the current state. */
    private async startWatch(): Promise<boolean> {
        const info = await this.infoRead;
        if (this.destroyed || !info?.present) return false;
        let handle: PluginListenerHandle;
        try {
            handle = await HardwarePlugin.addListener("torch", (ev) => {
                if (this.destroyed) return;
                this.state.torch = ev.state;
                if (ev.level !== null) this.state.level = ev.level;
            });
        } catch (e) {
            console.warn("[torch] listener failed:", e);
            return false;
        }
        try {
            await HardwarePlugin.startTorchWatch({ owner: TORCH_PAGE_OWNER });
        } catch (e) {
            console.warn("[torch] watch failed:", e);
            await handle.remove().catch(() => undefined);
            return false;
        }
        this.torchHandle = handle;
        return true;
    }

    /** The shown state goes with the watch: the next start re-sends it. Never switches the torch. */
    private async stopWatch(): Promise<void> {
        const handle = this.torchHandle;
        this.torchHandle = null;
        if (!this.destroyed) this.state.torch = null;
        await Promise.allSettled([handle?.remove(), HardwarePlugin.stopTorchWatch({ owner: TORCH_PAGE_OWNER })]);
    }

    // ── Actions ───────────────────────────────────────────────────────────────

    /** Asks the opposite of the shown state, at the slider's level when turning on. */
    async toggle(): Promise<void> {
        const info: TorchInfo | null | undefined = this.state.info;
        if (!info?.present || !this.canSwitch) return;
        const on = this.state.torch !== "on";
        const level = this.shownLevel;
        await this.request(on && info.maxLevel !== null && level !== null ? { on, level } : { on });
    }

    /** Keeps the chosen level; while on, applies it at once. */
    async onStrength(ev: Event): Promise<void> {
        const max = this.state.info?.maxLevel;
        const n = parseInt((ev.target as HTMLInputElement).value, 10);
        if (max == null || !(n >= 1 && n <= max)) return;
        this.state.level = n;
        if (this.state.torch === "on") await this.request({ on: true, level: n });
    }

    private async request(o: { on: boolean; level?: number }): Promise<void> {
        this.state.error = "";
        try {
            await HardwarePlugin.setTorch(o);
        } catch (e) {
            if (this.destroyed) return;
            const code = (e as { code?: unknown } | null)?.code;
            this.state.error = code === "torch_unavailable"
                ? this.t("torch.error.unavailable")
                : this.t("torch.error.failed");
        }
    }
}
