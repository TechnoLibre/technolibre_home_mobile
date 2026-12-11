import { useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { getNfcSettings } from "../../../services/nfc/nfcSettings";
import type { NfcSettings } from "../../../services/nfc/nfcSettings";
import { HeadingComponent } from "../../heading/heading_component";
import { QrReadPanelComponent } from "./qr_read_panel_component";

const BREADCRUMBS = [{ label: "Options", url: "/options" }];

export type QrPanel = "read" | "generate" | "history";

interface OptionsQrState {
	panel: QrPanel;
	/** The NFC switches, shared with QR codes: `history` keeps QR reads too. */
	settings: NfcSettings;
	/** Bumped after a read is stored, so a history shown reloads. */
	historyRevision: number;
}

/**
 * QR code screen: tabs in the style of the NFC tool (`nfc-write__segment`),
 * without its NFC adapter checks. The read panel stays mounted, hidden,
 * while another tab shows, so the last QR read survives a switch.
 */
export class OptionsQrComponent extends EnhancedComponent {
	static template = xml`
    <div id="options-qr-component">
      <HeadingComponent title="t('heading.qr')" breadcrumbs="breadcrumbs" />

      <div class="nfc-write__segments nfc__panels" role="tablist">
        <button type="button" role="tab" class="nfc-write__segment"
                t-att-class="{ 'nfc-write__segment--on': state.panel === 'read' }"
                t-att-aria-selected="state.panel === 'read' ? 'true' : 'false'"
                t-on-click="() => this.state.panel = 'read'" t-esc="t('qr.tab.read')" />
      </div>

      <div t-att-class="{ 'nfc__hidden': state.panel !== 'read' }">
        <QrReadPanelComponent settings="state.settings" onStored.bind="onStored" />
      </div>
    </div>
  `;

	static components = { HeadingComponent, QrReadPanelComponent };

	get breadcrumbs() {
		return BREADCRUMBS;
	}

	setup() {
		this.state = useState<OptionsQrState>({ panel: "read", settings: getNfcSettings(), historyRevision: 0 });
	}

	onStored(): void {
		this.state.historyRevision++;
	}
}
