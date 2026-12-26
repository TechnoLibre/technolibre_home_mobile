import type { AppService } from "../../services/appService";
import type { DatabaseService } from "../../services/databaseService";
import { BiometryUtils } from "../../utils/biometryUtils";
import {
	biometryStatus,
	devModeStatus,
	keepAwakeStatus,
	languageStatus,
	lastSyncStatus,
	serversStatus,
} from "../../services/options/optionsStatus";
import type { OptionsIconName } from "./optionsIcons";
// The call probe's developer row in a CALL_SPIKE=1 build, none otherwise (vite.config.ts)
import { CALL_PROBE_OPTIONS_ROWS } from "@call-probe/options";

import { OptionsCameraStreamComponent } from "./camera_stream/options_camera_stream_component";
import { OptionsChangelogComponent } from "./changelog/options_changelog_component";
import { OptionsChatComponent } from "./chat/options_chat_component";
import { OptionsChatNotificationsComponent } from "./chat_notifications/options_chat_notifications_component";
import { OptionsClearCacheComponent } from "./clear_cache/options_clear_cache_component";
import { OptionsCodeStyleComponent } from "./code_style/options_code_style_component";
import { OptionsDeviceInfoComponent } from "./device_info/options_device_info_component";
import { OptionsGraphicComponent } from "./graphic/options_graphic_component";
import { OptionsKeepAwakeComponent } from "./keep_awake/options_keep_awake_component";
import { OptionsLicensesComponent } from "./licenses/options_licenses_component";
import { OptionsMigrationHistoryComponent } from "./migration_history/options_migration_history_component";
import { OptionsToggleBiometryComponent } from "./options_toggle_biometry_component.ts/options_toggle_biometry_component";
import { OptionsPermissionsComponent } from "./permissions/options_permissions_component";
import { OptionsRemindersComponent } from "./reminders/options_reminders_component";
import { OptionsStreamDeckComponent } from "./streamdeck/options_streamdeck_component";
import { OptionsSyncComponent } from "./sync/options_sync_component";

/**
 * How a row reacts to a touch: `route` navigates to `url`; `action` opens a
 * dialog from its component; `panel` unfolds its component in place.
 */
export type OptionsRowKind = "route" | "action" | "panel";

/** What the availability and status readers of a row receive. */
export interface OptionsContext {
	appService: AppService;
	databaseService: DatabaseService;
}

export interface OptionsSection {
	/** Section key; the page gives its element the id `options-section-<id>`. */
	id: string;
	titleKey: string;
}

export interface OptionsRow {
	/** DOM id of the row's `<li>`, and the `sectionId` of `/options#<id>` deep links. */
	id: string;
	/** Id of the section holding the row. */
	section: string;
	/** Translation of the title, the same key the row's component shows. */
	titleKey: string;
	/** Translation of space-separated search words, in the current language. */
	keywordsKey: string;
	/** Stroke icon drawn before the title, its own among the rows; never part of what search compares. */
	icon: OptionsIconName;
	kind: OptionsRowKind;
	/** Route rows only: the path navigated to. */
	url?: string;
	/** Action and panel rows only: the component rendering the row's `<li>`, mounted once. */
	component?: any;
	/** True when the row shows in developer mode only. */
	debugOnly?: boolean;
	/** debugOnly rows: the one-line purpose the developer page shows under the title. */
	purposeKey?: string;
	/**
	 * debugOnly rows: what turning developer mode off does to the tool, run
	 * once the mode is off (OptionsDeveloperComponent.onTurnOff). A rejection
	 * is shown on the developer page; the mode stays off all the same.
	 */
	onDevModeOff?: () => Promise<void>;
	/** Rows with onDevModeOff: the line the turn-off confirmation adds, saying what it changes. */
	devModeOffKey?: string;
	/**
	 * debugOnly panel and action rows: the paths of the tool's own pages, put
	 * behind developer mode like a route row's url (gateDeveloperRoutes).
	 */
	pages?: string[];
	/** Whether the row applies to this device; absent means always. */
	available?: (ctx: OptionsContext) => boolean | Promise<boolean>;
	/** Short state shown on the row (a language, « Activée »…); null for none. */
	status?: (ctx: OptionsContext) => string | null | Promise<string | null>;
}

