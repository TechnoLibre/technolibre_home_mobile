import { onMounted, onWillUnmount, onWillUpdateProps, useRef, useState, xml } from "@odoo/owl";
import type { PluginListenerHandle } from "@capacitor/core";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HARDWARE_SECTION_OWNER, HardwarePlugin, RINGER_MODES, soundFailure } from "../../../plugins/hardwarePlugin";
import type {
    RingerMode,
    SoundFailure,
    SoundSettings,
    SoundStream,
    SoundStreamKey,
} from "../../../plugins/hardwarePlugin";
import { LiveFeed } from "./live_feed";
import { ResourceRowComponent } from "./resource_row_component";
import type { ResourceRow } from "./resource_row_component";
import { fmtVolume, volumeRange } from "./sound_view";

/**
 * Streams Android lets no app set: the accessibility volume needs
 * CHANGE_ACCESSIBILITY_VOLUME, a system permission, and AudioService
 * drops the write without an error.
 */
const READ_ONLY_STREAMS: readonly SoundStreamKey[] = ["accessibility"];

/** Where a refusal shows: under the modes, under a stream's slider, under the microphone box. */
type FailureAt = "top" | "mic" | SoundStreamKey;

/** What a stream's slider shows: its bounds and level, or the row of an unread stream. */
interface StreamView {
    key: SoundStreamKey;
    id: string;
    label: string;
    /** Null for a stream whose volume or bounds are unread: `row` stands in. */
    range: { min: number; max: number } | null;
    muted: boolean;
    /** Android keeps the stream to itself: the slider shows it, disabled, with the reason. */
    readOnly: boolean;
    /** Ids the slider's aria-describedby names; undefined when none. */
    describedBy: string | undefined;
    value: number;
    display: string;
    text: string;
    row: ResourceRow;
}

/**
 * The Réglages du son card of Options › Ressources › Son et micros: the
 * ringer mode, Do Not Disturb, a slider per volume stream and the
 * microphone mute.
 *
 * The page mounts it only while Son et micros is open, above the Audio
 * card. While `active` (page visible, app not paused) a LiveFeed reads the
 * settings, then follows `soundSettings` events under
 * HARDWARE_SECTION_OWNER, so volume keys, Android's quick settings and a
 * return from its settings all show at once; a mount while inactive reads
 * once. A read that fails shows « Non disponible ».
 *
 * Each slider writes its stream, one write at a time for the whole card,
 * the latest level of each stream winning: a drag sends no backlog. A
 * slider shows its own value from the first input until the next event
 * after the writes end. The ringer select and the microphone box write at
 * once. A refused write, or one Android dropped (`not_applied`), shows a
 * message (role=status) under the control it answers, reads the system
 * again and puts every control back on the value read, the DOM included,
 * since a control the user moved keeps its own value otherwise. Without
 * the Do Not Disturb access, a note says what needs it and a button opens
 * Android's list of that access. A phone with a fixed volume shows the
 * sliders disabled with the reason, as is the accessibility stream's,
 * which no app may set. A muted stream says « coupé » after its label,
 * hidden from TalkBack, which reads it in the slider's value text; the
 * level beside the slider keeps the level alone, so every slider has the
 * same width. That level is plain text, not a live region (an <output>
 * would be one), so TalkBack announces neither a drag's steps nor a volume
 * key a second time; it stays in the accessibility tree, where the
 * uiautomator checks read it.
 */
