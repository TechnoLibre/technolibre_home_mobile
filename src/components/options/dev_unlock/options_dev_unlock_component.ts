import { onMounted, onWillDestroy, useRef, useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { unlockDevMode } from "../../../services/options/devMode";
import { OptionsIconComponent } from "../optionsIcons";

const CLICKS_REQUIRED = 10;
const RESET_DELAY_MS = 2000;

/** Id of the row's `<li>`, and of the deep link `/options#dev-unlock`. */
export const DEV_UNLOCK_ROW_ID = "dev-unlock";

/**
 * The developer mode unlock row: ten touches of its button, none more than
 * RESET_DELAY_MS after the previous one, call unlockDevMode, which stores
 * the key and fires Events.DEV_MODE_UNLOCKED. The button counts down while
 * touched; its accessible name stays « Activer mode dev » while it shows
 * a bare number, and a status region beside it says how many touches are
 * left. The Options page mounts the row only while developer mode is off,
 * so it never reads the mode itself. Mounted under the hash `#dev-unlock`,
 * where the developer page returns once the mode is off, its button takes
 * the focus. It is not a setting, so it stays out of the Options registry.
 */
export class OptionsDevUnlockComponent extends EnhancedComponent {
	static template = xml`
    <li id="dev-unlock"
        class="options-list__item options-list__item--dev-unlock"
        t-att-class="devUnlockClass"
        t-att-hidden="props.hidden">
      <button type="button" class="options-dev-unlock__button" t-ref="button" t-on-click="onDevModeClick"
              t-att-aria-label="state.clicks === 0 ? undefined : t('button.unlock_dev_mode')">
        <OptionsIconComponent name="'unlock'"/>
        <span t-if="state.clicks === 0" t-esc="t('button.unlock_dev_mode')"/>
        <span t-else="" t-esc="CLICKS_REQUIRED - state.clicks"/>
      </button>
      <span class="sr-only" role="status" t-esc="countdownText"/>
    </li>
  `;

	static components = { OptionsIconComponent };

	CLICKS_REQUIRED = CLICKS_REQUIRED;

	declare state: any;
	_resetTimer: ReturnType<typeof setTimeout> | null = null;

	setup() {
		this.state = useState({ clicks: 0 });
		const button = useRef("button");

		onMounted(() => {
			if (typeof window === "undefined" || window.location.hash !== "#dev-unlock") return;
			button.el?.focus({ preventScroll: true });
		});

		onWillDestroy(() => {
			if (this._resetTimer) clearTimeout(this._resetTimer);
		});
	}

	/** « Touchers restants : n » during a count, empty otherwise: a polite status a screen reader speaks at each touch. */
	get countdownText(): string {
		const c = this.state.clicks;
		return c === 0 ? "" : this.t("button.unlock_dev_mode_left", { count: CLICKS_REQUIRED - c });
	}

	get devUnlockClass(): string {
		const c = this.state.clicks;
		if (c === 0) return "";
		if (c >= CLICKS_REQUIRED - 1) return "dev-unlock--imminent";
		if (c >= CLICKS_REQUIRED - 3) return "dev-unlock--warning";
		return "dev-unlock--counting";
	}

	async onDevModeClick() {
		if (this._resetTimer) clearTimeout(this._resetTimer);

		this.state.clicks += 1;

		if (this.state.clicks >= CLICKS_REQUIRED) {
			this.state.clicks = 0;
			await unlockDevMode(this.eventBus);
			return;
		}

		this._resetTimer = setTimeout(() => {
			this.state.clicks = 0;
		}, RESET_DELAY_MS);
	}
}
