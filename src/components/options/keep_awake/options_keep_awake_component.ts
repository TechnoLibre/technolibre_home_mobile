import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";
import type { EventBus } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { Events } from "../../../constants/events";
import { KeepAwakePlugin } from "../../../plugins/keepAwakePlugin";
import { useFeatureSection } from "../../../utils/featureSection";
import { useOptionsFold, type OptionsFold } from "../fold/optionsFold";
import { OptionsIconComponent } from "../optionsIcons";
import {
    applyDeckSleepChange,
    deckSleepEffects,
    storedWakeOnKeyPress,
} from "../../../services/deckSleepCoupling";
import { loadDeckPowerOptions } from "../../../services/streamDeckPowerOptions";

/** localStorage key of the screen-on flag, "true" when on; the Options status reads it too. */
export const KEEP_AWAKE_STORAGE_KEY = "options.keepAwake.enabled";

/**
 * Single-toggle option: prevent the phone from going to sleep. Backed
 * by FLAG_KEEP_SCREEN_ON on the activity window — Android keeps the
 * screen on while the flag is set, and by extension the USB host
 * remains at full power so connected Stream Decks don't dim with the
 * screen timeout.
 *
 * The toggle persists in localStorage so the preference survives an
 * app restart; on mount we re-apply the saved value.
 */
export class OptionsKeepAwakeComponent extends EnhancedComponent {
    static template = xml`
        <li id="keep-awake" class="options-list__item options-fold" t-att-class="{ 'options-fold--open': state.expanded }" t-att-hidden="props.hidden">
          <div class="options-fold__header" role="button" tabindex="0"
               t-att-aria-expanded="state.expanded ? 'true' : 'false'" aria-controls="options-keep-awake__body"
               t-on-click="() => this.fold.toggle()" t-on-keydown="(ev) => this.fold.onKey(ev)">
            <t t-slot="icon"/>
            <span class="options-fold__title" t-esc="t('section.sleep')"/>
            <span t-if="props.status" class="options-fold__status" t-esc="props.status"/>
            <span class="options-fold__chevron" aria-hidden="true"><OptionsIconComponent name="'chevron'"/></span>
          </div>
          <t t-slot="aside"/>
          <div t-if="state.expanded" id="options-keep-awake__body" class="options-fold__body options-camera-stream__body">
            <p class="options-fold__intro" t-esc="t('options.intro.keep-awake')"/>
            <div class="options-camera-stream__setting">
              <label class="options-check">
                <input type="checkbox"
                       t-att-checked="state.enabled"
                       t-on-change="onToggle" />
                <t t-esc="t('sleep.screen_on')"/>
              </label>
              <p class="options-check__hint"
                 t-esc="t('sleep.screen_on_hint')"/>
            </div>
            <div class="options-camera-stream__setting">
              <label class="options-check">
                <input type="checkbox"
                       t-att-checked="state.deckEnabled"
                       t-on-change="onToggleDeck" />
                <t t-esc="t('sleep.deck_awake')"/>
              </label>
              <p class="options-check__hint"
                 t-esc="t('sleep.deck_awake_hint')"/>
              <p t-if="state.notice"
                 class="options-check__hint"
                 t-esc="state.notice"/>
            </div>
            <t t-if="state.error">
              <p class="options-camera-stream__error" t-esc="state.error" />
            </t>
          </div>
        </li>
    `;

    static components = { OptionsIconComponent };

    state = useState({
        expanded: false,
        enabled: false,
        // "Keep the Stream Deck lit during sleep", i.e. wake-on-key-press;
        // stored apart from the screen-on flag above.
        deckEnabled: false,
        // Line saying why the Stream Deck keepAwake option was turned on.
        notice: "",
        error: "",
    });

    private _deckListener?: (e: any) => void;

    /** Undefined where the component runs without an Owl env (tests). */
    private get _bus(): EventBus | undefined {
        return this.env?.eventBus;
    }

    fold!: OptionsFold;

    setup(): void {
        this.fold = useOptionsFold("keep-awake", {
            isOpen: () => this.state.expanded,
            setOpen: (open) => { this.state.expanded = open; },
        });
        useFeatureSection("keep-awake", () => this.fold.open(false));
        // Mirrors wake-on-key-press however it changes, including the
        // Stream Deck section turning it off along with keepAwake.
        this._deckListener = (e: any) => {
            this.state.deckEnabled = !!e?.detail?.enabled;
        };
        this._bus?.addEventListener(Events.STREAMDECK_KEEP_AWAKE, this._deckListener);
        onWillUnmount(() => {
            if (this._deckListener) {
                this._bus?.removeEventListener(
                    Events.STREAMDECK_KEEP_AWAKE, this._deckListener,
                );
            }
        });
        onMounted(async () => {
            try {
                const stored = localStorage.getItem(KEEP_AWAKE_STORAGE_KEY);
                const want = stored === "true";
                this.state.enabled = want;
                if (want) {
                    // Re-apply on app start so the flag survives a reboot.
                    await KeepAwakePlugin.setEnabled({ enabled: true });
                }
                // Shown as stored; app boot (restoreDeckSleepAtBoot)
                // arms the plugin and keeps it coupled with keepAwake.
                this.state.deckEnabled = storedWakeOnKeyPress();
            } catch (e) {
                this.state.error = e instanceof Error ? e.message : String(e);
            }
        });
    }

    toggle(): void {
        this.fold.toggle();
    }

    /** Stores and shows the state the plugin answers once the window flag
     *  is applied. A refused or failed change puts the box back by hand,
     *  as onToggleDeck does: an unchanged state renders nothing. */
    async onToggle(ev: Event): Promise<void> {
        const box = ev.target as HTMLInputElement;
        const checked = box.checked;
        this.state.error = "";
        try {
            const r = await KeepAwakePlugin.setEnabled({ enabled: checked });
            this.state.enabled = r.enabled;
            localStorage.setItem(KEEP_AWAKE_STORAGE_KEY, r.enabled ? "true" : "false");
            this._bus?.trigger(Events.OPTIONS_STATUS_CHANGED, {});
        } catch (e) {
            this.state.error = e instanceof Error ? e.message : String(e);
            this.state.enabled = !checked;
        }
        box.checked = this.state.enabled;
    }

    /** Turning it on first turns on the Stream Deck keepAwake power
     *  option it depends on (deckSleepCoupling), and says so; when that
     *  option stays off, this one does too and the error says why. The
     *  checkbox is set back by hand: an unchanged state renders nothing. */
    async onToggleDeck(ev: Event): Promise<void> {
        const box = ev.target as HTMLInputElement;
        const checked = box.checked;
        this.state.error = "";
        this.state.notice = "";
        try {
            const power = await loadDeckPowerOptions();
            const r = await applyDeckSleepChange(
                { wakeOnKeyPress: this.state.deckEnabled, keepAwake: power.keepAwake },
                { setting: "wakeOnKeyPress", enabled: checked },
                deckSleepEffects(this._bus),
            );
            this.state.deckEnabled = r.settings.wakeOnKeyPress;
            if (r.notice) this.state.notice = this.t(r.notice);
            if (r.coupledError) this.state.error = r.coupledError;
        } catch (e) {
            this.state.error = e instanceof Error ? e.message : String(e);
            this.state.deckEnabled = !checked;
        }
        box.checked = this.state.deckEnabled;
    }
}
