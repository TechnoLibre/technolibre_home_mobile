import { Dialog } from "@capacitor/dialog";

import { ErrorMessages } from "../constants/errorMessages";
import type { Application, ApplicationID } from "../models/application";
import type { AppService } from "../services/appService";
import { BiometryUtils } from "./biometryUtils";
import { openOdooPageInApp } from "./openRecordInApp";

/**
 * Opens the Odoo of the application `appID` in the app, logged in: the
 * biometric check first where the phone has one, then the stored
 * application matching `appID`. A failed check or an application not
 * found is said in a dialog, and nothing opens.
 */
export async function openOdooApplication(appService: Pick<AppService, "getMatch">, appID: ApplicationID): Promise<void> {
	const isBiometricAuthSuccessful = await BiometryUtils.authenticateIfAvailable();
	if (!isBiometricAuthSuccessful) {
		Dialog.alert({ message: ErrorMessages.BIOMETRIC_AUTH });
		return;
	}

	let matchingApp: Application | undefined;
	try {
		matchingApp = await appService.getMatch(appID);
	} catch (error: unknown) {
		if (error instanceof Error) {
			Dialog.alert({ message: error.message });
			return;
		}
	}
	if (!matchingApp) {
		Dialog.alert({ message: ErrorMessages.NO_APP_MATCH });
		return;
	}

	// Same login, origin guard and http policy as a record opened in the app
	await openOdooPageInApp({
		label: matchingApp.url,
		appUrl: matchingApp.url,
		username: matchingApp.username,
		password: matchingApp.password,
		path: "/web/login",
	});
}
