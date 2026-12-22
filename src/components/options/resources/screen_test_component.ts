import { useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { ScreenTestLayerComponent } from "./screen_test_layer_component";
import { SCREEN_TESTS, untouchedText } from "./screen_test_view";
import type { ScreenTestId, ScreenTestResult } from "./screen_test_view";

interface ScreenTestState {
    /** The test whose layer shows; null when none. */
    mode: ScreenTestId | null;
    /** The last result of each test run since the card mounted. */
    results: Partial<Record<ScreenTestId, ScreenTestResult>>;
}

/**
 * The « Test de l'écran » card of Options › Ressources › Écran: one
 * button per test of SCREEN_TESTS (dead pixels, touch grid, OLED burn-in,
 * multi-touch), each opening a ScreenTestLayerComponent over the whole
 * screen, one at a time, and under each its last result, in a live region
 * (role=status) that is always in the card, so its change is announced.
 * A note says the grid and multi-touch need TalkBack paused, since
 * TalkBack takes the touches they read.
 *
 * The page's `active` turning false leaves an open layer alone: the layer
 * follows the app's pause and resume itself. The card's removal (the
 * section closed) removes the layer, which gives the bars and the screen
 * back.
 */
export class ScreenTestComponent extends EnhancedComponent {
    static template = xml`
        <section class="devres__card devres__screen-test" aria-labelledby="devres-screen-test-title">
            <div class="devres__card-header">
                <span id="devres-screen-test-title" class="devres__card-title" t-esc="t('resources.screen_test.title')"/>
            </div>
            <p class="devres__note" t-esc="t('resources.screen_test.talkback_note')"/>
            <div class="devres__screen-tests">
                <div t-foreach="tests" t-as="id" t-key="id" class="devres__screen-test-row">
                    <button type="button" class="devres__test-action" t-att-data-screen-test="id"
                            t-on-click="() => this.open(id)" t-esc="label(id)"/>
                    <p class="devres__screen-result" role="status" t-att-data-result="id" t-esc="resultText(id)"/>
                </div>
            </div>
            <ScreenTestLayerComponent t-if="state.mode" mode="state.mode" onDone.bind="onDone"/>
        </section>
    `;

    static components = { ScreenTestLayerComponent };

    static props = ["active"];

    private s!: ScreenTestState;

    setup() {
        this.state = this.s = useState<ScreenTestState>({ mode: null, results: {} });
    }

    get tests(): readonly ScreenTestId[] {
        return SCREEN_TESTS;
    }

    label(id: ScreenTestId): string {
        return this.t(`resources.screen_test.test.${id}`);
    }

    /** A test button: opens that test's layer, unless one already shows. */
    open(id: ScreenTestId): void {
        if (this.s.mode !== null) return;
        this.s.mode = id;
    }

    /** The layer ended: keeps its result and removes it. */
    onDone(result: ScreenTestResult): void {
        this.s.results = { ...this.s.results, [result.mode]: result };
        this.s.mode = null;
    }

    /** What a test's last result says; empty before its first run. */
    resultText(id: ScreenTestId): string {
        const r = this.s.results[id];
        if (!r) return "";
        switch (r.mode) {
            case "pixels":
                return r.shown >= r.total
                    ? this.t("resources.screen_test.pixels.done", { total: r.total })
                    : this.t("resources.screen_test.pixels.stopped", { n: r.shown, total: r.total });
            case "oled":
                return this.t("resources.screen_test.oled.done");
            case "grid":
                return untouchedText(r.untouched, r.total);
            case "touch":
                return r.max === 1
                    ? this.t("resources.screen_test.touch.max_one", { max: r.max })
                    : this.t("resources.screen_test.touch.max_other", { max: r.max });
        }
    }
}
