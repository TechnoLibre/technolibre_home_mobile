import { xml } from "@odoo/owl";
import { Dialog } from "@capacitor/dialog";
import { Device } from "@capacitor/device";
import { App } from "@capacitor/app";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { NetworkScanPlugin } from "../../../plugins/networkScanPlugin";

export class OptionsDeviceInfoComponent extends EnhancedComponent {
	static template = xml`
    <li id="device-info" class="options-list__item" t-att-hidden="props.hidden">
      <a data-options-primary="" href="#" t-on-click.stop.prevent="onShowDeviceInfoClick">
        <t t-slot="icon"/>
        <span t-esc="t('button.device_info')"/>
      </a>
      <t t-slot="aside"/>
    </li>
  `;

	async onShowDeviceInfoClick() {
		let message: string;

		try {
			const [info, lang, appInfo, ifaces] = await Promise.all([
				Device.getInfo(),
				Device.getLanguageCode(),
				App.getInfo().catch(() => null),
				NetworkScanPlugin.listInterfaces().catch(() => ({ interfaces: [] })),
			]);

			const lines: string[] = [
				this.t("label.device_model", { model: info.model }),
				this.t("label.device_manufacturer", { manufacturer: info.manufacturer }),
				this.t("label.device_os", { os: info.operatingSystem, version: info.osVersion }),
				this.t("label.device_platform", { platform: info.platform }),
				this.t("label.device_language", { lang: lang.value }),
			];

			if (appInfo) {
				lines.push("");
				lines.push(this.t("label.app_name", { name: appInfo.name }));
				lines.push(this.t("label.app_version", { version: appInfo.version, build: appInfo.build }));
				lines.push(this.t("label.app_id", { id: appInfo.id }));
			}

			// Network interfaces — show only the ones that are up and
			// have at least one address. Loopback shown last when
			// nothing else is up so the user always gets some readout.
			const upWithAddrs = ifaces.interfaces.filter(
				(i) => i.up && !i.loopback && i.addresses.length > 0,
			);
			if (upWithAddrs.length > 0) {
				lines.push("");
				lines.push("Réseau :");
				for (const iface of upWithAddrs) {
					const label = iface.displayName && iface.displayName !== iface.name
						? `${iface.name} (${iface.displayName})`
						: iface.name;
					lines.push(`  ${label}${iface.mac ? ` — ${iface.mac}` : ""}`);
					for (const a of iface.addresses) {
						lines.push(`    ${a.family === "ipv4" ? "v4" : "v6"} ${a.ip}/${a.prefixLength}`);
					}
				}
			} else if (ifaces.interfaces.length > 0) {
				lines.push("");
				lines.push("Réseau : aucune interface active");
			}

			message = lines.join("\n");
		} catch (error: unknown) {
			message = this.t("error.failed_to_read_device_info", { error: String(error) });
		}

		await Dialog.alert({
			title: this.t("dialog.title.device_info"),
			message,
		});
	}
}
