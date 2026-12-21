import { onMounted, onWillUnmount, onWillUpdateProps, useState, xml } from "@odoo/owl";
import type { PluginListenerHandle } from "@capacitor/core";
import { App } from "@capacitor/app";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { blockBack } from "../../../js/backGuard";
import { HardwarePlugin, KEY_TEST_MAX_MIN } from "../../../plugins/hardwarePlugin";
import type {
    ButtonKey,
    ButtonsResult,
    InputDeviceInfo,
    KeyPressEvent,
    KeyTestEndedEvent,
    ScreenPowerEvent,
} from "../../../plugins/hardwarePlugin";
import { LiveFeed } from "./live_feed";
import { ResourceRowComponent } from "./resource_row_component";
import type { ResourceRow } from "./resource_row_component";
import {
    absentKeys,
    baseTiles,
    gridTiles,
    presentKeys,
    pressed,
    released,
    seenCount,
    tapped,
    tileCode,
    tileOf,
} from "./buttons_view";
import type { Press, TileId } from "./buttons_view";

/** Why the test stopped or never ran, as the card says it. */
type TestFailure = "unavailable" | KeyTestEndedEvent["reason"];

interface TileView {
    id: TileId;
    label: string;
    state: string;
    seen: boolean;
    down: boolean;
}

interface DeviceView {
    key: string;
    titleId: string;
    name: string;
    rows: ResourceRow[];
}

/**
 * The Boutons cards of Options › Ressources › Boutons et vibreur, above
 * the Vibreur card: the keys Android says the phone has, with its input
 * devices folded under them (getButtons), then the live button test.
 *
 * The page mounts it only while the section is open. It reads the keys at
 * mount and again each time `active` (page visible, app not paused) turns
 * true, a plugged keyboard or headset changing them; a failed read shows
 * « Non disponible ».
 *
 * The test grid holds a tile per key present, plus the power key and Back
 * (ALWAYS_TESTED), plus each other key pressed during the test. « Démarrer
 * le test » runs the native test through a LiveFeed: each relayed key
 * lights its tile (« appuyé ✓ » and its count in words, « enfoncé » while
 * it is down), the screen going off or on counts as the power key, and
 * Back counts instead of going back: the test listens to Capacitor's
 * backButton and blocks the root's (backGuard) while it runs. The last
 * press is said in a status line. The test goes on while the app is
 * paused, since the power key pauses it; it stops at « Arrêter le test »,
 * at the unmount when the section closes or the page is left, and by
 * itself after KEY_TEST_MAX_MIN minutes, which leaves a message. Events of
 * another run than the current one change nothing. « Remettre à zéro »
 * clears the counts and the keys added, the test going on.
 */