export class SoundSettingsComponent extends EnhancedComponent {
    static template = xml`
        <div class="devres__card devres__sound" t-ref="card">
            <div class="devres__card-header">
                <span class="devres__card-title" t-esc="t('resources.sound.settings')"/>
            </div>
            <div t-if="state.settings === undefined" class="devres__reading">…</div>
            <p t-elif="state.settings === null" class="devres__reading" t-esc="na"/>
            <t t-else="">
                <div t-if="state.settings.ringerMode !== null" class="devres__sound-ringer">
                    <label for="devres-sound-ringer" class="devres__row-label" t-esc="t('resources.sound.ringer')"/>
                    <span class="devres__row-value">
                        <select id="devres-sound-ringer" t-on-change="onRingerChange"
                                t-att-aria-describedby="dndNeeded ? 'devres-sound-dnd-note' : undefined">
                            <t t-foreach="ringerModes" t-as="mode" t-key="mode">
                                <option t-att-value="mode" t-att-selected="mode === state.settings.ringerMode"
                                        t-esc="t('resources.sound.ringer.' + mode)"/>
                            </t>
                        </select>
                    </span>
                </div>
                <ResourceRowComponent t-else="" row="ringerUnreadRow" onGrant.bind="noGrant"/>
                <ResourceRowComponent row="dndRow" onGrant.bind="noGrant"/>
                <t t-if="dndNeeded">
                    <p id="devres-sound-dnd-note" class="devres__note" t-esc="t('resources.sound.dnd_note')"/>
                    <button type="button" class="devres__hw-action devres__sound-allow"
                            t-on-click="openDndAccess" t-esc="t('resources.sound.allow_dnd')"/>
                </t>
                <p t-if="failureAt === 'top'" class="devres__note" role="status" t-esc="failureMessage"/>

                <p class="devres__row-label devres__sound-heading" t-esc="t('resources.sound.volumes')"/>
                <p t-if="state.settings.volumeFixed" id="devres-sound-fixed" class="devres__note"
                   t-esc="t('resources.sound.fixed')"/>
                <t t-foreach="streamViews" t-as="v" t-key="v.key">
                    <div t-if="v.range" class="devres__sound-stream">
                        <label t-att-for="v.id" class="devres__row-label">
                            <t t-esc="v.label"/>
                            <span t-if="v.muted" class="devres__sound-muted" aria-hidden="true" t-esc="mutedText"/>
                        </label>
                        <div class="devres__sound-slider">
                            <input type="range" step="1" t-att-id="v.id"
                                   t-att-min="v.range.min" t-att-max="v.range.max"
                                   t-att-value="v.value"
                                   t-att-disabled="!!state.settings.volumeFixed || v.readOnly"
                                   t-att-aria-valuetext="v.text"
                                   t-att-aria-describedby="v.describedBy"
                                   t-att-data-stream="v.key"
                                   t-on-input="onVolumeInput"/>
                            <span class="devres__row-value devres__sound-value" t-esc="v.display"/>
                        </div>
                        <p t-if="v.readOnly" t-att-id="v.id + '-note'" class="devres__note"
                           t-esc="t('resources.sound.read_only')"/>
                        <p t-if="failureAt === v.key" class="devres__note" role="status" t-esc="failureMessage"/>
                    </div>
                    <ResourceRowComponent t-else="" row="v.row" onGrant.bind="noGrant"/>
                </t>

                <t t-if="state.settings.micMuted !== null">
                    <label class="devres__sound-mic">
                        <input type="checkbox" t-att-checked="state.settings.micMuted"
                               aria-describedby="devres-sound-mic-note" t-on-change="onMicChange"/>
                        <span class="devres__row-label" t-esc="t('resources.sound.mic')"/>
                    </label>
                    <p t-if="failureAt === 'mic'" class="devres__note" role="status" t-esc="failureMessage"/>
                    <p id="devres-sound-mic-note" class="devres__note" t-esc="t('resources.sound.mic_note')"/>
                </t>
                <ResourceRowComponent t-else="" row="micUnreadRow" onGrant.bind="noGrant"/>
            </t>
        </div>
    `;

    static components = { ResourceRowComponent };
    static props = ["active"];

    private card = useRef("card");
    private unmounted = false;
    private settingsHandle: PluginListenerHandle | null = null;
    /** Bumped by each read and event: an older read never replaces a newer reading. */
    private readSeq = 0;
    /** The latest level each stream waits to be written at, in the order first moved. */
    private pending = new Map<SoundStreamKey, number>();
    private writing = false;
    private loggedFailures = new Set<string>();
    private feed = new LiveFeed({
        start: () => this.startWatch(),
        stop: () => this.stopWatch(),
    });

