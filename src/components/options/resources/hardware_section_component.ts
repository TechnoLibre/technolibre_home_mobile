import { onMounted, onWillUnmount, onWillUpdateProps, useState, xml } from "@odoo/owl";
import type { PluginListenerHandle } from "@capacitor/core";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import {
    AMPLITUDE_MAX,
    HARDWARE_SECTION_OWNER,
    HardwarePlugin,
    PRESENCE_KEYS,
    VIBRATE_TEST_MS,
    previewFailure,
} from "../../../plugins/hardwarePlugin";
import type {
    AudioDevicesResult,
    CameraInfo,
    PresencesResult,
    PreviewFailure,
    TorchEvent,
    TorchInfo,
    VibratorInfo,
} from "../../../plugins/hardwarePlugin";
import { LiveFeed } from "./live_feed";
import { ResourceRowComponent } from "./resource_row_component";
import type { ResourceRow } from "./resource_row_component";
import {
    TORCH_ROUTE,
    VIBRATE_MODES,
    audioDirection,
    fmtApertures,
    fmtFocals,
    fmtFov,
    fmtMegapixels,
    fmtSampleRates,
    hasDepthSensor,
    isPressKey,
    vibrateMode,
} from "./hardware_view";
import type { VibrateMode } from "./hardware_view";

const SEP = " · ";

/**
 * Body of Options › Ressources › Matériel: Lampe, Caméras, Vibreur, Audio,
 * Présences matérielles and Autres capteurs du fabricant, in that order.
 *
 * The page mounts it only while the section is open. At mount it reads the
 * torch, the cameras, the vibrator, the audio devices and the presences
 * once; a read that fails shows « Non disponible » in its own block only.
 * Two LiveFeeds follow `active` (true while the page runs: visible, app not
 * paused): the torch state, which comes only from `torch` events, and the
 * audio list, read again at each start then kept by `audioDevices` events.
 * Both watches pass HARDWARE_SECTION_OWNER and stop when `active` turns
 * false and at unmount. Nothing is polled.
 *
 * Aperçu calls openCameraPreview once per click, which asks CAMERA only
 * then; a refusal or a camera CameraX cannot open leaves a message on that
 * camera's card and nothing is retried until the next click.
 *
 * The vibrator's Tester follows the mode select, « Maintenir » for each
 * visit at first, and is described by the mode's note (aria-describedby).
 * Impulsion and Motif act on click, so a tap or the keyboard's own click
 * plays one pulse or three. In Maintenir a primary pointerdown, or Space /
 * Enter held down, sends startVibration once, and the first of pointerup,
 * pointercancel, pointerleave, lostpointercapture, key release, blur, a
 * mode change, the page turning inactive, the document hidden or the
 * unmount sends stopVibration once. The click that ends such a press does
 * nothing more; a click with no press before it, the activation a screen
 * reader or switch access sends, plays one pulse instead. The button
 * cancels its context menu and, in CSS, text selection and the long-press
 * callout; touch panning only in Maintenir, so a held finger reaches only
 * these handlers while a swipe started on it in the other modes still
 * scrolls the page.
 */
