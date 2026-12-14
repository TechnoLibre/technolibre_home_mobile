import { useState, xml } from "@odoo/owl";

import { ConfirmResult, Dialog } from "@capacitor/dialog";

import { BiometryUtils } from "../../../utils/biometryUtils";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { Events } from "../../../constants/events";
import { StorageConstants } from "../../../constants/storage";
import { StorageGetResult, StorageUtils } from "../../../utils/storageUtils";

export class OptionsToggleBiometryComponent extends EnhancedComponent {
	static template = xml`
    <li id="biometry" class="options-list__item" t-att-hidden="props.hidden">
      <a data-options-primary="" href="#" role="button" t-att-aria-label="t('options.biometry')" t-on-click.stop.prevent="onBiometryClick">
        <t t-slot="icon"/>
        <span t-esc="t('options.biometry')"/>
      </a>
      <t t-slot="aside"/>
    </li>
  `;

	/** The stored choice, read once at setup; onBiometryClick waits for it. */
	enabledRead!: Promise<boolean>;

	/** Whether the device can use biometry is the Options registry's `available`: the page hides the row otherwise. */
	setup() {
		this.state = useState({ hasUserEnabledBiometry: undefined });
		this.enabledRead = this.checkHasUserEnabledBiometry().then((enabled) => {
			this.state.hasUserEnabledBiometry = enabled;
			return enabled;
		});
	}

	/**
	 * Offers to enable biometry when it is off, to disable it when it is on.
	 * A touch that comes before the stored choice is read waits for it, so
	 * the dialog never offers to enable a biometry already on.
	 */
	async onBiometryClick() {
		const enabled = this.state.hasUserEnabledBiometry ?? (await this.enabledRead);
		return enabled ? this.onDisableBiometryClick() : this.onEnableBiometryClick();
	}

	async onEnableBiometryClick() {
		this.toggleBiometry(
			this.t("dialog.title.enable_biometry"),
			this.t("dialog.biometry_info"),
			this.t("label.success"),
			this.t("message.biometry_enabled"),
			this.t("label.error"),
			this.t("message.biometry_failed"),
			true
		);
	}

	async onDisableBiometryClick() {
		this.toggleBiometry(
			this.t("dialog.title.disable_biometry"),
			this.t("dialog.biometry_info"),
			this.t("label.success"),
			this.t("message.biometry_disabled"),
			this.t("label.error"),
			this.t("message.biometry_failed"),
			false
		);
	}

	private async toggleBiometry(
		confirmTitle: string,
		confirmMessage: string,
		successTitle: string,
		successMessage: string,
		failureTitle: string,
		failureMessage: string,
		newIsBiometryEnabledValue: boolean
	) {
		const confirmResult: ConfirmResult = await Dialog.confirm({
			okButtonTitle: this.t("button.confirm"),
			cancelButtonTitle: this.t("button.cancel"),
			message: confirmMessage,
			title: confirmTitle
		});

		if (!confirmResult.value) {
			return;
		}

		const isBiometricAuthSuccessful: boolean = await BiometryUtils.authenticate({
			message: failureMessage,
			title: failureTitle
		});

		if (!isBiometricAuthSuccessful) {
			return;
		}

		await StorageUtils.setKeyValuePair(StorageConstants.BIOMETRY_ENABLED_STORAGE_KEY, newIsBiometryEnabledValue);

		this.state.hasUserEnabledBiometry = await this.checkHasUserEnabledBiometry();
		this.eventBus.trigger(Events.OPTIONS_STATUS_CHANGED, {});

		Dialog.alert({
			message: successMessage,
			title: successTitle
		});
	}

	private async checkHasUserEnabledBiometry(): Promise<boolean> {
		const result: StorageGetResult = await StorageUtils.getValueByKey<boolean>(StorageConstants.BIOMETRY_ENABLED_STORAGE_KEY);

		return result.isValid && result.value;
	}
}
