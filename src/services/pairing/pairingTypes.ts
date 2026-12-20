import type { ServerSyncDefaults } from "../../models/application";

/** Error codes of the pairing routes, as sent in the `error` field. */
export type PairingErrorCode =
  | "bad_request"
  | "database_mismatch"
  | "code_invalid"
  | "credentials_invalid"
  | "totp_required"
  | "totp_invalid"
  | "mfa_unsupported"
  | "user_not_allowed"
  | "hardware_blocked"
  | "device_unknown"
  | "device_revoked"
  | "key_invalid"
  | "reconfirm_required"
  | "rate_limited"
  | "mail_unavailable";

/** Extra fields an error body may carry, decoded to camelCase. */
export interface PairingErrorExtra {
  field?: string;
  database?: string;
  mfaType?: string;
  reconfirmDeadline?: string;
  retryAfter?: number;
}

/**
 * A JSON error answer of a pairing route. The message is built from `code`
 * and `status` only, so it never carries a password, key or TOTP code, and
 * the server's own message is not copied.
 */
export class PairingError extends Error {
  constructor(
    readonly code: PairingErrorCode,
    readonly status: number,
    readonly extra: PairingErrorExtra = {}
  ) {
    super(`pairing failed: ${code} (${status})`);
    this.name = "PairingError";
  }
}

/** Block assumed for a `rate_limited` answer that carries no `retry_after`. */
export const DEFAULT_RETRY_AFTER_S = 60;

/** Seconds a `rate_limited` answer asks to wait, `DEFAULT_RETRY_AFTER_S` when unsaid. */
export function retryAfterSeconds(e: PairingError): number {
  return e.extra.retryAfter ?? DEFAULT_RETRY_AFTER_S;
}

/** The module's routes answer a non-JSON 404 even after the database binding. */
export class ModuleAbsentError extends Error {
  constructor() {
    super("pairing module absent");
    this.name = "ModuleAbsentError";
  }
}

/** Any other non-JSON answer, or no connection at all. */
export class ServerUnavailableError extends Error {
  constructor(message = "pairing server unavailable") {
    super(message);
    this.name = "ServerUnavailableError";
  }
}

export interface PairInfo {
  database: string;
  features: { qr: boolean; login: boolean; totpMail: boolean };
  keyLifetimeDays: number;
  reconfirmDays: number;
}

export interface PairCredentials {
  uid: number;
  key: string;
  keyExpiry: string;
  reconfirmDeadline: string;
}

export interface PairApplication {
  url: string;
  database: string;
  username: string;
  odooVersion: string;
  deviceUuid: string;
  deviceName: string;
  /** The settings applied when the record follows Odoo: followedSync(serverSync). */
  autoSync: boolean;
  pollIntervalMinutes: number;
  /** What Odoo sent, each null when absent or not taken. */
  serverSync: ServerSyncDefaults;
  ntfyUrl: string;
  ntfyTopic: string;
  ntfyToken: string;
}

export interface PairingResponse {
  application: PairApplication;
  credentials: PairCredentials;
}

/** Optional facts about the phone, sent by `claim` and `login`. */
export interface DeviceFields {
  deviceName?: string;
  phoneModel?: string;
  appVersion?: string;
  hardwareId?: string;
  deviceUuid?: string;
}

/** The content of a pairing QR code. */
export interface PairingQr {
  url: string;
  db: string;
  code: string;
  exp: number;
}
