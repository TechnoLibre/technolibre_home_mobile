import { onWillUnmount, onWillUpdateProps, useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { getCurrentLocale } from "../../../i18n";
import { DeviceStatsPlugin } from "../../../plugins/deviceStatsPlugin";
import { HardwarePlugin } from "../../../plugins/hardwarePlugin";
import { KeepAwakePlugin } from "../../../plugins/keepAwakePlugin";
import { ScreenHold } from "../../../services/card/screenHold";
import {
    NAME_MAX,
    SAMPLE_COUNT,
    adviceKey,
    cleanName,
    loadChargerHistory,
    measureCharge,
    removeChargerEntry,
    saveChargerEntry,
    summarizeCharge,
} from "./charger_view";
import type { ChargeEntry, ChargeResult } from "./charger_view";
import { fmtVolts } from "./usb_view";

interface ChargerState {
    running: boolean;
    /** Readings done by the running measure. */
    done: number;
    /** The last measure's result; null before the first, while one runs, and after a failed read. */
    result: ChargeResult | null;
    /** A read of the port failed during the last measure. */
    failed: boolean;
    /** The name field under a verdict. */
    name: string;
    /** The verdict shown is saved: its name field goes. */
    saved: boolean;
    history: ChargeEntry[];
}

interface HistoryView {
    at: number;
    name: string;
    line: string;
    deleteLabel: string;
}

/**
 * The « Testeur de chargeur et de câble » card of Options › Ressources ›
 * Port USB. « Mesurer 30 s » reads the battery level once, then the port
 * SAMPLE_COUNT times a second apart (measureCharge), and shows the
 * verdict on the net current into the battery with its advice, or an
 * unknown with its reason (summarizeCharge); a progress bar counts the
 * seconds and « Arrêter » ends the measure. A verdict can be named and
 * kept in the history, the last HISTORY_MAX, to compare cables and
 * chargers; each kept result has its delete button.
 *
 * The measure keeps the screen on, at the brightness the system gives it
 * (a ScreenHold without brightness), from its start to its end. The page's
 * `active` turning false (page hidden, app paused) and the card's removal
 * end it as interrupted: a read or a pause under way finishes, and no read
 * follows. The result sits in a live region (role=status), always in the
 * card, so each change is announced.
 */
export class ChargerTestComponent extends EnhancedComponent {
    static template = xml`
        <section class="devres__card devres__charger" aria-labelledby="devres-charger-title">
            <div class="devres__card-header">
                <span id="devres-charger-title" class="devres__card-title" t-esc="t('resources.charger.title')"/>
            </div>
            <p class="devres__note" t-esc="t('resources.charger.intro')"/>
            <div class="devres__charger-actions">
                <button type="button" class="devres__test-action" data-charger="measure"
                        t-att-disabled="state.running" t-att-aria-busy="state.running ? 'true' : 'false'"
                        t-on-click="measure" t-esc="t('resources.charger.measure')"/>
                <button t-if="state.running" type="button" class="devres__test-action" data-charger="stop"
                        t-on-click="stop" t-esc="t('resources.charger.stop')"/>
            </div>
            <div t-if="state.running" class="devres__charger-progress" role="progressbar" aria-valuemin="0"
                 t-att-aria-valuemax="sampleCount" t-att-aria-valuenow="state.done" t-att-aria-valuetext="progressText">
                <div class="devres__charger-track">
                    <div class="devres__charger-bar" t-att-style="'width: ' + progressPct + '%'"/>
                </div>
                <span class="devres__row-label" t-esc="progressText"/>
            </div>
            <div class="devres__charger-result" role="status">
                <t t-if="verdict">
                    <strong class="devres__charger-word" t-esc="t('resources.charger.verdict.' + verdict.verdict)"/>
                    <div class="devres__charger-row">
                        <span class="devres__row-label" t-esc="t('resources.charger.mean')"/>
                        <span class="devres__row-value" t-esc="verdict.meanMa + ' mA'"/>
                    </div>
                    <div t-if="verdict.voltageMv !== null" class="devres__charger-row">
                        <span class="devres__row-label" t-esc="t('resources.charger.voltage')"/>
                        <span class="devres__row-value" t-esc="volts(verdict.voltageMv)"/>
                    </div>
                    <div class="devres__charger-row">
                        <span class="devres__row-label" t-esc="t('resources.usb.source')"/>
                        <span class="devres__row-value" t-esc="source(verdict.plugged)"/>
                    </div>
                    <p class="devres__note" t-esc="t(advice(verdict))"/>
                </t>
                <t t-elif="unknownReason">
                    <strong class="devres__charger-word" t-esc="t('resources.charger.unknown.title')"/>
                    <p class="devres__note" t-esc="t('resources.charger.unknown.' + unknownReason)"/>
                </t>
                <p t-elif="state.failed" class="devres__note" t-esc="t('resources.unavailable')"/>
            </div>
            <div t-if="verdict and !state.saved" class="devres__charger-save">
                <label for="devres-charger-name" class="devres__row-label" t-esc="t('resources.charger.name')"/>
                <input id="devres-charger-name" type="text" class="devres__charger-name" t-att-maxlength="nameMax"
                       autocomplete="off" t-model="state.name"/>
                <button type="button" class="devres__test-action" data-charger="save"
                        t-att-disabled="!canSave" t-on-click="save" t-esc="t('resources.charger.save')"/>
            </div>
            <section class="devres__charger-past" aria-labelledby="devres-charger-history-title">
                <span id="devres-charger-history-title" class="devres__row-label" t-esc="t('resources.charger.history')"/>
                <p t-if="!state.history.length" class="devres__note" t-esc="t('resources.charger.history_empty')"/>
                <ul t-else="" class="devres__charger-history">
                    <li t-foreach="historyViews" t-as="h" t-key="h.at" t-att-data-at="h.at">
                        <span class="devres__charger-entry">
                            <span class="devres__row-value" t-esc="h.name"/>
                            <span class="devres__row-label" t-esc="h.line"/>
                        </span>
                        <button type="button" class="devres__test-action devres__charger-delete" t-att-data-delete="h.at"
                                t-att-aria-label="h.deleteLabel" t-on-click="() => this.remove(h.at)">×</button>
                    </li>
                </ul>
            </section>
        </section>
    `;

    static props = ["active"];

    private s!: ChargerState;
    private screen = new ScreenHold(KeepAwakePlugin, { bright: false });
    /** Bumped by each start and each interruption: a measure goes on while it holds its number. */
    private run = 0;
    private unmounted = false;

    setup() {
        this.state = this.s = useState<ChargerState>({
            running: false,
            done: 0,
            result: null,
            failed: false,
            name: "",
            saved: false,
            history: loadChargerHistory(),
        });
        onWillUpdateProps((next: { active: boolean }) => {
            if (!next.active) this.interrupt();
        });
        onWillUnmount(() => {
            this.unmounted = true;
            this.interrupt();
        });
    }

    // ── Measure ──────────────────────────────────────────────────────────────

    async measure(): Promise<void> {
        if (this.s.running) return;
        const run = ++this.run;
        this.show({ running: true, done: 0, result: null, failed: false, name: "", saved: false });
        void this.screen.hold();
        let startLevel: number | null = null;
        try {
            startLevel = (await DeviceStatsPlugin.getBattery()).levelPct;
        } catch (e) {
            console.warn("[resources] charger: battery level unavailable:", e);
        }
        let result: ChargeResult | null = null;
        let failed = false;
        try {
            const samples = await measureCharge(() => HardwarePlugin.getUsbPort(), {
                onSample: (done) => {
                    if (run === this.run) this.s.done = done;
                },
                cancelled: () => run !== this.run,
            });
            if (samples) result = summarizeCharge(samples, startLevel);
        } catch (e) {
            console.warn("[resources] charger: usb port unavailable:", e);
            failed = true;
        }
        // An interruption already gave its result and the screen back
        if (run !== this.run) return;
        void this.screen.release();
        this.show({ running: false, result, failed });
    }

    private show(patch: Partial<ChargerState>): void {
        Object.assign(this.s, patch);
    }

    /** « Arrêter »: ends the measure as interrupted. */
    stop(): void {
        this.interrupt();
    }

    /** Ends a running measure as interrupted and gives the screen back; nothing when none runs. */
    private interrupt(): void {
        if (!this.s.running) return;
        this.run++;
        void this.screen.release();
        if (this.unmounted) return;
        this.show({ running: false, result: { kind: "unknown", reason: "interrupted" } });
    }

    // ── History ──────────────────────────────────────────────────────────────

    get canSave(): boolean {
        return cleanName(this.s.name) !== null;
    }

    save(): void {
        const v = this.verdict;
        const name = cleanName(this.s.name);
        if (!v || name === null) return;
        this.s.history = saveChargerEntry({ name, at: Date.now(), plugged: v.plugged, verdict: v.verdict, meanMa: v.meanMa });
        this.s.saved = true;
        this.s.name = "";
    }

    remove(at: number): void {
        this.s.history = removeChargerEntry(at);
    }

    // ── View ─────────────────────────────────────────────────────────────────

    get sampleCount(): number {
        return SAMPLE_COUNT;
    }

    get nameMax(): number {
        return NAME_MAX;
    }

    get progressText(): string {
        return this.t("resources.charger.progress", { s: this.s.done });
    }

    get progressPct(): number {
        return Math.round((this.s.done / SAMPLE_COUNT) * 100);
    }

    get verdict(): Extract<ChargeResult, { kind: "verdict" }> | null {
        const r = this.s.result;
        return r?.kind === "verdict" ? r : null;
    }

    get unknownReason(): string | null {
        const r = this.s.result;
        return r?.kind === "unknown" ? r.reason : null;
    }

    advice(v: Extract<ChargeResult, { kind: "verdict" }>): string {
        return adviceKey(v);
    }

    volts(mv: number): string {
        return fmtVolts(mv);
    }

    source(plugged: string): string {
        return this.t(`resources.usb.source.${plugged}`);
    }

    get historyViews(): HistoryView[] {
        const locale = getCurrentLocale();
        return this.s.history.map((e) => ({
            at: e.at,
            name: e.name,
            line: [
                new Date(e.at).toLocaleDateString(locale),
                this.t(`resources.charger.verdict.${e.verdict}`),
                `${e.meanMa} mA`,
                this.source(e.plugged),
            ].join(" · "),
            deleteLabel: this.t("resources.charger.delete", { name: e.name }),
        }));
    }
}
