import { onMounted, onWillDestroy, useState, xml } from "@odoo/owl";
import { SecureStoragePlugin } from "capacitor-secure-storage-plugin";
import { EnhancedComponent } from "../../js/enhancedComponent";
import { Events } from "../../constants/events";
import { StorageConstants } from "../../constants/storage";

// @ts-ignore
const IS_DEBUG_BUILD = import.meta.env.VITE_DEBUG_DEV === "true";

import { HeadingComponent } from "../heading/heading_component";
import { OptionsClearCacheComponent } from "./clear_cache/options_clear_cache_component";
import { OptionsToggleBiometryComponent } from "./options_toggle_biometry_component.ts/options_toggle_biometry_component";
import { OptionsChangelogComponent } from "./changelog/options_changelog_component";
import { OptionsLicensesComponent } from "./licenses/options_licenses_component";
import { OptionsDeviceInfoComponent } from "./device_info/options_device_info_component";
import { OptionsDevUnlockComponent } from "./dev_unlock/options_dev_unlock_component";
import { OptionsPermissionsComponent } from "./permissions/options_permissions_component";
import { OptionsMigrationHistoryComponent } from "./migration_history/options_migration_history_component";
import { OptionsSyncComponent } from "./sync/options_sync_component";
import { OptionsChatComponent } from "./chat/options_chat_component";
import { OptionsChatNotificationsComponent } from "./chat_notifications/options_chat_notifications_component";
import { OptionsRemindersComponent } from "./reminders/options_reminders_component";
import { OptionsGraphicComponent } from "./graphic/options_graphic_component";
import { OptionsCodeStyleComponent } from "./code_style/options_code_style_component";
import { OptionsStreamDeckComponent } from "./streamdeck/options_streamdeck_component";
import { OptionsCameraStreamComponent } from "./camera_stream/options_camera_stream_component";
import { OptionsKeepAwakeComponent } from "./keep_awake/options_keep_awake_component";
import { OptionsErplibreComponent } from "./erplibre/options_erplibre_component";
import { OptionsTranscriptionComponent } from "./transcription/options_transcription_component";
import { OptionsTranslationComponent } from "./translation/options_translation_component";
import { OptionsProcessesComponent } from "./processes/options_processes_component";
import { OptionsCodeComponent } from "./code/options_code_component";
import { OptionsLanguageComponent } from "./language/options_language_component";

export class OptionsComponent extends EnhancedComponent {
	static template = xml`
    <div id="options-component">
      <HeadingComponent title="t('options.title')" />
      <ul id="options-list" t-att-aria-label="t('options.title')">
        <OptionsClearCacheComponent />
        <OptionsToggleBiometryComponent />
        <li class="options-list__item" t-if="state.isDebug">
          <a href="#" role="button" t-att-aria-label="t('options.database')" t-on-click.stop.prevent="onDatabaseClick">
            🗄️ <t t-esc="t('options.database')"/> ›
          </a>
        </li>
        <OptionsPermissionsComponent />
        <OptionsDeviceInfoComponent />
        <li id="resources" class="options-list__item">
          <a href="#" t-on-click.stop.prevent="onResourcesClick" t-esc="t('button.system_resources')" />
        </li>
        <OptionsDevUnlockComponent />
        <OptionsStreamDeckComponent />
        <OptionsCameraStreamComponent />
        <OptionsKeepAwakeComponent />
        <OptionsMigrationHistoryComponent />
        <OptionsSyncComponent />
        <OptionsRemindersComponent />
        <OptionsChatComponent />
        <OptionsChatNotificationsComponent />
        <OptionsGraphicComponent />
        <OptionsCodeStyleComponent />
        <OptionsChangelogComponent />
        <OptionsLicensesComponent />
        <li class="options-list__item">
          <a href="#" role="button" t-att-aria-label="t('options.transcription')" t-on-click.stop.prevent="onTranscriptionClick">
            🎙️ <t t-esc="t('options.transcription')"/> ›
          </a>
        </li>
        <li class="options-list__item">
          <a href="#" role="button" t-att-aria-label="t('options.translation')" t-on-click.stop.prevent="onTranslationClick">
            🌐 <t t-esc="t('options.translation')"/> ›
          </a>
        </li>
        <li class="options-list__item">
          <a href="#" role="button" t-att-aria-label="t('options.processes')" t-on-click.stop.prevent="onProcessesClick">
            ⚙️ <t t-esc="t('options.processes')"/> ›
          </a>
        </li>
        <li class="options-list__item">
          <a href="#" role="button" t-att-aria-label="t('aria.code')" t-on-click.stop.prevent="onCodeClick">
            💻 Code ›
          </a>
        </li>
        <li class="options-list__item">
          <a href="#" role="button" t-att-aria-label="t('options.language')" t-on-click.stop.prevent="onLanguageClick">
            🌐 <t t-esc="t('options.language')"/> ›
          </a>
        </li>
        <li class="options-list__item">
          <a href="#" role="button" t-att-aria-label="t('aria.features')" t-on-click.stop.prevent="onFeaturesClick">
            🗺️ Fonctionnalités ›
          </a>
        </li>
        <li class="options-list__item">
          <a href="#" role="button" t-att-aria-label="t('options.sms_gateway')" t-on-click.stop.prevent="onSmsGatewayClick">
            📨 <t t-esc="t('options.sms_gateway')"/> ›
          </a>
        </li>
        <li class="options-list__item">
          <a href="#" role="button" t-att-aria-label="t('options.nfc')" t-on-click.stop.prevent="onNfcClick">
            📇 <t t-esc="t('options.nfc')"/> ›
          </a>
        </li>
        <li class="options-list__item">
          <a href="#" role="button" t-att-aria-label="t('options.qr')" t-on-click.stop.prevent="onQrClick">
            🔳 <t t-esc="t('options.qr')"/> ›
          </a>
        </li>
        <li class="options-list__item">
          <a href="#" role="button" t-att-aria-label="t('options.erplibre')" t-on-click.stop.prevent="onErplibreClick">
            🏠 <t t-esc="t('options.erplibre')"/> ›
          </a>
        </li>
      </ul>
    </div>
  `;

