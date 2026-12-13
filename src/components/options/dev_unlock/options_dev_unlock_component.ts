import { onMounted, onWillDestroy, useState, xml } from "@odoo/owl";
import { SecureStoragePlugin } from "capacitor-secure-storage-plugin";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { Events } from "../../../constants/events";
import { StorageConstants } from "../../../constants/storage";
import { OptionsIconComponent } from "../optionsIcons";

const CLICKS_REQUIRED = 10;
const RESET_DELAY_MS = 2000;

/**
 * The developer mode unlock row: ten taps, none more than RESET_DELAY_MS
 * after the previous one, fire Events.DEV_MODE_UNLOCKED and store
 * DEV_MODE_UNLOCKED_KEY; a write that fails unlocks this visit only. The
 * row counts down while tapped and is gone once the mode is unlocked. It
 * is not a setting, so it stays out of the Options registry.
 */
export class OptionsDevUnlockComponent extends EnhancedComponent {
	static template = xml`
    <li t-if="!state.devModeEnabled"
        id="dev-unlock"
        class="options-list__item options-list__item--dev-unlock"
        t-att-class="devUnlockClass"
        t-att-hidden="props.hidden"
        t-on-click="onDevModeClick">
      <OptionsIconComponent name="'unlock'"/>
      <span t-if="state.clicks === 0" t-esc="t('button.unlock_dev_mode')"/>
      <span t-else="" t-esc="CLICKS_REQUIRED - state.clicks"/>
    </li>
  `;

	static components = { OptionsIconComponent };

	CLICKS_REQUIRED = CLICKS_REQUIRED;

	state: any;
	_resetTimer: ReturnType<typeof setTimeout> | null = null;

	setup() {
		this.state = useState({ devModeEnabled: false, clicks: 0 });

		onMounted(async () => {
			try {
				const stored = await SecureStoragePlugin.get({ key: StorageConstants.DEV_MODE_UNLOCKED_KEY });
				if (stored.value === "true") this.state.devModeEnabled = true;
			} catch {
				// not set yet
			}
		});

		onWillDestroy(() => {
			if (this._resetTimer) clearTimeout(this._resetTimer);
		});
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
			this.state.devModeEnabled = true;
			this.eventBus.trigger(Events.DEV_MODE_UNLOCKED, {});
			try {
				await SecureStoragePlugin.set({
					key: StorageConstants.DEV_MODE_UNLOCKED_KEY,
					value: "true",
				});
			} catch {
				// Secure storage refused the write: the mode stays unlocked
				// for this visit only.
			}
			return;
		}

		this._resetTimer = setTimeout(() => {
			this.state.clicks = 0;
		}, RESET_DELAY_MS);
	}
}