export class HardwareSectionComponent extends EnhancedComponent {
    static template = xml`
        <div class="devres__hw">

            <!-- Lampe -->
            <div class="devres__card">
                <div class="devres__card-header">
                    <span class="devres__card-title" t-esc="t('resources.hw.torch')"/>
                </div>
                <div t-if="state.torch === undefined" class="devres__reading">…</div>
                <p t-elif="state.torch === null" class="devres__reading" t-esc="na"/>
                <t t-else="">
                    <ResourceRowComponent row="torchRow" onGrant.bind="noGrant"/>
                    <button t-if="state.torch.present" type="button" class="devres__hw-action"
                            t-on-click="openTorch" t-esc="t('resources.hw.torch.open')"/>
                </t>
            </div>

            <!-- Caméras -->
            <div class="devres__card">
                <div class="devres__card-header">
                    <span class="devres__card-title" t-esc="t('resources.hw.cameras')"/>
                </div>
                <div t-if="state.cameras === undefined" class="devres__reading">…</div>
                <p t-elif="state.cameras === null" class="devres__reading" t-esc="na"/>
                <t t-else="">
                    <p t-if="state.cameras.length === 0" class="devres__reading" t-esc="t('resources.hw.cameras_none')"/>
                    <t t-foreach="state.cameras" t-as="cam" t-key="cam.id">
                        <div class="devres__camera">
                            <span class="devres__camera-title devres__row-value" t-esc="cameraTitle(cam)"/>
                            <t t-foreach="cameraRows(cam)" t-as="row" t-key="row.key">
                                <ResourceRowComponent row="row" onGrant.bind="noGrant"/>
                            </t>
                            <button t-if="cam.previewable" type="button" class="devres__hw-action"
                                    t-att-disabled="state.previewing !== null"
                                    t-on-click="() => this.openPreview(cam)"
                                    t-esc="t('resources.hw.preview')"/>
                            <p t-if="previewMessage(cam.id)" class="devres__note devres__camera-note"
                               t-esc="previewMessage(cam.id)"/>
                        </div>
                    </t>
                    <p t-if="!hasDepth" class="devres__note" t-esc="t('resources.hw.no_depth')"/>
                </t>
            </div>

            <!-- Vibreur -->
            <div class="devres__card">
                <div class="devres__card-header">
                    <span class="devres__card-title" t-esc="t('resources.hw.vibrator')"/>
                </div>
                <div t-if="state.vibrator === undefined" class="devres__reading">…</div>
                <p t-elif="state.vibrator === null" class="devres__reading" t-esc="na"/>
                <t t-else="">
                    <t t-foreach="vibratorRows" t-as="row" t-key="row.key">
                        <ResourceRowComponent row="row" onGrant.bind="noGrant"/>
                    </t>
                    <label t-if="state.vibrator.present and state.vibrator.amplitudeControl" class="devres__hw-amplitude">
                        <span class="devres__row-label" t-esc="t('resources.hw.vibrator.amplitude')"/>
                        <input type="range" min="1" t-att-max="amplitudeMax"
                               t-att-value="state.amplitude" t-on-input="onAmplitude"/>
                        <span class="devres__hw-amplitude-value devres__row-value" t-esc="state.amplitude"/>
                    </label>
                    <t t-if="state.vibrator.present">
                        <div class="devres__hw-vibrate">
                            <label class="devres__hw-vibrate-mode">
                                <span class="devres__row-label" t-esc="t('resources.hw.vibrator.mode')"/>
                                <span class="devres__row-value">
                                    <select t-on-change="onVibrateMode">
                                        <t t-foreach="vibrateModes" t-as="mode" t-key="mode">
                                            <option t-att-value="mode" t-att-selected="mode === state.vibrateMode"
                                                    t-esc="t('resources.hw.vibrator.mode.' + mode)"/>
                                        </t>
                                    </select>
                                </span>
                            </label>
                            <button type="button" class="devres__hw-action devres__hw-press"
                                    t-att-class="{'devres__hw-press--hold': state.vibrateMode === 'hold'}"
                                    aria-describedby="devres-hw-vibrate-hint"
                                    t-on-click="onTestClick"
                                    t-on-pointerdown="onTestPointerDown"
                                    t-on-pointerup="stopHold"
                                    t-on-pointercancel="onTestPointerCancel"
                                    t-on-pointerleave="stopHold"
                                    t-on-lostpointercapture="stopHold"
                                    t-on-keydown="onTestKeyDown"
                                    t-on-keyup="onTestKeyUp"
                                    t-on-blur="stopHold"
                                    t-on-contextmenu="onTestContextMenu"
                                    t-esc="t('resources.hw.vibrator.test')"/>
                        </div>
                        <p class="devres__note" id="devres-hw-vibrate-hint"
                           t-esc="t('resources.hw.vibrator.mode.' + state.vibrateMode + '.hint')"/>
                    </t>
                </t>
            </div>

            <!-- Audio -->
            <div class="devres__card">
                <div class="devres__card-header">
                    <span class="devres__card-title" t-esc="t('resources.hw.audio')"/>
                </div>
                <div t-if="state.audio === undefined" class="devres__reading">…</div>
                <p t-elif="state.audio === null" class="devres__reading" t-esc="na"/>
                <t t-else="">
                    <t t-foreach="audioRows" t-as="row" t-key="row.key">
                        <ResourceRowComponent row="row" onGrant.bind="noGrant"/>
                    </t>
                </t>
            </div>

            <!-- Présences matérielles -->
            <div class="devres__card">
                <div class="devres__card-header">
                    <span class="devres__card-title" t-esc="t('resources.hw.presences')"/>
                </div>
                <div t-if="state.presences === undefined" class="devres__reading">…</div>
                <p t-elif="state.presences === null" class="devres__reading" t-esc="na"/>
                <t t-else="">
                    <t t-foreach="presenceRows" t-as="row" t-key="row.key">
                        <ResourceRowComponent row="row" onGrant.bind="noGrant"/>
                    </t>
                </t>
            </div>

            <!-- Autres capteurs du fabricant -->
            <div class="devres__card">
                <div class="devres__card-header">
                    <span class="devres__card-title" t-esc="t('resources.hw.vendor_sensors')"/>
                </div>
                <div t-if="state.presences === undefined" class="devres__reading">…</div>
                <p t-elif="state.presences === null" class="devres__reading" t-esc="na"/>
                <p t-elif="state.presences.vendorSensors.length === 0" class="devres__reading"
                   t-esc="t('resources.hw.vendor_none')"/>
                <t t-else="">
                    <t t-foreach="vendorRows" t-as="row" t-key="row.key">
                        <ResourceRowComponent row="row" onGrant.bind="noGrant"/>
                    </t>
                </t>
            </div>
        </div>
    `;

