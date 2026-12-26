import { HomeComponent } from "../components/home/home_component";
import { ApplicationsComponent } from "../components/applications/applications_component";
import { OptionsComponent } from "../components/options/options_component";
import { OptionsDatabaseComponent } from "../components/options/database/options_database_component";
import { OptionsErplibreComponent } from "../components/options/erplibre/options_erplibre_component";
import { ChatListComponent } from "../components/chat/chat_list_component";
import { ChatMailboxComponent } from "../components/chat/chat_mailbox_component";
import { ChatInfoComponent } from "../components/chat/chat_info_component";
import { ChatNewComponent } from "../components/chat/chat_new_component";
import { ChatThreadComponent } from "../components/chat/chat_thread_component";
import { ApplicationsAddComponent } from "../components/applications/add/applications_add_component";
import { ApplicationsEditComponent } from "../components/applications/edit/applications_edit_component";
import { ApplicationsPairComponent } from "../components/applications/pair/applications_pair_component";
import { IntentComponent } from "../components/intent/intent_component";
import { NoteListComponent } from "../components/note_list/note_list_component";
import { NoteComponent } from "../components/note/note_component";
import { ActivityCalendarComponent } from "../components/activities/activity_calendar_component";
import { ServersAddComponent } from "../components/servers/add/servers_add_component";
import { ServersEditComponent } from "../components/servers/edit/servers_edit_component";
import { ServersDeployComponent } from "../components/servers/deploy/servers_deploy_component";
import { ServersSettingsComponent } from "../components/servers/settings/servers_settings_component";
import { ServersWorkspaceComponent } from "../components/servers/workspace/servers_workspace_component";
import { ServersResourcesComponent } from "../components/servers/resources/servers_resources_component";
import { OptionsTranscriptionComponent } from "../components/options/transcription/options_transcription_component";
import { OptionsTranslationComponent } from "../components/options/translation/options_translation_component";
import { OptionsProcessesComponent } from "../components/options/processes/options_processes_component";
import { OptionsResourcesComponent } from "../components/options/resources/options_resources_component";
import { OptionsResourcesTopComponent } from "../components/options/resources/options_resources_top_component";
import { OptionsResourcesReportComponent } from "../components/options/resources/options_resources_report_component";
import { OptionsCodeComponent } from "../components/options/code/options_code_component";
import { OptionsLanguageComponent } from "../components/options/language/options_language_component";
import { OptionsFeaturesComponent } from "../components/options/features/options_features_component";
import { OptionsSyncDataComponent } from "../components/options/sync_data/options_sync_data_component";
import { OptionsDeveloperComponent } from "../components/options/developer/options_developer_component";
import { gateDeveloperRoutes } from "../components/options/developer/developer_gate_component";
import { OptionsLicenseReaderComponent } from "../components/options/licenses/options_license_reader_component";
import { OptionsNativeLicenseReaderComponent } from "../components/options/licenses/options_native_license_reader_component";
import { OptionsStreamDeckLogComponent } from "../components/options/streamdeck/options_streamdeck_log_component";
import { OptionsTorchComponent } from "../components/options/torch/options_torch_component";
import { OptionsHomeComponent } from "../components/options/home/options_home_component";
import { MediaRootsComponent } from "../components/media/roots/media_roots_component";
import { MediaAlbumsComponent } from "../components/media/albums/media_albums_component";
import { MediaAlbumComponent } from "../components/media/album/media_album_component";
import { MediaPlayerComponent } from "../components/media/player/media_player_component";
import { OptionsRepairGuideComponent } from "../components/options/guides/options_repair_guide_component";
import { OptionsFreeOsGuideComponent } from "../components/options/guides/options_free_os_guide_component";
import { LEGACY_GUIDE_ROUTES } from "../components/options/guides/guide_routes";
import { OptionsSecurityComponent } from "../components/options/security/options_security_component";
import { OptionsSecurityPracticesComponent } from "../components/options/security/options_security_practices_component";
import { OptionsSecurityDeviceComponent } from "../components/options/security/options_security_device_component";
import { OptionsSecurityNetworkComponent } from "../components/options/security/options_security_network_component";
import { OptionsSecurityServersComponent } from "../components/options/security/options_security_servers_component";
import { OptionsSecurityAppComponent } from "../components/options/security/options_security_app_component";
import { OptionsSecurityPortsComponent } from "../components/options/security/options_security_ports_component";
import { OptionsSecurityLanComponent } from "../components/options/security/options_security_lan_component";
import { OptionsSecurityAuditComponent } from "../components/options/security/options_security_audit_component";
import { OptionsSecurityLogComponent } from "../components/options/security/options_security_log_component";
import { OptionsSecurityHibpComponent } from "../components/options/security/options_security_hibp_component";
import { OptionsSecurityLostComponent } from "../components/options/security/options_security_lost_component";
import { ApplicationsGalleryComponent } from "../components/applications/gallery/applications_gallery_component";
import { OptionsSmsGatewayComponent } from "../components/options/sms_gateway/options_sms_gateway_component";
import { OptionsNfcComponent } from "../components/options/nfc/options_nfc_component";
import { OptionsNfcSettingsComponent } from "../components/options/nfc/options_nfc_settings_component";
import { NfcTransferSettingsComponent } from "../components/nfc_transfer/settings/nfc_transfer_settings_component";
import { NfcTransferHubComponent } from "../components/nfc_transfer/hub/nfc_transfer_hub_component";
import { NfcTransferReceiveComponent } from "../components/nfc_transfer/receive/nfc_transfer_receive_component";
import { NfcTransferSendComponent } from "../components/nfc_transfer/send/nfc_transfer_send_component";
import { NfcReceivedComponent } from "../components/options/nfc/nfc_received_component";
import { OptionsQrComponent } from "../components/options/qr/options_qr_component";
import { TagNotesComponent } from "../components/tags/tag_notes_component";
import { PhoneDialerComponent } from "../components/phone/phone_dialer_component";
import { MapComponent } from "../components/map/map_component";
import { MapZonesComponent } from "../components/map/zones/map_zones_component";
import { MapSettingsComponent } from "../components/map/settings/map_settings_component";
import { MapCompassComponent } from "../components/map/compass/map_compass_component";
import { MapSourcesComponent } from "../components/map/sources/map_sources_component";
import { TrackStatsComponent } from "../components/map/track_stats/track_stats_component";
// The call probe's routes in a CALL_SPIKE=1 build, none otherwise (vite.config.ts)
import { CALL_PROBE_ROUTES } from "@call-probe/routes";

