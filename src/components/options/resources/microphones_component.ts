import { onMounted, onWillUnmount, onWillUpdateProps, useState, xml } from "@odoo/owl";
import type { PermissionState, PluginListenerHandle } from "@capacitor/core";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HardwarePlugin, micFailure, micRefusal } from "../../../plugins/hardwarePlugin";
import type {
    MicFailure,
    MicLevelEvent,
    MicMeterEndedEvent,
    Microphone,
    MicrophonesResult,
} from "../../../plugins/hardwarePlugin";
import { LiveFeed } from "./live_feed";
import { ResourceRowComponent } from "./resource_row_component";
import type { ResourceRow } from "./resource_row_component";
import { METER_MIN_DB, fmtDb, fmtLevel, fmtPositionCm, isClipping, meterPct, meterValue } from "./mic_view";

/** Why a test stopped or never ran, as the card says it. */
type TestFailure = Exclude<MicFailure, "paused"> | MicMeterEndedEvent["reason"];

/** What the meter of the microphone under test shows; null until the first level. */
interface MeterView {
    pct: number;
    peakPct: number;
    now: number;
    text: string;
}

interface MicView {
    key: string;
    titleId: string;
    title: string;
    rows: ResourceRow[];
    /** No input device ties to it: the test takes the one Android picks. */
    unbound: boolean;
    testing: boolean;
    meter: MeterView | null;
    /** Android records from another input than the one asked for. */
    rerouted: boolean;
    failure: string | null;
}

/**
 * The Micros cards of Options › Ressources › Son et micros: a heading
 * card with the count and what it depends on, then one card per
 * microphone (listMicrophones), titled with where it sits in plain words,
 * with its type, directionality, sensitivity, sound pressure bounds and
 * position when Android gives them, and a Tester button, which TalkBack
 * names with the card's title: « Tester Micro 2 · dos du téléphone ».
 *
 * The page mounts it only while Son et micros is open. It reads the list
 * at mount and again each time `active` (page visible, app not paused)
 * turns true; a failed read shows « Non disponible ».
 *
 * Tester runs the level meter of that microphone, one at a time: testing
 * another stops the first, and Tester again (« Arrêter le test ») stops
 * it. A LiveFeed runs the native meter while a test is wanted and the page
 * is active. RECORD_AUDIO is asked at the first test, through Capacitor's
 * requestPermissions; while its dialog pauses the app the test stays
 * wanted and starts once the page is active again. Any other
 * deactivation — the app paused, the page hidden — ends the test, as does
 * the unmount when the section closes or the page is left. The meter
 * (role=meter, -60 to 0 dB) gives the RMS level and the peak in its
 * value text, the bar and the peak mark showing the same; a saturated
 * peak is said in words. Each run's events carry its number, so the
 * events of a stopped run change nothing. A refusal, a failed start or a
 * meter that ends by itself leaves a message (role=status) on that card.
 */
