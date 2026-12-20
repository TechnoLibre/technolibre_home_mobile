/** How the app authenticates to Odoo: the stored password or a per-device API key. */
export type AuthMode = "password" | "apikey";

/** "" while the key is usable or renewable; otherwise why it is not. */
export type KeyState = "" | "revoked" | "needs_code" | "needs_login";

/**
 * Per-device pairing state of an application. `keyExpiry` and
 * `reconfirmDeadline` hold the server's UTC datetime strings unchanged.
 */
export interface ApplicationPairing {
	authMode: AuthMode;
	uid: number;
	apiKey: string;
	keyExpiry: string;
	reconfirmDeadline: string;
	deviceUuid: string;
	deviceName: string;
	keyState: KeyState;
}

export interface Application extends ApplicationPairing {
	url: string;
	username: string;
	password: string;
	// Sync configuration
	database: string;
	odooVersion: string;
	autoSync: boolean;
	pollIntervalMinutes: number;
	ntfyUrl: string;
	ntfyTopic: string;
	ntfyToken: string;
	/**
	 * True when autoSync and pollIntervalMinutes are a choice made on this
	 * phone, kept over what Odoo sends; false (or absent) when they follow
	 * Odoo: the server values below, or the app's defaults where Odoo sent
	 * none (followedSync).
	 */
	syncPrefsLocal?: boolean;
	/**
	 * The sync settings Odoo last sent, at pairing or in the ping; null (or
	 * absent) for none. AppService.edit never writes them: only a new
	 * record and AppService.setServerSyncDefaults do.
	 */
	serverAutoSync?: boolean | null;
	serverPollIntervalMinutes?: number | null;
}

/** Pairing state of an unpaired application, which signs in with its password. */
export const PASSWORD_MODE: ApplicationPairing = {
	authMode: "password",
	uid: 0,
	apiKey: "",
	keyExpiry: "",
	reconfirmDeadline: "",
	deviceUuid: "",
	deviceName: "",
	keyState: "",
};

/** Automatic sync of an application nothing has set: on. */
export const DEFAULT_AUTO_SYNC = true;

/** Minutes between two pulls of the poll timer, for an application nothing has set. */
export const DEFAULT_POLL_MINUTES = 5;

/** The poll intervals, in minutes, that the forms offer and that a pairing may set. */
export const POLL_INTERVALS: readonly number[] = [1, 5, 15, 30];

/**
 * The sync settings Odoo sends a paired application, each null when Odoo
 * sent none or one the app does not take: an auto_sync that is not a
 * boolean, an interval outside POLL_INTERVALS.
 */
export interface ServerSyncDefaults {
	autoSync: boolean | null;
	pollIntervalMinutes: number | null;
}

/** Odoo's `{ auto_sync, poll_interval_minutes }` (pairing, ping) as ServerSyncDefaults. */
export function serverSyncDefaultsFrom(raw: any): ServerSyncDefaults {
	return {
		autoSync: typeof raw?.auto_sync === "boolean" ? raw.auto_sync : null,
		pollIntervalMinutes: POLL_INTERVALS.includes(raw?.poll_interval_minutes) ? raw.poll_interval_minutes : null,
	};
}

/**
 * The settings an application that follows Odoo applies: each value Odoo
 * sent, the app's default (DEFAULT_AUTO_SYNC, DEFAULT_POLL_MINUTES) for
 * one it did not.
 */
export function followedSync(server: ServerSyncDefaults): { autoSync: boolean; pollIntervalMinutes: number } {
	return {
		autoSync: server.autoSync ?? DEFAULT_AUTO_SYNC,
		pollIntervalMinutes: server.pollIntervalMinutes ?? DEFAULT_POLL_MINUTES,
	};
}

export type ApplicationID = Pick<Application, "url" | "username">;

/** The pairing fields of a record, without its other fields. */
export function pairingOf(app: ApplicationPairing): ApplicationPairing {
	return {
		authMode: app.authMode,
		uid: app.uid,
		apiKey: app.apiKey,
		keyExpiry: app.keyExpiry,
		reconfirmDeadline: app.reconfirmDeadline,
		deviceUuid: app.deviceUuid,
		deviceName: app.deviceName,
		keyState: app.keyState,
	};
}