export interface Route {
	pathname: string;
	component: any;
}

/**
 * Earlier addresses of pages that moved, each with the page's address: the
 * router shows that page and the address replaces the earlier one in the
 * same history entry (SimpleRouter.redirectOf, ContentComponent). An exact
 * path only; a query or a hash follows it unchanged.
 */
export const routeRedirects: Readonly<Record<string, string>> = { ...LEGACY_GUIDE_ROUTES };

/** The app's routes; a developer tool's route shows its page only in developer mode (gateDeveloperRoutes). */
export const routes: Route[] = gateDeveloperRoutes([
	{ pathname: "/", component: HomeComponent },
	{ pathname: "/applications/edit/:url/:username", component: ApplicationsEditComponent },
	{ pathname: "/applications/pair/:mode/:url/:username", component: ApplicationsPairComponent },
	{ pathname: "/applications/pair/:mode", component: ApplicationsPairComponent },
	{ pathname: "/applications/add", component: ApplicationsAddComponent },
	{ pathname: "/applications/gallery", component: ApplicationsGalleryComponent },
	{ pathname: "/applications", component: ApplicationsComponent },
	{ pathname: "/chat/new", component: ChatNewComponent },
	{ pathname: "/chat/inbox", component: ChatMailboxComponent },
	{ pathname: "/chat/starred", component: ChatMailboxComponent },
	{ pathname: "/chat/:source/:channelId/info", component: ChatInfoComponent },
	{ pathname: "/chat/:source/:channelId", component: ChatThreadComponent },
	{ pathname: "/chat", component: ChatListComponent },
	{ pathname: "/servers/edit", component: ServersEditComponent },
	{ pathname: "/servers/add", component: ServersAddComponent },
	{ pathname: "/servers/settings/:host/:username", component: ServersSettingsComponent },
	{ pathname: "/servers/workspace/:host/:username", component: ServersWorkspaceComponent },
	{ pathname: "/servers/deploy/:host/:username", component: ServersDeployComponent },
	{ pathname: "/servers/resources/:host/:username", component: ServersResourcesComponent },
	{ pathname: "/tags/:id", component: TagNotesComponent },
	{ pathname: "/activities", component: ActivityCalendarComponent },
	{ pathname: "/notes", component: NoteListComponent },
	{ pathname: "/notes/updated", component: NoteListComponent },
	{ pathname: "/notes/edit/:id", component: NoteListComponent },
	{ pathname: "/note/:id/track/:entryId/stats", component: TrackStatsComponent },
	{ pathname: "/note/:id", component: NoteComponent },
	{ pathname: "/intent/:type", component: IntentComponent },
	{ pathname: "/options/language", component: OptionsLanguageComponent },
	{ pathname: "/options/sms_gateway", component: OptionsSmsGatewayComponent },
	{ pathname: "/options/nfc", component: OptionsNfcComponent },
	{ pathname: "/options/nfc_settings", component: OptionsNfcSettingsComponent },
	{ pathname: "/options/nfc_transfer_settings", component: NfcTransferSettingsComponent },
	{ pathname: "/nfc_transfer", component: NfcTransferHubComponent },
	{ pathname: "/nfc_transfer/receive", component: NfcTransferReceiveComponent },
	{ pathname: "/nfc_transfer/send", component: NfcTransferSendComponent },
	{ pathname: "/nfc/received", component: NfcReceivedComponent },
	{ pathname: "/options/qr", component: OptionsQrComponent },
	{ pathname: "/media/player", component: MediaPlayerComponent },
	{ pathname: "/media/album/:id", component: MediaAlbumComponent },
	{ pathname: "/media", component: MediaAlbumsComponent },
	{ pathname: "/phone", component: PhoneDialerComponent },
	{ pathname: "/map/zones", component: MapZonesComponent },
	{ pathname: "/map/sources", component: MapSourcesComponent },
	{ pathname: "/map/settings", component: MapSettingsComponent },
	{ pathname: "/map/compass", component: MapCompassComponent },
	{ pathname: "/map/track/:entryId/stats", component: TrackStatsComponent },
	{ pathname: "/map/track/:entryId", component: MapComponent },
	{ pathname: "/map", component: MapComponent },
	...CALL_PROBE_ROUTES,
	{ pathname: "/options/database", component: OptionsDatabaseComponent },
	{ pathname: "/options/erplibre", component: OptionsErplibreComponent },
	{ pathname: "/options/transcription", component: OptionsTranscriptionComponent },
	{ pathname: "/options/translation", component: OptionsTranslationComponent },
	{ pathname: "/options/processes", component: OptionsProcessesComponent },
	{ pathname: "/options/resources", component: OptionsResourcesComponent },
	{ pathname: "/options/resources/top", component: OptionsResourcesTopComponent },
	{ pathname: "/options/resources/report", component: OptionsResourcesReportComponent },
	{ pathname: "/options/guides/repair", component: OptionsRepairGuideComponent },
	{ pathname: "/options/guides/free-os", component: OptionsFreeOsGuideComponent },
	{ pathname: "/options/security", component: OptionsSecurityComponent },
	{ pathname: "/options/security/practices", component: OptionsSecurityPracticesComponent },
	{ pathname: "/options/security/device", component: OptionsSecurityDeviceComponent },
	{ pathname: "/options/security/network", component: OptionsSecurityNetworkComponent },
	{ pathname: "/options/security/servers", component: OptionsSecurityServersComponent },
	{ pathname: "/options/security/app", component: OptionsSecurityAppComponent },
	{ pathname: "/options/security/ports", component: OptionsSecurityPortsComponent },
	{ pathname: "/options/security/lan", component: OptionsSecurityLanComponent },
	{ pathname: "/options/security/audit", component: OptionsSecurityAuditComponent },
	{ pathname: "/options/security/log", component: OptionsSecurityLogComponent },
	{ pathname: "/options/security/hibp", component: OptionsSecurityHibpComponent },
	{ pathname: "/options/security/lost", component: OptionsSecurityLostComponent },
	{ pathname: "/options/code", component: OptionsCodeComponent },
	{ pathname: "/options/features", component: OptionsFeaturesComponent },
	{ pathname: "/options/sync_data", component: OptionsSyncDataComponent },
	{ pathname: "/options/developer", component: OptionsDeveloperComponent },
	{ pathname: "/options/licenses/native/:slug/:lib", component: OptionsNativeLicenseReaderComponent },
	{ pathname: "/options/licenses/native/:slug", component: OptionsNativeLicenseReaderComponent },
	{ pathname: "/options/licenses/:id", component: OptionsLicenseReaderComponent },
	{ pathname: "/options/streamdeck/log", component: OptionsStreamDeckLogComponent },
	{ pathname: "/options/torch", component: OptionsTorchComponent },
	{ pathname: "/options/home", component: OptionsHomeComponent },
	{ pathname: "/options/media", component: MediaRootsComponent },
	{ pathname: "/options", component: OptionsComponent },
	{ pathname: "*", component: HomeComponent }
]);