    static components = { ResourceRowComponent };
    static props = ["active"];

    private unmounted = false;
    /** getTorch's answer, awaited by the torch watch: no torch, no watch. */
    private torchRead: Promise<TorchInfo | null> = Promise.resolve(null);
    private torchHandle: PluginListenerHandle | null = null;
    private audioHandle: PluginListenerHandle | null = null;
    /** Bumped by each audio read and event: an older read never replaces a newer list. */
    private audioSeq = 0;
    /** Kinds of read already logged as failing: one log each. */
    private loggedFailures = new Set<string>();
    /** True from a hold's startVibration until its stopVibration: each is sent once per press. */
    private holding = false;
    /** Bumped at each hold start: a late start failure resets `holding` only for its own press. */
    private holdSeq = 0;
    /** True from a Maintenir pointerdown until the click or pointercancel that ends it. */
    private pointerPressed = false;
    private onVisibility = (): void => {
        if (document.visibilityState === "hidden") this.stopHold();
    };
    private torchFeed = new LiveFeed({
        start: () => this.startTorch(),
        stop: () => this.stopTorch(),
    });
    private audioFeed = new LiveFeed({
        start: () => this.startAudio(),
        stop: () => this.stopAudio(),
    });

    setup() {
        // Each read: undefined while pending, null when it failed
        this.state = useState({
            torch: undefined as TorchInfo | null | undefined,
            /** The last torch event of the running watch; null while none came. */
            torchEvent: null as TorchEvent | null,
            cameras: undefined as CameraInfo[] | null | undefined,
            vibrator: undefined as VibratorInfo | null | undefined,
            audio: undefined as AudioDevicesResult | null | undefined,
            presences: undefined as PresencesResult | null | undefined,
            amplitude: AMPLITUDE_MAX,
            vibrateMode: VIBRATE_MODES[0] as VibrateMode,
            /** Id of the camera whose preview is open; Aperçu waits meanwhile. */
            previewing: null as string | null,
            previewFailures: {} as Record<string, PreviewFailure>,
        });

        onMounted(() => {
            document.addEventListener("visibilitychange", this.onVisibility);
            this.load();
            this.setActive((this.props as { active: boolean }).active);
        });
        onWillUpdateProps((next: { active: boolean }) => this.setActive(next.active));
        onWillUnmount(() => {
            document.removeEventListener("visibilitychange", this.onVisibility);
            this.stopHold();
            this.unmounted = true;
            void this.torchFeed.set(false);
            void this.audioFeed.set(false);
        });
    }

