import { BiometricAuth, CheckBiometryResult } from "@aparajita/capacitor-biometric-auth";
import { StorageConstants } from "../constants/storage";
import { StorageGetResult, StorageUtils } from "./storageUtils";
import { AlertOptions, Dialog } from "@capacitor/dialog";
import { noteBiometryFailure } from "../services/security/appEvents";
import type { BiometryWhere } from "../services/security/appEvents";

/** The BiometryError code of a refused prompt; "unknown" when it carries none. */
function failureCode(e: unknown): string {
	const code = typeof e === "object" && e !== null ? (e as { code?: unknown }).code : undefined;
	return typeof code === "string" && code ? code : "unknown";
}

export class BiometryUtils {
	/**
	 * Returns true only when the user has explicitly enabled biometry
	 * (BIOMETRY_ENABLED_STORAGE_KEY is stored and set to true).
	 */
	public static async isEnabledByUser(): Promise<boolean> {
		const result: StorageGetResult = await StorageUtils.getValueByKey<boolean>(
			StorageConstants.BIOMETRY_ENABLED_STORAGE_KEY
		);
		return result.isValid && result.value === true;
	}

	/**
	 * Prompts for biometric authentication only when the user has enabled it
	 * AND the device supports it. Returns true if the app should proceed.
	 * Used to gate access to the SQLite encryption key at startup.
	 */
	public static async authenticateForDatabase(): Promise<boolean> {
		const enabled = await this.isEnabledByUser();
		if (!enabled) {
			return true;
		}

		const available = await this.isBiometryAvailable();
		if (!available) {
			return true;
		}

		return await this.authenticate({
			title: "Authentification requise",
			message: "Veuillez vous authentifier pour accéder à vos données.",
		}, "startup");
	}


	public static async isBiometryAvailable(): Promise<boolean> {
		const checkBiometryResult: CheckBiometryResult = await BiometricAuth.checkBiometry();
		return checkBiometryResult.isAvailable;
	}

	public static async authenticateIfAvailable(): Promise<boolean> {
		const bIsBiometryAvailable: boolean = await this.isBiometryAvailable();

		if (!bIsBiometryAvailable) {
			return true;
		}

		const storageGetResult: StorageGetResult = await StorageUtils.getValueByKey<boolean>(
			StorageConstants.BIOMETRY_ENABLED_STORAGE_KEY
		);

		if (storageGetResult.keyExists && !storageGetResult.value) {
			return true;
		}

		return await this.authenticate();
	}

	/**
	 * Asks for the phone's lock (biometry, PIN, pattern or password) before
	 * a secret is used. Returns "no_lock" without prompting when the device
	 * has no lock set, "ok" once the user unlocks, "failed" when the prompt
	 * is cancelled or refused. Unlike authenticateIfAvailable, a device
	 * without a lock never yields "ok". A refused prompt is noted for the
	 * security log as `reveal` (noteBiometryFailure).
	 */
	public static async unlockWithDeviceCredential(reason: string): Promise<"ok" | "no_lock" | "failed"> {
		const check: CheckBiometryResult = await BiometricAuth.checkBiometry();
		if (check.deviceIsSecure === false) {
			return "no_lock";
		}
		try {
			await BiometricAuth.authenticate({ reason, allowDeviceCredential: true, androidTitle: reason });
			return "ok";
		} catch (e: unknown) {
			noteBiometryFailure(failureCode(e), "reveal");
			return "failed";
		}
	}

	/**
	 * Shows the biometric prompt; resolves true once it is passed. A refused
	 * or cancelled prompt is noted for the security log under `where`
	 * (noteBiometryFailure), then shows errorAlertOptions when given, and
	 * resolves false.
	 */
	public static async authenticate(errorAlertOptions?: AlertOptions, where: BiometryWhere = "action"): Promise<boolean> {
		let isAuthSuccessful: boolean = false;

		try {
			await BiometricAuth.authenticate();
			isAuthSuccessful = true;
		} catch (error: unknown) {
			isAuthSuccessful = false;
			noteBiometryFailure(failureCode(error), where);
			if (errorAlertOptions) {
				await Dialog.alert(errorAlertOptions);
			}
		} finally {
			return isAuthSuccessful;
		}
	}
}