export class ButtonsComponent extends EnhancedComponent {
    static template = xml`
        <div class="devres__buttons">
            <div class="devres__card">
                <div class="devres__card-header">
                    <span class="devres__card-title" t-esc="t('resources.buttons.heading')"/>
                </div>
                <div t-if="state.info === undefined" class="devres__reading">…</div>
                <p t-elif="state.info === null" class="devres__reading" t-esc="na"/>
                <t t-else="">
                    <t t-foreach="keyRows" t-as="row" t-key="row.key">
                        <ResourceRowComponent row="row" onGrant.bind="noGrant"/>
                    </t>
                    <p class="devres__note" t-esc="t('resources.buttons.detect_note')"/>
                    <details t-if="state.info.devices.length" class="devres__buttons-devices">
                        <summary class="devres__buttons-summary devres__row-label" t-esc="devicesTitle"/>
                        <section t-foreach="deviceViews" t-as="d" t-key="d.key" class="devres__camera devres__buttons-device"
                                 t-att-aria-labelledby="d.titleId">
                            <span class="devres__camera-title devres__row-value" t-att-id="d.titleId" t-esc="d.name"/>
                            <t t-foreach="d.rows" t-as="row" t-key="row.key">
                                <ResourceRowComponent row="row" onGrant.bind="noGrant"/>
                            </t>
                        </section>
                    </details>
                </t>
            </div>
            <section class="devres__card devres__key-test" aria-labelledby="devres-key-test-title">
                <div class="devres__card-header">
                    <span class="devres__card-title" id="devres-key-test-title" t-esc="t('resources.buttons.test_heading')"/>
                </div>
                <p class="devres__note" id="devres-key-test-note" t-esc="testNote"/>
                <div class="devres__key-actions">
                    <button type="button" class="devres__hw-action devres__key-toggle"
                            aria-describedby="devres-key-test-note" t-on-click="onToggle"
                            t-esc="state.testing ? t('resources.buttons.stop') : t('resources.buttons.start')"/>
                    <button type="button" class="devres__hw-action devres__key-reset"
                            t-att-disabled="!anyPress" t-on-click="onReset"
                            t-esc="t('resources.buttons.reset')"/>
                </div>
                <p class="devres__row-value devres__key-score" t-esc="scoreText"/>
                <ul class="devres__keys" t-att-aria-label="t('resources.buttons.grid')">
                    <li t-foreach="tiles" t-as="tile" t-key="tile.id" class="devres__key"
                        t-att-class="{'devres__key--seen': tile.seen, 'devres__key--down': tile.down}"
                        t-att-data-key="tile.id">
                        <span class="devres__key-name devres__row-value" t-esc="tile.label"/>
                        <span class="devres__key-state devres__row-label" t-esc="tile.state"/>
                    </li>
                </ul>
                <p class="devres__row-value devres__key-last" role="status" t-esc="state.last or ''"/>
                <p t-if="state.failure" class="devres__note devres__key-failure" role="status" t-esc="failureText"/>
                <p class="devres__note" t-esc="t('resources.buttons.power_note')"/>
                <p class="devres__note" t-esc="t('resources.buttons.back_note')"/>
                <p class="devres__note" t-esc="t('resources.buttons.headset_note')"/>
            </section>
        </div>
    `;

    static components = { ResourceRowComponent };
    static props = ["active"];

    private unmounted = false;
    private active = false;
    /** Number of the native run whose events count; 0 when none. */
    private run = 0;
    private handles: PluginListenerHandle[] = [];
    /** Releases the root's Back while the test counts it; null when not held. */
    private releaseBack: (() => void) | null = null;
    /** Bumped by each read: an older read never replaces a newer one. */
    private readSeq = 0;
    private loggedFailures = new Set<string>();
    private feed = new LiveFeed({
        start: () => this.startTest(),
        stop: () => this.stopTest(),
    });

    setup() {
        this.state = useState({
            /** undefined while the first read runs, null when it failed. */
            info: undefined as ButtonsResult | null | undefined,
            testing: false,
            presses: {} as Record<string, Press>,
            /** Keys pressed during the test that the base tiles lack, in the order first pressed. */
            extra: [] as TileId[],
            /** What the last press was, said by the status line. */
            last: null as string | null,
            failure: null as TestFailure | null,
        });

        onMounted(() => {
            this.active = !!(this.props as { active: boolean }).active;
            void this.read();
        });
        onWillUpdateProps((next: { active: boolean }) => this.setActive(!!next.active));
        onWillUnmount(() => {
            this.unmounted = true;
            this.state.testing = false;
            void this.feed.set(false);
        });
    }

    // ── Keys ─────────────────────────────────────────────────────────────────

    /** Reads the keys and devices; a failed read keeps a reading already shown. */
    private async read(): Promise<void> {
        const seq = ++this.readSeq;
        let info: ButtonsResult | null;
        try {
            info = await HardwarePlugin.getButtons();
        } catch (e) {
            this.logOnce("read", e);
            info = null;
        }
        if (this.unmounted || seq !== this.readSeq) return;
        if (info) this.state.info = info;
        else if (this.state.info === undefined) this.state.info = null;
    }

    /** Active again: reads the keys again. The test is left alone either way, the power key pausing the app. */
    private setActive(on: boolean): void {
        if (on === this.active || this.unmounted) return;
        this.active = on;
        if (on) void this.read();
    }

    // ── Test ─────────────────────────────────────────────────────────────────

    /** « Démarrer le test » starts it with every count at zero; « Arrêter le test » stops it. */
    async onToggle(): Promise<void> {
        if (this.state.testing) {
            this.state.testing = false;
            await this.feed.set(false);
            return;
        }
        this.state.failure = null;
        this.clearPresses();
        this.state.testing = true;
        await this.feed.set(true);
    }