    private setActive(active: boolean): void {
        if (!active) this.stopHold();
        void this.torchFeed.set(!!active && !this.unmounted);
        void this.audioFeed.set(!!active && !this.unmounted);
    }

    // ── Reads ─────────────────────────────────────────────────────────────────

    private load(): void {
        this.torchRead = this.snapshot("torch", () => HardwarePlugin.getTorch());
        void this.torchRead.then((torch) => {
            if (!this.unmounted) this.state.torch = torch;
        });
        void this.snapshot("cameras", () => HardwarePlugin.listCameras()).then((r) => {
            if (!this.unmounted) this.state.cameras = r ? r.cameras : null;
        });
        void this.snapshot("vibrator", () => HardwarePlugin.getVibrator()).then((v) => {
            if (!this.unmounted) this.state.vibrator = v;
        });
        void this.snapshot("presences", () => HardwarePlugin.getPresences()).then((p) => {
            if (!this.unmounted) this.state.presences = p;
        });
        void this.readAudio();
    }

    /** Reads the audio list; a failed read keeps a list already shown. */
    private async readAudio(): Promise<void> {
        const seq = ++this.audioSeq;
        const list = await this.snapshot("audio", () => HardwarePlugin.listAudioDevices());
        if (this.unmounted || seq !== this.audioSeq) return;
        if (list) this.state.audio = list;
        else if (this.state.audio === undefined) this.state.audio = null;
    }

    /** `read()`'s value, or null when it fails; each kind's failure is logged once. */
    private async snapshot<T>(kind: string, read: () => Promise<T>): Promise<T | null> {
        try {
            return await read();
        } catch (e) {
            this.logOnce(kind, e);
            return null;
        }
    }

    private logOnce(kind: string, e: unknown): void {
        if (this.loggedFailures.has(kind)) return;
        this.loggedFailures.add(kind);
        console.warn(`[resources] hardware ${kind} unavailable:`, e);
    }

    // ── Watches ───────────────────────────────────────────────────────────────

    /** Listens, then starts the torch watch; a phone without a torch starts nothing. */
    private async startTorch(): Promise<boolean> {
        const torch = await this.torchRead;
        if (this.unmounted || !torch?.present) return false;
        let handle: PluginListenerHandle;
        try {
            handle = await HardwarePlugin.addListener("torch", (ev) => {
                if (!this.unmounted) this.state.torchEvent = ev;
            });
        } catch (e) {
            this.logOnce("torch", e);
            return false;
        }
        try {
            await HardwarePlugin.startTorchWatch({ owner: HARDWARE_SECTION_OWNER });
        } catch (e) {
            this.logOnce("torch", e);
            await handle.remove().catch(() => undefined);
            return false;
        }
        this.torchHandle = handle;
        return true;
    }

    /** The shown state goes with the watch: the next start re-sends the current one. */
    private async stopTorch(): Promise<void> {
        const handle = this.torchHandle;
        this.torchHandle = null;
        if (!this.unmounted) this.state.torchEvent = null;
        await Promise.allSettled([handle?.remove(), HardwarePlugin.stopTorchWatch({ owner: HARDWARE_SECTION_OWNER })]);
    }

    /** Reads the list again (it may have changed while stopped), then follows it. */
    private async startAudio(): Promise<boolean> {
        await this.readAudio();
        if (this.unmounted || !this.state.audio) return false;
        let handle: PluginListenerHandle;
        try {
            handle = await HardwarePlugin.addListener("audioDevices", (ev) => {
                this.audioSeq++;
                if (!this.unmounted && this.state.audio) this.state.audio.devices = ev.devices;
            });
        } catch (e) {
            this.logOnce("audio", e);
            return false;
        }
        try {
            await HardwarePlugin.startAudioWatch({ owner: HARDWARE_SECTION_OWNER });
        } catch (e) {
            this.logOnce("audio", e);
            await handle.remove().catch(() => undefined);
            return false;
        }
        this.audioHandle = handle;
        return true;
    }

