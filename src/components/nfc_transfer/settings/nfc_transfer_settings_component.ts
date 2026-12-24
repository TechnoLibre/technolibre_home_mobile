import { onMounted, useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import { getCurrentLocale } from "../../../i18n";
import { NfcTransferPlugin, nfcTransferAvailable } from "../../../plugins/nfcTransferPlugin";
import {
	MAX_DEVICE_BYTES,
	MAX_RECEIVE_CHOICES,
	THRESHOLD_CHOICES,
	cutUtf8,
	getTransferSettings,
	setTransferSetting,
} from "../../../services/nfcTransfer/transferSettings";
import { formatBytes } from "../../../utils/formatBytes";

interface SizeChoice {
	value: number;
	label: string;
}

/**
 * Settings of the NFC file transfer (services/nfcTransfer/transferSettings):
 * the Wi-Fi Direct threshold and the largest file accepted, each a select
 * of its fixed choices labelled by formatBytes in the app's language; the
 * device check; the name announced to the other phone. Each change is
 * stored at once; the transfer screens read the values when they start.
 * The name field's placeholder is the phone's own name from getStatus on
 * Android, empty elsewhere or when the status is refused.
 */
export class NfcTransferSettingsComponent extends EnhancedComponent {
	static template = xml`
    <div id="nfc-transfer-settings-component">
      <HeadingComponent title="t('heading.nfc_transfer_settings')" breadcrumbs="breadcrumbs" />
      <section class="nfc-transfer-settings">
        <label class="nfc-transfer-settings__label" for="nfc-transfer-threshold"
               t-esc="t('nfc_transfer.settings.threshold')" />
        <select id="nfc-transfer-threshold" class="nfc-transfer-settings__select"
                t-on-change="(ev) => this.onChoice('threshold', ev)">
          <t t-foreach="thresholds" t-as="opt" t-key="opt.value">
            <option t-att-value="opt.value" t-att-selected="opt.value === state.settings.threshold"
                    t-esc="opt.label" />
          </t>
        </select>
        <p class="nfc-transfer-settings__hint" t-esc="t('nfc_transfer.settings.threshold_hint')" />

        <label class="nfc-transfer-settings__label" for="nfc-transfer-max"
               t-esc="t('nfc_transfer.settings.max')" />
        <select id="nfc-transfer-max" class="nfc-transfer-settings__select"
                t-on-change="(ev) => this.onChoice('maxReceive', ev)">
          <t t-foreach="maxima" t-as="opt" t-key="opt.value">
            <option t-att-value="opt.value" t-att-selected="opt.value === state.settings.maxReceive"
                    t-esc="opt.label" />
          </t>
        </select>

        <label class="options-check">
          <input type="checkbox" id="nfc-transfer-verify" t-att-checked="state.settings.verifyDevice"
                 t-on-change="onVerify" />
          <span t-esc="t('nfc_transfer.settings.verify')" />
        </label>
        <p class="options-check__hint" t-esc="t('nfc_transfer.settings.verify_hint')" />

        <label class="nfc-transfer-settings__label" for="nfc-transfer-name"
               t-esc="t('nfc_transfer.settings.name')" />
        <input type="text" id="nfc-transfer-name" class="nfc-transfer-settings__input"
               t-att-value="state.settings.deviceName" t-att-placeholder="state.placeholder"
               t-on-input="onName" />
        <p class="nfc-transfer-settings__hint" t-esc="t('nfc_transfer.settings.name_hint')" />
      </section>
    </div>
  `;

	static components = { HeadingComponent };

	get breadcrumbs() {
		return [
			{ label: "Options", url: "/options" },
			{ label: "NFC", url: "/options/nfc" },
			{ label: this.t("heading.nfc_settings"), url: "/options/nfc_settings" },
		];
	}

	get thresholds(): SizeChoice[] {
		return this.choices(THRESHOLD_CHOICES);
	}

	get maxima(): SizeChoice[] {
		return this.choices(MAX_RECEIVE_CHOICES);
	}

	setup() {
		this.state = useState({ settings: getTransferSettings(), placeholder: "" });
		onMounted(() => void this.loadPlaceholder());
	}

	private choices(values: readonly number[]): SizeChoice[] {
		const lang = getCurrentLocale();
		return values.map((value) => ({ value, label: formatBytes(value, lang) }));
	}

	private async loadPlaceholder(): Promise<void> {
		if (!nfcTransferAvailable()) return;
		try {
			const status = await NfcTransferPlugin.getStatus();
			this.state.placeholder = status.deviceName ?? "";
		} catch {
			// A removed or failing plugin leaves the field without a hint.
		}
	}

	onChoice(key: "threshold" | "maxReceive", ev: Event): void {
		const value = Number((ev.target as HTMLSelectElement).value);
		setTransferSetting(key, value);
		this.state.settings = getTransferSettings();
	}

	onVerify(ev: Event): void {
		const on = (ev.target as HTMLInputElement).checked;
		setTransferSetting("verifyDevice", on);
		this.state.settings.verifyDevice = on;
	}

	/**
	 * Stores the name on every keystroke. The field keeps what is typed
	 * (spaces included) up to MAX_DEVICE_BYTES; past it, the field is cut
	 * back, so it never shows more than what the other phone receives.
	 * state.settings.deviceName is not updated, so a render never moves
	 * the caret.
	 */
	onName(ev: Event): void {
		const input = ev.target as HTMLInputElement;
		const cut = cutUtf8(input.value, MAX_DEVICE_BYTES);
		if (cut !== input.value) input.value = cut;
		setTransferSetting("deviceName", cut);
	}
}