    /** « Remettre à zéro »: the counts and the keys added go; a running test goes on. */
    onReset(): void {
        this.clearPresses();
    }

    private clearPresses(): void {
        this.state.presses = {};
        this.state.extra = [];
        this.state.last = null;
    }

    /** LiveFeed start: listens, runs the native test, then takes Back over from the root. */
    private async startTest(): Promise<boolean> {
        if (this.unmounted || !this.state.testing) return false;
        try {
            this.handles.push(await HardwarePlugin.addListener("keyPress", (ev) => this.onKey(ev)));
            this.handles.push(await HardwarePlugin.addListener("screenPower", (ev) => this.onScreen(ev)));
            this.handles.push(await HardwarePlugin.addListener("keyTestEnded", (ev) => this.onEnded(ev)));
            const r = await HardwarePlugin.startKeyTest();
            this.run = r.test;
        } catch (e) {
            this.logOnce("test", e);
            await this.dropListeners();
            if (!this.unmounted) {
                this.state.failure = "unavailable";
                this.state.testing = false;
            }
            void this.feed.set(false);
            return false;
        }
        try {
            this.handles.push(await App.addListener("backButton", () => this.onBack()));
            this.releaseBack = blockBack();
        } catch (e) {
            // Back keeps going back; the other keys are tested all the same
            this.logOnce("back", e);
        }
        return true;
    }

    /** LiveFeed stop: forgets the run, gives Back back, stops the native test and the listeners. */
    private async stopTest(): Promise<void> {
        this.run = 0;
        this.releaseBack?.();
        this.releaseBack = null;
        if (!this.unmounted) this.state.presses = released(this.state.presses);
        await Promise.allSettled([HardwarePlugin.stopKeyTest(), this.dropListeners()]);
    }

    private async dropListeners(): Promise<void> {
        await Promise.allSettled(this.handles.splice(0).map((h) => h.remove()));
    }

    private onKey(ev: KeyPressEvent): void {
        if (this.unmounted || ev.test !== this.run) return;
        const id = tileOf(ev.key, ev.keyCode);
        const before: Press | undefined = this.state.presses[id];
        const after = pressed(before, ev.action, ev.repeat);
        this.note(id, after);
        if (after.count !== (before?.count ?? 0)) {
            this.state.last = this.t("resources.buttons.last", { key: this.tileLabel(id), count: this.countText(after.count) });
        }
    }

    private onScreen(ev: ScreenPowerEvent): void {
        if (this.unmounted || ev.test !== this.run) return;
        this.note("power", tapped(this.state.presses.power));
        this.state.last = this.t(`resources.buttons.last_power_${ev.screen}`);
    }

    /** Back while the test runs: counted, and the root's listener, blocked, does not go back. */
    private onBack(): void {
        if (this.unmounted || this.run === 0) return;
        const after = tapped(this.state.presses.back);
        this.note("back", after);
        this.state.last = this.t("resources.buttons.last", { key: this.tileLabel("back"), count: this.countText(after.count) });
    }

    /** Stores a tile's press, adding the tile when the base grid lacks it. */
    private note(id: TileId, press: Press): void {
        this.state.presses = { ...this.state.presses, [id]: press };
        const extra: TileId[] = this.state.extra;
        if (!this.baseTiles.includes(id) && !extra.includes(id)) this.state.extra = [...extra, id];
    }

    /** A test that ended by itself: stopped, with the reason said. */
    private onEnded(ev: KeyTestEndedEvent): void {
        if (this.unmounted || ev.test !== this.run) return;
        this.state.failure = ev.reason;
        this.state.testing = false;
        void this.feed.set(false);
    }

    private logOnce(kind: string, e: unknown): void {
        if (this.loggedFailures.has(kind)) return;
        this.loggedFailures.add(kind);
        console.warn(`[resources] buttons ${kind} unavailable:`, e);
    }

    /** The rows have no permission button: nothing to grant. */
    noGrant(): void {}

    // ── View ─────────────────────────────────────────────────────────────────

    get na(): string {
        return this.t("resources.unavailable");
    }

    get testNote(): string {
        return this.t("resources.buttons.test_note", { min: KEY_TEST_MAX_MIN });
    }