    private async stopAudio(): Promise<void> {
        const handle = this.audioHandle;
        this.audioHandle = null;
        await Promise.allSettled([handle?.remove(), HardwarePlugin.stopAudioWatch({ owner: HARDWARE_SECTION_OWNER })]);
    }

    // ── Actions ───────────────────────────────────────────────────────────────

    openTorch(): void {
        this.navigate(TORCH_ROUTE);
    }

    /**
     * Opens the camera's preview once; a refusal or a failure stays as a
     * message on its card until the next click on that camera.
     */
    async openPreview(cam: CameraInfo): Promise<void> {
        if (this.state.previewing !== null) return;
        delete this.state.previewFailures[cam.id];
        this.state.previewing = cam.id;
        try {
            await HardwarePlugin.openCameraPreview({
                cameraId: cam.id,
                labels: { title: this.cameraTitle(cam), back: this.t("resources.hw.preview.back") },
            });
        } catch (e) {
            if (!this.unmounted) this.state.previewFailures[cam.id] = previewFailure(e);
        } finally {
            if (!this.unmounted) this.state.previewing = null;
        }
    }

    previewMessage(id: string): string | null {
        const failure: PreviewFailure | undefined = this.state.previewFailures[id];
        if (failure === "denied") return this.t("resources.hw.preview.denied");
        if (failure === "blocked") return this.t("resources.permission_refused");
        if (failure === "unavailable") return this.t("resources.hw.preview.unavailable");
        return null;
    }

    onAmplitude(ev: Event): void {
        const n = parseInt((ev.target as HTMLInputElement).value, 10);
        if (n >= 1 && n <= AMPLITUDE_MAX) this.state.amplitude = n;
    }

    get vibrateModes(): readonly VibrateMode[] {
        return VIBRATE_MODES;
    }

    /** A mode change ends a hold in progress. */
    onVibrateMode(ev: Event): void {
        this.stopHold();
        this.state.vibrateMode = vibrateMode((ev.target as HTMLSelectElement).value);
    }

    /** `{amplitude}` at the slider's value, or `{}` (the vibrator's default) without amplitude control. */
    private vibrateStrength(): { amplitude?: number } {
        const v: VibratorInfo = this.state.vibrator;
        return v.amplitudeControl ? { amplitude: this.state.amplitude } : {};
    }

    /**
     * Impulsion: VIBRATE_TEST_MS; Motif: three pulses; Maintenir: nothing
     * after a pointer press, which drove the vibration, one pulse otherwise.
     */
    async onTestClick(ev: MouseEvent): Promise<void> {
        const v: VibratorInfo | null | undefined = this.state.vibrator;
        const mode: VibrateMode = this.state.vibrateMode;
        const afterPress = this.clickEndsPointerPress(ev);
        this.pointerPressed = false;
        if (!v?.present || (mode === "hold" && afterPress)) return;
        try {
            if (mode !== "pattern") await HardwarePlugin.vibrate({ ms: VIBRATE_TEST_MS, ...this.vibrateStrength() });
            else await HardwarePlugin.vibratePattern(this.vibrateStrength());
        } catch (e) {
            this.logOnce("vibrate", e);
        }
    }

    /**
     * True when this click closes a pointer press. Chromium gives a click
     * the pointerType of the pointer that made it, "" for a keyboard or an
     * assistive activation; a WebView whose click carries no pointerType
     * falls back to a Maintenir pointerdown since the last click. Keyboard
     * clicks never reach Maintenir: its key handlers cancel them.
     */
    private clickEndsPointerPress(ev: MouseEvent): boolean {
        const type = (ev as Partial<PointerEvent>).pointerType;
        return typeof type === "string" ? type !== "" : this.pointerPressed;
    }

