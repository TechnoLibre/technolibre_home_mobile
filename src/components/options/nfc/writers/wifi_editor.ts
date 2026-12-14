import { useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../../js/enhancedComponent";
import type { WifiConfig } from "../../../../services/card/content";
import { isRawHexKey } from "../../../../services/card/writers/wifi";
import type { WifiDraft } from "../../../../services/card/writers/wifi";

/** One choice of the security radio group. */
export interface WifiSecurityChoice {
	id: WifiConfig["security"];
	label: string;
}

/** Numbers the editors, so two Wi-Fi contents keep separate radio groups. */
let editorCount = 0;

/**
 * Editor of the Wi-Fi writer: the network name, its security (WPA/WPA2,
 * WPA3 or none; WEP only for a draft that already is WEP), the password
 * with a show/hide button, and the hidden-network box. The password field
 * is left out for an open network; a 64-hex-digit WPA key gets a warning.
 * It mutates `props.draft` in place and owns only whether the password is
 * shown.
 */
export class WifiWriterEditor extends EnhancedComponent {
	static template = xml`
    <div class="nfc-card nfc-wifi-editor">
      <label class="nfc-write__label">
        <span t-esc="t('nfc.wifi.ssid')" />
        <input type="text" class="nfc-wifi__ssid" autocapitalize="off" autocomplete="off" spellcheck="false"
               t-att-value="props.draft.ssid" t-on-input="(ev) => this.setSsid(ev.target.value)" />
      </label>
      <fieldset class="nfc-wifi__security">
        <legend t-esc="t('nfc.wifi.security')" />
        <t t-foreach="securities" t-as="choice" t-key="choice.id">
          <label class="options-check">
            <input type="radio" t-att-name="radioName" t-att-value="choice.id"
                   t-att-checked="props.draft.security === choice.id"
                   t-on-change="() => this.setSecurity(choice.id)" />
            <span t-esc="choice.label" />
          </label>
        </t>
      </fieldset>
      <div class="nfc-wifi__password-row" t-if="props.draft.security !== 'open'">
        <label class="nfc-write__label">
          <span t-esc="t('nfc.wifi.password')" />
          <input t-att-type="state.shown ? 'text' : 'password'" class="nfc-wifi__password"
                 autocapitalize="off" autocomplete="off" spellcheck="false"
                 t-att-value="props.draft.password" t-on-input="(ev) => this.setPassword(ev.target.value)" />
        </label>
        <button type="button" class="nfc__icon-btn nfc-wifi__eye"
                t-att-aria-label="t('nfc.wifi.show_password')"
                t-att-aria-pressed="state.shown ? 'true' : 'false'" t-on-click="toggleShown">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        </button>
      </div>
      <p class="nfc__hint" role="status" t-if="rawHexKey" t-esc="t('nfc.wifi.hex_key')" />
      <label class="options-check">
        <input type="checkbox" t-att-checked="props.draft.hidden"
               t-on-change="(ev) => this.setHidden(ev.target.checked)" />
        <span t-esc="t('nfc.wifi.hidden')" />
      </label>
    </div>
  `;

	static props = {
		draft: Object,
		ctx: Object,
	};

	/** `name` of this editor's radio buttons, unique per editor instance. */
	radioName = "";

	setup() {
		this.radioName = `nfc-wifi-security-${++editorCount}`;
		this.state = useState({ shown: false });
	}

	private get draft(): WifiDraft {
		return this.props.draft;
	}

	/** WPA/WPA2, WPA3 and none; WEP too when the draft already is WEP. */
	get securities(): WifiSecurityChoice[] {
		const choices: WifiSecurityChoice[] = [
			{ id: "wpa", label: this.t("card.wifi.sec.wpa") },
			{ id: "sae", label: this.t("card.wifi.sec.sae") },
			{ id: "open", label: this.t("card.wifi.sec.open") },
		];
		if (this.draft.security === "wep") choices.push({ id: "wep", label: this.t("card.wifi.sec.wep") });
		return choices;
	}

	get rawHexKey(): boolean {
		return isRawHexKey(this.draft);
	}

	/** Stores the name as typed; the writer trims it when composing. */
	setSsid(value: string): void {
		this.draft.ssid = value;
	}

	setSecurity(security: WifiConfig["security"]): void {
		this.draft.security = security;
	}

	/** Stores the password exactly as typed: spaces belong to it. */
	setPassword(value: string): void {
		this.draft.password = value;
	}

	setHidden(hidden: boolean): void {
		this.draft.hidden = hidden;
	}

	toggleShown(): void {
		this.state.shown = !this.state.shown;
	}
}
