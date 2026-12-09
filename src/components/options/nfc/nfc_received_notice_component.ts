import { onWillDestroy, useState, xml } from "@odoo/owl";
import { Events } from "../../../constants/events";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { RECEIVED_ROUTE, takePendingReceived } from "../../../services/nfc/received";

/**
 * Notice at the top of the app for a card received while a screen that
 * opensReceivedFrom() refuses is shown (Events.NFC_RECEIVED_WAITING, from
 * receiveLaunchTag). It covers nothing and leaves the screen as it is:
 * "Open" routes to the received screen, which takes the pending records;
 * the close button drops them. It names the content unverified, since a
 * crafted intent from another app arrives the same way as a card.
 */
export class NfcReceivedNoticeComponent extends EnhancedComponent {
	static template = xml`
    <div t-if="state.shown" class="nfc-notice" role="status" aria-live="polite">
      <span class="nfc-notice__text" t-esc="t('nfc.received.notice')" />
      <button type="button" class="nfc-notice__btn" t-on-click="open"
              t-esc="t('nfc.received.notice_open')" />
      <button type="button" class="nfc-notice__close" t-on-click="dismiss"
              t-att-aria-label="t('aria.close_notification')">✕</button>
    </div>
  `;

	setup() {
		this.state = useState({ shown: false });
		const show = () => {
			this.state.shown = true;
		};
		this.eventBus.addEventListener(Events.NFC_RECEIVED_WAITING, show);
		onWillDestroy(() => this.eventBus.removeEventListener(Events.NFC_RECEIVED_WAITING, show));
	}

	/** Hides the notice and routes to the received screen. */
	open(): void {
		this.state.shown = false;
		this.navigate(RECEIVED_ROUTE);
	}

	/** Hides the notice and drops the records it offered. */
	dismiss(): void {
		this.state.shown = false;
		takePendingReceived();
	}
}