    /** Maintenir: the primary button of a mouse, or any touch or pen contact, starts the hold. */
    onTestPointerDown(ev: PointerEvent): void {
        if (this.state.vibrateMode !== "hold") return;
        if (ev.pointerType === "mouse" && ev.button !== 0) return;
        this.pointerPressed = true;
        this.startHold();
    }

    /** A cancelled pointer gets no click: its press is forgotten with the hold. */
    onTestPointerCancel(): void {
        this.pointerPressed = false;
        this.stopHold();
    }

    /** Maintenir: Space or Enter held down starts the hold; the default (scroll, click) is cancelled. */
    onTestKeyDown(ev: KeyboardEvent): void {
        if (this.state.vibrateMode !== "hold" || !isPressKey(ev.key)) return;
        ev.preventDefault();
        if (!ev.repeat) this.startHold();
    }

    onTestKeyUp(ev: KeyboardEvent): void {
        if (!isPressKey(ev.key)) return;
        if (this.state.vibrateMode === "hold") ev.preventDefault();
        this.stopHold();
    }

    /** A long press opens no context menu on the button. */
    onTestContextMenu(ev: Event): void {
        ev.preventDefault();
    }

    /** Sends startVibration once per press; nothing while a hold runs. */
    private startHold(): void {
        const v: VibratorInfo | null | undefined = this.state.vibrator;
        if (this.holding || this.unmounted || !v?.present) return;
        this.holding = true;
        const seq = ++this.holdSeq;
        HardwarePlugin.startVibration(this.vibrateStrength()).catch((e: unknown) => {
            if (seq === this.holdSeq) this.holding = false;
            this.logOnce("vibrate", e);
        });
    }

    /**
     * Sends stopVibration once after a start, nothing otherwise. It goes out
     * right after the start's call, in order, so a release that comes before
     * startVibration settles still ends the hold.
     */
    stopHold(): void {
        if (!this.holding) return;
        this.holding = false;
        HardwarePlugin.stopVibration().catch((e: unknown) => this.logOnce("vibrate", e));
    }

    /** The rows have no permission button: nothing to grant. */
    noGrant(): void {}

    // ── Rows ──────────────────────────────────────────────────────────────────

    get na(): string {
        return this.t("resources.unavailable");
    }

    get amplitudeMax(): number {
        return AMPLITUDE_MAX;
    }

    get hasDepth(): boolean {
        return hasDepthSensor(this.state.cameras ?? []);
    }

    private yesNo(v: boolean): string {
        return v ? this.t("resources.hw.yes") : this.t("resources.hw.no");
    }

    get torchRow(): ResourceRow {
        const torch: TorchInfo = this.state.torch;
        const ev: TorchEvent | null = this.state.torchEvent;
        let value: string;
        if (!torch.present) value = this.t("resources.hw.torch.none");
        else if (!ev) value = "…";
        else {
            value = this.t(`resources.hw.torch.${ev.state}`);
            if (ev.state === "on" && ev.level !== null && torch.maxLevel !== null) {
                value += SEP + this.t("resources.hw.torch.level", { level: ev.level, max: torch.maxLevel });
            }
        }
        return { key: "torch", label: this.t("resources.hw.torch.state"), value };
    }

    cameraTitle(cam: CameraInfo): string {
        return this.t("resources.hw.camera.title", {
            id: cam.id,
            facing: this.t(`resources.hw.facing.${cam.facing}`),
        });
    }

