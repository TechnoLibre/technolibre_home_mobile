import { useState, xml } from "@odoo/owl";

import { ConfirmResult, Dialog } from "@capacitor/dialog";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { WebViewUtils } from "../../../utils/webViewUtils";

export class OptionsClearCacheComponent extends EnhancedComponent {
	static template = xml`
    <li id="clear-cache" class="options-list__item" t-att-hidden="props.hidden">
      <a data-options-primary=""
        href="#"
        t-on-click.stop.prevent="onClearCacheClick">
        <t t-slot="icon"/>
        <span t-esc="t('button.reset_browser')"/>
      </a>
      <t t-slot="aside"/>
    </li>
  `;

	setup() {
		this.state = useState({});
	}

	async onClearCacheClick() {
		const confirmResult: ConfirmResult = await Dialog.confirm({
			okButtonTitle: this.t("button.confirm"),
			cancelButtonTitle: this.t("button.cancel"),
			message: this.t("dialog.confirm_reset_browser"),
		});

		if (!confirmResult.value) {
			return;
		}

		await WebViewUtils.clearCache();

		Dialog.alert({ message: this.t("message.browser_reset_success") });
	}
}
