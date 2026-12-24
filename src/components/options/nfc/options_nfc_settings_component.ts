import { useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import { getNfcSettings, setNfcSetting } from "../../../services/nfc/nfcSettings";
import { syncCardAlias } from "../../../services/nfc/cardAlias";
import type { NfcSettingKey } from "../../../services/nfc/nfcSettings";

const BREADCRUMBS = [
	{ label: "Options", url: "/options" },
	{ label: "NFC", url: "/options/nfc" },
];

/**
 * NFC settings: one switch per NfcSettingKey, in the order getNfcSettings()
 * lists them, labelled `nfc.setting.<key>`. The templates and history
 * switches, and their labels, cover the QR codes too. Each change is stored at
 * once; the tool screen reads them when it mounts, and the tool switch
 * also sets the card alias (syncCardAlias), which its hint
 * (`nfc.setting.tool_hint`) describes. Reached from the gear button of the
 * NFC cards screen, shown even when the tool is off. The section ends with a
 * link to the file transfer settings (/options/nfc_transfer_settings).
 */
export class OptionsNfcSettingsComponent extends EnhancedComponent {
	static template = xml`
    <div id="options-nfc-settings-component">
      <HeadingComponent title="t('heading.nfc_settings')" breadcrumbs="breadcrumbs" />
      <section class="nfc__section">
        <p class="nfc__hint" t-esc="t('nfc.settings_hint')" />
        <t t-foreach="keys" t-as="key" t-key="key">
          <label class="options-check">
            <input type="checkbox" t-att-checked="state.settings[key]"
                   t-on-change="(ev) => this.onToggle(key, ev)" />
            <span t-esc="t('nfc.setting.' + key)" />
          </label>
          <p class="options-check__hint" t-if="key === 'tool'" t-esc="t('nfc.setting.tool_hint')" />
        </t>
        <button type="button" id="nfc-transfer-settings-link" class="nfc__btn nfc__settings-link"
                t-on-click="openTransferSettings" t-esc="t('nfc_transfer.settings.link')" />
      </section>
    </div>
  `;

	static components = { HeadingComponent };

	get breadcrumbs() {
		return BREADCRUMBS;
	}

	get keys(): NfcSettingKey[] {
		return Object.keys(this.state.settings) as NfcSettingKey[];
	}

	setup() {
		this.state = useState({ settings: getNfcSettings() });
	}

	onToggle(key: NfcSettingKey, ev: Event): void {
		const on = (ev.target as HTMLInputElement).checked;
		setNfcSetting(key, on);
		this.state.settings[key] = on;
		if (key === "tool") void syncCardAlias(on);
	}

	openTransferSettings(): void {
		this.navigate("/options/nfc_transfer_settings");
	}
}