    private get keys(): ButtonsResult["keys"] | null {
        const info: ButtonsResult | null | undefined = this.state.info;
        return info ? info.keys : null;
    }

    private get baseTiles(): TileId[] {
        return baseTiles(this.keys);
    }

    get keyRows(): ResourceRow[] {
        const keys = this.keys;
        const answered = !!keys && Object.values(keys).some((v) => v !== null);
        const present = presentKeys(keys);
        const rows: ResourceRow[] = [{
            key: "present",
            label: this.t("resources.buttons.present"),
            value: !answered ? this.na : present.length ? this.keyList(present) : this.t("resources.buttons.none"),
            stack: present.length > 0,
        }];
        const absent = absentKeys(keys);
        if (absent.length) {
            rows.push({ key: "absent", label: this.t("resources.buttons.absent"), value: this.keyList(absent), stack: true });
        }
        return rows;
    }

    get devicesTitle(): string {
        const info: ButtonsResult = this.state.info;
        return this.t("resources.buttons.devices", { n: info.devices.length });
    }

    get deviceViews(): DeviceView[] {
        const info: ButtonsResult = this.state.info;
        return info.devices.map((d, i) => ({
            key: `${d.id}-${i}`,
            titleId: `devres-input-${i}`,
            name: d.name || this.t("resources.buttons.device_unnamed", { id: d.id }),
            rows: this.deviceRows(d),
        }));
    }

    private deviceRows(d: InputDeviceInfo): ResourceRow[] {
        const rows: ResourceRow[] = [{
            key: "sources",
            label: this.t("resources.buttons.sources"),
            value: d.sources.length
                ? d.sources.map((s) => this.t(`resources.buttons.source.${s}`)).join(", ")
                : this.t("resources.buttons.source_none"),
        }, {
            key: "keys",
            label: this.t("resources.buttons.device_keys"),
            value: d.keys.length ? this.keyList(d.keys) : this.t("resources.buttons.device_keys_none"),
            stack: d.keys.length > 0,
        }];
        if (d.keyboardType) {
            rows.push({
                key: "keyboard",
                label: this.t("resources.buttons.keyboard"),
                value: this.t(`resources.buttons.keyboard.${d.keyboardType}`),
            });
        }
        if (d.external !== null) {
            rows.push({
                key: "external",
                label: this.t("resources.buttons.link"),
                value: this.t(d.external ? "resources.buttons.link.external" : "resources.buttons.link.builtin"),
            });
        }
        return rows;
    }

    get tiles(): TileView[] {
        const presses: Record<string, Press> = this.state.presses;
        return gridTiles(this.baseTiles, this.state.extra).map((id) => {
            const p = presses[id];
            return {
                id,
                label: this.tileLabel(id),
                state: this.tileState(p),
                seen: (p?.count ?? 0) > 0,
                down: !!p?.down,
            };
        });
    }

    get anyPress(): boolean {
        return Object.keys(this.state.presses).length > 0;
    }

    get scoreText(): string {
        const tiles = gridTiles(this.baseTiles, this.state.extra);
        return this.t("resources.buttons.score", { seen: seenCount(tiles, this.state.presses), total: tiles.length });
    }

    get failureText(): string {
        return this.t(`resources.buttons.failed.${this.state.failure as TestFailure}`, { min: KEY_TEST_MAX_MIN });
    }

    private tileLabel(id: TileId): string {
        const code = tileCode(id);
        return code === null ? this.t(`resources.buttons.key.${id}`) : this.t("resources.buttons.key_code", { code });
    }

    private tileState(p: Press | undefined): string {
        if (p?.down) return this.t(p.held ? "resources.buttons.held" : "resources.buttons.down");
        if (p && p.count > 0) return `${this.t("resources.buttons.seen")} · ${this.countText(p.count)}`;
        return this.t("resources.buttons.idle");
    }

    private countText(n: number): string {
        return this.t(n === 1 ? "resources.buttons.count_one" : "resources.buttons.count_other", { count: n });
    }

    private keyList(keys: readonly ButtonKey[]): string {
        return keys.map((k) => this.t(`resources.buttons.key.${k}`)).join(", ");
    }
}
