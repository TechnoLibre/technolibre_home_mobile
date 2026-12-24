import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";
import { App } from "@capacitor/app";
import type { PluginListenerHandle } from "@capacitor/core";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import {
	NfcTransferPlugin,
	failureOf,
	nfcTransferAvailable,
	type TransferStatus,
} from "../../../plugins/nfcTransferPlugin";
import { failureText } from "../../../services/nfcTransfer/failureText";

const BREADCRUMBS = [{ label: "Options", url: "/options" }];

/**
 * Entry of the NFC file transfer (/nfc_transfer): what this phone can do,
 * then the way to receive, to send and to the transfer settings.
 *
 * Off Android it only says so. On Android it reads getStatus on mount and
 * again on every app resume (the user may come back from the system NFC
 * settings); nothing but the settings button shows before the first answer.
 * Notes, in order: a build without the transfer, no NFC, NFC off (with a
 * button to the system settings). Receive and Send show once NFC is on;
 * Send is disabled when the phone cannot emulate a card, and stays enabled
 * with a note when another service may own the ERPLibre AID.
 */
export class NfcTransferHubComponent extends EnhancedComponent {
	static template = xml`
    <div id="nfc-transfer-hub-component">
      <HeadingComponent title="t('heading.nfc_transfer')" breadcrumbs="breadcrumbs" />
      <section class="nfc-transfer-hub">
        <div class="nfc-transfer-hub__toolbar">
          <button type="button" id="nfc-transfer-settings" class="nfc-transfer-hub__icon-btn"
                  t-att-aria-label="t('heading.nfc_transfer_settings')" t-on-click="openSettings">⚙</button>
        </div>
        <p class="nfc-transfer-hub__note" t-if="!state.native" t-esc="t('nfc_transfer.android_only')" />
        <p class="nfc-transfer-hub__note" t-elif="state.error" t-esc="state.error" />
        <t t-elif="state.status">
          <p class="nfc-transfer-hub__note" t-if="state.status.removed" t-esc="t('nfc_transfer.removed')" />
          <p class="nfc-transfer-hub__note" t-elif="state.status.nfc === 'unsupported'"
             t-esc="t('nfc_transfer.nfc_unsupported')" />
          <t t-elif="state.status.nfc === 'off'">
            <p class="nfc-transfer-hub__note" t-esc="t('nfc_transfer.nfc_off')" />
            <div class="nfc-transfer-hub__actions">
              <button type="button" id="nfc-transfer-enable" class="nfc__btn nfc__btn--primary"
                      t-on-click="enableNfc" t-esc="t('nfc_transfer.enable')" />
            </div>
          </t>
          <t t-else="">
            <p class="nfc-transfer-hub__note" t-if="!state.status.hce" t-esc="t('nfc_transfer.no_hce')" />
            <p class="nfc-transfer-hub__note" t-elif="!state.status.hceRouted"
               t-esc="t('nfc_transfer.hce_not_routed')" />
            <div class="nfc-transfer-hub__actions nfc-transfer-hub__actions--main">
              <button type="button" id="nfc-transfer-receive" class="nfc__btn nfc__btn--primary nfc-transfer-hub__main"
                      t-on-click="openReceive" t-esc="t('nfc_transfer.receive')" />
              <button type="button" id="nfc-transfer-send" class="nfc__btn nfc-transfer-hub__main"
                      t-att-disabled="!state.status.hce" t-on-click="openSend" t-esc="t('nfc_transfer.send')" />
            </div>
          </t>
        </t>
      </section>
    </div>
  `;

	static components = { HeadingComponent };

	readonly breadcrumbs = BREADCRUMBS;

	private resumeHandle: Promise<PluginListenerHandle> | null = null;
	private gone = false;

	setup() {
		this.state = useState({
			native: nfcTransferAvailable(),
			status: null as TransferStatus | null,
			error: null as string | null,
		});
		onMounted(() => {
			if (!this.state.native) return;
			void this.refresh();
			this.resumeHandle = App.addListener("resume", () => void this.refresh());
			this.resumeHandle.catch((error) => console.warn("[nfc-transfer] resume listener failed:", error));
		});
		onWillUnmount(() => {
			this.gone = true;
			void this.resumeHandle?.then((h) => h.remove()).catch(() => undefined);
			this.resumeHandle = null;
		});
	}

	/** Reads the status; a rejected call shows its failure text instead of the buttons. */
	async refresh(): Promise<void> {
		try {
			const status = await NfcTransferPlugin.getStatus();
			if (this.gone) return;
			this.state.status = status;
			this.state.error = null;
		} catch (e) {
			if (this.gone) return;
			this.state.status = null;
			this.state.error = failureText(this.t, failureOf(e));
		}
	}

	async enableNfc(): Promise<void> {
		try {
			await NfcTransferPlugin.openNfcSettings();
		} catch (e) {
			this.state.error = failureText(this.t, failureOf(e));
		}
	}

	openReceive(): void {
		this.navigate("/nfc_transfer/receive");
	}

	openSend(): void {
		if (!this.state.status?.hce) return;
		this.navigate("/nfc_transfer/send");
	}

	openSettings(): void {
		this.navigate("/options/nfc_transfer_settings");
	}
}