export class MicrophonesComponent extends EnhancedComponent {
    static template = xml`
        <div class="devres__mics">
            <div class="devres__card">
                <div class="devres__card-header">
                    <span class="devres__card-title" t-esc="headTitle"/>
                </div>
                <div t-if="state.list === undefined" class="devres__reading">…</div>
                <p t-elif="state.list === null" class="devres__reading" t-esc="na"/>
                <t t-else="">
                    <p t-if="!state.list.microphones.length" class="devres__reading" t-esc="t('resources.mic.none')"/>
                    <p class="devres__note" t-esc="t('resources.mic.count_note')"/>
                    <p t-if="state.list.source === 'devices'" class="devres__note" t-esc="t('resources.mic.devices_note')"/>
                    <p t-if="state.list.microphones.length" id="devres-mic-test-note" class="devres__note"
                       t-esc="t('resources.mic.test_note')"/>
                </t>
            </div>
            <t t-if="state.list">
                <section t-foreach="micViews" t-as="v" t-key="v.key" class="devres__card devres__mic"
                         t-att-aria-labelledby="v.titleId">
                    <div class="devres__card-header">
                        <span class="devres__card-title" t-att-id="v.titleId" t-esc="v.title"/>
                    </div>
                    <t t-foreach="v.rows" t-as="row" t-key="row.key">
                        <ResourceRowComponent row="row" onGrant.bind="noGrant"/>
                    </t>
                    <p t-if="v.unbound" class="devres__note" t-esc="t('resources.mic.unbound')"/>
                    <button type="button" class="devres__hw-action devres__mic-test" t-att-data-key="v.key"
                            t-att-id="v.titleId + '-test'"
                            t-att-aria-labelledby="v.titleId + '-test ' + v.titleId"
                            aria-describedby="devres-mic-test-note" t-on-click="onTest"
                            t-esc="v.testing ? t('resources.mic.stop') : t('resources.mic.test')"/>
                    <t t-if="v.testing">
                        <div class="devres__row-value devres__mic-level">
                            <div class="devres__mic-meter" role="meter"
                                 t-att-aria-valuemin="meterMin" aria-valuemax="0"
                                 t-att-aria-valuenow="v.meter ? v.meter.now : meterMin"
                                 t-att-aria-valuetext="v.meter ? v.meter.text : t('resources.mic.starting')"
                                 t-att-aria-label="t('resources.mic.level')">
                                <div class="devres__mic-meter-bar" t-att-style="'width: ' + (v.meter ? v.meter.pct : 0) + '%'"/>
                                <div t-if="v.meter" class="devres__mic-meter-peak" t-att-style="'left: ' + v.meter.peakPct + '%'"/>
                            </div>
                            <p class="devres__mic-meter-text" aria-hidden="true"
                               t-esc="v.meter ? v.meter.text : t('resources.mic.starting')"/>
                        </div>
                        <p t-if="v.rerouted" class="devres__note" t-esc="t('resources.mic.rerouted')"/>
                    </t>
                    <p t-if="v.failure" class="devres__note" role="status" t-esc="v.failure"/>
                </section>
            </t>
        </div>
    `;

    static components = { ResourceRowComponent };
    static props = ["active"];

    private unmounted = false;
    private active = false;
    /** True while the RECORD_AUDIO dialog is up: the pause it causes keeps the test wanted. */
    private asking = false;
    /** Number of the native run whose events count; 0 when none. */
    private run = 0;
    private handles: PluginListenerHandle[] = [];
    /** Bumped by each list read: an older read never replaces a newer list. */
    private readSeq = 0;
    private loggedFailures = new Set<string>();
    private feed = new LiveFeed({
        start: () => this.startMeter(),
        stop: () => this.stopMeter(),
    });

    setup() {
        this.state = useState({
            /** undefined while the first read runs, null when it failed. */
            list: undefined as MicrophonesResult | null | undefined,
            /** Key of the microphone under test; null when none. */
            testing: null as string | null,
            level: null as { rmsDb: number; peakDb: number } | null,
            routed: null as number | null,
            failure: null as { key: string; kind: TestFailure } | null,
        });

        onMounted(() => {
            this.active = !!(this.props as { active: boolean }).active;
            void this.read();
        });
        onWillUpdateProps((next: { active: boolean }) => this.setActive(!!next.active));
        onWillUnmount(() => {
            this.unmounted = true;
            this.state.testing = null;
            void this.feed.set(false);
        });
    }

    // ── List ─────────────────────────────────────────────────────────────────

    /** Reads the list; a failed read keeps a list already shown. */
    private async read(): Promise<void> {
        const seq = ++this.readSeq;
        let list: MicrophonesResult | null;
        try {
            list = await HardwarePlugin.listMicrophones();
        } catch (e) {
            this.logOnce("list", e);
            list = null;
        }
        if (this.unmounted || seq !== this.readSeq) return;
        if (list) this.state.list = list;
        else if (this.state.list === undefined) this.state.list = null;
    }

    private micOf(key: string | null): Microphone | null {
        const list: MicrophonesResult | null | undefined = this.state.list;
        if (!key || !list) return null;
        return list.microphones.find((m, i) => micKey(m, i) === key) ?? null;
    }