    cameraRows(cam: CameraInfo): ResourceRow[] {
        const rows: ResourceRow[] = [
            { key: "mp", label: this.t("resources.hw.camera.megapixels"), value: fmtMegapixels(cam.megapixels) ?? this.na },
            { key: "focals", label: this.t("resources.hw.camera.focals"), value: fmtFocals(cam.focalLengthsMm) ?? this.na },
            { key: "apertures", label: this.t("resources.hw.camera.apertures"), value: fmtApertures(cam.apertures) ?? this.na },
            { key: "fov", label: this.t("resources.hw.camera.fov"), value: fmtFov(cam.horizontalFovDeg) ?? this.na },
            { key: "flash", label: this.t("resources.hw.camera.flash"), value: this.yesNo(cam.flash) },
            { key: "ois", label: this.t("resources.hw.camera.ois"), value: this.yesNo(cam.ois) },
            { key: "level", label: this.t("resources.hw.camera.level"), value: this.t(`resources.hw.level.${cam.level}`) },
            {
                key: "caps",
                label: this.t("resources.hw.camera.capabilities"),
                value: cam.capabilities.length === 0
                    ? this.t("resources.hw.capabilities_none")
                    : cam.capabilities.map((c) => this.t(`resources.hw.capability.${c}`)).join(SEP),
            },
        ];
        if (cam.physicalIds.length > 0) {
            rows.push({ key: "physical", label: this.t("resources.hw.camera.physical"), value: cam.physicalIds.join(", ") });
        }
        if (cam.capabilities.includes("depth")) {
            rows.push({ key: "depth", label: this.t("resources.hw.depth_sensor"), value: this.t("resources.hw.yes") });
        }
        return rows;
    }

    get vibratorRows(): ResourceRow[] {
        const v: VibratorInfo = this.state.vibrator;
        const rows: ResourceRow[] = [
            { key: "present", label: this.t("resources.hw.vibrator.state"), value: this.presence(v.present) },
        ];
        if (!v.present) return rows;
        rows.push(
            { key: "amplitude", label: this.t("resources.hw.vibrator.amplitude_control"), value: this.yesNo(v.amplitudeControl) },
            { key: "count", label: this.t("resources.hw.vibrator.count"), value: v.count === null ? this.na : String(v.count) },
            {
                key: "effects",
                label: this.t("resources.hw.vibrator.effects"),
                value: v.effects === null
                    ? this.na
                    : v.effects.length === 0
                        ? this.t("resources.hw.vibrator.effects_none")
                        : v.effects.map((e) => this.t(`resources.hw.effect.${e}`)).join(SEP),
            },
        );
        return rows;
    }

    get audioRows(): ResourceRow[] {
        const audio: AudioDevicesResult = this.state.audio;
        const rows: ResourceRow[] = audio.devices.map((d) => {
            const parts = [this.t(`resources.hw.audio.dir.${audioDirection(d)}`)];
            if (d.channelCounts.length > 0) {
                parts.push(this.t("resources.hw.audio.channels", { n: d.channelCounts.join("/") }));
            }
            const rates = fmtSampleRates(d.sampleRates);
            if (rates) parts.push(rates);
            return {
                key: `dev-${d.id}`,
                label: this.t(`resources.hw.audio.kind.${d.kind}`),
                hint: d.productName || undefined,
                value: parts.join(SEP),
            };
        });
        if (rows.length === 0) rows.push({ key: "none", label: this.t("resources.hw.audio.none"), value: "" });
        rows.push(
            { key: "low-latency", label: this.t("resources.hw.audio.low_latency"), value: this.yesNo(audio.lowLatency) },
            { key: "pro", label: this.t("resources.hw.audio.pro"), value: this.yesNo(audio.pro) },
        );
        return rows;
    }

    private presence(present: boolean): string {
        return present ? this.t("resources.hw.present") : this.t("resources.hw.absent");
    }

    get presenceRows(): ResourceRow[] {
        const p: PresencesResult = this.state.presences;
        return PRESENCE_KEYS.map((key) => ({
            key,
            label: this.t(`resources.hw.presence.${key}`),
            hint: key === "nfc" ? this.t("resources.hw.presence.nfc_hint") : undefined,
            value: this.presence(p.presences[key]),
        }));
    }

    get vendorRows(): ResourceRow[] {
        const p: PresencesResult = this.state.presences;
        return p.vendorSensors.map((s, i) => ({
            key: `vendor-${i}`,
            label: s.name,
            hint: s.vendor,
            value: s.typeName,
        }));
    }
}
