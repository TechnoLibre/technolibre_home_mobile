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