/** The sections, in display order. */
export const OPTIONS_SECTIONS: OptionsSection[] = [
	{ id: "tools", titleKey: "options.section.tools" },
	{ id: "sync-odoo", titleKey: "options.section.sync_odoo" },
	{ id: "communication", titleKey: "options.section.communication" },
	{ id: "display", titleKey: "options.section.display" },
	{ id: "security-device", titleKey: "options.section.security_device" },
	{ id: "about", titleKey: "options.section.about" },
];

const kw = (id: string): string => `options.keywords.${id}`;

/** Id of the row that opens the developer page; it lists every other debugOnly row. */
export const DEVELOPER_ROW_ID = "developer";

/**
 * Every row of the Options page, grouped by section in section order; the
 * array order is the display order. Search, favourites, recents and states
 * all read this list.
 */
export const OPTIONS_ROWS: OptionsRow[] = [
	{ id: "nfc", section: "tools", titleKey: "options.nfc", keywordsKey: kw("nfc"), icon: "nfc", kind: "route", url: "/options/nfc" },
	{ id: "nfc-transfer", section: "tools", titleKey: "options.nfc_transfer", keywordsKey: kw("nfc-transfer"), icon: "transfer", kind: "route", url: "/nfc_transfer" },
	{ id: "qr", section: "tools", titleKey: "options.qr", keywordsKey: kw("qr"), icon: "qr", kind: "route", url: "/options/qr" },
	{ id: "transcription", section: "tools", titleKey: "options.transcription", keywordsKey: kw("transcription"), icon: "mic", kind: "route", url: "/options/transcription" },
	{ id: "translation", section: "tools", titleKey: "options.translation", keywordsKey: kw("translation"), icon: "translate", kind: "route", url: "/options/translation" },
	{ id: "processes", section: "tools", titleKey: "options.processes", keywordsKey: kw("processes"), icon: "flow", kind: "route", url: "/options/processes" },
	{ id: "code", section: "tools", titleKey: "options.code", keywordsKey: kw("code"), icon: "code", kind: "route", url: "/options/code" },
	{ id: "streamdeck", section: "tools", titleKey: "options.streamdeck", keywordsKey: kw("streamdeck"), icon: "deck", kind: "panel", component: OptionsStreamDeckComponent },
	{ id: "camera-stream", section: "tools", titleKey: "section.camera_to_deck", keywordsKey: kw("camera-stream"), icon: "camera", kind: "panel", component: OptionsCameraStreamComponent },
	{ id: "torch", section: "tools", titleKey: "options.torch", keywordsKey: kw("torch"), icon: "torch", kind: "route", url: "/options/torch" },
	{ id: "media-library", section: "tools", titleKey: "options.media_library", keywordsKey: kw("media-library"), icon: "music", kind: "route", url: "/options/media" },

	{ id: "sync", section: "sync-odoo", titleKey: "button.odoo_sync", keywordsKey: kw("sync"), icon: "sync", kind: "panel", component: OptionsSyncComponent, status: lastSyncStatus },
	{ id: "sync-data", section: "sync-odoo", titleKey: "options.sync_data", keywordsKey: kw("sync-data"), icon: "where", kind: "route", url: "/options/sync_data" },
	{ id: "erplibre", section: "sync-odoo", titleKey: "options.erplibre", keywordsKey: kw("erplibre"), icon: "server", kind: "route", url: "/options/erplibre", status: serversStatus },
	{ id: "sms-gateway", section: "sync-odoo", titleKey: "options.sms_gateway", keywordsKey: kw("sms-gateway"), icon: "sms", kind: "route", url: "/options/sms_gateway" },

	{ id: "chat", section: "communication", titleKey: "chat.options", keywordsKey: kw("chat"), icon: "chat", kind: "panel", component: OptionsChatComponent },
	{ id: "chat-notifications", section: "communication", titleKey: "chat.push_title", keywordsKey: kw("chat-notifications"), icon: "bell", kind: "panel", component: OptionsChatNotificationsComponent },
	{ id: "reminders", section: "communication", titleKey: "button.reminders", keywordsKey: kw("reminders"), icon: "clock", kind: "panel", component: OptionsRemindersComponent },

	{ id: "language", section: "display", titleKey: "options.language", keywordsKey: kw("language"), icon: "globe", kind: "route", url: "/options/language", status: languageStatus },
	{ id: "graphic", section: "display", titleKey: "button.appearance", keywordsKey: kw("graphic"), icon: "chart", kind: "panel", component: OptionsGraphicComponent },
	{ id: "home-layout", section: "display", titleKey: "home_custom.title", keywordsKey: kw("home-layout"), icon: "home", kind: "route", url: "/options/home" },
	{ id: "code-style", section: "display", titleKey: "section.code_style", keywordsKey: kw("code-style"), icon: "lines", kind: "panel", component: OptionsCodeStyleComponent },
	{ id: "keep-awake", section: "display", titleKey: "section.sleep", keywordsKey: kw("keep-awake"), icon: "sun", kind: "panel", component: OptionsKeepAwakeComponent, status: keepAwakeStatus },

	{ id: "security", section: "security-device", titleKey: "security.title", keywordsKey: kw("security"), icon: "security", kind: "route", url: "/options/security" },
	{
		id: "biometry", section: "security-device", titleKey: "options.biometry", keywordsKey: kw("biometry"), icon: "fingerprint", kind: "action",
		component: OptionsToggleBiometryComponent,
		available: () => BiometryUtils.isBiometryAvailable(),
		status: biometryStatus,
	},
	{ id: "permissions", section: "security-device", titleKey: "button.permissions", keywordsKey: kw("permissions"), icon: "shield", kind: "panel", component: OptionsPermissionsComponent },
	{ id: "device-info", section: "security-device", titleKey: "button.device_info", keywordsKey: kw("device-info"), icon: "phone", kind: "action", component: OptionsDeviceInfoComponent },
	{ id: "resources", section: "security-device", titleKey: "button.system_resources", keywordsKey: kw("resources"), icon: "cpu", kind: "route", url: "/options/resources" },
	{ id: "repair-guide", section: "security-device", titleKey: "guide.repair.title", keywordsKey: kw("repair-guide"), icon: "repair", kind: "route", url: "/options/guides/repair" },
	{ id: "free-os-guide", section: "security-device", titleKey: "guide.free_os.title", keywordsKey: kw("free-os-guide"), icon: "power", kind: "route", url: "/options/guides/free-os" },

	{ id: "changelog", section: "about", titleKey: "options.changelog", keywordsKey: kw("changelog"), icon: "sparkle", kind: "action", component: OptionsChangelogComponent },
	{ id: "features", section: "about", titleKey: "options.features", keywordsKey: kw("features"), icon: "list", kind: "route", url: "/options/features" },
	{ id: "licenses", section: "about", titleKey: "options.licenses", keywordsKey: kw("licenses"), icon: "license", kind: "panel", component: OptionsLicensesComponent },
	{ id: "migration-history", section: "about", titleKey: "options.migration_history", keywordsKey: kw("migration-history"), icon: "history", kind: "action", component: OptionsMigrationHistoryComponent },
	{ id: "clear-cache", section: "about", titleKey: "button.reset_browser", keywordsKey: kw("clear-cache"), icon: "trash", kind: "action", component: OptionsClearCacheComponent },
	{ id: DEVELOPER_ROW_ID, section: "about", titleKey: "options.developer", keywordsKey: kw("developer"), icon: "wrench", kind: "route", url: "/options/developer", debugOnly: true, status: devModeStatus },
	{
		id: "database", section: "about", titleKey: "options.database", keywordsKey: kw("database"), icon: "database", kind: "route", url: "/options/database", debugOnly: true,
		purposeKey: "options.purpose.database",
	},
	...CALL_PROBE_OPTIONS_ROWS,
];