    // ── Test ─────────────────────────────────────────────────────────────────

    /**
     * Active: reads the list again and runs a test still wanted. Inactive:
     * stops the meter, and ends the test unless the permission dialog is
     * what paused the app.
     */
    private setActive(on: boolean): void {
        if (on === this.active || this.unmounted) return;
        this.active = on;
        if (on) {
            void this.read();
            void this.feed.set(this.state.testing !== null && !this.asking);
        } else {
            if (!this.asking) this.state.testing = null;
            void this.feed.set(false);
        }
    }

    /** Tester: starts this microphone's test, stopping another one; on the one under test, stops it. */
    async onTest(ev: Event): Promise<void> {
        const key = (ev.currentTarget as HTMLElement).dataset.key;
        if (!key) return;
        if (this.state.testing === key) {
            this.state.testing = null;
            await this.feed.set(false);
            return;
        }
        const switching = this.state.testing !== null;
        this.state.testing = key;
        this.state.level = null;
        this.state.routed = null;
        this.state.failure = null;
        if (switching) await this.feed.set(false);
        if (this.unmounted || this.state.testing !== key) return;
        const granted = await this.ensurePermission(key);
        if (this.unmounted || this.state.testing !== key) return;
        if (!granted) {
            this.state.testing = null;
            return;
        }
        await this.feed.set(this.active);
    }

    /** True once RECORD_AUDIO is granted, asking for it when it is not; a refusal leaves its message. */
    private async ensurePermission(key: string): Promise<boolean> {
        let before: PermissionState = "prompt";
        try {
            before = (await HardwarePlugin.checkPermissions()).microphone;
        } catch (e) {
            this.logOnce("permission state", e);
        }
        if (before === "granted") return true;
        this.asking = true;
        let after: PermissionState = "denied";
        try {
            after = (await HardwarePlugin.requestPermissions({ permissions: ["microphone"] })).microphone;
        } catch (e) {
            this.logOnce("permission", e);
        } finally {
            this.asking = false;
        }
        if (after === "granted") return true;
        if (!this.unmounted) this.state.failure = { key, kind: micRefusal(before, after) };
        return false;
    }

    /** LiveFeed start: listens, then runs the native meter on the microphone under test. */
    private async startMeter(): Promise<boolean> {
        const key = this.state.testing as string | null;
        const mic = this.micOf(key);
        if (!key || !mic || this.unmounted) return false;
        try {
            this.handles.push(await HardwarePlugin.addListener("micLevel", (ev) => this.onLevel(ev)));
            this.handles.push(await HardwarePlugin.addListener("micMeterEnded", (ev) => this.onEnded(ev)));
            const r = await HardwarePlugin.startMicMeter(mic.deviceId === null ? {} : { deviceId: mic.deviceId });
            this.run = r.meter;
            return true;
        } catch (e) {
            await Promise.allSettled(this.handles.splice(0).map((h) => h.remove()));
            const kind = micFailure(e);
            if (kind !== "paused") this.logOnce("meter", e);
            if (!this.unmounted) {
                if (kind !== "paused") this.state.failure = { key, kind };
                this.state.testing = null;
            }
            void this.feed.set(false);
            return false;
        }
    }

    /** LiveFeed stop: forgets the run, stops the native meter and the listeners. */
    private async stopMeter(): Promise<void> {
        this.run = 0;
        if (!this.unmounted) {
            this.state.level = null;
            this.state.routed = null;
        }
        await Promise.allSettled([
            HardwarePlugin.stopMicMeter(),
            ...this.handles.splice(0).map((h) => h.remove()),
        ]);
    }

    private onLevel(ev: MicLevelEvent): void {
        if (this.unmounted || ev.meter !== this.run) return;
        this.state.level = { rmsDb: ev.rmsDb, peakDb: ev.peakDb };
        this.state.routed = ev.routedDeviceId;
    }