	setup() {
		this.state = useState({ isDebug: IS_DEBUG_BUILD });

		onMounted(async () => {
			if (!IS_DEBUG_BUILD) {
				try {
					const stored = await SecureStoragePlugin.get({ key: StorageConstants.DEV_MODE_UNLOCKED_KEY });
					if (stored.value === "true") this.state.isDebug = true;
				} catch {
					// not unlocked yet
				}
			}
			this.eventBus.addEventListener(Events.DEV_MODE_UNLOCKED, this._onDevModeUnlocked);
		});

		onWillDestroy(() => {
			this.eventBus.removeEventListener(Events.DEV_MODE_UNLOCKED, this._onDevModeUnlocked);
		});
	}

	_onDevModeUnlocked = () => {
		this.state.isDebug = true;
	};

	onDatabaseClick() {
		this.navigate("/options/database");
	}

	onResourcesClick() {
		this.navigate("/options/resources");
	}

	onTranscriptionClick() {
		this.navigate("/options/transcription");
	}

	onTranslationClick() {
		this.navigate("/options/translation");
	}

	onProcessesClick() {
		this.navigate("/options/processes");
	}

	onSmsGatewayClick() {
		this.navigate("/options/sms_gateway");
	}

	onNfcClick() {
		this.navigate("/options/nfc");
	}

	onQrClick() {
		this.navigate("/options/qr");
	}

	onCodeClick() {
		this.navigate("/options/code");
	}

	onLanguageClick() {
		this.navigate("/options/language");
	}

	onErplibreClick() {
		this.navigate("/options/erplibre");
	}

	static components = {
		HeadingComponent,
		OptionsClearCacheComponent,
		OptionsToggleBiometryComponent,
		OptionsChangelogComponent,
		OptionsLicensesComponent,
		OptionsDeviceInfoComponent,
		OptionsDevUnlockComponent,
		OptionsPermissionsComponent,
		OptionsMigrationHistoryComponent,
		OptionsSyncComponent,
		OptionsChatComponent,
		OptionsChatNotificationsComponent,
		OptionsRemindersComponent,
		OptionsGraphicComponent,
		OptionsCodeStyleComponent,
		OptionsStreamDeckComponent,
		OptionsCameraStreamComponent,
		OptionsKeepAwakeComponent,
		OptionsErplibreComponent,
		OptionsTranscriptionComponent,
		OptionsTranslationComponent,
		OptionsProcessesComponent,
		OptionsCodeComponent,
		OptionsLanguageComponent,
	};
}
