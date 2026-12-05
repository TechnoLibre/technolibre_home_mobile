import { Application } from "../../models/application";

/** Under this much time left before `keyExpiry`, a key is renewed. */
export const RENEW_THRESHOLD_MS = 5 * 24 * 60 * 60 * 1000;

/**
 * State of a record's key as the app acts on it. `needs_code` and
 * `needs_login` say what the user must do; the key keeps serving while it
 * is unexpired.
 */
export type KeyStatus =
  | "password_mode"
  | "valid"
  | "renew_due"
  | "expired"
  | "needs_code"
  | "needs_login"
  | "revoked";

/**
 * Checked in order: password mode, then a non-empty `keyState`, then the
 * time left before `keyExpiry`. An expiry that does not parse (an empty
 * one included) counts as expired.
 */
export function keyStatus(app: Application, now: Date): KeyStatus {
  if (app.authMode !== "apikey") return "password_mode";
  if (app.keyState) return app.keyState;
  const left = expiryTime(app) - now.getTime();
  if (!(left > 0)) return "expired";
  if (left < RENEW_THRESHOLD_MS) return "renew_due";
  return "valid";
}

/** `keyExpiry` in epoch milliseconds, NaN when it does not parse. */
export function expiryTime(app: Pick<Application, "keyExpiry">): number {
  return Date.parse(app.keyExpiry);
}