    setup() {
        this.state = useState({
            /** undefined while the first read runs, null when it failed. */
            settings: undefined as SoundSettings | null | undefined,
            /** Each slider's own value while the user moves it; an absent key follows the system. */
            sliders: {} as Partial<Record<SoundStreamKey, number>>,
            /** The last refusal and the control it answers, the message showing under that control. */
            failure: null as { kind: SoundFailure | "no_settings"; at: FailureAt } | null,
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
        let s: SoundSettings | null;
        try {
            s = await HardwarePlugin.getSoundSettings();
        } catch (e) {
            this.logOnce("read", e);
            s = null;
        }
        if (this.unmounted || seq !== this.readSeq) return;
        if (s) this.show(s);
        else if (this.state.settings === undefined) this.state.settings = null;
    }

    /** Shows a reading; the sliders follow it again once no write is left. */
    private show(s: SoundSettings): void {
        this.state.settings = s;
        if (!this.writing && this.pending.size === 0) this.state.sliders = {};
    }

    /** Reads again (the settings may have changed while away), listens, then starts the watch. */
    private async startWatch(): Promise<boolean> {
        await this.read();
        if (this.unmounted || !this.state.settings) return false;
        let handle: PluginListenerHandle | null = null;
        try {
            handle = await HardwarePlugin.addListener("soundSettings", (ev) => {
                this.readSeq++;
                if (!this.unmounted) this.show(ev);
            });
            await HardwarePlugin.startSoundWatch({ owner: HARDWARE_SECTION_OWNER });
        } catch (e) {
            this.logOnce("watch", e);
            await handle?.remove().catch(() => undefined);
            return false;
        }
        this.settingsHandle = handle;
        return true;
    }

    private async stopWatch(): Promise<void> {
        const handle = this.settingsHandle;
        this.settingsHandle = null;
        await Promise.allSettled([
            handle?.remove(),
            HardwarePlugin.stopSoundWatch({ owner: HARDWARE_SECTION_OWNER }),
        ]);
    }

    private logOnce(kind: string, e: unknown): void {
        if (this.loggedFailures.has(kind)) return;
        this.loggedFailures.add(kind);
        console.warn(`[resources] sound ${kind} unavailable:`, e);
    }

    // ── Writes ───────────────────────────────────────────────────────────────

    /** A slider's new level, queued for its stream. */
    onVolumeInput(ev: Event): void {
        const input = ev.target as HTMLInputElement;
        const key = input.dataset.stream as SoundStreamKey | undefined;
        const value = parseInt(input.value, 10);
        if (!key || Number.isNaN(value)) return;
        this.state.sliders[key] = value;
        this.pending.set(key, value);
        if (!this.writing) void this.flush();
    }

    /** Sends the waiting levels until none is left; a refusal drops the rest and reads the system again. */
    private async flush(): Promise<void> {
        this.writing = true;
        while (this.pending.size > 0 && !this.unmounted) {
            const [stream, value] = this.pending.entries().next().value as [SoundStreamKey, number];
            this.pending.delete(stream);
            try {
                await HardwarePlugin.setStreamVolume({ stream, value });
                if (!this.unmounted) this.state.failure = null;
            } catch (e) {
                this.pending.clear();
                this.writing = false;
                if (this.unmounted) return;
                this.state.sliders = {};
                await this.refused(e, stream);
                return;
            }
        }
        this.writing = false;
    }

    async onRingerChange(ev: Event): Promise<void> {
        const mode = (ev.target as HTMLSelectElement).value as RingerMode;
        if (!(RINGER_MODES as readonly string[]).includes(mode)) return;
        this.state.settings.ringerMode = mode;
        try {
            await HardwarePlugin.setRingerMode({ mode });
            if (!this.unmounted) this.state.failure = null;
        } catch (e) {
            if (!this.unmounted) await this.refused(e, "top");
        }
    }

    async onMicChange(ev: Event): Promise<void> {
        const muted = (ev.target as HTMLInputElement).checked;
        this.state.settings.micMuted = muted;
        try {
            await HardwarePlugin.setMicrophoneMute({ muted });
            if (!this.unmounted) this.state.failure = null;
        } catch (e) {
            if (!this.unmounted) await this.refused(e, "mic");
        }
    }

    /** Shows why a write failed under its control, reads the system again and puts the controls back on it. */
    private async refused(e: unknown, at: FailureAt): Promise<void> {
        this.state.failure = { kind: soundFailure(e), at };
        await this.read();
        if (!this.unmounted) this.resync();
    }

    /**
     * Sets each control's DOM value to the reading: a value the user moved
     * stays in the DOM when the rendered one did not change in between.
     */
    private resync(): void {
        const root = this.card.el;
        const s: SoundSettings | null | undefined = this.state.settings;
        if (!root || !s) return;
        const select = root.querySelector<HTMLSelectElement>("#devres-sound-ringer");
        if (select && s.ringerMode !== null) select.value = s.ringerMode;
        const mic = root.querySelector<HTMLInputElement>(".devres__sound-mic input");
        if (mic && s.micMuted !== null) mic.checked = s.micMuted;
        for (const v of this.streamViews) {
            const input = root.querySelector<HTMLInputElement>(`#${v.id}`);
            if (input && v.range) input.value = String(v.value);
        }
    }

    async openDndAccess(): Promise<void> {
        try {
            await HardwarePlugin.openDndAccessSettings();
            if (!this.unmounted) this.state.failure = null;
        } catch (e) {
            this.logOnce("dnd settings", e);
            if (!this.unmounted) this.state.failure = { kind: "no_settings", at: "top" };
        }
    }

    /** The rows have no permission button: nothing to grant. */
    noGrant(): void {}

    // ── View ─────────────────────────────────────────────────────────────────

    get na(): string {
        return this.t("resources.unavailable");
    }

    get ringerModes(): readonly RingerMode[] {
        return RINGER_MODES;
    }

    /** True when the app lacks the Do Not Disturb access, which silent mode may need. */
    get dndNeeded(): boolean {
        return this.state.settings?.dndAccess === false;
    }

    get ringerUnreadRow(): ResourceRow {
        return { key: "ringer", label: this.t("resources.sound.ringer"), value: this.na };
    }

    get micUnreadRow(): ResourceRow {
        return { key: "mic", label: this.t("resources.sound.mic_muted"), value: this.na };
    }

    get dndRow(): ResourceRow {
        const f = (this.state.settings as SoundSettings).interruptionFilter;
        return {
            key: "dnd",
            label: this.t("resources.sound.dnd"),
            value: f === null ? this.na : this.t(`resources.sound.dnd.${f}`),
        };
    }

    /** Where the refusal shows: under the modes, a stream's slider or the microphone box. */
    get failureAt(): FailureAt | null {
        return this.state.failure?.at ?? null;
    }

    /** A volume Android kept says so in its own words; the mute keeps the microphone's. */
    get failureMessage(): string | null {
        const f = this.state.failure;
        if (!f) return null;
        const volume = f.at !== "top" && f.at !== "mic";
        if (volume && f.kind === "not_applied") return this.t("resources.sound.failed.volume_not_applied");
        return this.t(`resources.sound.failed.${f.kind}`);
    }

    get mutedText(): string {
        return this.t("resources.sound.muted");
    }

    get streamViews(): StreamView[] {
        const s: SoundSettings = this.state.settings;
        return s.streams.map((st: SoundStream) => {
            const range = volumeRange(st);
            const label = this.t(`resources.sound.stream.${st.key}`);
            const own = this.state.sliders[st.key] as number | undefined;
            const value = own ?? st.volume ?? 0;
            const max = range?.max ?? 0;
            const muted = st.muted === true;
            const readOnly = READ_ONLY_STREAMS.includes(st.key);
            const described = [
                ...(s.volumeFixed ? ["devres-sound-fixed"] : []),
                ...(readOnly ? [`devres-sound-${st.key}-note`] : []),
            ];
            return {
                key: st.key,
                id: `devres-sound-${st.key}`,
                label,
                range,
                muted,
                readOnly,
                describedBy: described.length ? described.join(" ") : undefined,
                value,
                display: fmtVolume(value, max),
                text: this.t("resources.sound.level_text", { value, max }) + (muted ? `, ${this.mutedText}` : ""),
                row: { key: st.key, label, value: this.na },
            };
        });
    }
}
