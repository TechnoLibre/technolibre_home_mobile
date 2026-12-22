import { useState, xml } from "@odoo/owl";
import { Dialog } from "@capacitor/dialog";
import { Geolocation } from "@capacitor/geolocation";
import { Camera } from "@capacitor/camera";
import { Capacitor } from "@capacitor/core";
import { SmsGatewayPlugin } from "../../../plugins/smsGatewayPlugin";
import { SecurityPlugin } from "../../../plugins/securityPlugin";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { useFeatureSection } from "../../../utils/featureSection";
import { useOptionsFold, type OptionsFold } from "../fold/optionsFold";
import { OptionsIconComponent } from "../optionsIcons";
import { t } from "../../../i18n";

/** Les permissions SMS sont des booleens, pas un etat a quatre valeurs. */
function etat(accordee: boolean): string {
	return accordee ? t("permission.granted") : t("permission.denied");
}

function label(status: string): string {
	const map: Record<string, string> = {
		granted: t("permission.granted"),
		denied: t("permission.denied"),
		prompt: t("permission.prompt"),
		"prompt-with-rationale": t("permission.prompt_with_rationale"),
	};
	return map[status] ?? status;
}

/**
 * Options › Permissions, a fold. Its body holds the switch « See every
 * installed app », which stops the use of QUERY_ALL_PACKAGES
 * (SecurityPlugin.getAllPackages / setAllPackages), and the button that
 * lists the state of the app's runtime permissions.
 *
 * The switch is read each time the fold opens, on the device only. It is
 * disabled with « Removed from this build » when the build has no
 * QUERY_ALL_PACKAGES. A change shows the value native stored; a failed
 * store puts the box back and says so.
 */
export class OptionsPermissionsComponent extends EnhancedComponent {
	static template = xml`
    <li id="permissions" class="options-list__item options-fold" t-att-class="{ 'options-fold--open': state.expanded }" t-att-hidden="props.hidden">
      <div class="options-fold__header" role="button" tabindex="0"
           t-att-aria-expanded="state.expanded ? 'true' : 'false'" aria-controls="options-permissions__body"
           t-on-click="() => this.fold.toggle()" t-on-keydown="(ev) => this.fold.onKey(ev)">
        <t t-slot="icon"/>
        <span class="options-fold__title" t-esc="t('button.permissions')"/>
        <span t-if="props.status" class="options-fold__status" t-esc="props.status"/>
        <span class="options-fold__chevron" aria-hidden="true"><OptionsIconComponent name="'chevron'"/></span>
      </div>
      <t t-slot="aside"/>
      <div t-if="state.expanded" id="options-permissions__body" class="options-fold__body options-camera-stream__body">
        <p class="options-fold__intro" t-esc="t('options.intro.permissions')"/>
        <div t-if="isNative" class="options-camera-stream__setting">
          <label class="options-check">
            <input type="checkbox" id="options-permissions__all-packages"
                   t-att-checked="state.allPackages"
                   t-att-disabled="!state.inBuild or state.saving"
                   t-on-change="onAllPackagesChange"/>
            <t t-esc="t('permissions.all_packages.label')"/>
          </label>
          <p t-if="!state.inBuild" class="options-check__hint" t-esc="t('permissions.all_packages.removed')"/>
          <p class="options-check__hint" t-esc="t('permissions.all_packages.help')"/>
          <p t-if="state.failed" class="options-camera-stream__error" t-esc="t('permissions.all_packages.failed')"/>
        </div>
        <div class="options-link-card">
          <button type="button" id="options-permissions__states" class="options-link-row" t-on-click="onShowPermissionsClick">
            <span class="options-link-row__icon"><OptionsIconComponent name="'shield'"/></span>
            <span class="options-link-row__text">
              <span class="options-link-row__title" t-esc="t('permissions.show_states')"/>
            </span>
            <span class="options-link-row__go"><OptionsIconComponent name="'next'"/></span>
          </button>
        </div>
      </div>
    </li>
  `;

	static components = { OptionsIconComponent };

	fold!: OptionsFold;