    /** A meter that ended by itself: the test ends with the reason on its card. */
    private onEnded(ev: MicMeterEndedEvent): void {
        if (this.unmounted || ev.meter !== this.run) return;
        const key = this.state.testing as string | null;
        if (key) this.state.failure = { key, kind: ev.reason };
        this.state.testing = null;
        void this.feed.set(false);
    }

    private logOnce(kind: string, e: unknown): void {
        if (this.loggedFailures.has(kind)) return;
        this.loggedFailures.add(kind);
        console.warn(`[resources] microphone ${kind} unavailable:`, e);
    }

    /** The rows have no permission button: nothing to grant. */
    noGrant(): void {}

    // ── View ─────────────────────────────────────────────────────────────────

    get na(): string {
        return this.t("resources.unavailable");
    }

    get meterMin(): number {
        return METER_MIN_DB;
    }

    get headTitle(): string {
        const list: MicrophonesResult | null | undefined = this.state.list;
        return list ? this.t("resources.mic.heading_count", { n: list.microphones.length })
            : this.t("resources.mic.heading");
    }

    get micViews(): MicView[] {
        const list: MicrophonesResult = this.state.list;
        return list.microphones.map((m, i) => {
            const key = micKey(m, i);
            const testing = this.state.testing === key;
            const failure = this.state.failure as { key: string; kind: TestFailure } | null;
            const routed = this.state.routed as number | null;
            return {
                key,
                titleId: `devres-mic-${i}`,
                title: this.t("resources.mic.title", { n: i + 1, place: this.t(`resources.mic.place.${m.place}`) }),
                rows: this.rowsOf(m),
                unbound: m.deviceId === null,
                testing,
                meter: testing ? this.meterView() : null,
                rerouted: testing && routed !== null && m.deviceId !== null && routed !== m.deviceId,
                failure: failure?.key === key ? this.failureText(failure.kind) : null,
            };
        });
    }

    private meterView(): MeterView | null {
        const level = this.state.level as { rmsDb: number; peakDb: number } | null;
        if (!level) return null;
        const parts = [fmtDb(level.rmsDb), this.t("resources.mic.peak", { db: fmtDb(level.peakDb) })];
        if (isClipping(level.peakDb)) parts.push(this.t("resources.mic.clipping"));
        return {
            pct: meterPct(level.rmsDb),
            peakPct: meterPct(level.peakDb),
            now: meterValue(level.rmsDb),
            text: parts.join(" · "),
        };
    }

    private rowsOf(m: Microphone): ResourceRow[] {
        const rows: ResourceRow[] = [];
        if (m.description) rows.push({ key: "name", label: this.t("resources.mic.name"), value: m.description });
        rows.push({ key: "kind", label: this.t("resources.mic.kind"), value: this.t(`resources.hw.audio.kind.${m.kind}`) });
        if (m.directionality) {
            rows.push({
                key: "directionality",
                label: this.t("resources.mic.directionality"),
                value: this.t(`resources.mic.directionality.${m.directionality}`),
            });
        }
        if (m.sensitivityDb !== null) {
            rows.push({
                key: "sensitivity",
                label: this.t("resources.mic.sensitivity"),
                value: this.t("resources.mic.sensitivity_value", { db: fmtLevel(m.sensitivityDb) }),
            });
        }
        if (m.maxSplDb !== null) {
            rows.push({ key: "max", label: this.t("resources.mic.max_spl"), value: `${fmtLevel(m.maxSplDb)} dB SPL` });
        }
        if (m.minSplDb !== null) {
            rows.push({ key: "min", label: this.t("resources.mic.min_spl"), value: `${fmtLevel(m.minSplDb)} dB SPL` });
        }
        if (m.position) {
            rows.push({ key: "position", label: this.t("resources.mic.position"), value: fmtPositionCm(m.position) });
        }
        return rows;
    }

    private failureText(kind: TestFailure): string {
        return kind === "blocked" ? this.t("resources.permission_refused") : this.t(`resources.mic.failed.${kind}`);
    }
}

/** A key that follows the microphone across reads of the same list. */
function micKey(m: Microphone, index: number): string {
    return `${m.type}-${m.id}-${m.address ?? index}`;
}