	setup(): void {
		this.state = useState({
			expanded: false,
			/** « See every installed app », as native last answered. */
			allPackages: true,
			/** False in a build without QUERY_ALL_PACKAGES: the box is disabled. */
			inBuild: true,
			saving: false,
			failed: false,
		});
		this.fold = useOptionsFold("permissions", {
			isOpen: () => this.state.expanded,
			setOpen: (open) => {
				this.state.expanded = open;
				if (open) void this.readAllPackages();
			},
		});
		useFeatureSection("permissions", () => this.fold.open(false));
	}

	get isNative(): boolean {
		return Capacitor.isNativePlatform();
	}

	/** Reads the option and whether the build holds the permission; a failed read leaves the box as it is. */
	async readAllPackages(): Promise<void> {
		if (!this.isNative) return;
		try {
			const r = await SecurityPlugin.getAllPackages();
			this.state.allPackages = r.option;
			this.state.inBuild = r.inBuild;
		} catch (e) {
			console.warn("[permissions] all packages unreadable:", e);
		}
	}

	/**
	 * Stores the box's new value and shows the one native answers. A failed
	 * store puts the box back by hand, since an unchanged state renders
	 * nothing, and shows the failure line.
	 */
	async onAllPackagesChange(ev: Event): Promise<void> {
		const box = ev.target as HTMLInputElement;
		const on = box.checked;
		this.state.failed = false;
		this.state.saving = true;
		try {
			const r = await SecurityPlugin.setAllPackages({ on });
			this.state.allPackages = r.option;
			this.state.inBuild = r.inBuild;
			box.checked = r.option;
		} catch {
			box.checked = !on;
			this.state.allPackages = !on;
			this.state.failed = true;
		} finally {
			this.state.saving = false;
		}
	}

	async onShowPermissionsClick() {
		let message: string;

		try {
			const [geo, cam, sms] = await Promise.all([
				Geolocation.checkPermissions().catch(() => null),
				Camera.checkPermissions().catch(() => null),
				// La passerelle SMS ne vit que sur l'appareil : sur le web,
				// le greffon n'existe pas et l'absence n'est pas une panne.
				Capacitor.isNativePlatform()
					? SmsGatewayPlugin.getCapabilities().catch(() => null)
					: Promise.resolve(null),
			]);

			const lines: string[] = [];

			if (geo) {
				lines.push(`${this.t("label.gps_precise")}  : ${label(geo.location)}`);
				lines.push(`${this.t("label.gps_approximate")} : ${label(geo.coarseLocation)}`);
			} else {
				lines.push(this.t("label.gps_unavailable"));
			}

			lines.push("");

			if (cam) {
				lines.push(`${this.t("label.camera")}   : ${label(cam.camera)}`);
				lines.push(`${this.t("label.photos")}   : ${label(cam.photos)}`);
			} else {
				lines.push(this.t("label.camera_unavailable"));
			}

			lines.push("");

			if (sms) {
				lines.push(
					`${this.t("label.sms_send")}    : ${etat(sms.hasSendPermission)}`,
				);
				lines.push(
					`${this.t("label.sms_receive")} : ${etat(sms.hasReceivePermission)}`,
				);
			} else {
				lines.push(this.t("label.sms_unavailable"));
			}

			message = lines.join("\n");

			// Les SMS sont les seules que cet ecran puisse DEMANDER : les
			// autres passent par leur propre greffon, et le droit d'envoyer
			// un SMS ne s'obtenait jusqu'ici que depuis l'ecran de la
			// passerelle — introuvable pour qui cherche ses permissions ici.
			if (sms && !(sms.hasSendPermission && sms.hasReceivePermission)) {
				const { value } = await Dialog.confirm({
					okButtonTitle: this.t("button.confirm"),
					cancelButtonTitle: this.t("button.cancel"),
					title: this.t("dialog.title.permissions"),
					message: `${message}\n\n${this.t("dialog.sms_permission_ask")}`,
				});
				if (value) {
					const apres = await SmsGatewayPlugin.requestSmsPermissions();
					message = [
						`${this.t("label.sms_send")}    : ${etat(apres.hasSendPermission)}`,
						`${this.t("label.sms_receive")} : ${etat(apres.hasReceivePermission)}`,
					].join("\n");
					if (!apres.hasSendPermission) {
						message += `\n\n${this.t("label.sms_permission_refused")}`;
					}
				}
			}
		} catch (error: unknown) {
			message = `${this.t("label.error")}: ${error}`;
		}

		await Dialog.alert({
			title: this.t("dialog.title.permissions"),
			message,
		});
	}
}
